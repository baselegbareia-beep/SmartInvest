/**
 * Tiles the line has cut off (Line.stranded in the rules): what changed since the last look, and
 * how such a tile shivers. Pure arithmetic with no Phaser and no DOM, so it is unit-tested in Node.
 *
 * The shiver is feedback after a move, never advice before one: a tile gets it only once the line
 * has actually walled it off, and loses it the moment that is undone.
 */

export interface StrandedChange {
  /** Tiles that are cut off now and were not before, in the order they were given. */
  started: number[];
  /** Tiles that were cut off before and are not any more, in the order they were given. */
  stopped: number[];
}

/** Compares the cut-off tiles before a change to the line with those after it. */
export function diffStranded(before: readonly number[], after: readonly number[]): StrandedChange {
  const was = new Set(before);
  const is = new Set(after);
  return { started: after.filter((cell) => !was.has(cell)), stopped: before.filter((cell) => !is.has(cell)) };
}

/** One shiver and the rest that follows it, in milliseconds: a cut-off tile stirs about once a second. */
export const SHIVER_PERIOD_MS = 1100;
/** The part of each period in which the tile moves. */
export const SHIVER_MOVE_MS = 520;
/** Sways (there and back) in one shiver. */
const SHIVER_SWAYS = 2;
/** Tiles begin within this long of one another, so a cut-off patch ripples instead of jumping as one block. */
export const SHIVER_SPREAD_MS = 240;
/** A cut-off tile dims over this long. */
export const STRANDED_DIM_MS = 180;

/**
 * How long after the others the tile in column `x`, row `y` begins each shiver, 0 up to (not
 * including) SHIVER_SPREAD_MS. Always the same for the same tile, and different for neighbours.
 */
export function shiverDelay(x: number, y: number): number {
  return (((x * 5 + y * 3) % 8) / 8) * SHIVER_SPREAD_MS;
}

/**
 * Sideways position of a shivering tile `age` milliseconds after it began, as a share of its reach
 * (-1 .. 1). Each period is two small sways that swell and die away, so the tile starts and stops
 * without a jolt, and then a rest. Zero before the tile has begun.
 */
export function shiverOffset(age: number): number {
  if (!(age > 0)) return 0;
  const time = age % SHIVER_PERIOD_MS;
  if (time >= SHIVER_MOVE_MS) return 0;
  const through = time / SHIVER_MOVE_MS;
  const swell = Math.sin(Math.PI * through);
  return Math.sin(2 * Math.PI * SHIVER_SWAYS * through) * swell * swell;
}

/**
 * How far a tile of pitch `tile` moves to each side when it shivers, in device pixels: between one
 * and two CSS pixels, a little more on larger tiles.
 */
export function shiverReach(tile: number, dpr: number): number {
  return Math.min(2 * dpr, Math.max(dpr, tile * 0.024));
}
