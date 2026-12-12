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

/** The direction an arrow key or W, A, S, D stands for, or null for any other key. */
export function keyDir(key: string): Dir | null {
  return KEY_DIRS.get(key.length === 1 ? key.toLowerCase() : key) ?? null;
}

/** True when a key press belongs to a control that types or acts on keys itself. */
function fromControl(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, button, [contenteditable=""], [contenteditable="true"]') !== null;
}

/** Starts listening. Returns a function that removes every listener again. */
export function attachBoardInput(canvas: HTMLCanvasElement, target: BoardInputTarget): () => void {
  /** The pointer that is drawing. A second finger is ignored until the first lifts. */
  let active: number | null = null;

  const toCanvas = (event: PointerEvent): { x: number; y: number } | null => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const onDown = (event: PointerEvent): void => {
    if (active !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    const point = toCanvas(event);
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
      const point = toCanvas(sample);
      if (point) target.pointerMove(point.x, point.y);
    }
  };

  const onUp = (event: PointerEvent): void => {
    if (event.pointerId !== active) return;
    active = null;
    const point = toCanvas(event);
    if (point) target.pointerMove(point.x, point.y);
    target.pointerUp();
  };

  const onCancel = (event: PointerEvent): void => {
    if (event.pointerId !== active) return;
    active = null;
    target.pointerCancel();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || fromControl(event.target)) return;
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
