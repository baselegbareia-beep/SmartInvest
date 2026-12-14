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
 * caption's place on a play tab, or while Night Watch is still closed and its cover fills the
 * stage. The toast usually rests over the caption, under which nothing waits for the thumb; the
 * result is the board's reward and stays in view, and the cover's one button is the only way on
 * from that tab, so the toast rests at the top of the stage instead (see overlay.css). The board is
 * drawn low in the stage, toward the thumb: on a tall phone the top of the stage is open sea, and
 * on a small one the toast lies over the counters and the top edge of a board that is finished, as
 * much as it would over its foot. The cover's words are centred in the stage, its button under them.
 */
export const TOAST_CLEAR = 'toasts--clear';

/**
 * The class of the toast row on the Island tab. The panel under the map holds the steps from one
 * lit house to the next and, once a house is tapped, its card with its own buttons and close mark,
 * where the toast's usual place lies; so the toast rests at the top of the map instead, just under
 * the header (islandToastSpot). On a tall phone the top of the map is open sea; on a smaller
 * upright one the toast lies over the lighthouse and the highest houses (DESIGN.md section 9).
 */
export const TOAST_MAP = 'toasts--map';

/** The custom property, set on the interface's root, that says where the stage begins below the root's top: a length in px. */
export const STAGE_TOP = '--stage-top';

/** Where the toast row rests: its class beside `toasts`, empty for its usual place. */
export function toastPlace(
  state: Pick<AppState, 'tab' | 'play'>,
  sheetUp: boolean,
): '' | typeof TOAST_TOP | typeof TOAST_CLEAR | typeof TOAST_MAP {
  if (sheetUp) return TOAST_TOP;
  if (state.tab === 'island') return TOAST_MAP;
  // The cover is drawn on the Night Watch tab only (coverView).
  const covered = state.tab === 'watch' && state.play.locked !== null;
  const onPlayTab = state.tab === 'tonight' || state.tab === 'watch';
  return onPlayTab && (state.play.result !== null || covered) ? TOAST_CLEAR : '';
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
  /**
   * The row's distance from the right edge: under an open sheet's head, at the top beside its close
   * mark, or over the Island's map on a phone on its side.
   */
  right?: number;
  /** Space added at the start of the sheet's body, so that no control there lies under the toast. */
  room?: number;
  /**
   * Under an open sheet's head: how far the toast reaches into the sheet's body from its top edge,
   * with its gap. The body's scroll padding at its start, so that a control the keyboard reaches
   * is scrolled clear of the toast.
   */
  cover?: number;
  /** On a play tab, upright: the least distance from the row to the foot, so that it ends above the controls row. */
  lift?: number;
  /** On its side, and on the Island tab: the row's top edge, just under the header (or over the caption on a play tab). */
  columnTop?: number;
  /** On its side, where the column cannot hold the toast: its width across the stage (over the map on the Island tab). */
  width?: number;
}

export const TOAST_SPOT_PROPERTIES: Readonly<Record<keyof ToastSpot, string>> = {
  top: '--toast-top',
  left: '--toast-left',
  right: '--toast-right',
  room: '--sheet-room',
  cover: '--sheet-cover',
  lift: '--toast-lift',
  columnTop: '--toast-column-top',
  width: '--toast-width',
};

const SPOT_KEYS = ['top', 'left', 'right', 'room', 'cover', 'lift', 'columnTop', 'width'] as const satisfies readonly (keyof ToastSpot)[];

/** The spot with the row's own place taken away and what it gave the sheet's body kept: where the row rests unmoved. */
export function bodyPartOf(spot: ToastSpot): ToastSpot {
  const kept: ToastSpot = {};
  if (spot.room !== undefined) kept.room = spot.room;
  if (spot.cover !== undefined) kept.cover = spot.cover;
  return kept;
}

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

/**
 * How far a toast that ends at `toastBottom` reaches into a sheet's body whose top edge is at
 * `bodyTop`, with its gap: the body's scroll padding at its start (ToastSpot.cover). A browser
 * scrolls a control that takes the keyboard's focus into the part of the body below it.
 */
export function coverOfBody(toastBottom: number, bodyTop: number): number {
  return Math.max(0, Math.ceil(toastBottom + TOAST_GAP - bodyTop));
}

/** The scrolling of a sheet's body as drawn, in whole px: all of its content, and the part that shows. */
export interface BodyScroll {
  scrollHeight: number;
  clientHeight: number;
}

/**
 * How far the room given to a sheet's body has raised the sheet's head, in px: as far as the room
 * made the sheet taller. The sheet grows with its body up to its full height, so a body that
 * already overflowed takes the room into its overflow first. On a phone on its side the buttons
 * stand beside the body in the same row, `beside` px tall (0 where they stand under it), and the
 * row grows only once the body's content is taller than they are. `body` is drawn with `room`.
 */
export function raisedByRoom(room: number, body: BodyScroll, beside: number): number {
  if (room <= 0) return 0;
  const overflow = body.scrollHeight - body.clientHeight;
  return Math.max(0, Math.min(room - overflow, body.clientHeight - beside));
}

/** The height of the sheet's buttons where they stand beside its body (a phone on its side), else 0. */
export function besideBody(body: Box, foot: Box | null): number {
  return foot !== null && foot.left >= body.right ? foot.bottom - foot.top : 0;
}

/** A sheet as laid out while a toast is shown over it, in the px of the layer. */
export interface SheetParts {
  head: Box;
  close: Box;
  body: Box | null;
  /** Where each control of the body starts, as the body is drawn scrolled to its top. */
  controlTops: readonly number[];
}

/**
 * The sheet as it would be laid out without the room its body was given (`room`, which raised
 * the head by `raised`, see raisedByRoom): what the toast's place is decided from. Measuring it
 * this way leaves the room in place, so the browser never shortens the body meanwhile and never
 * pulls back a body the player scrolled to its end.
 */
export function withoutRoom(parts: SheetParts, room: number, raised: number): SheetParts {
  const lower = (box: Box): Box => ({ ...box, top: box.top + raised, bottom: box.bottom + raised });
  return {
    head: lower(parts.head),
    close: lower(parts.close),
    // The body's foot stays where it is: the sheet stands on the bottom of the screen.
    body: parts.body === null ? null : { ...parts.body, top: parts.body.top + raised },
    controlTops: parts.controlTops.map((top) => top - room + raised),
  };
}

/** The parts of a play tab the toast keeps clear of, as laid out, in the px of the layer. */
export interface PlayLayout {
  layer: Box;
  header: Box;
  stage: Box;
  /** The counters, where they are shown. */
  hud: Box | null;
  controls: Box;
  /** A lit board's result (its stars and line), where it stands in the caption's place. */
  result: Box | null;
}

/**
 * Where the toast rests on a play tab, given its height where it rests by default and, where it
 * has been tried, its height across the stage. A toast never lies over the controls row.
 *
 * Upright, it rests over the caption, above the controls row. The usual place counts on a tab bar
 * of one height, and large text makes the bar taller, so the row's measured top lifts the toast
 * when it would reach the row. (Over a lit board's result the stylesheet rests it at the top of
 * the stage instead, see TOAST_CLEAR.)
 *
 * On its side (the controls stand beside the stage), it rests in the right-hand column, clear of
 * the counters where the column has room: just under the header, as drawn, or else over the
 * caption just above the controls row, as it does upright (not over a result, which stays in
 * view). Where neither has room it lies over the counters, under the header: they are read at a
 * glance and are back when it leaves. It does not lie over the board for that, as the board is
 * where the thumb is at work; only when the column cannot hold it above the controls row does it
 * reach across the stage as well, where it is wide enough to be short.
 *
 * A lit board's result stays in view as the controls row does: the column holds the toast only
 * where it ends above the result as well. Otherwise it reaches across the stage at the same top,
 * over the top of the lit board, where nothing is drawn any more. Only where even that would
 * reach the result does it lie in the column over the counters after all, never over the controls.
 * Across the stage it folds differently, so that is decided once `acrossHeight` is known; until
 * then the place across the stage is the answer.
 */
export function playToastSpot(layout: PlayLayout, height: number, acrossHeight?: number): ToastSpot {
  const { layer, header, stage, hud, controls, result } = layout;
  if (controls.left < stage.right) return { lift: Math.ceil(layer.bottom - controls.top + TOAST_GAP) };
  const columnTop = Math.round(header.bottom + TOAST_GAP);
  const endsBefore = (edge: number): boolean => columnTop + height + TOAST_GAP <= edge;
  const clearOfResult = result === null || endsBefore(result.top);
  if ((hud === null || endsBefore(hud.top)) && clearOfResult) return { columnTop };
  const overCaption = Math.floor(controls.top - TOAST_GAP - height);
  if (result === null && hud !== null && overCaption >= hud.bottom) return { columnTop: overCaption };
  if (clearOfResult && endsBefore(controls.top)) return { columnTop };
  const across = { columnTop, width: Math.floor(layer.right - COLUMN_EDGE - (stage.left + COLUMN_EDGE)) };
  // The result's box carries its own padding above the stars, so touching it is not reaching them.
  if (result === null || acrossHeight === undefined || columnTop + acrossHeight <= result.top) return across;
  return endsBefore(controls.top) ? { columnTop } : across;
}

/** The parts of the Island tab the toast keeps clear of, as laid out, in the px of the layer. */
export interface IslandLayout {
  layer: Box;
  header: Box;
  /** The map. */
  stage: Box;
  /** The panel under the map, or beside it on a phone on its side, with the house card where one is open. */
  panel: Box;
}

/**
 * Where the toast rests on the Island tab, given its height where it rests by default: at the top
 * of the map, just under the header as drawn, clear of the panel with the steps from house to
 * house and of the house card with its buttons and close mark.
 *
 * Upright the panel stands under the map, whose top is open sea on a tall phone and the lighthouse
 * on a smaller one. On its side the map fills the middle and the header and the panel share the
 * right-hand column, as on the play tabs: the toast rests in that column just under the header
 * where it ends above the panel, and otherwise at the same top over the map alone (as wide as the
 * map, less the edge the column's toast keeps), where it is wide enough to be short.
 */
export function islandToastSpot(layout: IslandLayout, height: number): ToastSpot {
  const { layer, header, stage, panel } = layout;
  const columnTop = Math.round(header.bottom + TOAST_GAP);
  if (panel.left < stage.right || columnTop + height + TOAST_GAP <= panel.top) return { columnTop };
  return { columnTop, width: Math.floor(stage.right - stage.left - 2 * COLUMN_EDGE), right: Math.round(layer.right - stage.right + COLUMN_EDGE) };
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
