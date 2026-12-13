import type { Sheet } from '../../app/state';

/**
 * What a change of the sheet on top means, kept apart from the DOM so it can be tested. The app
 * shows one sheet at a time and keeps the others beneath it; the interface is told the top one
 * only, and works out from two of them in a row what happened.
 */

/** Two sheet objects with the same key are the same sheet, still open. */
export function sheetKey(sheet: Sheet | null): string | null {
  if (sheet === null) return null;
  if (sheet.kind === 'daily_done') return `daily_done:${sheet.page?.n ?? 'none'}`;
  if (sheet.kind === 'discovery') return `discovery:${sheet.discovery.id}`;
  return sheet.kind;
}

/** The share sheet is opened from other sheets and lies over them; the one beneath comes back when it closes. */
const LIES_OVER = 'share';

/**
 * `stay`: the same sheet as before. `open`: no sheet was open. `close`: none is open now.
 * `next`: another sheet took the place of the one that was open, which is over and done with.
 * `cover`: the share sheet opened over the one that was open, which is still open beneath it.
 * `uncover`: the share sheet closed and the sheet beneath it is on top again, as it was left.
 */
export type SheetStep = 'stay' | 'open' | 'close' | 'next' | 'cover' | 'uncover';

/**
 * `from` and `to` are sheet keys (null: no sheet). `beneath` is the key of the sheet that was
 * covered by the share sheet now open, or null when the share sheet was opened from the page.
 */
export function sheetStep(from: string | null, to: string | null, beneath: string | null): SheetStep {
  if (from === to) return 'stay';
  if (to === null) return 'close';
  if (from === null) return 'open';
  if (from === LIES_OVER && to === beneath) return 'uncover';
  if (to === LIES_OVER) return 'cover';
  return 'next';
}

/**
 * The share sheet has just been given its note (copying was refused). The note is the answer to
 * the player's tap and the last thing in the sheet: on a small screen it must be brought into view.
 */
export function gainedItsNote(before: Sheet | null, after: Sheet | null): boolean {
  return before?.kind === 'share' && after?.kind === 'share' && before.note === null && after.note !== null;
}

/**
 * The button that had the focus is gone from a sheet that is still open: the share sheet lost
 * its Share button (the device's share sheet failed), and Copy stands in its place. The focus
 * must be put on the button that took over, or the keyboard is left on nothing.
 */
export function lostItsFocus(before: Sheet | null, after: Sheet | null): boolean {
  return before?.kind === 'share' && after?.kind === 'share' && before.shareLabel !== null && after.shareLabel === null;
}
