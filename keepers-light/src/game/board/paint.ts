import type { Board } from '../../core/rules';
import type { Dir } from '../../core/types';
import type { Palette } from '../palette';
import { mix, rgba } from '../shared/color';
import type { FadeSpan } from './edge';
import { EDGE_FADE_STOPS } from './edge';
import type { Metrics } from './layout';

/**
 * Every shape on the board, drawn with Canvas 2D. Nothing here runs per frame: the painters fill
 * textures (the sprite atlas, the picture of the island, the glow under the line) when a board is
 * loaded, the stage is resized or the look changes, and the scene then moves those textures around.
 * There are no image files; this is all of the game's board art.
 *
 * Shapes carry the meaning, colour only supports it: an unlit lantern is a hollow diamond and a
 * lit one a filled diamond with rays, the rare lantern is a four-point star, a mirror is a
 * diagonal bar, a bridge is planks between rails over water, fog is three wavy lines.
 */

export interface PaintLook {
  palette: Palette;
  /** Lamp-glass colour of the line and of lit lanterns. */
  glass: number;
  highContrast: boolean;
  m: Metrics;
}

const WHITE = 0xffffff;
const TAU = Math.PI * 2;

/** The light colour at the heart of the line and of lit shapes. */
export function coreColor(glass: number): number {
  return mix(glass, WHITE, 0.6);
}

/** A dark companion for outlines around glass-coloured shapes, so they read on the line and on tiles alike. */
function inkFor(look: PaintLook): number {
  return look.highContrast ? 0x000000 : look.palette.sea;
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.closePath();
}

function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
}

/** A four-point star: points north, east, south and west, pinched in on the diagonals. */
function star(ctx: CanvasRenderingContext2D, cx: number, cy: number, outer: number, inner: number): void {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function radial(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, stops: [number, string][]): CanvasGradient {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

// --- The picture of the island: tiles and everything on them that never changes ----------------

/** Space kept around the grid in the island picture, as a share of a tile: room for the shoal's soft edge. */
export const BASE_PAD = 0.3;

/** How far the soft edge of the shoal reaches past a tile, as a share of the tile. */
const SHOAL_GROW = 0.07;
const SHOAL_BLUR = 0.16;

/**
 * A small picture painted once and then set down as often as needed. `paint` draws around its own
 * (0, 0); the picture keeps `reach` pixels on every side of the box (0, 0) .. (size, size).
 *
 * A shape with a shadow, a gradient or a clip costs the browser a pass of its own every time it is
 * drawn, and an island has one such shoal and one such face for every tile: that was most of the
 * time a new board took to appear. Copying a picture costs next to nothing, and on whole pixels
 * (all the board ever uses) it gives the same picture as drawing the shape there.
 */
function stamp(ctx: CanvasRenderingContext2D, size: number, reach: number, paint: (ctx: CanvasRenderingContext2D) => void): (x: number, y: number) => void {
  const canvas = document.createElement('canvas');
  canvas.width = size + 2 * reach;
  canvas.height = size + 2 * reach;
  const own = canvas.getContext('2d');
  if (!own) {
    // No second canvas to be had: draw the shape in place, as slowly as it takes.
    return (x, y) => {
      ctx.save();
      ctx.translate(x, y);
      paint(ctx);
      ctx.restore();
    };
  }
  own.translate(reach, reach);
  paint(own);
  return (x, y) => ctx.drawImage(canvas, x - reach, y - reach);
}

/**
 * Paints the still picture of a level: the shoal, the tile faces, unlit lanterns and bridges.
 * `ctx` must be translated, by whole pixels, so that (0, 0) is the top-left corner of cell 0.
 */
export function paintIsland(ctx: CanvasRenderingContext2D, board: Board, look: PaintLook, rare: { cell: number; color: number } | null): void {
  const { m, palette } = look;
  const t = m.tile;

  // The shoal: pale water close around the land, so the island sits IN the sea instead of on it.
  const grow = t * SHOAL_GROW;
  const blur = t * SHOAL_BLUR;
  // A canvas shadow is a blur of half its `shadowBlur` as deviation: past three deviations there is nothing left of it.
  const shoal = stamp(ctx, t, Math.ceil(grow + 1.5 * blur) + 1, (own) => {
    own.fillStyle = rgba(palette.seaSoft, look.highContrast ? 0.9 : 1);
    own.shadowColor = rgba(palette.seaSoft, 1);
    own.shadowBlur = blur;
    roundedRect(own, -grow, -grow, t + 2 * grow, t + 2 * grow, m.radius + grow);
    own.fill();
  });
  for (let cell = 0; cell < board.size; cell++) {
    if (board.land[cell]) shoal(board.x(cell) * t, board.y(cell) * t);
  }

  const face = stamp(ctx, t, 0, (own) => paintTileFace(own, 0, 0, look));
  for (let cell = 0; cell < board.size; cell++) {
    if (board.land[cell] && !board.bridgeAxis(cell)) face(board.x(cell) * t, board.y(cell) * t);
  }

  // Bridges go on last: their decks reach over the gap to the tiles at both ends.
  for (let cell = 0; cell < board.size; cell++) {
    const axis = board.bridgeAxis(cell);
    if (!axis || !board.land[cell]) continue;
    const ends: [Dir, Dir] = axis === 'h' ? [3, 1] : [0, 2];
    paintBridge(ctx, board.x(cell) * t, board.y(cell) * t, look, axis === 'v', board.neighbour(cell, ends[0]) >= 0, board.neighbour(cell, ends[1]) >= 0);
  }

  for (const cell of board.level.lanterns) {
    const cx = board.x(cell) * t + t / 2;
    const cy = board.y(cell) * t + t / 2;
    if (rare && rare.cell === cell) paintDarkStar(ctx, cx, cy, look, rare.color);
    else paintDarkLantern(ctx, cx, cy, look);
  }
}

function paintTileFace(ctx: CanvasRenderingContext2D, x: number, y: number, look: PaintLook): void {
  const { m, palette } = look;
  const fx = x + m.gap / 2;
  const fy = y + m.gap / 2;

  const fill = ctx.createLinearGradient(0, fy, 0, fy + m.face);
  fill.addColorStop(0, rgba(mix(palette.slate, palette.slateLight, 0.42)));
  fill.addColorStop(0.5, rgba(palette.slate));
  fill.addColorStop(1, rgba(mix(palette.slate, palette.slateDeep, 0.5)));
  roundedRect(ctx, fx, fy, m.face, m.face, m.radius);
  ctx.fillStyle = fill;
  ctx.fill();

  // A lit top edge: one soft stroke clipped to the face, so the tile reads as a raised stone.
  ctx.save();
  ctx.clip();
  const edge = Math.max(1, Math.round(m.dpr));
  roundedRect(ctx, fx + edge / 2, fy + edge / 2, m.face - edge, m.face * 1.6, m.radius);
  ctx.strokeStyle = rgba(palette.slateLight, 0.9);
  ctx.lineWidth = edge;
  ctx.stroke();
  ctx.restore();

  if (look.highContrast) {
    const w = Math.max(2, Math.round(m.dpr * 1.5));
    roundedRect(ctx, fx + w / 2, fy + w / 2, m.face - w, m.face - w, m.radius - w / 2);
    ctx.strokeStyle = rgba(palette.slateLight);
    ctx.lineWidth = w;
    ctx.stroke();
  }
}

/**
 * A bridge tile: open water, a deck of planks across it, a rail along each side of the deck.
 * Drawn running west to east and turned for a north-south bridge. The deck reaches over the gap
 * to the neighbouring tiles at its open ends, and the water lies along its closed sides.
 */
function paintBridge(ctx: CanvasRenderingContext2D, x: number, y: number, look: PaintLook, vertical: boolean, openStart: boolean, openEnd: boolean): void {
  const { m, palette } = look;
  const t = m.tile;
  const water = mix(palette.sea, palette.teal, look.highContrast ? 0.5 : 0.36);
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
  for (const side of [-1, 1]) {
    for (const [at, span] of [[-0.2, 0.1], [0.14, 0.14]] as const) {
      const wx = at * t;
      const wy = side * band + (at < 0 ? -1 : 1) * t * 0.03;
      ctx.beginPath();
      ctx.moveTo(wx - span * t, wy);
      ctx.quadraticCurveTo(wx, wy - t * 0.035, wx + span * t, wy);
      ctx.stroke();
    }
  }

  // The deck. It runs the whole pitch and, where there is land to reach, over the gap as well.
  const from = -t / 2 - (openStart ? m.gap / 2 : -m.gap / 2);
  const to = t / 2 + (openEnd ? m.gap / 2 : -m.gap / 2);
  const wood = mix(palette.slateLight, palette.fogDim, look.highContrast ? 0.5 : 0.32);
  ctx.fillStyle = rgba(wood);
  ctx.fillRect(from, -deck, to - from, deck * 2);

  // Gaps between planks, across the direction of travel.
  const planks = 5;
  ctx.strokeStyle = rgba(palette.slateDeep, 0.85);
  ctx.lineWidth = Math.max(1, Math.round(t * 0.02));
  ctx.lineCap = 'butt';
  for (let i = 1; i < planks; i++) {
    const px = Math.round(-t / 2 + (i * t) / planks);
    ctx.beginPath();
    ctx.moveTo(px, -deck);
    ctx.lineTo(px, deck);
    ctx.stroke();
  }

  // Rails, with a post at each end.
  const rail = Math.max(2, Math.round(t * (look.highContrast ? 0.06 : 0.048)));
  ctx.fillStyle = rgba(palette.fog);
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

/** How much of the tile under an unlit lantern its dark inside hides. */
const DARK_LANTERN_FILL = 0.55;

/** The colour of an unlit lantern's outline: dim fog white, or the rare glass for the rare lantern's star. */
function darkLanternLine(look: PaintLook, rare: number | null): number {
  if (rare !== null) return rare;
  return look.highContrast ? look.palette.fog : look.palette.fogDim;
}

function paintDarkLantern(ctx: CanvasRenderingContext2D, cx: number, cy: number, look: PaintLook): void {
  const { m, palette } = look;
  const t = m.tile;
  diamond(ctx, cx, cy, t * 0.25);
  ctx.fillStyle = rgba(palette.slateDeep, DARK_LANTERN_FILL);
  ctx.fill();
  ctx.strokeStyle = rgba(darkLanternLine(look, null));
  ctx.lineWidth = m.stroke;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function paintDarkStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, look: PaintLook, color: number): void {
  const { m, palette } = look;
  const t = m.tile;
  star(ctx, cx, cy, t * 0.34, t * 0.13);
  ctx.fillStyle = rgba(palette.slateDeep, DARK_LANTERN_FILL);
  ctx.fill();
  ctx.strokeStyle = rgba(darkLanternLine(look, color));
  ctx.lineWidth = m.stroke;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

// --- Sprites: one painter per atlas frame, each drawing inside (0, 0) .. (w, h) -------------------

export type Painter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** The warm wash a covered tile wears: a tile face in the glass colour, shown at low alpha. */
export function warmPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    roundedRect(ctx, 0, 0, w, h, look.m.radius);
    ctx.fillStyle = rgba(look.glass);
    ctx.fill();
  };
}

/** A tile-shaped outline, for pointing at a tile (spotlight, refusals). */
export function ringPainter(look: PaintLook, color: number): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const line = m.stroke + Math.round(m.dpr);
    const inset = m.gap / 2 + line / 2 + Math.round(m.dpr);
    roundedRect(ctx, inset, inset, w - 2 * inset, h - 2 * inset, m.radius - line / 2);
    ctx.strokeStyle = rgba(color);
    ctx.lineWidth = line;
    ctx.stroke();
  };
}

/** A hinted tile: the outline again, filled with a breath of the glass colour. */
export function hintPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const line = m.stroke + Math.round(m.dpr);
    const inset = m.gap / 2 + line / 2 + Math.round(m.dpr);
    roundedRect(ctx, inset, inset, w - 2 * inset, h - 2 * inset, m.radius - line / 2);
    ctx.fillStyle = rgba(look.glass, 0.3);
    ctx.fill();
    ctx.strokeStyle = rgba(look.highContrast ? look.palette.fog : look.glass);
    ctx.lineWidth = line;
    ctx.stroke();
    disc(ctx, w / 2, h / 2, m.tile * 0.07);
    ctx.fillStyle = rgba(look.highContrast ? look.palette.fog : look.glass);
    ctx.fill();
  };
}

/**
 * A flat strip that the scene stretches into a segment of the line. It is painted past both ends
 * of its frame so that stretching never fades the ends.
 */
export function stripPainter(color: number): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = rgba(color);
    ctx.fillRect(-2, 0, w + 4, h);
  };
}

export function discPainter(color: number): Painter {
  return (ctx, w, h) => {
    disc(ctx, w / 2, h / 2, Math.min(w, h) / 2);
    ctx.fillStyle = rgba(color);
    ctx.fill();
  };
}

/** The keeper: a filled disc with a dark centre. */
export function keeperPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const cx = w / 2;
    const cy = h / 2;
    const r = m.tile * 0.265;
    const ink = inkFor(look);
    disc(ctx, cx, cy, r + Math.max(1, m.dpr));
    ctx.fillStyle = rgba(ink, 0.6);
    ctx.fill();
    disc(ctx, cx, cy, r);
    ctx.fillStyle = radial(ctx, cx, cy - r * 0.2, r * 1.2, [
      [0, rgba(mix(look.glass, WHITE, 0.35))],
      [1, rgba(look.glass)],
    ]);
    ctx.fill();
    if (look.highContrast) {
      disc(ctx, cx, cy, r - m.stroke / 2);
      ctx.strokeStyle = rgba(WHITE);
      ctx.lineWidth = m.stroke;
      ctx.stroke();
    }
    disc(ctx, cx, cy, m.tile * 0.105);
    ctx.fillStyle = rgba(ink);
    ctx.fill();
  };
}

/** A lit lantern: a filled diamond with four short rays between its points. */
export function lanternPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const t = m.tile;
    const cx = w / 2;
    const cy = h / 2;
    const ink = inkFor(look);

    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      for (const [color, width] of [[rgba(ink, 0.55), m.stroke + 2 * Math.max(1, m.dpr)], [rgba(coreColor(look.glass)), m.stroke]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(cx + dx * t * 0.3, cy + dy * t * 0.3);
        ctx.lineTo(cx + dx * t * 0.41, cy + dy * t * 0.41);
        ctx.stroke();
      }
    }

    const r = t * 0.3;
    diamond(ctx, cx, cy, r + Math.max(1.5, m.dpr * 1.5));
    ctx.fillStyle = rgba(ink, 0.75);
    ctx.fill();
    diamond(ctx, cx, cy, r);
    ctx.fillStyle = radial(ctx, cx, cy, r, [
      [0, rgba(WHITE)],
      [0.45, rgba(coreColor(look.glass))],
      [1, rgba(look.glass)],
    ]);
    ctx.fill();
  };
}

/** A lit rare lantern: a filled four-point star with a spark at each diagonal. */
export function rarePainter(look: PaintLook, color: number): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const t = m.tile;
    const cx = w / 2;
    const cy = h / 2;
    const ink = inkFor(look);

    for (let i = 0; i < 4; i++) {
      const angle = Math.PI / 4 + (i * Math.PI) / 2;
      const x = cx + Math.cos(angle) * t * 0.33;
      const y = cy + Math.sin(angle) * t * 0.33;
      disc(ctx, x, y, t * 0.045 + Math.max(1, m.dpr));
      ctx.fillStyle = rgba(ink, 0.55);
      ctx.fill();
      disc(ctx, x, y, t * 0.045);
      ctx.fillStyle = rgba(mix(color, WHITE, 0.5));
      ctx.fill();
    }

    const edge = Math.max(1.5, m.dpr * 1.5);
    star(ctx, cx, cy, t * 0.4 + edge * 1.6, t * 0.15 + edge);
    ctx.fillStyle = rgba(ink, 0.75);
    ctx.fill();
    star(ctx, cx, cy, t * 0.4, t * 0.15);
    ctx.fillStyle = radial(ctx, cx, cy, t * 0.4, [
      [0, rgba(WHITE)],
      [0.4, rgba(mix(color, WHITE, 0.5))],
      [1, rgba(color)],
    ]);
    ctx.fill();
  };
}

/**
 * The mark of an unlit lantern that stands under fog: the hollow diamond of the island picture
 * (the star, for a rare lantern) once more, for a sprite that lies ABOVE the veil and the mist.
 * It is painted to look as it does on a clear tile, slate showing through it and all, so the
 * lantern is the same sign with or without fog; a dark rim sets it off from the pale mist around
 * it, as a mirror's rim does.
 */
export function fogLanternPainter(look: PaintLook, rare: number | null): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const t = m.tile;
    const shape = (): void => (rare === null ? diamond(ctx, w / 2, h / 2, t * 0.25) : star(ctx, w / 2, h / 2, t * 0.34, t * 0.13));
    ctx.lineJoin = 'round';
    shape();
    ctx.strokeStyle = rgba(inkFor(look), 0.8);
    ctx.lineWidth = m.stroke + 2 * Math.max(1.5, m.dpr * 1.5);
    ctx.stroke();
    // What the inside of the mark looks like in the island picture: its fill over a tile's face.
    ctx.fillStyle = rgba(mix(palette.slate, palette.slateDeep, DARK_LANTERN_FILL));
    ctx.fill();
    shape();
    ctx.strokeStyle = rgba(darkLanternLine(look, rare));
    ctx.lineWidth = m.stroke;
    ctx.stroke();
  };
}

/**
 * A '/' mirror: a thick bar from the south-west corner to the north-east corner, with a thin
 * highlight along its upper edge. The scene flips the sprite for a '\' mirror.
 */
export function mirrorPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const t = m.tile;
    const a = t * 0.24;
    const b = t * 0.76;
    const width = Math.max(3, Math.round(t * 0.15));
    const ink = inkFor(look);
    const offX = (w - t) / 2;
    const offY = (h - t) / 2;

    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(ink, 0.8);
    ctx.lineWidth = width + 2 * Math.max(1.5, m.dpr * 1.5);
    ctx.beginPath();
    ctx.moveTo(offX + a, offY + b);
    ctx.lineTo(offX + b, offY + a);
    ctx.stroke();

    ctx.strokeStyle = rgba(look.highContrast ? WHITE : palette.fog);
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(offX + a, offY + b);
    ctx.lineTo(offX + b, offY + a);
    ctx.stroke();

    // The glint: a thin line just inside the bar's upper-left edge.
    const shift = width * 0.2;
    const inset = t * 0.05;
    ctx.strokeStyle = rgba(look.highContrast ? palette.slate : mix(palette.fogDim, palette.slate, 0.25));
    ctx.lineWidth = Math.max(1, width * 0.2);
    ctx.beginPath();
    ctx.moveTo(offX + a + inset + shift, offY + b - inset + shift);
    ctx.lineTo(offX + b - inset + shift, offY + a + inset + shift);
    ctx.stroke();
  };
}

/** The head of the line: a white dot with a ring. The dot is wide enough to cap the line's end. */
export function headPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const cx = w / 2;
    const cy = h / 2;
    const dot = m.line / 2 + Math.max(1, m.dpr);
    const ringR = dot + m.tile * 0.085;
    const ringW = Math.max(2, Math.round(m.tile * 0.04));
    const ink = inkFor(look);
    const white = look.highContrast ? WHITE : palette.fog;

    disc(ctx, cx, cy, ringR + ringW / 2 + Math.max(1, m.dpr));
    ctx.fillStyle = rgba(ink, look.highContrast ? 0.85 : 0.5);
    ctx.fill();

    disc(ctx, cx, cy, ringR);
    ctx.strokeStyle = rgba(white);
    ctx.lineWidth = ringW;
    ctx.stroke();

    disc(ctx, cx, cy, dot);
    ctx.fillStyle = rgba(white);
    ctx.fill();
  };
}

/** Side of the head's square frame, in pixels: even, and wide enough for the ring and its dark rim. */
export function headSize(m: Metrics): number {
  const dot = m.line / 2 + Math.max(1, m.dpr);
  return 2 * Math.ceil(dot + m.tile * 0.085 + Math.max(2, Math.round(m.tile * 0.04)) / 2 + Math.max(1, m.dpr) + 1);
}

/** A small chevron pointing east; the scene turns it toward the only way out of a mirror or a bridge. */
export function chevronPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const width = Math.max(2, Math.round(m.tile * 0.065));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [color, lineWidth] of [[rgba(inkFor(look), 0.85), width + 2 * Math.max(1.5, m.dpr * 1.5)], [rgba(look.highContrast ? WHITE : palette.fog), width]] as const) {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      ctx.moveTo(w * 0.32, h * 0.2);
      ctx.lineTo(w * 0.68, h * 0.5);
      ctx.lineTo(w * 0.32, h * 0.8);
      ctx.stroke();
    }
  };
}

/**
 * The glow of a lit lantern: light that is strongest on the lantern's own tile and still plain on
 * its eight neighbours (the tiles whose fog it clears), and gone just past them. Its picture stands
 * for an area GLOW_SPAN tiles wide, no wider than it has to be: the glow is drawn with additive
 * blending, and every pixel of it costs fill rate on a phone. Painted small and stretched: it has
 * no detail to lose. Every lantern has its own picture, because each stands somewhere else in the
 * stage and loses a different part of its glow to the stage's edges.
 */
export const GLOW_SPAN = 3.8;
export const GLOW_PX = 128;

/** A lit lantern's glow breathes: it swells to this many times its size and back. */
export const GLOW_BREATH = 1.05;

/** For each side of the stage, where its fading band falls in a glow's picture (see edge.ts), or null where it does not. */
export interface GlowFades {
  left: FadeSpan | null;
  top: FadeSpan | null;
  right: FadeSpan | null;
  bottom: FadeSpan | null;
}

/**
 * Paints one lantern's glow into the square of GLOW_PX pixels at (x, y), replacing what was there:
 * the round glow, then the stage's edges taken out of it, so that the light is gone where the
 * canvas ends instead of being cut off there.
 */
export function paintLanternGlow(ctx: CanvasRenderingContext2D, x: number, y: number, color: number, highContrast: boolean, fades: GlowFades): void {
  const size = GLOW_PX;
  const half = size / 2;
  ctx.save();
  ctx.translate(x, y);
  // Browsers disagree on how far 'destination-in' reaches outside the shape drawn; inside a clip they agree.
  ctx.beginPath();
  ctx.rect(0, 0, size, size);
  ctx.clip();
  ctx.clearRect(0, 0, size, size);

  const strength = highContrast ? 0.6 : 1;
  // Stops are in shares of the radius, which is GLOW_SPAN / 2 tiles: 0.53 is one tile out (the
  // centre of a side neighbour) and 0.74 is the centre of a corner neighbour.
  ctx.fillStyle = radial(ctx, half, half, half, [
    [0, rgba(color, 0.52 * strength)],
    [0.24, rgba(color, 0.3 * strength)],
    [0.53, rgba(color, 0.15 * strength)],
    [0.74, rgba(color, 0.075 * strength)],
    [0.92, rgba(color, 0.015 * strength)],
    [1, rgba(color, 0)],
  ]);
  ctx.fillRect(0, 0, size, size);

  ctx.globalCompositeOperation = 'destination-in';
  const sides: [FadeSpan | null, boolean, number][] = [
    [fades.left, true, -1],
    [fades.right, true, 1],
    [fades.top, false, -1],
    [fades.bottom, false, 1],
  ];
  for (const [span, horizontal, toward] of sides) {
    if (!span) continue;
    const gone = half + toward * span.gone;
    const whole = half + toward * span.whole;
    const fade = horizontal ? ctx.createLinearGradient(gone, 0, whole, 0) : ctx.createLinearGradient(0, gone, 0, whole);
    for (const [at, keep] of EDGE_FADE_STOPS) fade.addColorStop(at, rgba(0x000000, keep));
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.restore();
}

/**
 * What lies under a tile: the shoal, as one flat patch over the tile's whole square (corners
 * rounded like the shoal's own, so it never shows past the island's outline). Laid over a tile in
 * the island picture it hides that tile, so that a copy of it can move and dim on top.
 */
export function bedPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    roundedRect(ctx, (w - m.tile) / 2, (h - m.tile) / 2, m.tile, m.tile, m.radius + m.gap / 2);
    // The colour the island picture's shoal has on screen (paintIsland lets a little sea through in high contrast).
    ctx.fillStyle = rgba(look.highContrast ? mix(palette.sea, palette.seaSoft, 0.9) : palette.seaSoft);
    ctx.fill();
  };
}

/**
 * The still mark of a tile the line has cut off: a dashed outline of the tile. Dashes set it
 * apart from the solid outlines of hints and the spotlight, and it reads without colour or motion.
 */
export function cutOffPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const line = m.stroke;
    const inset = m.gap / 2 + line / 2 + Math.round(m.dpr * 2);
    const side = w - 2 * inset;
    const radius = Math.max(0, m.radius - line);
    // Twelve dashes, sized so that the pattern closes on itself all the way round.
    const period = (4 * (side - 2 * radius) + TAU * radius) / 12;
    ctx.setLineDash([period * 0.56, period * 0.44]);
    ctx.lineCap = 'butt';
    if (look.highContrast) {
      roundedRect(ctx, inset, inset, side, h - 2 * inset, radius);
      ctx.strokeStyle = rgba(0x000000, 0.8);
      ctx.lineWidth = line + 2 * Math.max(1, m.dpr);
      ctx.stroke();
    }
    roundedRect(ctx, inset, inset, side, h - 2 * inset, radius);
    ctx.strokeStyle = rgba(palette.fog, look.highContrast ? 1 : 0.9);
    ctx.lineWidth = line;
    ctx.stroke();
    ctx.setLineDash([]);
  };
}

/** Fog on a tile: a thin veil and the three wavy lines of the weather sign. What is under it stays readable. */
export function fogPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const t = m.tile;
    const offX = (w - t) / 2;
    const offY = (h - t) / 2;
    roundedRect(ctx, offX + m.gap / 2, offY + m.gap / 2, m.face, m.face, m.radius);
    ctx.fillStyle = rgba(palette.fog, look.highContrast ? 0.16 : 0.2);
    ctx.fill();

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const rows: [number, number, number][] = [
      [0.3, 0.2, 0.66],
      [0.5, 0.3, 0.82],
      [0.7, 0.18, 0.6],
    ];
    const passes: [string, number][] = look.highContrast
      ? [[rgba(0x000000, 0.8), Math.max(3, t * 0.1)], [rgba(WHITE), Math.max(2, t * 0.06)]]
      : [[rgba(palette.sea, 0.35), Math.max(3, t * 0.085)], [rgba(palette.fog, 0.92), Math.max(2, t * 0.05)]];
    for (const [color, width] of passes) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      for (const [fy, from, to] of rows) {
        ctx.beginPath();
        const steps = 16;
        for (let i = 0; i <= steps; i++) {
          const fx = from + ((to - from) * i) / steps;
          const y = offY + t * fy + Math.sin((fx * TAU) / 0.3) * t * 0.03;
          if (i === 0) ctx.moveTo(offX + t * fx, y);
          else ctx.lineTo(offX + t * fx, y);
        }
        ctx.stroke();
      }
    }
  };
}

/** A soft round blob: drifting mist, the ghost's trail. */
export function puffPainter(color: number, alpha: number): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = radial(ctx, w / 2, h / 2, w / 2, [
      [0, rgba(color, alpha)],
      [0.5, rgba(color, alpha * 0.55)],
      [1, rgba(color, 0)],
    ]);
    ctx.fillRect(0, 0, w, h);
  };
}

/** A particle of light: white at the heart, the glass colour around it. */
export function sparkPainter(color: number): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = radial(ctx, w / 2, h / 2, w / 2, [
      [0, rgba(WHITE)],
      [0.3, rgba(mix(color, WHITE, 0.4))],
      [0.6, rgba(color, 0.7)],
      [1, rgba(color, 0)],
    ]);
    ctx.fillRect(0, 0, w, h);
  };
}

/** A particle for the rare lantern: a tiny four-point star. */
export function glintPainter(color: number): Painter {
  return (ctx, w, h) => {
    star(ctx, w / 2, h / 2, w / 2, w * 0.14);
    ctx.fillStyle = radial(ctx, w / 2, h / 2, w / 2, [
      [0, rgba(WHITE)],
      [0.5, rgba(mix(color, WHITE, 0.4))],
      [1, rgba(color)],
    ]);
    ctx.fill();
  };
}

/** The ghost fingertip: a soft translucent circle. */
export function ghostPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const cx = w / 2;
    const cy = h / 2;
    const r = m.tile * 0.3;
    disc(ctx, cx, cy, r);
    ctx.fillStyle = radial(ctx, cx, cy - r * 0.25, r * 1.1, [
      [0, rgba(palette.fog, 0.5)],
      [1, rgba(palette.fog, 0.2)],
    ]);
    ctx.fill();
    disc(ctx, cx, cy, r);
    ctx.strokeStyle = rgba(palette.fog, 0.85);
    ctx.lineWidth = Math.max(1.5, m.tile * 0.03);
    ctx.stroke();
  };
}

/** A circle outline. Dashed, it marks the tile a hint says to step back to; plain, it is a lantern's ripple. */
export function circlePainter(look: PaintLook, color: number, radius: number, dashed: boolean): Painter {
  return (ctx, w, h) => {
    const { m } = look;
    const r = m.tile * radius;
    const width = m.stroke + (dashed ? Math.round(m.dpr) : 0);
    if (dashed) {
      // Eight even dashes: a circle that cannot be mistaken for the head's ring or a tile outline.
      const dash = (TAU * r) / 16;
      ctx.setLineDash([dash, dash]);
      ctx.lineCap = 'butt';
      disc(ctx, w / 2, h / 2, r);
      ctx.strokeStyle = rgba(inkFor(look), 0.7);
      ctx.lineWidth = width + 2 * Math.max(1, m.dpr);
      ctx.stroke();
    }
    disc(ctx, w / 2, h / 2, r);
    ctx.strokeStyle = rgba(color);
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
  };
}

// --- The sea ---------------------------------------------------------------------------------------

/** One long, faint swell line for the sea behind the board. */
export function paintSwell(ctx: CanvasRenderingContext2D, w: number, h: number, palette: Palette): void {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  // A wide ellipse made by squashing a circle.
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, h / w);
  ctx.fillStyle = radial(ctx, 0, 0, w / 2, [
    [0, rgba(palette.seaSoft, 1)],
    [0.6, rgba(palette.seaSoft, 0.5)],
    [1, rgba(palette.seaSoft, 0)],
  ]);
  ctx.fillRect(-w / 2, -w / 2, w, w);
  ctx.restore();
}

/**
 * Plain sea that thins out from left to right. Laid over one end of a swell band (and mirrored
 * over the other), it lets the band fade away before the side of the stage.
 */
export function paintSeaVeil(ctx: CanvasRenderingContext2D, w: number, h: number, palette: Palette): void {
  ctx.clearRect(0, 0, w, h);
  const fade = ctx.createLinearGradient(0, 0, w, 0);
  for (const [at, keep] of EDGE_FADE_STOPS) fade.addColorStop(at, rgba(palette.sea, 1 - keep));
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);
}

// --- The glow under the line -----------------------------------------------------------------------

/** How far the glow reaches either side of the line's centre, in line widths. */
export const LINE_GLOW_REACH = 1.45;

/**
 * Strokes the soft glow of the line: a handful of wide, faint, round-jointed strokes on top of each
 * other (no filter, no blur). One stroke covers the whole path, so the glow is even where the line
 * turns or runs beside itself. `points` is x0, y0, x1, y1, ... in the context's own units and
 * `lineWidth` is the width of the line itself in those units. Points from index `dimFrom` on are
 * drawn fainter (the tail a hint says to give up).
 */
export function paintLineGlow(
  ctx: CanvasRenderingContext2D,
  points: readonly number[],
  count: number,
  lineWidth: number,
  glass: number,
  strength: number,
  dimFrom: number,
): void {
  if (count < 1) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const bright = Math.min(count, Math.max(1, dimFrom));
  const layers = 6;
  for (let layer = 0; layer < layers; layer++) {
    const reach = LINE_GLOW_REACH - (layer * (LINE_GLOW_REACH - 0.62)) / (layers - 1);
    ctx.lineWidth = lineWidth * reach * 2;
    ctx.strokeStyle = rgba(glass, 0.05 * strength);
    tracePath(ctx, points, 0, bright);
    ctx.stroke();
    if (bright < count) {
      ctx.strokeStyle = rgba(glass, 0.016 * strength);
      tracePath(ctx, points, bright - 1, count);
      ctx.stroke();
    }
  }
}

function tracePath(ctx: CanvasRenderingContext2D, points: readonly number[], from: number, to: number): void {
  ctx.beginPath();
  ctx.moveTo(points[from * 2], points[from * 2 + 1]);
  if (to - from === 1) ctx.lineTo(points[from * 2] + 0.01, points[from * 2 + 1]);
  for (let i = from + 1; i < to; i++) ctx.lineTo(points[i * 2], points[i * 2 + 1]);
}
