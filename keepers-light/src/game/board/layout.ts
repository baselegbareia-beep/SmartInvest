import { skyFrame } from './backdrop';
import type { SkyFrame } from './backdrop';

/**
 * Where the board sits in the stage, and which tile a point belongs to. Pure arithmetic with no
 * Phaser and no DOM, so it is unit-tested in plain Node.
 *
 * The board sits in the sea of the night (backdrop.ts): under a horizon and a lighthouse that are
 * fixed per stage size, low in the stage, close to the thumb, centred in the column.
 *
 * Units: the layout is in DEVICE pixels of the canvas (CSS pixels times `dpr`), because that is
 * what the scene draws in; the rule that picks the tile size (tileFor) works in CSS pixels, so a
 * board is the same size on every screen density. Cells are numbered row-major like the level:
 * cell = y * w + x.
 */

/** The part of a level the layout needs. `Level` and `Board` both fit. */
export interface GridShape {
  w: number;
  h: number;
  /** Row-major, 1 or more = land. */
  land: ArrayLike<number>;
}

export interface BoardLayout {
  /** Device pixels per CSS pixel. */
  dpr: number;
  /** Grid size in cells. */
  w: number;
  h: number;
  /** Tile pitch. Always an even whole number, so tile centres and line edges land on whole pixels. */
  tile: number;
  /** Canvas position of the top-left corner of cell 0. May lie outside the stage when the level has empty rows or columns. */
  x: number;
  y: number;
}

/** Small boards do not grow into giant tiles: the pitch is capped at this many CSS pixels. */
export const MAX_TILE_CSS = 96;
/** The board sits low, near the thumb: this share of the stage height stays free under it. */
export const BOTTOM_MARGIN = 0.04;
/** Free space kept at each side of the column: this share of its width, and never less than SIDE_MARGIN_MIN_CSS. */
export const SIDE_MARGIN = 0.035;
export const SIDE_MARGIN_MIN_CSS = 10;
/** Room kept under the land for its cliff and foam, as a share of a tile. */
export const CLIFF_ROOM = 0.42;
/** Sky kept between the horizon and the top of the board, as a share of the stage height. */
export const SKY_GAP = 0.04;
/** Where the tower stands over the column, the board's top keeps this far under the lamp (CSS px). */
export const LAMP_CLEAR_CSS = 14;
/**
 * Tiles give up sky to grow to these sizes (CSS px), and no further: 56 where the tower stands
 * over the column (a phone), 76 where it stands beside it (a wide stage, today's cap there).
 */
export const COMFORT_OVER_CSS = 56;
export const COMFORT_BESIDE_CSS = 76;
/**
 * How far past a border the pointer has to travel before the tile under it changes, as a share of
 * a tile. A finger resting on a border therefore cannot flicker between a step and an undo.
 */
export const HYSTERESIS = 0.1;
/** A point this far outside the grid (share of a tile) still counts for the nearest edge tile: thumbs overshoot. */
export const EDGE_SLACK = 0.45;

export interface LandBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The smallest box of cells that holds every land tile, or null for a level with no land. */
export function landBounds(grid: GridShape): LandBounds | null {
  let minX = grid.w;
  let minY = grid.h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < grid.h; y++) {
    for (let x = 0; x < grid.w; x++) {
      if (!grid.land[y * grid.w + x]) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { minX, minY, maxX, maxY };
}

function floorEven(value: number): number {
  return 2 * Math.floor(value / 2);
}

/**
 * The tile size, in CSS pixels, for a land box of `cols` x `rows` tiles under the sky of `frame`.
 * The whole sky is kept (the board's top under the horizon) unless tiles would then fall under
 * the comfort size; then sky is given up until they reach it, but never past the floor: where the
 * tower stands over the column the board stays under its lamp. A short stage (a phone held
 * sideways) keeps no sky: the night sits behind the board there. An even number; 0 or less when
 * nothing fits.
 */
export function tileFor(frame: SkyFrame, cols: number, rows: number): number {
  const skyMin = frame.mode === 'short' ? 0 : frame.horizon + Math.round(SKY_GAP * frame.height);
  const skyFloor = frame.mode === 'over' ? frame.lamp.y + LAMP_CLEAR_CSS : 0;
  const comfort = frame.mode === 'beside' ? COMFORT_BESIDE_CSS : COMFORT_OVER_CSS;
  return Math.max(fitTile(frame, cols, rows, skyMin), Math.min(fitTile(frame, cols, rows, skyFloor), comfort));
}

/**
 * The largest even tile (CSS px, at most MAX_TILE_CSS) at which a land box of `cols` x `rows`
 * fits the column between its side margins, and fits under `sky` pixels of sky with its cliff
 * room and the bottom margin under it.
 */
export function fitTile(frame: SkyFrame, cols: number, rows: number, sky: number): number {
  const columnWidth = frame.column.width;
  const side = Math.max(SIDE_MARGIN_MIN_CSS, SIDE_MARGIN * columnWidth);
  const bottom = BOTTOM_MARGIN * frame.height;
  return floorEven(Math.min(MAX_TILE_CSS, (columnWidth - 2 * side) / cols, (frame.height - sky - bottom) / (rows + CLIFF_ROOM)));
}

/**
 * Lays the island out in a stage of `stageW` x `stageH` device pixels: centred in the column,
 * its land's south edge CLIFF_ROOM of a tile above the bottom margin, tiles as tileFor() says.
 * The box that is fitted is the one around the LAND, so a level with empty rows or columns is not
 * pushed off centre by them.
 * Returns null when the stage has no room at all (a hidden tab reports a size of zero).
 */
export function computeLayout(stageW: number, stageH: number, dpr: number, grid: GridShape): BoardLayout | null {
  const bounds = landBounds(grid);
  if (!bounds || !(stageW > 0) || !(stageH > 0) || !(dpr > 0)) return null;
  const cols = bounds.maxX - bounds.minX + 1;
  const rows = bounds.maxY - bounds.minY + 1;

  const tileCss = tileFor(skyFrame({ width: stageW / dpr, height: stageH / dpr }), cols, rows);
  // Even in device pixels, so tile centres and line edges land on whole pixels.
  const tile = floorEven(tileCss * dpr);
  if (tile < 2) return null;

  const left = Math.round((stageW - cols * tile) / 2);
  const south = Math.round(stageH - BOTTOM_MARGIN * stageH - CLIFF_ROOM * tile);
  return { dpr, w: grid.w, h: grid.h, tile, x: left - bounds.minX * tile, y: south - rows * tile - bounds.minY * tile };
}

/** True when two layouts draw the same tiles at the same size, so one is the other moved. */
export function sameScale(a: BoardLayout, b: BoardLayout): boolean {
  return a.tile === b.tile && a.dpr === b.dpr && a.w === b.w && a.h === b.h;
}

export function cellCentreX(layout: BoardLayout, cell: number): number {
  return layout.x + (cell % layout.w) * layout.tile + layout.tile / 2;
}

export function cellCentreY(layout: BoardLayout, cell: number): number {
  return layout.y + Math.floor(cell / layout.w) * layout.tile + layout.tile / 2;
}

/**
 * The cell at a canvas point, or -1 when the point is off the grid. A point up to EDGE_SLACK of a
 * tile outside the grid counts for the nearest edge cell. The cell may be sea: the rules decide.
 */
export function cellAt(layout: BoardLayout, px: number, py: number): number {
  const fx = (px - layout.x) / layout.tile;
  const fy = (py - layout.y) / layout.tile;
  if (fx < -EDGE_SLACK || fy < -EDGE_SLACK || fx >= layout.w + EDGE_SLACK || fy >= layout.h + EDGE_SLACK) return -1;
  const x = Math.min(layout.w - 1, Math.max(0, Math.floor(fx)));
  const y = Math.min(layout.h - 1, Math.max(0, Math.floor(fy)));
  return y * layout.w + x;
}

/**
 * The cell the pointer counts as being on, given the cell it was on a moment ago (`sticky`, or -1
 * for none). The pointer stays on `sticky` until it has crossed that tile's border by HYSTERESIS
 * of a tile; after that it is simply on whatever cell is under it.
 */
export function pickCell(layout: BoardLayout, px: number, py: number, sticky: number): number {
  if (sticky >= 0 && sticky < layout.w * layout.h) {
    const margin = HYSTERESIS * layout.tile;
    const left = layout.x + (sticky % layout.w) * layout.tile;
    const top = layout.y + Math.floor(sticky / layout.w) * layout.tile;
    if (px >= left - margin && px < left + layout.tile + margin && py >= top - margin && py < top + layout.tile + margin) {
      return sticky;
    }
  }
  return cellAt(layout, px, py);
}

/**
 * The cells a straight swipe passes over on its way from `from` to `to`: every cell after `from`,
 * in order, ending with `to`. Empty when the two are the same cell or do not share a row or a
 * column; a diagonal is never guessed.
 */
export function swipeCells(w: number, from: number, to: number): number[] {
  if (from === to || from < 0 || to < 0) return [];
  const fx = from % w;
  const fy = (from - fx) / w;
  const tx = to % w;
  const ty = (to - tx) / w;
  const cells: number[] = [];
  if (fy === ty) {
    const step = tx > fx ? 1 : -1;
    for (let x = fx + step; x !== tx + step; x += step) cells.push(fy * w + x);
  } else if (fx === tx) {
    const step = ty > fy ? 1 : -1;
    for (let y = fy + step; y !== ty + step; y += step) cells.push(y * w + fx);
  }
  return cells;
}

/** Sizes of everything drawn on a tile, derived from the pitch. Whole device pixels throughout. */
export interface Metrics {
  tile: number;
  dpr: number;
  /** Sea showing between two neighbouring tile faces. */
  gap: number;
  /** Side of a tile face: tile - gap. */
  face: number;
  /** Corner radius of a tile face. */
  radius: number;
  /** Width of the line: about a third of a tile, even so that it centres on a whole pixel. */
  line: number;
  /** Width of the bright core drawn inside the line. */
  core: number;
  /** Stroke width of drawn marks (lantern outlines, rings). */
  stroke: number;
}

export function metricsFor(tile: number, dpr: number, highContrast: boolean): Metrics {
  // Narrow grooves (H3): the flagstones of one paved island, about 4 CSS px apart at full size.
  const gap = Math.max(2, 2 * Math.round(tile * 0.0225));
  const face = tile - gap;
  const line = Math.max(2, 2 * Math.round(tile / 6));
  const core = Math.max(2, 2 * Math.round(line * 0.19));
  const stroke = Math.max(1, Math.round(tile * (highContrast ? 0.062 : 0.045)));
  return { tile, dpr, gap, face, radius: Math.round(face * 0.12), line, core, stroke };
}
