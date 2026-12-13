import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOOT } from '../../../src/content/strings';
import { codeOf } from '../game/source';

const page = readFileSync('index.html', 'utf8');
/** The script in the head: it shows the note. */
const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';
/** The script only a browser without modules runs. */
const fallback = /<script nomodule>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';

/** A sentence as the script holds it: `var NAME = "...";`. */
function sentence(name: string): string | undefined {
  const literal = new RegExp(`var ${name} = ("(?:[^"\\\\]|\\\\.)*");`).exec(script)?.[1];
  return literal === undefined ? undefined : (JSON.parse(literal) as string);
}

/**
 * index.html carries a few lines of plain script that say "could not start" when the game cannot:
 * a file of its own that cannot be loaded, a script that cannot be read or that stops while it is
 * starting, a browser without modules. It cannot import the sentences, so this test keeps its
 * copies equal to the ones in src/content/strings.ts (BOOT.failed and BOOT.tooOld; src/main.ts
 * shows BOOT.failed for failures after loading, or takes over the page's note with its words, see
 * failureText in src/app/entry.ts).
 */
describe('the page the game is served in', () => {
  it('says the same sentence as the game when the game cannot start', () => {
    expect(sentence('FAILED')).toBe(BOOT.failed);
    expect(script).toMatch(/show\(FAILED/);
  });

  it('has a sentence of its own for a browser that is too old, which does not send the player reloading', () => {
    const text = sentence('TOO_OLD');
    expect(text).toBe(BOOT.tooOld);
    expect(text).not.toBe(BOOT.failed);
    expect(text).toMatch(/needs a newer browser/);
    expect(text).toMatch(/progress is not affected/);
    expect(text).not.toMatch(/reload|refresh|again|!/i);
  });

  it('uses the same element as the game, so the two never show at once', () => {
    expect(script).toContain("note.id = 'kl-failed'");
    expect(script).toContain("document.getElementById('kl-failed')");
    expect(readFileSync('src/main.ts', 'utf8')).toContain("note.id = 'kl-failed'");
  });

  it('listens before any file of the game is asked for', () => {
    expect(script).not.toBe('');
    expect(page.indexOf('<script>')).toBeGreaterThan(-1);
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('</head>'));
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('src="/src/main.ts"'));
    // Nothing of the game is named before it: no style sheet, no script, no preload.
    expect(page.slice(0, page.indexOf('<script>'))).not.toMatch(/<script|rel="(stylesheet|modulepreload)"/);
  });

  it('has a script that only a browser without modules runs, after the element the note is checked against', () => {
    expect(fallback).not.toBe('');
    expect(page.indexOf('<script nomodule>')).toBeGreaterThan(page.indexOf('<div id="app"></div>'));
    expect(page.indexOf('<script nomodule>')).toBeGreaterThan(page.indexOf('<body>'));
    // It holds no sentence of its own: it reports to the script in the head.
    expect(codeOf(fallback)).not.toMatch(/Keeper|textContent/);
    expect(codeOf(fallback)).toMatch(/initEvent\('kl-too-old', false, false\);/);
    expect(codeOf(script)).toMatch(/addEventListener\('kl-too-old', /);
  });

  it('is written in JavaScript that a browser too old for the game can read', () => {
    for (const text of [codeOf(script), codeOf(fallback)]) {
      expect(text).not.toMatch(/=>|`|\?\.|\?\?|\.\.\./);
      expect(text).not.toMatch(/\b(const|let|class|async|await|import|of)\b/);
    }
    // Nothing leaks into the page: both scripts are one function each, called at once.
    expect(codeOf(script).trim()).toMatch(/^\(function \(\) \{[\s\S]*\}\)\(\);$/);
    expect(codeOf(fallback).trim()).toMatch(/^\(function \(\) \{[\s\S]*\}\)\(\);$/);
  });
});

/**
 * Review finding quality-7: the portal and the preview shipped three icons that only an installed
 * web app uses, and every build printed a warning about the configuration file's own import.
 */
describe('what the three builds are made of (quality-7)', () => {
  const config = readFileSync('vite.config.ts', 'utf8');
  const code = codeOf(config);
  const icons = /const INSTALL_ICONS = \[([^\]]*)\] as const;/.exec(code)?.[1].match(/'[^']+'/g)?.map((text) => text.slice(1, -1)) ?? [];

  it('the configuration names the file it imports in full, so the loader has nothing to guess', () => {
    expect(code).toMatch(/import \{ crazyGamesTagAttributes \} from '\.\/src\/services\/platform\/crazygamesTag\.ts';/);
    expect(existsSync('src/services/platform/crazygamesTag.ts')).toBe(true);
    for (const from of code.match(/from '\.[^']*'/g) ?? []) expect(from).toMatch(/\.ts'$/);
  });

  it('the icons left out are exactly the ones the manifest names, and they exist', () => {
    expect(icons).toEqual(['icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png']);
    const manifest = code.match(/\{ src: '([^']+)', sizes: /g)?.map((entry) => /'([^']+)'/.exec(entry)?.[1]) ?? [];
    expect(manifest).toEqual(icons);
    for (const icon of icons) expect(existsSync(`public/${icon}`), icon).toBe(true);
  });

  it('only the web build keeps them: every other build takes them out of its folder', () => {
    expect(code).toMatch(/platform === 'web' \? pwa\(\) : withoutInstallIcons\(\),/);
    expect(code).toMatch(/async closeBundle\(\) \{\s*await Promise\.all\(INSTALL_ICONS\.map\(\(icon\) => rm\(resolve\(outDir, icon\), \{ force: true \}\)\)\);/);
    expect(code).toMatch(/apply: 'build',/);
  });

  it('nothing outside the web build asks for them: the page names the favicon and the touch icon only', () => {
    for (const icon of icons) expect(page).not.toContain(icon.replace('icons/', ''));
    expect(page).toContain('href="./favicon.svg"');
    expect(page).toContain('href="./icons/apple-touch-icon.png"');
    expect(existsSync('public/icons/apple-touch-icon.png')).toBe(true);
    // The one place in the game that names an install icon is the service worker, which only the web build has.
    expect(readFileSync('src/sw.ts', 'utf8')).toContain("'icons/icon-192.png'");
  });
});

interface FakeElement {
  tagName: string;
  id: string;
  rel: string;
  textContent: string;
  style: { cssText: string };
  children: FakeElement[];
  parentNode: FakeElement | null;
  readonly firstChild: FakeElement | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  appendChild(child: FakeElement): FakeElement;
  removeChild(child: FakeElement): FakeElement;
}

/** As much of an element as the script touches. `rel` is a property there, as on a real link. */
function element(tagName: string, attributes: Record<string, string> = {}): FakeElement {
  const held: Record<string, string> = { ...attributes };
  const children: FakeElement[] = [];
  const self: FakeElement = {
    tagName,
    id: attributes.id ?? '',
    rel: attributes.rel ?? '',
    textContent: '',
    style: { cssText: '' },
    children,
    parentNode: null,
    get firstChild() {
      return children[0] ?? null;
    },
    getAttribute: (name) => held[name] ?? null,
    setAttribute: (name, value) => {
      held[name] = value;
    },
    appendChild(child) {
      children.push(child);
      child.parentNode = self;
      return child;
    },
    removeChild(child) {
      const at = children.indexOf(child);
      if (at < 0) throw new Error('removeChild: not a child of this element');
      children.splice(at, 1);
      child.parentNode = null;
      return child;
    },
  };
  return self;
}

function byId(root: FakeElement, id: string): FakeElement | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = byId(child, id);
    if (found) return found;
  }
  return null;
}

type PageEvent = Record<string, unknown>;

interface Listener {
  type: string;
  handler: (event: PageEvent) => void;
  capture: unknown;
}

/** A stand-in for MutationObserver that writes down what it was asked to watch. */
interface Watcher {
  callback: () => void;
  watched: { target: FakeElement; options: unknown }[];
  connected: boolean;
}

const PAGE_URL = 'https://play.example/games/keepers-light/index.html?e2e=1#night';
/** The directory of PAGE_URL: a file of the game lives under it. */
const HOME = 'https://play.example/games/keepers-light/';

/** The window as far as the script writes to it: what it leaves for the game. */
interface FakeWindow {
  klTakeVisibility?: () => unknown;
}

/**
 * Runs the page's own script, as written in index.html, against a stand-in for the window and
 * the document. `parsed: false` is the moment a file in the head fails: there is no body yet.
 * `observer: false` is a browser without MutationObserver. `domException`, when given, stands in
 * for the global DOMException (left out: the real one): an old browser has none, or an object.
 * `visibility` is the state the page opens in (default visible); `performance`, when given,
 * stands in for the global one (left out: a clock that `show()` moves): an old browser has none.
 */
function servedPage(
  options: { parsed?: boolean; url?: string; observer?: boolean; domException?: unknown; visibility?: string; performance?: unknown } = {},
) {
  const body = element('BODY');
  const app = body.appendChild(element('DIV', { id: 'app' }));
  const onWindow: Listener[] = [];
  const onDocument: Listener[] = [];
  const watchers: Watcher[] = [];
  const win: FakeWindow = {};
  let pageMs = 0;
  const performance = 'performance' in options ? options.performance : { now: (): number => pageMs };
  const document = {
    URL: options.url ?? PAGE_URL,
    body: options.parsed === false ? null : (body as FakeElement | null),
    visibilityState: options.visibility ?? 'visible',
    getElementById: (id: string): FakeElement | null => (document.body ? byId(document.body, id) : null),
    createElement: (tag: string): FakeElement => element(tag.toUpperCase()),
    addEventListener: (type: string, handler: Listener['handler'], capture?: unknown): void => {
      onDocument.push({ type, handler, capture });
    },
    removeEventListener: (type: string, handler: Listener['handler']): void => {
      const at = onDocument.findIndex((listener) => listener.type === type && listener.handler === handler);
      if (at >= 0) onDocument.splice(at, 1);
    },
    /** The old way to make an event, which is all a browser without modules is sure to have. */
    createEvent: (kind: string): PageEvent => {
      const event: PageEvent = { kind };
      event.initEvent = (type: string): void => {
        event.type = type;
      };
      return event;
    },
  };
  const addEventListener = (type: string, handler: Listener['handler'], capture?: unknown): void => {
    onWindow.push({ type, handler, capture });
  };
  const send = (type: string, event: PageEvent): void => {
    for (const listener of onWindow.slice()) if (listener.type === type) listener.handler(event);
  };
  // A function, as the real one is: the script asks `typeof MutationObserver === 'function'`.
  function FakeObserver(this: { observe: unknown; disconnect: unknown }, callback: () => void): void {
    const watcher: Watcher = { callback, watched: [], connected: false };
    watchers.push(watcher);
    this.observe = (target: FakeElement, how: unknown): void => {
      watcher.watched.push({ target, options: how });
      watcher.connected = true;
    };
    this.disconnect = (): void => {
      watcher.connected = false;
    };
  }
  /** What the browser does after a change to the children of `target`. */
  const changed = (target: FakeElement): void => {
    for (const watcher of watchers.slice()) {
      if (watcher.connected && watcher.watched.some((entry) => entry.target === target)) watcher.callback();
    }
  };
  const run = new Function('addEventListener', 'document', 'MutationObserver', 'DOMException', 'window', 'performance', script) as (
    add: typeof addEventListener,
    doc: typeof document,
    observer: unknown,
    domException: unknown,
    window: FakeWindow,
    performance: unknown,
  ) => void;
  run(
    addEventListener,
    document,
    options.observer === false ? undefined : FakeObserver,
    'domException' in options ? options.domException : DOMException,
    win,
    performance,
  );

  return {
    app,
    body,
    onWindow,
    onDocument,
    watchers,
    window: win,
    /** The page is shown or hidden `atMs` after it opened: the browser fires `visibilitychange` at the document. */
    show(state: string, atMs: number): void {
      pageMs = atMs;
      document.visibilityState = state;
      for (const listener of onDocument.slice()) if (listener.type === 'visibilitychange') listener.handler({ target: document });
    },
    /** A file could not be loaded: the browser fires `error` at the element, seen by the window in the capture phase. */
    fail(target: unknown): void {
      send('error', { target });
    },
    /** A script stopped with an error nobody caught: the browser fires an ErrorEvent at the window. */
    stop(filename: unknown, message: unknown, error?: unknown): void {
      send('error', { target: { window: true }, message, filename, error: error ?? null });
    },
    /** A promise was rejected and nobody caught it. */
    reject(reason: unknown): void {
      send('unhandledrejection', { reason });
    },
    /** A browser without modules runs the page's second script. */
    runFallback(): void {
      const fallbackRun = new Function('document', 'dispatchEvent', fallback) as (doc: typeof document, dispatch: (event: PageEvent) => void) => void;
      fallbackRun(document, (event) => send(String(event.type), event));
    },
    /** The game draws: `#app` gets a child. */
    mount(): FakeElement {
      const child = app.appendChild(element('DIV'));
      changed(app);
      return child;
    },
    /** A change to `#app` that leaves it empty. */
    stir(): void {
      changed(app);
    },
    finishParsing(): void {
      document.body = body;
      const waiting = onDocument.filter((listener) => listener.type === 'DOMContentLoaded');
      for (const listener of waiting) onDocument.splice(onDocument.indexOf(listener), 1);
      for (const listener of waiting) listener.handler({ target: document });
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
  it('listens on the window: for errors in the capture phase (a failed load does not bubble), for rejections, for the report of the second script', () => {
    const served = servedPage();
    expect(served.onWindow.map((listener) => [listener.type, listener.capture])).toEqual([
      ['error', true],
      ['unhandledrejection', undefined],
      ['kl-too-old', undefined],
    ]);
    // On the document only the note of the page's visibility, which the game takes over as it starts.
    expect(served.onDocument.map((listener) => listener.type)).toEqual(['visibilitychange']);
    expect(served.notes()).toEqual([]);
    // Nothing watches the page while there is no note: a normal start costs four listeners.
    expect(served.watchers).toEqual([]);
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
    expect(served.onDocument.map((listener) => listener.type)).toEqual(['visibilitychange', 'DOMContentLoaded', 'DOMContentLoaded']);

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

/** An error object as a browser hands it over: only `name`, `message` and the trace are read. */
function thrown(name: string, message: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { name, message, stack: `${name}: ${message}`, ...extra };
}

/**
 * Review finding quality-3 (results/review-quality.md): the script handled only files that could
 * not be LOADED. An entry script the browser could not read (every browser below the game's
 * floor), or one that threw while its imports were evaluated, left an empty dark page: `#app`
 * empty, no sentence. The shapes below are what Chromium hands over in each case (recorded with a
 * probe page); the older shapes are what browsers below the floor send.
 */
describe('the note the page shows when a script of the game cannot be read or stops while starting (quality-3)', () => {
  it('says the browser is too old when a file of the game has a syntax error', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index-B1x2y3z4.js`, 'Uncaught SyntaxError: Invalid left-hand side in assignment', thrown('SyntaxError', 'Invalid left-hand side in assignment'));

    const notes = served.notes();
    expect(notes).toHaveLength(1);
    expect(notes[0]?.textContent).toBe(BOOT.tooOld);
    expect(notes[0]?.tagName).toBe('P');
    expect(notes[0]?.getAttribute('role')).toBe('alert');
    expect(notes[0]?.style.cssText).toContain('position:fixed');
  });

  it('knows a syntax error by its words alone, as browsers that send no error object report it', () => {
    for (const message of ["SyntaxError: Unexpected token '?'", "Uncaught SyntaxError: Unexpected token '.'", 'SyntaxError: expected expression, got \'.\'']) {
      const served = servedPage();
      served.stop(`${HOME}assets/phaser-BD9WVfHR.js`, message);
      expect(served.notes()[0]?.textContent, message).toBe(BOOT.tooOld);
    }
  });

  it('says "could not start" when a file of the game throws while it starts', () => {
    for (const file of ['assets/index-B1x2y3z4.js', 'assets/phaser-BD9WVfHR.js', 'assets/index-B1x2y3z4.js?v=2', 'assets/genWorker-DrOwTbxk.js#x']) {
      const served = servedPage();
      served.stop(`${HOME}${file}`, 'Uncaught Error: boom in entry', thrown('Error', 'boom in entry'));
      expect(served.notes(), file).toHaveLength(1);
      expect(served.notes()[0]?.textContent, file).toBe(BOOT.failed);
    }
    // What Phaser throws while it is imported in a browser that refuses a 2D canvas.
    const served = servedPage();
    served.stop(`${HOME}assets/phaser-BD9WVfHR.js`, "Uncaught TypeError: Cannot set properties of null (setting 'fillStyle')", thrown('TypeError', "Cannot set properties of null (setting 'fillStyle')"));
    expect(served.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it('data that cannot be read is not a script that cannot be read: no talk of an old browser', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index-B1x2y3z4.js`, "Uncaught SyntaxError: Expected property name or '}' in JSON at position 1", thrown('SyntaxError', "Expected property name or '}' in JSON at position 1"));
    expect(served.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it("takes a file for the game's own by the directory the page is served from, whatever the page is called", () => {
    const cases: [string, string, boolean][] = [
      [PAGE_URL, `${HOME}assets/index.js`, true],
      [PAGE_URL, `${HOME}other.html`, true],
      [PAGE_URL, `${HOME}sub/index.html`, true],
      // The page itself, whatever its query and fragment: that is code without a file of its own (R3-1).
      [PAGE_URL, `${HOME}index.html`, false],
      [PAGE_URL, PAGE_URL, false],
      [PAGE_URL, `${HOME}index.html?other=2`, false],
      ['https://play.example/kl/', 'https://play.example/kl/', false],
      ['https://play.example/kl/?e2e=1#x', 'https://play.example/kl/?e2e=1', false],
      [PAGE_URL, 'https://play.example/games/other-game/assets/index.js', false],
      [PAGE_URL, 'https://play.example/assets/index.js', false],
      [PAGE_URL, 'https://play.example.evil.example/games/keepers-light/assets/index.js', false],
      [PAGE_URL, 'http://play.example/games/keepers-light/assets/index.js', false],
      ['https://play.example/kl/', 'https://play.example/kl/assets/index.js', true],
      ['https://play.example/kl/?next=/somewhere/else', 'https://play.example/kl/assets/index.js', true],
      ['https://play.example/kl/#/a/b', 'https://play.example/kl/assets/index.js', true],
      ['http://127.0.0.1:5360/index.html?e2e=1', 'http://127.0.0.1:5360/assets/index-Dz9mYQ9v.js', true],
      ['http://127.0.0.1:5360/index.html?e2e=1', 'http://127.0.0.1:5361/assets/index-Dz9mYQ9v.js', false],
      // A page without a directory of its own (a frame filled from a string): nothing with an address is its own.
      ['about:srcdoc', 'https://play.example/kl/assets/index.js', false],
      ['about:srcdoc', 'about:srcdoc', false],
    ];
    for (const [url, file, own] of cases) {
      const served = servedPage({ url });
      served.stop(file, 'Uncaught Error: boom', thrown('Error', 'boom'));
      expect(served.notes().length, `${file} on ${url}`).toBe(own ? 1 : 0);
    }
  });

  it("stays silent for an error that is not the game's: a browser extension, a portal's script, a script made on the spot", () => {
    for (const file of [
      'chrome-extension://abcdefghijklmnop/content.js',
      'moz-extension://1b2c3d4e/inject.js',
      'safari-web-extension://1B2C3D4E/page.js',
      'webkit-masked-url://hidden/',
      'https://sdk.crazygames.com/crazygames-sdk-v3.js',
      'blob:https://play.example/1b2c3d4e-0000',
      `blob:${HOME}1b2c3d4e-0000`,
      'data:text/javascript,null.x',
    ]) {
      for (const error of [thrown('TypeError', "Cannot read properties of null (reading 'x')"), thrown('SyntaxError', "Unexpected token '.'")]) {
        const served = servedPage();
        served.stop(file, `Uncaught ${String(error.name)}: ${String(error.message)}`, error);
        expect(served.notes(), file).toEqual([]);
      }
    }
  });

  /**
   * Review finding R3-1 (results/review-fixcheck-round3.md): code without a file of its own (an
   * inline script, eval, a timer given a string, which an extension's main-world script or the
   * page's host adds) is reported with no address, or with the page's own, and it put up "could not
   * start" while the game loaded. The game has no such code: only its files count.
   */
  it('stays silent for code without a file of its own: no address, a missing one, the page itself, and the error browsers hide for another site', () => {
    const typeError = thrown('TypeError', "Cannot read properties of null (reading 'x')");
    for (const file of ['', undefined, null, 404, PAGE_URL, `${HOME}index.html`, `${HOME}index.html?e2e=1`]) {
      for (const [message, error] of [
        ["Uncaught TypeError: Cannot read properties of null (reading 'x')", typeError],
        ['Uncaught Error: an extension tripped', thrown('Error', 'an extension tripped')],
        ['Uncaught Error: boom', undefined],
        // A script with a syntax error added by an extension or the host: not the game's, so not "too old" either.
        ["Uncaught SyntaxError: Unexpected token ';'", thrown('SyntaxError', "Unexpected token ';'")],
        ["SyntaxError: Unexpected token ';'", undefined],
      ] as const) {
        const served = servedPage();
        served.stop(file, message, error);
        expect(served.notes(), `${String(file)}: ${message}`).toEqual([]);
      }
    }

    for (const message of ['Script error.', 'Script error', 'script error.']) {
      const hidden = servedPage();
      hidden.stop('', message);
      expect(hidden.notes(), message).toEqual([]);
    }
    // Nothing is left waiting either: a later failure of the game's own still has its say.
    const later = servedPage();
    later.stop('', 'Uncaught Error: an extension tripped', thrown('Error', 'an extension tripped'));
    later.stop(`${HOME}assets/index-B1x2y3z4.js`, 'Uncaught Error: boom in entry', thrown('Error', 'boom in entry'));
    expect(later.notes().map((note) => note.textContent)).toEqual([BOOT.failed]);
  });

  /**
   * R3-1, the other half: `document.querySelector('a:has-text(x)')` throws a DOMException named
   * SyntaxError, and its words contain "SyntaxError". It is a selector the browser refused, not a
   * script it could not read: never the too-old sentence.
   */
  describe('a DOMException named SyntaxError', () => {
    const SELECTOR = "Failed to execute 'querySelector' on 'Document': 'a:has-text(x)' is not a valid selector.";
    const refused = (): DOMException => new DOMException(SELECTOR, 'SyntaxError');

    it('from a file of the game: "could not start", not "too old"', () => {
      const served = servedPage();
      served.stop(`${HOME}assets/index-B1x2y3z4.js`, `Uncaught SyntaxError: ${SELECTOR}`, refused());
      expect(served.notes().map((note) => note.textContent)).toEqual([BOOT.failed]);
    });

    it('without a file, or from the page itself: nothing', () => {
      for (const file of ['', PAGE_URL]) {
        const served = servedPage();
        served.stop(file, `Uncaught SyntaxError: ${SELECTOR}`, refused());
        expect(served.notes(), file).toEqual([]);
      }
    });

    it('a real SyntaxError from a file of the game still says "too old"', () => {
      for (const error of [new SyntaxError("Unexpected token '.'"), thrown('SyntaxError', "Unexpected token '.'")]) {
        const served = servedPage();
        served.stop(`${HOME}assets/index-B1x2y3z4.js`, "Uncaught SyntaxError: Unexpected token '.'", error);
        expect(served.notes().map((note) => note.textContent)).toEqual([BOOT.tooOld]);
      }
    });

    it('a browser that hands over the words alone is taken at them, as before', () => {
      const served = servedPage();
      served.stop(`${HOME}assets/index-B1x2y3z4.js`, `Uncaught SyntaxError: ${SELECTOR}`);
      expect(served.notes().map((note) => note.textContent)).toEqual([BOOT.tooOld]);
    });

    it('a browser without a DOMException constructor does not stumble over the question', () => {
      for (const missing of [undefined, {}]) {
        const real = servedPage({ domException: missing });
        real.stop(`${HOME}assets/index-B1x2y3z4.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'"));
        expect(real.notes().map((note) => note.textContent)).toEqual([BOOT.tooOld]);
        const other = servedPage({ domException: missing });
        other.stop(`${HOME}assets/index-B1x2y3z4.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
        expect(other.notes().map((note) => note.textContent)).toEqual([BOOT.failed]);
      }
    });

    it('rejected: "could not start" when its trace names a file of the game, nothing otherwise, never "too old"', () => {
      const named = refused();
      Object.defineProperty(named, 'stack', { value: `SyntaxError: ${SELECTOR}\n    at ${HOME}assets/index-B1x2y3z4.js:1:7` });
      const fromGame = servedPage();
      fromGame.reject(named);
      expect(fromGame.notes().map((note) => note.textContent)).toEqual([BOOT.failed]);

      const bare = refused();
      Object.defineProperty(bare, 'stack', { value: '' });
      const page = refused();
      Object.defineProperty(page, 'stack', { value: `SyntaxError: ${SELECTOR}\n    at ${PAGE_URL.replace(/#.*$/, '')}:3:9` });
      for (const reason of [bare, page]) {
        const served = servedPage();
        served.reject(reason);
        expect(served.notes(), reason.stack).toEqual([]);
      }
    });
  });

  it('stays silent for an error event that says nothing', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index.js`, '');
    served.stop(`${HOME}assets/index.js`, undefined);
    served.stop(`${HOME}assets/index.js`, 404);
    served.stop(`${HOME}assets/index.js`, null, thrown('Error', 'boom'));
    expect(served.notes()).toEqual([]);
  });

  it('stays silent once the game has drawn something, and shows once however much goes wrong', () => {
    const drawn = servedPage();
    drawn.mount();
    drawn.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    drawn.stop(`${HOME}assets/index.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'"));
    expect(drawn.notes()).toEqual([]);

    const twice = servedPage();
    twice.stop(`${HOME}assets/index.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'"));
    twice.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    twice.fail(ownScript());
    expect(twice.notes()).toHaveLength(1);
    // The first sentence stays: the later ones are consequences.
    expect(twice.notes()[0]?.textContent).toBe(BOOT.tooOld);
  });

  it('leaves the sentence the game itself has put up alone', () => {
    const served = servedPage();
    const fromGame = served.body.appendChild(element('P', { id: 'kl-failed' }));
    fromGame.textContent = BOOT.failed;
    // src/main.ts shows its note and throws the error on: the window then hears of it.
    served.stop(`${HOME}assets/index.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'"));
    expect(served.notes()).toEqual([fromGame]);
    expect(fromGame.textContent).toBe(BOOT.failed);
    expect(served.watchers).toEqual([]);
  });

  it('waits for the page to be parsed, and keeps the right sentence for then', () => {
    const served = servedPage({ parsed: false });
    served.stop(`${HOME}assets/index.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'"));
    expect(served.notes()).toEqual([]);
    served.finishParsing();
    expect(served.notes()).toHaveLength(1);
    expect(served.notes()[0]?.textContent).toBe(BOOT.tooOld);
  });
});

describe('the note the page shows when an import of the game fails (quality-3)', () => {
  it('shows for a file of the game that could not be fetched: the address is in the words', () => {
    // Chromium, then Firefox.
    for (const message of [`Failed to fetch dynamically imported module: ${HOME}assets/sdk-posthog-C0ffee.js`, `error loading dynamically imported module: ${HOME}assets/sdk-posthog-C0ffee.js`]) {
      const served = servedPage();
      served.reject(thrown('TypeError', message));
      expect(served.notes(), message).toHaveLength(1);
      expect(served.notes()[0]?.textContent, message).toBe(BOOT.failed);
    }
  });

  it('shows for a file of the game that threw while it was imported: the address is in the trace', () => {
    const chromium = servedPage();
    chromium.reject({ name: 'Error', message: 'boom', stack: `Error: boom\n    at ${HOME}assets/index-B1x2y3z4.js:1:7` });
    expect(chromium.notes()[0]?.textContent).toBe(BOOT.failed);

    const firefox = servedPage();
    firefox.reject({ name: 'Error', message: 'boom', stack: `@${HOME}assets/index-B1x2y3z4.js:1:7\n`, fileName: `${HOME}assets/index-B1x2y3z4.js` });
    expect(firefox.notes()[0]?.textContent).toBe(BOOT.failed);

    const safari = servedPage();
    safari.reject({ name: 'Error', message: 'boom', stack: `module code@${HOME}assets/index-B1x2y3z4.js:1:16`, sourceURL: `${HOME}assets/index-B1x2y3z4.js` });
    expect(safari.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it('says the browser is too old when the imported file could not be read', () => {
    // Chromium gives no address at all for this one.
    const chromium = servedPage();
    chromium.reject(thrown('SyntaxError', 'Invalid left-hand side in assignment'));
    expect(chromium.notes()[0]?.textContent).toBe(BOOT.tooOld);

    const firefox = servedPage();
    firefox.reject({ name: 'SyntaxError', message: "expected expression, got '.'", stack: '', fileName: `${HOME}assets/index-B1x2y3z4.js` });
    expect(firefox.notes()[0]?.textContent).toBe(BOOT.tooOld);
  });

  it('takes the browser at its word when it names no address but speaks of a module', () => {
    const served = servedPage();
    served.reject({ name: 'TypeError', message: 'Importing a module script failed.', stack: '' });
    expect(served.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it("stays silent for a rejection that is not the game's", () => {
    const reasons: unknown[] = [
      // An extension and a portal's script: the first address named is theirs.
      { name: 'Error', message: 'no receiver', stack: 'Error: no receiver\n    at chrome-extension://abcdefghijklmnop/content.js:1:7' },
      { name: 'TypeError', message: 'Failed to fetch dynamically imported module: https://sdk.crazygames.com/chunk.js', stack: '' },
      { name: 'SyntaxError', message: "Unexpected token '.'", stack: '', fileName: 'moz-extension://1b2c3d4e/inject.js' },
      { name: 'Error', message: 'boom', stack: `Error: boom\n    at blob:${HOME}1b2c3d4e:1:6` },
      { name: 'Error', message: 'boom', stack: 'Error: boom\n    at https://play.example/games/other-game/assets/index.js:1:7' },
      // An inline script on the page (R3-1): Firefox and Safari name the page itself, with line and column.
      { name: 'Error', message: 'boom', stack: `@${HOME}index.html?e2e=1:3:9\n`, fileName: `${HOME}index.html?e2e=1` },
      { name: 'TypeError', message: 'boom', stack: `global code@${HOME}index.html:3:9`, sourceURL: `${HOME}index.html` },
      { name: 'Error', message: 'Importing a module script failed.', stack: `@${HOME}index.html:3:9` },
      // No address, and nothing that speaks of a script: a request that failed, an answer that was not JSON.
      { name: 'TypeError', message: 'Failed to fetch', stack: 'TypeError: Failed to fetch' },
      { name: 'SyntaxError', message: 'Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON', stack: '' },
      { name: 'SyntaxError', message: 'JSON.parse: unexpected character at line 1 column 1 of the JSON data', stack: '' },
      { name: 'NotAllowedError', message: 'play() failed because the user did not interact with the document first.' },
      { name: 'AbortError', message: 'The operation was aborted.' },
      // Not an error at all.
      'text',
      404,
      null,
      undefined,
      {},
      { message: 404 },
    ];
    for (const reason of reasons) {
      const served = servedPage();
      served.reject(reason);
      expect(served.notes(), JSON.stringify(reason)).toEqual([]);
    }
  });

  it('stays silent once the game has drawn something', () => {
    const served = servedPage();
    served.mount();
    served.reject(thrown('TypeError', `Failed to fetch dynamically imported module: ${HOME}assets/sdk-posthog-C0ffee.js`));
    served.reject(thrown('SyntaxError', "Unexpected token '.'"));
    expect(served.notes()).toEqual([]);
  });
});

describe('the note goes by itself when the game starts after all (quality-3)', () => {
  it('watches the element the game draws into, and only its own children', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    expect(served.watchers).toHaveLength(1);
    expect(served.watchers[0]?.connected).toBe(true);
    expect(served.watchers[0]?.watched).toEqual([{ target: served.app, options: { childList: true } }]);
  });

  it('takes the note away when the game draws, and stops watching', () => {
    for (const raise of [
      (served: ReturnType<typeof servedPage>) => served.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom')),
      (served: ReturnType<typeof servedPage>) => served.stop(`${HOME}assets/index.js`, "Uncaught SyntaxError: Unexpected token '.'", thrown('SyntaxError', "Unexpected token '.'")),
      (served: ReturnType<typeof servedPage>) => served.reject(thrown('TypeError', `Failed to fetch dynamically imported module: ${HOME}assets/sdk.js`)),
      (served: ReturnType<typeof servedPage>) => served.fail(element('LINK', { rel: 'modulepreload', href: './assets/phaser-BD9WVfHR.js' })),
      (served: ReturnType<typeof servedPage>) => served.fail(ownScript()),
      (served: ReturnType<typeof servedPage>) => served.runFallback(),
    ]) {
      const served = servedPage();
      raise(served);
      expect(served.notes()).toHaveLength(1);

      served.mount();
      expect(served.notes()).toEqual([]);
      expect(served.watchers.map((watcher) => watcher.connected)).toEqual([false]);
      // Nothing is left behind that could act on the running game.
      served.mount();
      expect(served.notes()).toEqual([]);
    }
  });

  it('keeps the note while the element is still empty', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    served.stir();
    served.stir();
    expect(served.notes()).toHaveLength(1);
    expect(served.watchers[0]?.connected).toBe(true);
  });

  it('keeps the note for a style sheet that could not be loaded: the game without it is no game', () => {
    const served = servedPage();
    served.fail(element('LINK', { rel: 'stylesheet', href: './assets/index-C5d6e7f8.css' }));
    expect(served.watchers).toEqual([]);
    served.mount();
    expect(served.notes()).toHaveLength(1);
    expect(served.notes()[0]?.textContent).toBe(BOOT.failed);
  });

  it('removes only the note it made: a later sentence of the game stays', () => {
    const served = servedPage();
    served.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    served.mount();
    const fromGame = served.body.appendChild(element('P', { id: 'kl-failed' }));
    served.mount();
    expect(served.notes()).toEqual([fromGame]);
  });

  it('does not stumble when the note is already gone, or when the browser cannot watch', () => {
    const gone = servedPage();
    gone.stop(`${HOME}assets/index.js`, 'Uncaught Error: boom', thrown('Error', 'boom'));
    const note = gone.notes()[0];
    if (note) gone.body.removeChild(note);
    expect(() => gone.mount()).not.toThrow();
    expect(gone.watchers[0]?.connected).toBe(false);

    const old = servedPage({ observer: false });
    old.stop(`${HOME}assets/index.js`, "SyntaxError: Unexpected token '?'");
    expect(old.notes()).toHaveLength(1);
    expect(old.notes()[0]?.textContent).toBe(BOOT.tooOld);
    expect(old.watchers).toEqual([]);
  });

  it('a start that goes well never has a note, and nothing watches it', () => {
    const served = servedPage();
    served.mount();
    served.window.klTakeVisibility?.();
    served.mount();
    expect(served.notes()).toEqual([]);
    expect(served.watchers).toEqual([]);
    expect(served.onDocument).toEqual([]);
  });
});

/**
 * Review finding fixcheck-last F1 (results/review-fixcheck-last.md): the game hears of visibility
 * only once its files have arrived and run, so a page opened in the background on a slow line
 * counted the wait before that as loading time. The page's own script notes the page's visibility
 * from its first moment until the game takes the record over (src/main.ts, unseenBefore).
 */
describe("the page's note of when it was hidden, before the game can listen (fixcheck-last F1)", () => {
  it('notes the state the page opened in at time 0, and every change after it with its time on the page clock', () => {
    const served = servedPage({ visibility: 'hidden' });
    served.show('visible', 7_000);
    served.show('hidden', 9_500);
    served.show('visible', 9_800);
    expect(served.window.klTakeVisibility?.()).toEqual([
      [0, 'hidden'],
      [7_000, 'visible'],
      [9_500, 'hidden'],
      [9_800, 'visible'],
    ]);
  });

  it('a page opened in front and never hidden has one note', () => {
    expect(servedPage().window.klTakeVisibility?.()).toEqual([[0, 'visible']]);
  });

  it('stops noting once the game has taken the record over: from then on the game listens itself', () => {
    const served = servedPage({ visibility: 'hidden' });
    served.show('visible', 2_000);
    const record = served.window.klTakeVisibility?.();
    expect(served.onDocument).toEqual([]);
    served.show('hidden', 5_000);
    expect(record).toEqual([
      [0, 'hidden'],
      [2_000, 'visible'],
    ]);
  });

  it('keeps noting while the game has not started, whatever else goes wrong', () => {
    const served = servedPage({ parsed: false, visibility: 'hidden' });
    served.fail(ownScript());
    served.finishParsing();
    served.show('visible', 3_000);
    expect(served.notes()).toHaveLength(1);
    expect(served.window.klTakeVisibility?.()).toEqual([
      [0, 'hidden'],
      [3_000, 'visible'],
    ]);
  });

  it('a browser without a page clock notes nothing and leaves nothing to take: the game counts from its own start', () => {
    for (const missing of [undefined, null, {}, { now: 5 }]) {
      const served = servedPage({ performance: missing });
      expect(served.window.klTakeVisibility).toBeUndefined();
      expect(served.onDocument).toEqual([]);
      // The note of a failed start is not affected.
      served.fail(ownScript());
      expect(served.notes()).toHaveLength(1);
    }
  });

  it('is the one thing the script leaves on the window, under the name the game asks for', () => {
    const served = servedPage();
    expect(Object.keys(served.window)).toEqual(['klTakeVisibility']);
    expect(readFileSync('src/main.ts', 'utf8')).toContain("typeof window.klTakeVisibility === 'function' ? window.klTakeVisibility() : null");
  });
});

describe('a browser that knows no modules (quality-3)', () => {
  it('runs the second script, which makes the first one say that the browser is too old', () => {
    const served = servedPage();
    served.runFallback();
    expect(served.notes()).toHaveLength(1);
    expect(served.notes()[0]?.textContent).toBe(BOOT.tooOld);
  });

  it('says it once, and not over a game that has drawn', () => {
    const twice = servedPage();
    twice.runFallback();
    twice.runFallback();
    expect(twice.notes()).toHaveLength(1);

    const drawn = servedPage();
    drawn.mount();
    drawn.runFallback();
    expect(drawn.notes()).toEqual([]);
  });

  it('a browser that knows modules never runs it: the attribute is what decides', () => {
    expect(page).toMatch(/<script nomodule>/);
    expect(page.match(/<script[^>]*>/g)).toEqual(['<script>', '<script nomodule>', '<script type="module" src="/src/main.ts">']);
  });
});
