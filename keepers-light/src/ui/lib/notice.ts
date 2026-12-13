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

/**
 * Where the toast row rests beyond its class, as lengths in px. Each is set on the interface's root
 * as the custom property `TOAST_SPOT_PROPERTIES` names, only while it is needed (see overlay.css):
 * the header, an open sheet and the toast itself wrap differently with the width and the text
 * size, so the place is measured as drawn after every draw that shows a toast (src/ui/index.ts).
 */
export interface ToastSpot {
  /** Under an open sheet's head: the row's top edge. */
  top?: number;
  /** Under an open sheet's head: the row's left edge. */
  left?: number;
  /** Under an open sheet's head, or at the top beside its close mark: the row's distance from the right edge. */
  right?: number;
  /** Space added at the start of the sheet's body, so that no control there lies under the toast. */
  room?: number;
  /** On a play tab, upright: the least distance from the row to the foot, so that it ends above the controls row. */
  lift?: number;
  /** On a play tab, on its side: the row's top edge, just under the header or over the caption. */
  columnTop?: number;
  /** On a play tab, on its side, where the column cannot hold the toast above the controls row: its width across the stage. */
  width?: number;
}

export const TOAST_SPOT_PROPERTIES: Readonly<Record<keyof ToastSpot, string>> = {
  top: '--toast-top',
  left: '--toast-left',
  right: '--toast-right',
  room: '--sheet-room',
  lift: '--toast-lift',
  columnTop: '--toast-column-top',
  width: '--toast-width',
};

const SPOT_KEYS = ['top', 'left', 'right', 'room', 'lift', 'columnTop', 'width'] as const satisfies readonly (keyof ToastSpot)[];

/** Every custom property of the toast's place, with its value for `spot` (null where it is not set). */
export function toastSpotStyle(spot: ToastSpot): Array<readonly [property: string, value: string | null]> {
  return SPOT_KEYS.map((key) => {
    const value = spot[key];
    return [TOAST_SPOT_PROPERTIES[key], value === undefined ? null : `${value}px`] as const;
  });
}

/** The room the toast keeps from what it leaves clear: a sheet's head, the controls row, the header. */
export const TOAST_GAP = 6;

/** How far the toast row keeps from the sides of what it lies over, as it does from the screen's edges (overlay.css). */
const TOAST_INSET = 12;

/** How far the toast row keeps from the right edge on a phone on its side (overlay.css). */
const COLUMN_EDGE = 8;

/**
 * Where the toast rests while a sheet is open (DESIGN.md section 9, Toasts). It is at the top of the
 * screen, clear of the sheet's buttons. When the sheet's head reaches into that place (a tall sheet
 * on a small screen, or large text) it rests just under the head instead, over the start of the
 * scrolling body and no wider than the body: never over the close mark or the actions. A sheet
 * with no body, or one too short to hold the toast, keeps it at the top but short of the close mark.
 *
 * Every box is in the px of the layer the toast is drawn in, as laid out (an opening sheet's rise
 * does not count); `place` is the toast row where it rests at the top, `width` the layer's width.
 */
export function sheetToastSpot(width: number, place: Box, head: Box, close: Box, body: Box | null): ToastSpot {
  if (place.bottom + TOAST_GAP <= head.top) return {};
  const top = sheetToastTop(head);
  if (body !== null && fitsUnderHead(top, place.bottom - place.top, body)) {
    return { top, left: Math.round(body.left + TOAST_INSET), right: Math.round(width - body.right + TOAST_INSET) };
  }
  return besideClose(width, close);
}

/** The top of a toast that rests just under a sheet's head. */
export function sheetToastTop(head: Box): number {
  return Math.round(head.bottom + TOAST_GAP);
}

/** Whether a toast `height` px tall, its top at `top`, ends inside `body` with room to spare. */
export function fitsUnderHead(top: number, height: number, body: Box): boolean {
  return top + height + TOAST_GAP <= body.bottom;
}

/** At the top of the screen, its right edge short of the sheet's close mark. */
export function besideClose(width: number, close: Box): ToastSpot {
  return { right: Math.round(width - close.left + TOAST_GAP) };
}

/**
 * The space to add at the start of a sheet's body so that none of its controls starts under a
 * toast that ends at `toastBottom`. A control under the toast cannot be scrolled clear of it: the
 * body scrolls its content upward, toward the head, and the toast rests at the body's start.
 * `controlTops` are where the controls start with the body scrolled to its top and no space added.
 */
export function roomUnderToast(toastBottom: number, controlTops: readonly number[]): number {
  if (controlTops.length === 0) return 0;
  return Math.max(0, Math.ceil(toastBottom + TOAST_GAP - Math.min(...controlTops)));
}

/** The parts of a play tab the toast keeps clear of, as laid out, in the px of the layer. */
export interface PlayLayout {
  layer: Box;
  header: Box;
  stage: Box;
  /** The counters, where they are shown. */
  hud: Box | null;
  controls: Box;
}

/**
 * Where the toast rests on a play tab, given its height where it rests by default and whether a
 * lit board's result stands in the caption's place. A toast never lies over the controls row.
 *
 * Upright, it rests over the caption, above the controls row. The usual place counts on a tab bar
 * of one height, and large text makes the bar taller, so the row's measured top lifts the toast
 * when it would reach the row.
 *
 * On its side (the controls stand beside the stage), it rests in the right-hand column, clear of
 * the counters where the column has room: just under the header, as drawn, or else over the
 * caption just above the controls row, as it does upright (not over a result, which stays in
 * view). Where neither has room it lies over the counters, under the header: they are read at a
 * glance and are back when it leaves. It does not lie over the board for that, as the board is
 * where the thumb is at work; only when the column cannot hold it above the controls row does it
 * reach across the stage as well, where it is wide enough to be short.
 */
export function playToastSpot(layout: PlayLayout, height: number, resultShown: boolean): ToastSpot {
  const { layer, header, stage, hud, controls } = layout;
  if (controls.left < stage.right) return { lift: Math.ceil(layer.bottom - controls.top + TOAST_GAP) };
  const columnTop = Math.round(header.bottom + TOAST_GAP);
  const endsBefore = (edge: number): boolean => columnTop + height + TOAST_GAP <= edge;
  if (hud === null || endsBefore(hud.top)) return { columnTop };
  const overCaption = Math.floor(controls.top - TOAST_GAP - height);
  if (!resultShown && overCaption >= hud.bottom) return { columnTop: overCaption };
  if (endsBefore(controls.top)) return { columnTop };
  return { columnTop, width: Math.floor(layer.right - COLUMN_EDGE - (stage.left + COLUMN_EDGE)) };
}

/** What is read of an element to find its box as laid out: the offsets, which no transform moves. */
export interface LaidOut {
  readonly offsetLeft: number;
  readonly offsetTop: number;
  readonly offsetWidth: number;
  readonly offsetHeight: number;
  readonly clientLeft: number;
  readonly clientTop: number;
}

/**
 * The box of `element` as laid out, in the px of `root`'s padding box (where an absolutely placed
 * child of `root` is placed). `parentOf` gives an element's offset parent. Null when `root` is not
 * on the way up (the element is not drawn, or is placed by another root).
 */
export function laidOutBox<T extends LaidOut>(element: T, root: T, parentOf: (node: T) => T | null): Box | null {
  let left = element.offsetLeft;
  let top = element.offsetTop;
  let node = parentOf(element);
  while (node !== root) {
    if (node === null) return null;
    // An offset counts from the parent's padding edge, inside its border.
    left += node.offsetLeft + node.clientLeft;
    top += node.offsetTop + node.clientTop;
    node = parentOf(node);
  }
  return { left, right: left + element.offsetWidth, top, bottom: top + element.offsetHeight };
}
