/**
 * The kind of input the player used last, so that a focus ring shows only while they use the
 * keyboard (DESIGN.md section 9, Focus). A browser judges that by itself for the focus a tap or a
 * key gives, but not for a focus the game moves by script: Chromium shows such a focus when the
 * one before it was shown, or when nothing has been pressed yet, so after a tap a ring followed
 * the player from a sheet to the board and stayed there through every tap on it. And it does not
 * show the ring again when a key is pressed on a focus a tap left without one.
 *
 * The tracker writes the kind on the interface's root as `data-input` ("pointer" or "keyboard";
 * absent before any input, where the browser decides), which the style sheets read to hide every
 * ring after a press and to show it after a key; and every focus the interface moves goes through
 * `moveFocus`, which tells the browser the same with `focusVisible`.
 */

export type InputKind = 'pointer' | 'keyboard';

/**
 * Keys that only change what another key does: the modifier keys of the UI Events specification.
 * Pressed on its own, none of them is keyboard use: Shift held for a capital, Control or Meta on
 * the way to a shortcut, Caps Lock turned on.
 */
const MODIFIERS: ReadonlySet<string> = new Set([
  'Alt',
  'AltGraph',
  'CapsLock',
  'Control',
  'Fn',
  'FnLock',
  'Hyper',
  'Meta',
  'NumLock',
  'ScrollLock',
  'Shift',
  'Super',
  'Symbol',
  'SymbolLock',
]);

/** What the tracker reads of an event. A real key event has all of it; a script's may lack any part. */
export interface InputEventLike {
  readonly type: string;
  /** False for an event made by a script: it is not the player. */
  readonly isTrusted: boolean;
  /** A string in a real key event; a script's event may carry anything, or nothing. */
  readonly key?: unknown;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
}

/**
 * Does this key press mean the player is using the keyboard? Not when the key is a modifier on its
 * own, and not when Control, Meta or Alt is held with it (a browser's shortcut, such as a copy or
 * a change of browser tab).
 */
export function isKeyboardUse(press: Pick<InputEventLike, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): boolean {
  if (press.ctrlKey === true || press.metaKey === true || press.altKey === true) return false;
  return !(typeof press.key === 'string' && MODIFIERS.has(press.key));
}

/**
 * The kind before any input. On a device whose main pointer is coarse (a phone, a tablet) the game
 * counts as touched, so a sheet that takes the focus on a first visit shows no ring. Elsewhere it
 * is null: the browser decides, and a keyboard player sees where the focus is on the first sheet.
 */
export function startingKind(coarsePointer: boolean): InputKind | null {
  return coarsePointer ? 'pointer' : null;
}

/** The kind after one event: a press makes it "pointer", a key that is keyboard use "keyboard". */
export function kindAfter(previous: InputKind | null, event: InputEventLike): InputKind | null {
  if (!event.isTrusted) return previous;
  if (event.type === 'pointerdown') return 'pointer';
  if (event.type === 'keydown' && isKeyboardUse(event)) return 'keyboard';
  return previous;
}

/**
 * The options of a focus the interface moves: `base` with `focusVisible` true after a key and
 * false after a press. Before any input it is left out, and the browser decides.
 */
export function focusOptions(kind: InputKind | null, base: FocusOptions = {}): FocusOptions {
  return kind === null ? { ...base } : { ...base, focusVisible: kind === 'keyboard' };
}

/** The page, as far as asking for its main pointer goes. */
interface MediaHost {
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * Is the main pointer coarse (a finger)? A page without `matchMedia`, or one whose `matchMedia`
 * throws, answers no, and the browser keeps deciding until the first input. Called as a method of
 * `host`, as the browser requires.
 */
export function coarseMainPointer(host: MediaHost | undefined): boolean {
  try {
    return typeof host?.matchMedia === 'function' && host.matchMedia('(pointer: coarse)').matches === true;
  } catch {
    return false;
  }
}

/** Where the tracker listens: the window. */
export interface InputSource {
  addEventListener(type: 'pointerdown' | 'keydown', listener: (event: InputEventLike) => void, options: AddEventListenerOptions): void;
  removeEventListener(type: 'pointerdown' | 'keydown', listener: (event: InputEventLike) => void, options: EventListenerOptions): void;
}

/** Something that can take the focus. */
export interface Focusable {
  focus(options?: FocusOptions): void;
}

export interface InputTracker {
  /** The kind of the last input; null before any, on a device whose main pointer is not coarse. */
  kind(): InputKind | null;
  /** Moves the focus to `target` with `options`, shown as the last input asks (focusOptions). */
  moveFocus(target: Focusable, options?: FocusOptions): void;
  /** Stops listening and takes the mark off the root. */
  destroy(): void;
}

const LISTENED = ['pointerdown', 'keydown'] as const;

/**
 * Follows the player's input from `source` and marks `root` with its kind. It listens in the
 * capture phase, where it hears every press and key before anything on the page (the canvas, a
 * sheet) can stop it, and only reads: it never cancels an event.
 */
export function trackInput(source: InputSource, root: { dataset: DOMStringMap }, coarsePointer: boolean): InputTracker {
  let kind = startingKind(coarsePointer);
  const mark = (): void => {
    if (kind === null) delete root.dataset.input;
    else root.dataset.input = kind;
  };
  const listener = (event: InputEventLike): void => {
    const next = kindAfter(kind, event);
    if (next === kind) return;
    kind = next;
    mark();
  };
  mark();
  for (const type of LISTENED) source.addEventListener(type, listener, { capture: true, passive: true });
  return {
    kind: () => kind,
    moveFocus(target, options = {}) {
      target.focus(focusOptions(kind, options));
    },
    destroy() {
      for (const type of LISTENED) source.removeEventListener(type, listener, { capture: true });
      kind = null;
      mark();
    },
  };
}
