import type { BoardLayout, GridShape } from './layout';
import { landBounds } from './layout';

/**
 * Light stops short of the stage. The canvas ends where the stage ends, and the page around it
 * has none of the canvas's light, so a glow that is still bright at the canvas edge is cut off in a
 * straight line. The board sits low and wide in the stage, close to three of its edges, and a
 * lantern's glow reaches almost two tiles: without help it always crosses them.
 *
 * So the light is shaped to the stage. Along each edge lies a band in which light fades, from
 * full strength at the band's inner side to nothing at the edge itself. The band is as wide as
 * the way from the edge to the centres of the outermost tiles (no wider than BAND_MAX_TILES), so a
 * lantern in the last row is at full strength on its own tile's centre and gone at the edge.
 *
 * Pure arithmetic in device pixels, unit-tested in Node. The painting is in paint.ts.
 */

/** Width of the fading band along each edge of the stage, in device pixels. */
export interface EdgeBands {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** No band is wider than this many tiles: where the board has room, the light keeps its natural reach. */
const BAND_MAX_TILES = 1;

/** The bands for a board laid out as `layout` in a stage of `stageW` x `stageH` device pixels. */
export function edgeBands(layout: BoardLayout, stageW: number, stageH: number, grid: GridShape): EdgeBands {
  const bounds = landBounds(grid) ?? { minX: 0, minY: 0, maxX: layout.w - 1, maxY: layout.h - 1 };
  const t = layout.tile;
  const band = (room: number): number => Math.min(BAND_MAX_TILES * t, Math.max(0, room) + t / 2);
  return {
    left: band(layout.x + bounds.minX * t),
    top: band(layout.y + bounds.minY * t),
    right: band(stageW - (layout.x + (bounds.maxX + 1) * t)),
    bottom: band(stageH - (layout.y + (bounds.maxY + 1) * t)),
  };
}

/**
 * The share of its strength light keeps `distance` pixels inside an edge whose band is `band`
 * wide: 0 at the edge (and outside the stage), 1 from the band's inner side on, eased at both ends.
 */
export function edgeFade(distance: number, band: number): number {
  if (!(distance > 0)) return 0;
  if (!(band > 0) || distance >= band) return 1;
  const t = distance / band;
  return t * t * (3 - 2 * t);
}

/** The same curve as gradient stops, [position along the band, strength], for painting it. */
export const EDGE_FADE_STOPS: readonly (readonly [number, number])[] = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1].map(
  (at) => [at, edgeFade(at, 1)] as const,
);

/**
 * Where one edge's band falls inside a square picture of a glow. Both numbers are pixels of the
 * picture, measured from its centre toward that edge: light is gone from `gone` outward and
 * whole from `whole` inward (`whole` may be negative: the band then reaches past the centre).
 */
export interface FadeSpan {
  gone: number;
  whole: number;
}

/**
 * The span for a glow whose centre is `distance` device pixels inside an edge with a band `band`
 * wide, drawn from a picture `size` pixels across at `scale` device pixels per picture pixel (the
 * LARGEST scale it is ever shown at: at a smaller one the light only ends sooner). Null when the
 * band does not reach into the picture at all.
 */
export function fadeSpan(distance: number, band: number, scale: number, size: number): FadeSpan | null {
  const whole = (distance - band) / scale;
  if (whole >= size / 2) return null;
  return { gone: distance / scale, whole };
}
