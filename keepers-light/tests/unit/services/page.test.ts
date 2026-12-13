import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOOT } from '../../../src/content/strings';

const page = readFileSync('index.html', 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';

/**
 * index.html carries a few lines of plain script that say "could not start" when one of the
 * game's own files cannot be loaded. It cannot import the sentence, so this test keeps its copy
 * equal to the one the game shows for failures after loading (src/main.ts, BOOT.failed).
 */
describe('the page the game is served in', () => {
  it('says the same sentence as the game when a script or stylesheet of its own is blocked', () => {
    const literal = /note\.textContent = ("(?:[^"\\]|\\.)*");/.exec(script)?.[1];
    expect(literal).toBeDefined();
    expect(JSON.parse(literal ?? '""')).toBe(BOOT.failed);
  });

  it('uses the same element as the game, so the two never show at once', () => {
    expect(script).toContain("note.id = 'kl-failed'");
    expect(script).toContain("document.getElementById('kl-failed')");
    expect(readFileSync('src/main.ts', 'utf8')).toContain("note.id = 'kl-failed'");
  });

  it('listens before any file of the game is asked for', () => {
    const listener = page.indexOf("addEventListener(\n        'error'");
    expect(listener).toBeGreaterThan(-1);
    expect(listener).toBeLessThan(page.indexOf('src="/src/main.ts"'));
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('</head>'));
    // Capture phase: a failed load does not bubble.
    expect(script).toMatch(/,\s*true\s*\);\s*$/);
  });
});

interface FakeElement {
  tagName: string;
  id: string;
  rel: string;
  textContent: string;
  style: { cssText: string };
  children: FakeElement[];
  readonly firstChild: FakeElement | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement): FakeElement;
}

/** As much of an element as the script touches. `rel` is a property there, as on a real link. */
function element(tagName: string, attributes: Record<string, string> = {}): FakeElement {
  const held: Record<string, string> = { ...attributes };
  const children: FakeElement[] = [];
  return {
    tagName,
    id: attributes.id ?? '',
    rel: attributes.rel ?? '',
    textContent: '',
    style: { cssText: '' },
    children,
    get firstChild() {
      return children[0] ?? null;
    },
    getAttribute: (name) => held[name] ?? null,
    setAttribute: (name, value) => {
      held[name] = value;
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
  };
}

function byId(root: FakeElement, id: string): FakeElement | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = byId(child, id);
    if (found) return found;
  }
  return null;
}

interface Listener {
  type: string;
  handler: (event: { target: unknown }) => void;
  capture: unknown;
}

/**
 * Runs the page's own script, as written in index.html, against a stand-in for the window and
 * the document. `parsed: false` is the moment a file in the head fails: there is no body yet.
 */
function servedPage(options: { parsed?: boolean } = {}) {
  const body = element('BODY');
  const app = body.appendChild(element('DIV', { id: 'app' }));
  const onWindow: Listener[] = [];
  const onDocument: Listener[] = [];
  const document = {
    body: options.parsed === false ? null : (body as FakeElement | null),
    getElementById: (id: string): FakeElement | null => (document.body ? byId(document.body, id) : null),
    createElement: (tag: string): FakeElement => element(tag.toUpperCase()),
    addEventListener: (type: string, handler: Listener['handler'], capture?: unknown): void => {
      onDocument.push({ type, handler, capture });
    },
  };
  const addEventListener = (type: string, handler: Listener['handler'], capture?: unknown): void => {
    onWindow.push({ type, handler, capture });
  };
  const run = new Function('addEventListener', 'document', script) as (add: typeof addEventListener, doc: typeof document) => void;
  run(addEventListener, document);

  return {
    app,
    onWindow,
    onDocument,
    /** A file could not be loaded: the browser fires `error` at the element, seen by the window in the capture phase. */
    fail(target: unknown): void {
      for (const listener of onWindow) if (listener.type === 'error') listener.handler({ target });
    },
    finishParsing(): void {
      document.body = body;
      for (const listener of onDocument.splice(0)) if (listener.type === 'DOMContentLoaded') listener.handler({ target: document });
    },
    notes: (): FakeElement[] => body.children.filter((child) => child.id === 'kl-failed'),
  };
}

const ownScript = (): FakeElement => element('SCRIPT', { type: 'module', src: './assets/index-B1x2y3z4.js' });

/**
 * What the script does, branch by branch (review finding platform-4, results/review-platform.md;
 * its guard was asked for in fixcheck-engine-2, results/review-fixcheck-engine.md). Before this,
 * only the wording and the position of the script were tested: it could stop showing the note,
 * show it for a portal's blocked SDK, or show it over a running game, and nothing failed.
 */
describe('the note the page shows when a file of the game cannot be loaded', () => {
  it('listens for failed loads on the window, in the capture phase, and for nothing else', () => {
    const served = servedPage();
    expect(served.onWindow.map((listener) => [listener.type, listener.capture])).toEqual([['error', true]]);
    expect(served.onDocument).toEqual([]);
    expect(served.notes()).toEqual([]);
  });

  it("shows for the game's own script", () => {
    const served = servedPage();
    served.fail(ownScript());

    const notes = served.notes();
    expect(notes).toHaveLength(1);
    expect(notes[0]?.tagName).toBe('P');
    expect(notes[0]?.textContent).toBe(BOOT.failed);
    expect(notes[0]?.getAttribute('role')).toBe('alert');
    expect(notes[0]?.style.cssText).toContain('position:fixed');
  });

  it("shows for the game's own style sheet and for a script the page preloads", () => {
    const sheet = servedPage();
    sheet.fail(element('LINK', { rel: 'stylesheet', href: './assets/index-C5d6e7f8.css' }));
    expect(sheet.notes()).toHaveLength(1);

    const preload = servedPage();
    preload.fail(element('LINK', { rel: 'modulepreload', href: './assets/phaser-BD9WVfHR.js' }));
    expect(preload.notes()).toHaveLength(1);
  });

  it('takes every address without a scheme or host for one of its own', () => {
    for (const src of ['./assets/index.js', 'assets/index.js', '/assets/index.js', '../game/assets/index.js', '/src/main.ts']) {
      const served = servedPage();
      served.fail(element('SCRIPT', { src }));
      expect(served.notes(), src).toHaveLength(1);
    }
  });

  it('stays silent for a file from elsewhere: an absolute or protocol-relative address', () => {
    // The portal's SDK is such a file: a blocked SDK must not stop a game that runs without it.
    for (const src of [
      'https://sdk.crazygames.com/crazygames-sdk-v3.js',
      'HTTPS://sdk.crazygames.com/crazygames-sdk-v3.js',
      'http://localhost:9/x.js',
      '//cdn.example/library.js',
      'data:text/javascript,void 0',
      'blob:https://keeperslight.example/1b2c',
      'chrome-extension://abcdefgh/inject.js',
    ]) {
      const served = servedPage();
      served.fail(element('SCRIPT', { src }));
      expect(served.notes(), src).toEqual([]);
    }
    const sheet = servedPage();
    sheet.fail(element('LINK', { rel: 'stylesheet', href: 'https://fonts.example/css' }));
    expect(sheet.notes()).toEqual([]);
  });

  it('stays silent for anything that is not a script, a style sheet or a preloaded script', () => {
    const served = servedPage();
    served.fail(element('IMG', { src: './icons/icon-192.png' }));
    served.fail(element('LINK', { rel: 'icon', href: './icons/icon-192.png' }));
    served.fail(element('LINK', { rel: 'manifest', href: './manifest.webmanifest' }));
    served.fail(element('LINK', { href: './assets/index.css' }));
    served.fail(element('SCRIPT'));
    served.fail(element('SCRIPT', { src: '' }));
    // A script that throws while running: the event's target is the window, which has no tag.
    served.fail({});
    served.fail(null);
    served.fail(undefined);
    expect(served.notes()).toEqual([]);
  });

  it('stays silent once the game has drawn something', () => {
    const served = servedPage();
    served.app.appendChild(element('CANVAS'));
    served.fail(ownScript());
    served.fail(element('LINK', { rel: 'stylesheet', href: './assets/index.css' }));
    expect(served.notes()).toEqual([]);
  });

  it('shows once, however many files fail', () => {
    const served = servedPage();
    served.fail(ownScript());
    served.fail(element('LINK', { rel: 'stylesheet', href: './assets/index.css' }));
    served.fail(element('LINK', { rel: 'modulepreload', href: './assets/phaser.js' }));
    served.fail(ownScript());
    expect(served.notes()).toHaveLength(1);
  });

  it('waits for the page to be parsed when a file fails before there is a body', () => {
    const served = servedPage({ parsed: false });
    served.fail(element('LINK', { rel: 'stylesheet', href: './assets/index.css' }));
    served.fail(ownScript());
    expect(served.notes()).toEqual([]);
    expect(served.onDocument.map((listener) => listener.type)).toEqual(['DOMContentLoaded', 'DOMContentLoaded']);

    served.finishParsing();
    expect(served.notes()).toHaveLength(1);
    expect(served.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it('shows nothing after the wait when the game has drawn by then', () => {
    const served = servedPage({ parsed: false });
    served.fail(element('LINK', { rel: 'modulepreload', href: './assets/phaser.js' }));
    served.app.appendChild(element('CANVAS'));
    served.finishParsing();
    expect(served.notes()).toEqual([]);
  });
});
