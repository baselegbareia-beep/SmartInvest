import type { Hint } from '../../core/types';

/**
 * How long a hint stays on the board (see GameView.showHint in ../contract.ts).
 *
 * A way on (`forward`) is a glance: it goes after a few seconds, or as soon as the line changes.
 * A step-back mark (the ring on the tile to go back to, the dimmed tail) is needed until the
 * player has acted on it, however long they look at it and however they step back: tile by tile
 * with Undo, by a drag, or with one tap on the marked tile. So no clock ends it. It goes when the
 * head is back on the marked tile, or when the player draws on instead. A board that is restarted
 * is back on the keeper's tile, which is never past the mark.
 */

/** A way on stays this long when the line does not change, in milliseconds. */
export const HINT_FORWARD_MS = 4000;

/** How long the hint stays while the line does not change, in milliseconds. Null: no clock ends it. */
export function hintLifetime(hint: Hint): number | null {
  return hint.kind === 'forward' ? HINT_FORWARD_MS : null;
}

/**
 * True when the hint on show is still needed after the line has changed. `grew`: a tile was
 * added (otherwise tiles came off); `length` is how many tiles the line has now.
 */
export function hintStays(hint: Hint, grew: boolean, length: number): boolean {
  return hint.kind === 'step_back' && !grew && length > hint.keepLength;
}
