import type { Board } from '../../core/rules';
import { hash32 } from '../../core/rng';
import type { Dir } from '../../core/types';
import { mix, rgba } from '../shared/color';
import type { PaintLook } from './paint';
import { COAST_RADIUS, paintStandingLantern } from './paint';
import type { Corners } from './shapes';
import { TAU, cornerRect, evenCorners, roundedRect, traceCorners } from './shapes';

/**
 * The picture of the island (H3): one texture per board, painted when the board is loaded and not
 * again while it is on the stage (an undo or a restart leaves it alone). It holds everything that
 * stays still, back to front: the shallows and the island's reflection in the sea, the foam along
 * the coast and a few rocks, the cliff under every south-facing edge, the dark grooves, one
 * flagstone per tile with its moonlit rim, grit, cracks and tufts, the bridges, and the unlit
 * lanterns. What changes (the line, lit lanterns, fog, the warm wash) lies above it as sprites.
 *
 * Every irregular detail comes from hash32 of the board's id and the tile, so every player sees
 * the same island, also in a shared screenshot, and a board looks the same each time it is shown.
 *
 * Cost, on a slow phone before the first input: each flagstone and each stretch of cliff is one
 * gradient fill, and everything else is gathered into a few paths with one fill or stroke each
 * (all the grit of the island is one fill; all its foam of one strength, one stroke). The soft
 * shapes (shallows and reflection) are painted small, blurred there, and stretched over the
 * picture: one small blur instead of one over the whole island. No clip.
 */

/** Space kept around the grid in the island picture, in tiles: room for the shallows, the cliff, the foam and the reflection. */
export const BASE_PAD = 0.6;
/** Depth of the cliff under a south-facing edge, in tiles. */
export const CLIFF_DROP = 0.28;
/** Pixels per tile of the small picture the soft shapes are blurred in. */
const SOFT_PX = 16;
/**
 * The soft shapes fade out over this much of the picture's outer edge, in tiles: the shallows and
 * the reflection under a south edge reach further than the room kept round the grid, and would
 * otherwise end in a straight cut where the picture ends.
 */
const SOFT_FADE = 0.12;
/**
 * The blur of the shallows and of the reflection, as a canvas shadowBlur in tiles. A shadowBlur
 * is about twice the spread it gives, so the edges soften over about 0.08 of a tile, as the mock's.
 */
const SHALLOWS_BLUR = 0.16;
const REFLECTION_BLUR = 0.15;

/** A number for the board's id: the seed of every irregular detail of its island. */
export function islandSeed(id: string): number {
  const codes: number[] = [];
  for (let i = 0; i < id.length; i++) codes.push(id.charCodeAt(i));
  return hash32(0x15a1d, ...codes);
}

/** What each draw of the island's randomness is for: one stream per purpose, so details never shift each other. */
const DRAW = { reach: 1, foam: 2, loose: 3, rock: 4, grit: 5, crack: 6, tuft: 7, shade: 8, foot: 9 } as const;

/** The island's shape, as the painters ask about it. Off the grid is sea. */
class Shape {
  constructor(private readonly board: Board) {}

  /** A tile of stone: land that is not a bridge. */
  stone(x: number, y: number): boolean {
    const { board } = this;
    if (x < 0 || y < 0 || x >= board.w || y >= board.h) return false;
    const cell = y * board.w + x;
    return board.land[cell] === 1 && board.bridgeAxis(cell) === null;
  }

  /** Land of any kind, bridges included: the foam keeps off the edges where stone meets a bridge. */
  solid(x: number, y: number): boolean {
    const { board } = this;
    if (x < 0 || y < 0 || x >= board.w || y >= board.h) return false;
    return board.land[y * board.w + x] === 1;
  }

  /** The corners of the tile at (x, y) that are outer corners of the land: both sides beside them open. */
  outer(x: number, y: number): { nw: boolean; ne: boolean; se: boolean; sw: boolean } {
    const n = this.stone(x, y - 1);
    const e = this.stone(x + 1, y);
    const s = this.stone(x, y + 1);
    const w = this.stone(x - 1, y);
    return { nw: !n && !w, ne: !n && !e, se: !s && !e, sw: !s && !w };
  }
}

/** Calls `visit` for every stone tile, in reading order, with its column, row and top-left corner in pixels. */
function eachStone(board: Board, shape: Shape, t: number, visit: (x: number, y: number, px: number, py: number) => void): void {
  for (let y = 0; y < board.h; y++) {
    for (let x = 0; x < board.w; x++) if (shape.stone(x, y)) visit(x, y, x * t, y * t);
  }
}

/**
 * Paints the still picture of a level. `ctx` must be translated, by whole pixels, so that (0, 0)
 * is the top-left corner of cell 0, with BASE_PAD tiles of room on every side.
 */
export function paintIsland(ctx: CanvasRenderingContext2D, board: Board, look: PaintLook, rare: { cell: number; color: number } | null): void {
  const shape = new Shape(board);
  const seed = islandSeed(board.level.id);
  /** A number in [0, 1) for one detail: the same for the same board, purpose and keys. */
  const unit = (purpose: number, ...keys: number[]): number => hash32(seed, purpose, ...keys) / 4294967296;

  paintSoft(ctx, board, shape, look, unit);
  paintCoast(ctx, board, shape, look, unit);
  paintCliff(ctx, board, shape, look, unit);
  paintStone(ctx, board, shape, look, unit);

  // Bridges go on after the stone: their decks reach over the gap to the tiles at both ends.
  const t = look.m.tile;
  for (let cell = 0; cell < board.size; cell++) {
    const axis = board.bridgeAxis(cell);
    if (!axis || !board.land[cell]) continue;
    const ends: [Dir, Dir] = axis === 'h' ? [3, 1] : [0, 2];
    paintBridge(ctx, board.x(cell) * t, board.y(cell) * t, look, axis === 'v', board.neighbour(cell, ends[0]) >= 0, board.neighbour(cell, ends[1]) >= 0);
  }

  for (const cell of board.level.lanterns) {
    const cx = board.x(cell) * t + t / 2;
    const cy = board.y(cell) * t + t / 2;
    paintStandingLantern(ctx, cx, cy, look, false, rare && rare.cell === cell ? rare.color : null);
  }
}

type Unit = (purpose: number, ...keys: number[]) => number;

// --- The sea round the island -------------------------------------------------------------------

/**
 * The shallows and the reflection, painted SOFT_PX pixels to the tile with a blur and stretched
 * over the picture. A shape's shadow is all that is kept of it: the shape itself is drawn far
 * above the small canvas, and its shadow is cast down into it.
 */
function paintSoft(ctx: CanvasRenderingContext2D, board: Board, shape: Shape, look: PaintLook, unit: Unit): void {
  const { m, palette } = look;
  const t = m.tile;
  const pad = Math.ceil(t * BASE_PAD);
  const k = SOFT_PX / t;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((board.w * t + 2 * pad) * k);
  canvas.height = Math.ceil((board.h * t + 2 * pad) * k);
  const soft = canvas.getContext('2d');
  if (!soft) return;
  const away = canvas.height + 8 * SOFT_PX;
  soft.setTransform(k, 0, 0, k, pad * k, pad * k - away);
  soft.shadowOffsetY = away;
  soft.fillStyle = '#000000';

  // The shallows: the land grown by its own reach at every tile, 0.22 to 0.38 of a tile, a little
  // lower than the land, and lower still under the cliff.
  soft.shadowBlur = SHALLOWS_BLUR * SOFT_PX;
  soft.shadowColor = rgba(palette.shallows, look.highContrast ? 0.45 : 0.62);
  soft.beginPath();
  for (let y = 0; y < board.h; y++) {
    for (let x = 0; x < board.w; x++) {
      if (!shape.solid(x, y)) continue;
      const grow = t * (0.22 + 0.16 * unit(DRAW.reach, x, y));
      traceCorners(soft, x * t - grow, y * t + t * 0.1 - grow, t + 2 * grow, t + 2 * grow + t * 0.18, evenCorners(t * COAST_RADIUS + grow));
    }
  }
  soft.fill();

  // The reflection: the island's dark silhouette, 0.2 of a tile below its south edges.
  soft.shadowBlur = REFLECTION_BLUR * SOFT_PX;
  soft.shadowColor = rgba(palette.deep, 0.5);
  soft.beginPath();
  eachStone(board, shape, t, (x, y, px, py) => {
    if (!shape.stone(x, y + 1)) traceCorners(soft, px + t * 0.06, py + t * 0.5, t - t * 0.12, t * (0.5 + CLIFF_DROP + 0.2), evenCorners(t * COAST_RADIUS));
  });
  soft.fill();

  soft.setTransform(1, 0, 0, 1, 0, 0);
  soft.shadowColor = 'rgba(0, 0, 0, 0)';
  soft.shadowBlur = 0;
  soft.shadowOffsetY = 0;
  soft.globalCompositeOperation = 'destination-in';
  const band = SOFT_FADE * SOFT_PX;
  const { width, height } = canvas;
  for (const [x0, y0, x1, y1] of [
    [0, 0, band, 0],
    [width, 0, width - band, 0],
    [0, 0, 0, band],
    [0, height, 0, height - band],
  ] as const) {
    const fade = soft.createLinearGradient(x0, y0, x1, y1);
    fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    fade.addColorStop(1, 'rgba(0, 0, 0, 1)');
    soft.fillStyle = fade;
    soft.fillRect(0, 0, width, height);
  }

  ctx.drawImage(canvas, -pad, -pad, width / k, height / k);
}

// --- The coast --------------------------------------------------------------------------------------

/** Foam strengths: each stretch of foam takes one of these shares of FOAM_ALPHA, so all foam is three strokes. */
const FOAM_STEPS = [0.55, 0.78, 1] as const;
const FOAM_ALPHA = 0.34;

/**
 * Broken foam along every coast edge, wandering in and out from the rock and breaking where it
 * touches it; loose strokes further out, each at its own distance, so that no two lines run
 * parallel round the island (parallel lines read as a frame, not as water); and a few rocks.
 */
function paintCoast(ctx: CanvasRenderingContext2D, board: Board, shape: Shape, look: PaintLook, unit: Unit): void {
  const { m, palette } = look;
  const t = m.tile;
  const px1 = m.dpr;
  const drop = Math.round(t * CLIFF_DROP);
  const rad = t * COAST_RADIUS;
  const off = t * 0.045;
  const foam: Polylines[] = FOAM_STEPS.map(() => []);
  const loose: Polylines = [];

  /** A wandering stretch of foam from (x1, y1) to (x2, y2), in pieces. `key` keeps each edge's draws its own. */
  const foamLine = (key: number, x1: number, y1: number, x2: number, y2: number): void => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    const phase = unit(DRAW.foam, key, 0) * TAU;
    const freq = (Math.PI * (1.5 + 2.5 * unit(DRAW.foam, key, 1))) / t;
    const amp = t * (0.025 + 0.03 * unit(DRAW.foam, key, 2));
    let at = unit(DRAW.foam, key, 3) * t * 0.1;
    for (let piece = 0; at < len; piece++) {
      const end = Math.min(len, at + t * (0.1 + 0.34 * unit(DRAW.foam, key, 10 + piece)));
      const points: number[] = [];
      for (let along = at; ; along = Math.min(end, along + t * 0.05)) {
        const wander = amp * Math.sin(phase + along * freq);
        points.push(x1 + ux * along - uy * wander, y1 + uy * along + ux * wander);
        if (along >= end) break;
      }
      foam[Math.floor(unit(DRAW.foam, key, 40 + piece) * FOAM_STEPS.length)]?.push(points);
      at = end + t * (0.07 + 0.3 * unit(DRAW.foam, key, 70 + piece));
    }
  };
  /** Foam round an outer corner of the land, centred on the corner's arc. */
  const foamArc = (key: number, x: number, y: number, from: number, to: number): void => {
    const phase = unit(DRAW.foam, key, 0) * TAU;
    const a0 = from + 0.1 + 0.25 * unit(DRAW.foam, key, 1);
    const a1 = to - 0.1 - 0.25 * unit(DRAW.foam, key, 2);
    const points: number[] = [];
    for (let i = 0; i <= 8; i++) {
      const angle = a0 + ((a1 - a0) * i) / 8;
      const r = rad + off + t * 0.03 * Math.sin(phase + i * 0.9);
      points.push(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
    }
    foam[Math.floor(unit(DRAW.foam, key, 3) * FOAM_STEPS.length)]?.push(points);
  };
  /** Up to two short strokes further out from an edge, along it. (nx, ny) points out to sea. */
  const looseBy = (key: number, x1: number, y1: number, x2: number, y2: number, nx: number, ny: number): void => {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    for (let i = 0; i < 2; i++) {
      if (unit(DRAW.loose, key, i, 0) < 0.5) continue;
      const at = unit(DRAW.loose, key, i, 1) * len * 0.8;
      const dash = t * (0.08 + 0.16 * unit(DRAW.loose, key, i, 2));
      // At most 0.3 of a tile out: under a cliff that still lies inside the picture.
      const out = t * (0.13 + 0.17 * unit(DRAW.loose, key, i, 3));
      const ax = x1 + ux * at + nx * out;
      const ay = y1 + uy * at + ny * out;
      loose.push([ax, ay, ax + ux * dash, ay + uy * dash]);
    }
  };

  const rocks: { x: number; y: number; draw: number }[] = [];
  eachStone(board, shape, t, (x, y, px, py) => {
    const cell = y * board.w + x;
    const n = !shape.solid(x, y - 1);
    const s = !shape.solid(x, y + 1);
    const w = !shape.solid(x - 1, y);
    const e = !shape.solid(x + 1, y);
    const cliff = !shape.stone(x, y + 1);
    const bottom = py + t + (cliff ? drop : 0);
    const key = (side: number): number => cell * 8 + side;
    if (n) {
      foamLine(key(0), px + (w ? rad : 0), py - off, px + t - (e ? rad : 0), py - off);
      looseBy(key(0), px, py, px + t, py, 0, -1);
      rocks.push({ x: px + t * (0.2 + 0.6 * unit(DRAW.rock, key(0), 1)), y: py - t * 0.1, draw: key(0) });
    }
    if (s) {
      foamLine(key(2), px + (w ? rad : 0), bottom + off, px + t - (e ? rad : 0), bottom + off);
      looseBy(key(2), px, bottom, px + t, bottom, 0, 1);
      rocks.push({ x: px + t * (0.2 + 0.6 * unit(DRAW.rock, key(2), 1)), y: bottom + t * 0.04, draw: key(2) });
    }
    if (w) {
      foamLine(key(3), px - off, py + (n ? rad : 0), px - off, bottom - (s ? rad : 0));
      looseBy(key(3), px, py, px, bottom, -1, 0);
      rocks.push({ x: px - t * 0.09, y: py + t * (0.3 + 0.6 * unit(DRAW.rock, key(3), 1)), draw: key(3) });
    }
    if (e) {
      foamLine(key(1), px + t + off, py + (n ? rad : 0), px + t + off, bottom - (s ? rad : 0));
      looseBy(key(1), px + t, py, px + t, bottom, 1, 0);
      rocks.push({ x: px + t + t * 0.09, y: py + t * (0.3 + 0.6 * unit(DRAW.rock, key(1), 1)), draw: key(1) });
    }
    if (n && w) foamArc(key(4), px + rad, py + rad, Math.PI, Math.PI * 1.5);
    if (n && e) foamArc(key(5), px + t - rad, py + rad, Math.PI * 1.5, TAU);
    if (s && e) foamArc(key(6), px + t - rad, bottom - rad, 0, Math.PI * 0.5);
    if (s && w) foamArc(key(7), px + rad, bottom - rad, Math.PI * 0.5, Math.PI);
  });

  const foamColor = palette.moon;
  const width = Math.max(px1, t * 0.0146);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = width;
  FOAM_STEPS.forEach((share, i) => {
    strokeAll(ctx, foam[i] ?? [], rgba(foamColor, (look.highContrast ? 0.7 : FOAM_ALPHA) * share));
  });
  ctx.lineWidth = px1;
  strokeAll(ctx, loose, rgba(foamColor, look.highContrast ? 0.3 : 0.11));

  // A few dark rocks, half in the water: one to three an island, on the edges whose draws came lowest.
  const count = 1 + Math.floor(unit(DRAW.rock, -1) * 3);
  const chosen = rocks
    .map((rock) => ({ rock, order: unit(DRAW.rock, rock.draw, 0) }))
    .sort((a, b) => a.order - b.order || a.rock.draw - b.rock.draw)
    .slice(0, count);
  for (const { rock } of chosen) {
    const a = t * (0.06 + 0.07 * unit(DRAW.rock, rock.draw, 2));
    const b = a * (0.55 + 0.2 * unit(DRAW.rock, rock.draw, 3));
    ctx.beginPath();
    ctx.ellipse(rock.x, rock.y + b * 0.6, a * 1.5, b * 0.7, 0, 0, TAU);
    ctx.fillStyle = rgba(foamColor, 0.12);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(rock.x, rock.y, a, b, 0, 0, TAU);
    ctx.fillStyle = rgba(mix(palette.groove, palette.deep, 0.45));
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(rock.x, rock.y, a, b, 0, Math.PI * 1.05, Math.PI * 1.75);
    ctx.strokeStyle = rgba(palette.rim, look.highContrast ? 0.9 : 0.55);
    ctx.lineWidth = px1;
    ctx.stroke();
  }
}

/** Polylines, each a flat list x0, y0, x1, y1, ...: drawn together as one path. */
type Polylines = number[][];

function strokeAll(ctx: CanvasRenderingContext2D, lines: Polylines, style: string): void {
  if (lines.length === 0) return;
  ctx.beginPath();
  for (const points of lines) {
    ctx.moveTo(points[0] ?? 0, points[1] ?? 0);
    for (let i = 2; i + 1 < points.length; i += 2) ctx.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
  }
  ctx.strokeStyle = style;
  ctx.stroke();
}

// --- The cliff --------------------------------------------------------------------------------------

/**
 * The cliff face under every edge with no stone south of it: a stretch of rock CLIFF_DROP tiles
 * deep, two strata and a rocky foot. Its top half lies under the tile's own flagstone.
 */
function paintCliff(ctx: CanvasRenderingContext2D, board: Board, shape: Shape, look: PaintLook, unit: Unit): void {
  const { m, palette } = look;
  const t = m.tile;
  const drop = Math.round(t * CLIFF_DROP);
  const rad = t * COAST_RADIUS;
  const strata: Polylines = [];
  const pebbles: { x: number; y: number; r: number }[] = [];
  /** One gradient per row of the board: every stretch of cliff in a row has the same. */
  const rows = new Map<number, CanvasGradient>();
  eachStone(board, shape, t, (x, y, px, py) => {
    if (shape.stone(x, y + 1)) return;
    const cell = y * board.w + x;
    // Joined to the cliff of the tile beside it, if that one has a cliff too.
    const left = shape.stone(x - 1, y) && !shape.stone(x - 1, y + 1);
    const right = shape.stone(x + 1, y) && !shape.stone(x + 1, y + 1);
    let gradient = rows.get(y);
    if (!gradient) {
      gradient = ctx.createLinearGradient(0, py + t * 0.5, 0, py + t + drop);
      gradient.addColorStop(0, rgba(palette.cliffTop));
      gradient.addColorStop(0.55, rgba(palette.cliffTop));
      gradient.addColorStop(1, rgba(palette.cliffFoot));
      rows.set(y, gradient);
    }
    const grow = Math.max(1, Math.round(m.dpr / 2));
    cornerRect(ctx, px - (left ? grow : 0), py + t * 0.5, t + (left ? grow : 0) + (right ? grow : 0), t * 0.5 + drop, {
      nw: 0,
      ne: 0,
      se: right ? 0 : rad,
      sw: left ? 0 : rad,
    });
    ctx.fillStyle = gradient;
    ctx.fill();
    for (const depth of [0.4, 0.72]) {
      const sy = py + t + drop * depth;
      strata.push([px + (left ? 0 : t * 0.14), sy, px + t - (right ? 0 : t * 0.14), sy]);
    }
    for (let i = 0; i < 4; i++) {
      pebbles.push({
        x: px + t * (0.12 + 0.76 * unit(DRAW.foot, cell, i, 0)),
        y: py + t + drop * (0.9 + 0.15 * unit(DRAW.foot, cell, i, 1)),
        r: t * (0.04 + 0.05 * unit(DRAW.foot, cell, i, 2)),
      });
    }
  });
  ctx.lineCap = 'butt';
  ctx.lineWidth = m.dpr;
  strokeAll(ctx, strata, rgba(palette.groove, 0.6));
  if (pebbles.length > 0) {
    ctx.beginPath();
    for (const pebble of pebbles) {
      ctx.moveTo(pebble.x + pebble.r, pebble.y);
      ctx.ellipse(pebble.x, pebble.y, pebble.r, pebble.r * 0.6, 0, 0, TAU);
    }
    ctx.fillStyle = rgba(mix(palette.cliffFoot, palette.groove, 0.2));
    ctx.fill();
  }
}

// --- The stone --------------------------------------------------------------------------------------

/** The corners of a flagstone: rounded like the coast where the land turns, a little elsewhere. */
function faceCorners(shape: Shape, x: number, y: number, look: PaintLook): Corners {
  const { m } = look;
  const coast = Math.max(m.radius, m.tile * COAST_RADIUS - m.gap / 2);
  const outer = shape.outer(x, y);
  return { nw: outer.nw ? coast : m.radius, ne: outer.ne ? coast : m.radius, se: outer.se ? coast : m.radius, sw: outer.sw ? coast : m.radius };
}

/** The grooves under the flagstones, then the flagstones with their rims, grit, cracks and tufts. */
function paintStone(ctx: CanvasRenderingContext2D, board: Board, shape: Shape, look: PaintLook, unit: Unit): void {
  const { m, palette } = look;
  const t = m.tile;
  const s = m.face;
  const half = m.gap / 2;
  const hc = look.highContrast;
  const rad = t * COAST_RADIUS;

  // The grooves: the land's whole top as one shape, rounded at its outer corners.
  ctx.beginPath();
  eachStone(board, shape, t, (x, y, px, py) => {
    const outer = shape.outer(x, y);
    traceCorners(ctx, px, py, t, t, { nw: outer.nw ? rad : 0, ne: outer.ne ? rad : 0, se: outer.se ? rad : 0, sw: outer.sw ? rad : 0 });
  });
  ctx.fillStyle = rgba(palette.groove);
  ctx.fill();

  const rimStrong: Polylines = [];
  const rimSoft: Polylines = [];
  const shade: Polylines = [];
  const grit: { x: number; y: number; r: number; bright: boolean }[] = [];
  const cracks: Polylines = [];
  const tufts: Polylines = [];
  const line = m.dpr * (hc ? 1.5 : 1);

  eachStone(board, shape, t, (x, y, px, py) => {
    const cell = y * board.w + x;
    const fx = px + half;
    const fy = py + half;
    const corners = faceCorners(shape, x, y, look);
    // Moonlight from the upper left: each stone a little lighter or darker than its neighbours.
    const jitter = (unit(DRAW.shade, cell) - 0.5) * 0.16;
    const fill = ctx.createLinearGradient(fx, fy, fx + s, fy + s);
    fill.addColorStop(0, rgba(mix(palette.stoneHigh, palette.stoneLow, 0.25 + jitter)));
    fill.addColorStop(1, rgba(mix(palette.stoneLow, palette.groove, 0.18 - jitter)));
    cornerRect(ctx, fx, fy, s, s, corners);
    ctx.fillStyle = fill;
    ctx.fill();

    if (hc) {
      // The whole outline, round all four corners: in high contrast the stones read by their edges alone.
      rimStrong.push(outlinePoints(fx, fy, s, corners, line / 2));
      return;
    }
    const open = !shape.solid(x, y - 1);
    (open ? rimStrong : rimSoft).push(edgePoints(fx, fy, s, corners, line / 2, 'upper'));
    shade.push(edgePoints(fx, fy, s, corners, line / 2, 'lower'));

    const dots = 6 + Math.floor(unit(DRAW.grit, cell, 0) * 5);
    for (let i = 0; i < dots; i++) {
      grit.push({
        x: fx + s * (0.12 + 0.76 * unit(DRAW.grit, cell, i, 1)),
        y: fy + s * (0.12 + 0.76 * unit(DRAW.grit, cell, i, 2)),
        r: m.dpr * (0.5 + 1.1 * unit(DRAW.grit, cell, i, 3)),
        bright: unit(DRAW.grit, cell, i, 4) < 0.5,
      });
    }
    if (unit(DRAW.crack, cell, 0) < 1 / 3) {
      const ax = fx + s * (0.2 + 0.5 * unit(DRAW.crack, cell, 1));
      const ay = fy + s * (0.25 + 0.5 * unit(DRAW.crack, cell, 2));
      const turn = unit(DRAW.crack, cell, 3) < 0.5 ? 1 : -1;
      cracks.push([ax, ay, ax + turn * s * 0.12, ay + s * 0.05, ax + turn * s * 0.2, ay + s * 0.02]);
    }
    if (unit(DRAW.tuft, cell, 0) < 0.5) {
      const tx = fx + s * (0.15 + 0.7 * unit(DRAW.tuft, cell, 1));
      const ty = fy + s * (0.6 + 0.3 * unit(DRAW.tuft, cell, 2));
      for (const lean of [-0.5, 0, 0.5]) tufts.push([tx, ty, tx + Math.sin(lean) * s * 0.07, ty - Math.cos(lean) * s * 0.08]);
    }
  });

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = line;
  strokeAll(ctx, rimStrong, rgba(palette.rim, hc ? 1 : 0.75));
  strokeAll(ctx, rimSoft, rgba(palette.rim, 0.3));
  strokeAll(ctx, shade, rgba(0x080e1a, 0.55));
  if (hc) return;

  for (const bright of [false, true]) {
    const dots = grit.filter((dot) => dot.bright === bright);
    if (dots.length === 0) continue;
    ctx.beginPath();
    for (const dot of dots) {
      ctx.moveTo(dot.x + dot.r, dot.y);
      ctx.arc(dot.x, dot.y, dot.r, 0, TAU);
    }
    ctx.fillStyle = rgba(palette.fogDim, bright ? 0.18 : 0.09);
    ctx.fill();
  }
  ctx.lineWidth = m.dpr;
  strokeAll(ctx, cracks, rgba(0x0e1828, 0.75));
  strokeAll(ctx, tufts, rgba(mix(palette.rim, palette.stoneHigh, 0.35), 0.55));
}

/**
 * Points along two sides of a flagstone, `inset` inside its edge, its rounded corner between them
 * drawn as a short run of points: 'upper' is the left side and the top (the moonlit rim), 'lower'
 * the right side and the bottom (the shade).
 */
export function edgePoints(x: number, y: number, s: number, corners: Corners, inset: number, side: 'upper' | 'lower'): number[] {
  const a = x + inset;
  const b = y + inset;
  const c = x + s - inset;
  const d = y + s - inset;
  if (side === 'upper') {
    const r = Math.max(0, corners.nw - inset);
    return [a, d - Math.max(0, corners.sw - inset), ...arcPoints(a + r, b + r, r, Math.PI, Math.PI * 1.5), c - Math.max(0, corners.ne - inset), b];
  }
  const r = Math.max(0, corners.se - inset);
  return [c, b + Math.max(0, corners.ne - inset), ...arcPoints(c - r, d - r, r, 0, Math.PI * 0.5), a + Math.max(0, corners.sw - inset), d];
}

/**
 * The whole outline of a flagstone, `inset` inside its edge, as one closed run of points: the
 * upper edge, the top-right corner, the lower edge, the bottom-left corner, and back to the start.
 */
export function outlinePoints(x: number, y: number, s: number, corners: Corners, inset: number): number[] {
  const upper = edgePoints(x, y, s, corners, inset, 'upper');
  const lower = edgePoints(x, y, s, corners, inset, 'lower');
  const ne = Math.max(0, corners.ne - inset);
  const sw = Math.max(0, corners.sw - inset);
  const right = x + s - inset;
  const bottom = y + s - inset;
  return [
    ...upper,
    ...arcPoints(right - ne, y + inset + ne, ne, Math.PI * 1.5, Math.PI * 2),
    ...lower,
    ...arcPoints(x + inset + sw, bottom - sw, sw, Math.PI * 0.5, Math.PI),
    upper[0] ?? 0,
    upper[1] ?? 0,
  ];
}

/** Five points along an arc of radius `r` round (cx, cy), from angle `from` to `to`, radians. */
function arcPoints(cx: number, cy: number, r: number, from: number, to: number): number[] {
  const points: number[] = [];
  for (let i = 0; i <= 4; i++) {
    const angle = from + ((to - from) * i) / 4;
    points.push(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
  }
  return points;
}

// --- Bridges ----------------------------------------------------------------------------------------

/**
 * A bridge tile: open water, a deck of planks across it, a rail along each side of the deck.
 * Drawn running west to east and turned for a north-south bridge. The deck reaches over the gap
 * to the neighbouring tiles at its open ends, and the water lies along its closed sides.
 */
function paintBridge(ctx: CanvasRenderingContext2D, x: number, y: number, look: PaintLook, vertical: boolean, openStart: boolean, openEnd: boolean): void {
  const { m, palette } = look;
  const t = m.tile;
  const water = mix(palette.shallows, palette.teal, look.highContrast ? 0.5 : 0.3);
  const half = m.face / 2;

  ctx.save();
  ctx.translate(x + t / 2, y + t / 2);
  if (vertical) ctx.rotate(Math.PI / 2);

  roundedRect(ctx, -half, -half, m.face, m.face, m.radius);
  ctx.fillStyle = rgba(water);
  ctx.fill();

  // Ripples on the open water along both closed sides.
  const deck = Math.round(t * 0.27);
  ctx.strokeStyle = rgba(palette.teal, look.highContrast ? 0.95 : 0.7);
  ctx.lineWidth = Math.max(1, Math.round(t * 0.022));
  ctx.lineCap = 'round';
  const band = (half + deck) / 2;
  ctx.beginPath();
  for (const side of [-1, 1]) {
    for (const [at, span] of [
      [-0.2, 0.1],
      [0.14, 0.14],
    ] as const) {
      const wx = at * t;
      const wy = side * band + (at < 0 ? -1 : 1) * t * 0.03;
      ctx.moveTo(wx - span * t, wy);
      ctx.quadraticCurveTo(wx, wy - t * 0.035, wx + span * t, wy);
    }
  }
  ctx.stroke();

  // The deck. It runs the whole pitch and, where there is land to reach, over the gap as well.
  const from = -t / 2 - (openStart ? m.gap / 2 : -m.gap / 2);
  const to = t / 2 + (openEnd ? m.gap / 2 : -m.gap / 2);
  const wood = mix(palette.stoneHigh, palette.fogDim, look.highContrast ? 0.5 : 0.3);
  ctx.fillStyle = rgba(wood);
  ctx.fillRect(from, -deck, to - from, deck * 2);

  // Gaps between planks, across the direction of travel.
  const planks = 5;
  ctx.strokeStyle = rgba(palette.groove, 0.85);
  ctx.lineWidth = Math.max(1, Math.round(t * 0.02));
  ctx.lineCap = 'butt';
  ctx.beginPath();
  for (let i = 1; i < planks; i++) {
    const px = Math.round(-t / 2 + (i * t) / planks);
    ctx.moveTo(px, -deck);
    ctx.lineTo(px, deck);
  }
  ctx.stroke();

  // Rails, with a post at each end.
  const rail = Math.max(2, Math.round(t * (look.highContrast ? 0.06 : 0.048)));
  ctx.fillStyle = rgba(look.highContrast ? palette.fog : palette.frame);
  ctx.fillRect(from, -deck - rail / 2, to - from, rail);
  ctx.fillRect(from, deck - rail / 2, to - from, rail);
  const post = rail * 1.9;
  for (const px of [-t / 2 + post, t / 2 - post]) {
    for (const side of [-1, 1]) {
      roundedRect(ctx, px - post / 2, side * deck - post / 2, post, post, post * 0.3);
      ctx.fill();
    }
  }
  ctx.restore();
}
