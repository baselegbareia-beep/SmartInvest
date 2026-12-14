import { readdirSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  coarseMainPointer,
  focusOptions,
  isKeyboardUse,
  kindAfter,
  startingKind,
  trackInput,
} from '../../../src/ui/lib/inputKind';
import type { InputEventLike, InputSource } from '../../../src/ui/lib/inputKind';
import { bodyOf, codeOf, countOf, sourceOf } from '../game/source';

/**
 * FIX-FOCUS. A focus ring shows only while the player uses the keyboard (DESIGN.md section 9,
 * Focus). Measured on 82de865: a sheet closed by a tap gave the board a focus that Chromium showed
 * (the script's focus followed one that was shown), and the ring stayed through every tap on the
 * board; the done-for-today sheet that opens by itself after a line drawn with a finger showed one
 * on its button; on a phone, the prologue showed one before anything was touched. The tracker
 * (src/ui/lib/inputKind.ts) follows the last kind of input; these are its decisions.
 */

type Held = Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>;

/** A key press as the browser reports it, with what is held. */
const key = (value: unknown, held: Held = {}): InputEventLike & { shiftKey: boolean } => ({
  type: 'keydown',
  isTrusted: true,
  key: value,
  ctrlKey: held.ctrlKey ?? false,
  metaKey: held.metaKey ?? false,
  altKey: held.altKey ?? false,
  shiftKey: held.shiftKey ?? false,
});
const press: InputEventLike = { type: 'pointerdown', isTrusted: true };

describe('which keys count as using the keyboard', () => {
  it('a key that moves the focus, draws on the board or answers a sheet', () => {
    for (const name of ['Tab', 'Enter', ' ', 'Escape', 'ArrowUp', 'ArrowLeft', 'w', 'z', 'Backspace', 'Process', 'Unidentified']) {
      expect(isKeyboardUse(key(name)), name).toBe(true);
    }
  });

  it('Shift+Tab, and a capital: Shift held with a key is still typing', () => {
    expect(isKeyboardUse(key('Tab', { shiftKey: true }))).toBe(true);
    expect(isKeyboardUse(key('W', { shiftKey: true }))).toBe(true);
  });

  it('not a modifier on its own', () => {
    for (const name of ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'FnLock', 'NumLock', 'ScrollLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock']) {
      expect(isKeyboardUse(key(name)), name).toBe(false);
    }
  });

  it('not a key held with Control, Meta or Alt: a browser shortcut', () => {
    expect(isKeyboardUse(key('c', { ctrlKey: true }))).toBe(false);
    expect(isKeyboardUse(key('Tab', { metaKey: true }))).toBe(false);
    expect(isKeyboardUse(key('ArrowLeft', { altKey: true }))).toBe(false);
    expect(isKeyboardUse(key('Tab', { ctrlKey: true, shiftKey: true }))).toBe(false);
  });
});

describe('the kind of the last input', () => {
  it('starts as a press on a device whose main pointer is coarse, and undecided elsewhere', () => {
    expect(startingKind(true)).toBe('pointer');
    expect(startingKind(false)).toBeNull();
  });

  it('follows each press and each key that counts', () => {
    expect(kindAfter(null, press)).toBe('pointer');
    expect(kindAfter('keyboard', press)).toBe('pointer');
    expect(kindAfter(null, key('Tab'))).toBe('keyboard');
    expect(kindAfter('pointer', key('ArrowRight'))).toBe('keyboard');
  });

  it('is kept by a key that does not count, and by any other event', () => {
    expect(kindAfter('pointer', key('Shift'))).toBe('pointer');
    expect(kindAfter(null, key('Control'))).toBeNull();
    expect(kindAfter('pointer', key('c', { ctrlKey: true }))).toBe('pointer');
    expect(kindAfter('keyboard', { type: 'keyup', isTrusted: true, key: 'a' })).toBe('keyboard');
  });

  it('is kept by an event a script made: that is not the player', () => {
    expect(kindAfter('pointer', { ...key('Tab'), isTrusted: false })).toBe('pointer');
    expect(kindAfter('keyboard', { ...press, isTrusted: false })).toBe('keyboard');
    // A script's key event may carry no key at all, or a number (see keyboard.desktop.spec.ts).
    expect(kindAfter(null, { type: 'keydown', isTrusted: false })).toBeNull();
  });
});

describe('the options of a focus the interface moves', () => {
  it('ask for the ring after a key and for none after a press', () => {
    expect(focusOptions('keyboard', { preventScroll: true })).toEqual({ preventScroll: true, focusVisible: true });
    expect(focusOptions('pointer', { preventScroll: true })).toEqual({ preventScroll: true, focusVisible: false });
    expect(focusOptions('pointer')).toEqual({ focusVisible: false });
  });

  it('leave the choice to the browser before any input, and never change the options they were given', () => {
    const base = { preventScroll: true };
    const options = focusOptions(null, base);
    expect(options).toEqual({ preventScroll: true });
    expect('focusVisible' in options).toBe(false);
    expect(options).not.toBe(base);
    focusOptions('keyboard', base);
    expect(base).toEqual({ preventScroll: true });
  });
});

describe('the main pointer', () => {
  it('is asked of matchMedia, called on the page it belongs to', () => {
    const asked: string[] = [];
    const host = {
      matchMedia(this: unknown, query: string): { matches: boolean } {
        if (this !== host) throw new TypeError('Illegal invocation');
        asked.push(query);
        return { matches: true };
      },
    };
    expect(coarseMainPointer(host)).toBe(true);
    expect(asked).toEqual(['(pointer: coarse)']);
    expect(coarseMainPointer({ matchMedia: () => ({ matches: false }) })).toBe(false);
  });

  it('is not coarse where matchMedia throws, is missing, or cannot be looked at', () => {
    expect(
      coarseMainPointer({
        matchMedia: () => {
          throw new Error('no matchMedia here');
        },
      }),
    ).toBe(false);
    expect(coarseMainPointer({})).toBe(false);
    expect(coarseMainPointer(undefined)).toBe(false);
    const guarded = {
      get matchMedia(): (query: string) => { matches: boolean } {
        throw new Error('SecurityError');
      },
    };
    expect(coarseMainPointer(guarded)).toBe(false);
  });
});

/** A window that records its listeners and lets a test send them events. */
function fakeWindow(): InputSource & { listening: string[]; send(event: InputEventLike): void } {
  const listeners = new Map<string, (event: InputEventLike) => void>();
  const listening: string[] = [];
  return {
    listening,
    addEventListener(type, listener, options) {
      listening.push(`${type} capture=${options.capture} passive=${options.passive}`);
      listeners.set(type, listener);
    },
    removeEventListener(type, listener, options) {
      if (listeners.get(type) === listener && options.capture === true) {
        listeners.delete(type);
        listening.splice(listening.findIndex((line) => line.startsWith(`${type} `)), 1);
      }
    },
    send(event) {
      listeners.get(event.type)?.(event);
    },
  };
}

describe('the tracker', () => {
  it('listens for presses and keys on the window, in the capture phase, and never cancels them', () => {
    const view = fakeWindow();
    trackInput(view, { dataset: {} }, false);
    expect(view.listening).toEqual(['pointerdown capture=true passive=true', 'keydown capture=true passive=true']);
  });

  it('marks the root with the kind of the last input, from a press on a coarse pointer, and from nothing elsewhere', () => {
    const view = fakeWindow();
    const root = { dataset: {} as DOMStringMap };
    trackInput(view, root, true);
    expect(root.dataset.input).toBe('pointer');

    const desk = fakeWindow();
    const deskRoot = { dataset: {} as DOMStringMap };
    const tracker = trackInput(desk, deskRoot, false);
    expect('input' in deskRoot.dataset).toBe(false);
    expect(tracker.kind()).toBeNull();
    desk.send(key('Shift'));
    expect('input' in deskRoot.dataset).toBe(false);
    desk.send(key('Tab'));
    expect(deskRoot.dataset.input).toBe('keyboard');
    desk.send(press);
    expect(deskRoot.dataset.input).toBe('pointer');
    desk.send(key('c', { ctrlKey: true }));
    expect(deskRoot.dataset.input).toBe('pointer');
    desk.send(key('ArrowRight'));
    expect(deskRoot.dataset.input).toBe('keyboard');
    expect(tracker.kind()).toBe('keyboard');
  });

  it('moves the focus with focusVisible as the last input asks', () => {
    const view = fakeWindow();
    const tracker = trackInput(view, { dataset: {} }, false);
    const asked: FocusOptions[] = [];
    const target = { focus: (options?: FocusOptions): void => void asked.push(options ?? {}) };
    tracker.moveFocus(target, { preventScroll: true });
    view.send(press);
    tracker.moveFocus(target, { preventScroll: true });
    view.send(key('Enter'));
    tracker.moveFocus(target);
    expect(asked).toEqual([{ preventScroll: true }, { preventScroll: true, focusVisible: false }, { focusVisible: true }]);
  });

  it('stops listening, and takes its mark off the root, when the interface is taken down', () => {
    const view = fakeWindow();
    const root = { dataset: {} as DOMStringMap };
    const tracker = trackInput(view, root, true);
    view.send(key('Tab'));
    tracker.destroy();
    expect(view.listening).toEqual([]);
    expect('input' in root.dataset).toBe(false);
    view.send(press);
    expect('input' in root.dataset).toBe(false);
  });
});

/** The text without its comments, each line where it was (codeOf joins the lines of a block comment). */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, '')).replace(/\/\/.*$/gm, '');
}

/** Every TypeScript file under `dir`, as a path from the project root. */
function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(path).isDirectory()) return sourcesUnder(path);
    return name.endsWith('.ts') ? [path] : [];
  });
}

/**
 * Where the tracker is wired in. Each focus the interface moves is a statement in a function that
 * needs a browser, so the text is read (see ../game/source.ts for why, and what to do when one of
 * these fails after an honest rewrite).
 */
describe('wired in', () => {
  const TRACKER = 'src/ui/lib/inputKind.ts';

  it('every .focus( call in src/ui is the tracker\'s own, which passes focusVisible from the last input', () => {
    const calls = sourcesUnder('src/ui').flatMap((path) =>
      withoutComments(sourceOf(path))
        .split('\n')
        .flatMap((line, index) => (/\.focus\(/.test(line) ? [`${path}:${index + 1}: ${line.trim()}`] : [])),
    );
    // A new focus is moved with the tracker (input.moveFocus(target, options) in index.ts), never by hand.
    expect(calls.filter((call) => !call.startsWith(`${TRACKER}:`)), 'focus moved without the tracker').toEqual([]);
    expect(calls.length).toBe(1);
    const method = bodyOf(codeOf(sourceOf(TRACKER)), /\n    moveFocus\(target, options = \{\}\) \{/);
    expect(method.trim()).toBe('target.focus(focusOptions(kind, options));');
  });

  it('is installed once, with the interface, before anything is drawn, and taken down with it', () => {
    const index = codeOf(sourceOf('src/ui/index.ts'));
    const create = bodyOf(index, /\nexport const createUi: CreateUi = \(root, store, dispatch\) => \{/);
    expect(countOf(index, /trackInput\(/g)).toBe(1);
    const installed = create.indexOf('const input = trackInput(window, shell.el, coarseMainPointer(window));');
    expect(installed).toBeGreaterThan(create.indexOf('const shell = buildShell(root);'));
    expect(installed).toBeLessThan(create.indexOf('renderNow();'));
    const destroy = bodyOf(create, /\n    destroy\(\) \{/);
    expect(countOf(destroy, /^\s*input\.destroy\(\);$/gm)).toBe(1);
  });

  it('Tab kept inside a sheet moves the focus with the tracker', () => {
    const index = codeOf(sourceOf('src/ui/index.ts'));
    expect(index).toContain('trapTab(dialog, event, input.moveFocus)');
    const trap = bodyOf(codeOf(sourceOf('src/ui/lib/dom.ts')), /\nexport function trapTab\(container: HTMLElement, event: KeyboardEvent, focus: MoveFocus\): boolean \{/);
    expect(countOf(trap, /\bfocus\((container|last|first)\b/g)).toBe(3);
  });
});
