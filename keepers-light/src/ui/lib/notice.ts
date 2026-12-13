import type { AppState, ToastVM } from '../../app/state';

/**
 * A notice that stays (this copy is out of date, a new version is ready) rests over the foot of
 * the column until it is answered. On the play tabs nothing lies under it; on the two scrolling
 * tabs the last control of the view does ("Erase progress" in More). So while one is shown, a
 * scrolling view ends with as much room as the notice covers: the control can then be scrolled
 * clear of it and tapped. A toast that leaves by itself gets no room: it is gone before the view
 * could be scrolled, and the end of the page would jump twice for nothing.
 */

/** The class a scrolling view carries while it makes room (see journal.css and more.css). */
export const UNDER_NOTICE = 'is-under-notice';

/** The custom property, set on the interface's root, that says how much room: a length in px. */
export const NOTICE_ROOM = '--notice-room';

export function noticeStays(toast: ToastVM | null): boolean {
  return toast !== null && toast.durationMs === 0;
}

/** The class list of a scrolling view's root: its own name, and the mark while a notice stays. */
export function scrollViewClass(name: string, toast: ToastVM | null): string {
  return noticeStays(toast) ? `${name} ${UNDER_NOTICE}` : name;
}

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * How much of the foot of `view` the notice covers, in whole px: from the notice's upper edge to
 * the view's lower edge (the strip left under the notice is too low to hold a control). 0 when
 * the notice does not lie over the view's foot: beside it (a phone on its side), or begun above
 * it (moved to the top while a sheet is open).
 */
export function coveredFoot(view: Box, notice: Box): number {
  const beside = notice.right <= view.left || notice.left >= view.right;
  const apart = notice.bottom <= view.top || notice.top >= view.bottom;
  if (beside || apart || notice.top <= view.top) return 0;
  return Math.ceil(view.bottom - notice.top);
}

/** The class of the toast row while an open sheet sends it to the top, clear of the sheet's buttons. */
export const TOAST_TOP = 'toasts--top';

/**
 * The class of the toast row while a lit board's result (its stars and line) stands in the
 * caption's place on a play tab. The toast usually rests over the caption, under which nothing
 * waits for the thumb; the result is the board's reward and stays in view, so the toast rests at
 * the top of the stage instead (see overlay.css). The board is drawn low in the stage, toward the
 * thumb: on a tall phone the top of the stage is open sea, and on a small one the toast lies over
 * the counters and the top edge of a board that is finished, as much as it would over its foot.
 */
export const TOAST_CLEAR = 'toasts--clear';

/** The custom property, set on the interface's root, that says where the stage begins below the root's top: a length in px. */
export const STAGE_TOP = '--stage-top';

/** Where the toast row rests: its class beside `toasts`, empty for its usual place. */
export function toastPlace(state: Pick<AppState, 'tab' | 'play'>, sheetUp: boolean): '' | typeof TOAST_TOP | typeof TOAST_CLEAR {
  if (sheetUp) return TOAST_TOP;
  const onPlayTab = state.tab === 'tonight' || state.tab === 'watch';
  return onPlayTab && state.play.result !== null ? TOAST_CLEAR : '';
}

/** How far below the top of `root` the top of `inner` is, in whole px (never less than 0). */
export function topWithin(root: Box, inner: Box): number {
  return Math.max(0, Math.round(inner.top - root.top));
}
