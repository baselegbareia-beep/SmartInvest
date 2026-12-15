import type { ComputeHint } from '../../contracts/levels';
import { computeHint } from '../../core/hint';
import type { LevelRun } from '../../core/run';

/**
 * Where the ghost fingertip goes (first-night boards; see BoardOptions.ghost in ../contract.ts).
 *
 * The ghost answers the line the player has drawn, whatever it is, because the boards it appears
 * on may have no button and no caption:
 *
 *  - On the reference line, the untouched board included: on along the reference line. No search
 *    is needed for that, and the first thing a newcomer sees is the line the board was drawn for.
 *  - On any other line that can still be finished: on from the head, along one way to finish.
 *  - On a line that cannot be finished: back along the line, from the head to the last tile from
 *    which it can. That is the gesture that rescues the board (a drag back over the line takes
 *    tiles off), and nothing else on these boards shows it.
 *
 * Whether a line can be finished, and how, is the hint's business (core/hint.ts): the same search,
 * asked for every tile that is left instead of the few a hint shows.
 */

/**
 * The tiles the ghost traces, starting with the tile under the head, or null when there is
 * nothing to show (the board is lit). The run is not touched.
 */
export function ghostRoute(run: LevelRun, hint: ComputeHint = computeHint): number[] | null {
  if (run.complete) return null;
  const path = run.line.path;
  const reference = run.level.solution;
  if (path.length < reference.length && path.every((cell, i) => reference[i] === cell)) return reference.slice(path.length - 1);

  const answer = hint(run, run.board.landCount);
  if (answer === null) return null;
  if (answer.kind === 'forward') return answer.cells.length > 0 ? [run.line.head, ...answer.cells] : null;
  const keep = Math.max(1, Math.floor(answer.keepLength));
  return keep < path.length ? path.slice(keep - 1).reverse() : null;
}

// --- How the ghost moves (H5) ----------------------------------------------------------------------------

/** The ghost's pace: milliseconds per tile (four tiles a second). */
export const GHOST_TILE_MS = 250;
/** One loop, milliseconds: it fades in on the head, travels, holds on the last tile, fades out and rests. */
export const GHOST_FADE_IN_MS = 220;
export const GHOST_HOLD_MS = 650;
export const GHOST_FADE_OUT_MS = 320;
export const GHOST_REST_MS = 450;
/** The lamp orb's strongest alpha. */
export const GHOST_ALPHA = 0.9;
/** The warm trail's alpha at its newest dot and at its oldest, before the loop's fade. */
export const TRAIL_NEWEST = 0.3;
export const TRAIL_OLDEST = 0.05;
/**
 * A dark lantern's preview glow as the ghost passes: its strongest alpha, then milliseconds from
 * the moment the ghost enters the tile: it rises for RISE, stays until HOLD and fades for FADE, so
 * it is gone 550 ms after the ghost came. It is a glow only; the lantern's own picture never changes.
 */
export const PREVIEW_ALPHA = 0.55;
export const PREVIEW_RISE_MS = 120;
export const PREVIEW_HOLD_MS = 300;
export const PREVIEW_FADE_MS = 250;
/** While it rises the preview glow grows from this share of its size (not with reduced motion). */
export const PREVIEW_FROM_SCALE = 0.8;

/** Milliseconds of one loop over a route of `tiles` tiles, the head included. */
export function ghostLoopMs(tiles: number): number {
  return Math.max(0, tiles - 1) * GHOST_TILE_MS + GHOST_HOLD_MS + GHOST_FADE_OUT_MS + GHOST_REST_MS;
}

/** Where the ghost is on its route and how strongly it shows. */
export interface GhostPlace {
  /** Tiles from the head; whole tiles when it steps. */
  at: number;
  /** 0 to 1: the fade in at the start of the loop and the fade out after the hold. */
  alpha: number;
}

/**
 * The ghost `time` ms into a loop over a route of `tiles` tiles. With reduced motion it does not
 * glide: `stepped` shows it on one tile after another.
 */
export function ghostPlace(tiles: number, time: number, stepped: boolean): GhostPlace {
  const travel = Math.max(0, tiles - 1) * GHOST_TILE_MS;
  const fadeOut = time - travel - GHOST_HOLD_MS;
  const alpha = fadeOut > 0 ? Math.max(0, 1 - fadeOut / GHOST_FADE_OUT_MS) : Math.min(1, time / GHOST_FADE_IN_MS);
  const at = Math.min(Math.max(0, tiles - 1), time / GHOST_TILE_MS);
  return { at: stepped ? Math.floor(at) : at, alpha };
}

/**
 * Milliseconds since the ghost entered the tile `index` steps along its route, `time` ms into a
 * loop; negative until it gets there. Gliding, it enters a tile half way from the one before;
 * stepping, when it shows on it. The head (index 0) is where it starts, not a tile it enters.
 */
export function enteredAgo(index: number, time: number, stepped: boolean): number {
  return time - (stepped ? index : index - 0.5) * GHOST_TILE_MS;
}

/** The preview glow's alpha `age` ms after the ghost entered a dark lantern's tile; 0 before and after. */
export function previewAlpha(age: number): number {
  if (age < 0 || age >= PREVIEW_HOLD_MS + PREVIEW_FADE_MS) return 0;
  if (age < PREVIEW_RISE_MS) return (PREVIEW_ALPHA * age) / PREVIEW_RISE_MS;
  if (age <= PREVIEW_HOLD_MS) return PREVIEW_ALPHA;
  return PREVIEW_ALPHA * (1 - (age - PREVIEW_HOLD_MS) / PREVIEW_FADE_MS);
}

/** The preview glow's scale `age` ms after the ghost entered the tile; always 1 when the ghost steps. */
export function previewScale(age: number, stepped: boolean): number {
  if (stepped) return 1;
  return PREVIEW_FROM_SCALE + (1 - PREVIEW_FROM_SCALE) * Math.min(1, Math.max(0, age / PREVIEW_RISE_MS));
}

/** The alpha of trail dot `i` of `n`, 0 being the newest (nearest the orb), before the loop's fade. */
export function trailAlpha(i: number, n: number): number {
  if (n <= 1) return TRAIL_NEWEST;
  return TRAIL_NEWEST + ((TRAIL_OLDEST - TRAIL_NEWEST) * i) / (n - 1);
}
