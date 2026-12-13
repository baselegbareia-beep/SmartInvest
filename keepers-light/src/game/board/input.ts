import type { Dir } from '../../core/types';

/**
 * The board's input, read straight from the DOM: Pointer Events on the canvas and key presses on
 * the window. Phaser's own input is left alone (the island map uses it); the board wants every
 * sample of a fast swipe and exact control over which keys it takes, and gets both here.
 *
 * Nothing is prevented on pointer events: the canvas carries `touch-action: none`, which is what
 * stops a drag from scrolling or zooming the page, and Phaser's mouse input still needs the mouse
 * events that follow a pointer event.
 */

export interface BoardInputTarget {
  /** Positions are in canvas pixels (the canvas's own width and height, not CSS pixels). */
  pointerDown(x: number, y: number): void;
  pointerMove(x: number, y: number): void;
  pointerUp(): void;
  pointerCancel(): void;
  /** The canvas has moved or changed size on the page since the last position of this stroke. */
  canvasMoved(): void;
  /** Returns true when the board used the key; only then is the browser's default prevented. */
  key(dir: Dir, repeat: boolean): boolean;
}

const KEY_DIRS: ReadonlyMap<string, Dir> = new Map<string, Dir>([
  ['ArrowUp', 0],
  ['ArrowRight', 1],
  ['ArrowDown', 2],
  ['ArrowLeft', 3],
  ['w', 0],
  ['d', 1],
  ['s', 2],
  ['a', 3],
]);

/**
 * The direction an arrow key or W, A, S, D stands for, or null for any other key. `key` is what a
 * keydown event carries, which is not always a string: an event made by a script or an extension
 * may have no `key` at all, and that is simply not a key of the board.
 */
export function keyDir(key: unknown): Dir | null {
  if (typeof key !== 'string') return null;
  return KEY_DIRS.get(key.length === 1 ? key.toLowerCase() : key) ?? null;
}

/** What the board reads of the element a key press was aimed at. Every DOM element has these. */
export interface KeyOrigin {
  readonly tagName: string;
  readonly isContentEditable?: boolean;
  getAttribute(name: string): string | null;
  readonly parentElement: KeyOrigin | null;
}

/** Elements that take arrow keys or letters for themselves: text, time and range fields, lists. */
const KEY_TAGS: ReadonlySet<string> = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * ARIA widgets whose keyboard pattern moves something with the arrow keys. The ones that hold
 * items (a radio group, a tab list, a menu) are named by their container, which is found from the
 * focused item by walking up.
 */
const ARROW_ROLES: ReadonlySet<string> = new Set([
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'slider',
  'spinbutton',
  'scrollbar',
  'radiogroup',
  'tablist',
  'menu',
  'menubar',
  'tree',
  'grid',
  'treegrid',
]);

function isKeyOrigin(target: unknown): target is KeyOrigin {
  return typeof target === 'object' && target !== null && typeof (target as KeyOrigin).tagName === 'string' && typeof (target as KeyOrigin).getAttribute === 'function';
}

/**
 * True when a key press was aimed at something that uses arrow keys or letters itself, so the
 * board must leave it alone. A button is not such a thing (it answers Enter and Space only), nor
 * is a switch or a link: after a click on Undo or Tab + Enter on a tab the focus stays on that
 * button, and the arrows must still steer the line.
 */
export function keepsItsKeys(target: unknown): boolean {
  if (!isKeyOrigin(target)) return false;
  if (target.isContentEditable === true || KEY_TAGS.has(target.tagName.toUpperCase())) return true;
  for (let element: KeyOrigin | null = target; element !== null; element = element.parentElement) {
    const role = element.getAttribute('role');
    if (role !== null && ARROW_ROLES.has(role.trim().toLowerCase())) return true;
  }
  return false;
}

/** Starts listening. Returns a function that removes every listener again. */
export function attachBoardInput(canvas: HTMLCanvasElement, target: BoardInputTarget): () => void {
  /** The pointer that is drawing. A second finger is ignored until the first lifts. */
  let active: number | null = null;
  /** Where the canvas was on the page at the last position of the stroke: left, top, width, height. */
  let place = [0, 0, 0, 0];

  /**
   * A pointer position in canvas pixels. `during` is true for the positions of a stroke after its
   * press: if the canvas is not where it was for the previous one (the page was laid out again, or
   * scrolled), the target is told first, because the same finger now points somewhere else.
   */
  const toCanvas = (event: PointerEvent, during: boolean): { x: number; y: number } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const now = [rect.left, rect.top, rect.width, rect.height];
    if (during && now.some((value, i) => Math.abs(value - place[i]) > 0.5)) target.canvasMoved();
    place = now;
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const onDown = (event: PointerEvent): void => {
    if (active !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const point = toCanvas(event, false);
    if (!point) return;
    active = event.pointerId;
    try {
      // Keeps the stroke alive when the thumb slides off the canvas onto the page around it.
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a convenience; without it the stroke simply ends at the canvas edge.
    }
    target.pointerDown(point.x, point.y);
  };

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== active) return;
    // The browser may fold several samples of a fast swipe into one event: use them all.
    const samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : [];
    for (const sample of samples.length > 0 ? samples : [event]) {
      const point = toCanvas(sample, true);
      if (point) target.pointerMove(point.x, point.y);
    }
  };

  const onUp = (event: PointerEvent): void => {
    if (event.pointerId !== active) return;
    active = null;
    const point = toCanvas(event, true);
    if (point) target.pointerMove(point.x, point.y);
    target.pointerUp();
  };

  const onCancel = (event: PointerEvent): void => {
    if (event.pointerId !== active) return;
    active = null;
    target.pointerCancel();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || keepsItsKeys(event.target)) return;
    const dir = keyDir(event.key);
    if (dir !== null && target.key(dir, event.repeat)) event.preventDefault();
  };

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('lostpointercapture', onCancel);
  window.addEventListener('keydown', onKey);

  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    canvas.removeEventListener('lostpointercapture', onCancel);
    window.removeEventListener('keydown', onKey);
    if (active !== null) target.pointerCancel();
    active = null;
  };
}
