import type { ToastVM } from '../../app/state';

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
