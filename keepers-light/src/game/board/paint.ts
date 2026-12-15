import type { Palette } from '../palette';
import { mix, rgba } from '../shared/color';
import type { FadeSpan } from './edge';
import { EDGE_FADE_STOPS } from './edge';
import type { Metrics } from './layout';
import { TAU, WHITE, diamond, disc, oval, polygon, radial, roundedRect } from './shapes';

/**
 * The marks of the board and the light on it, drawn with Canvas 2D. Nothing here runs per frame:
 * the painters fill textures (the sprite atlas, the pools of light, the glow under the line) when
 * a board is loaded, the stage is resized or the look changes, and the scene then moves those
 * textures around. The still picture of the island itself is land.ts. There are no image files;
 * this and land.ts are all of the game's board art.
 *
 * Shapes carry the meaning, colour only supports it: the keeper is a cottage, a lantern a standing
 * lantern whose diamond pane is hollow with cross bars when dark and filled with six rays when lit
 * (the rare lantern's pane is a four-point star), a mirror is a diagonal bar of tin, a bridge is
 * planks between rails over water, fog is three wavy lines, a cut-off tile has a dashed outline.
 * Every colour is painted in: the 2D renderer does not tint.
 */

export interface PaintLook {
  palette: Palette;
  /** Lamp-glass colour of the line and of lit lanterns. */
  glass: number;
  highContrast: boolean;
  m: Metrics;
}

/** The light colour at the heart of the line. */
export function coreColor(glass: number): number {
  return mix(glass, WHITE, 0.6);
}

/** The light tone of a glass: the middle of a lit pane, the edge of the ghost's lamp (Appendix B). */
export function lightTone(glass: number): number {
  return mix(glass, WHITE, 0.35);
}

/** A dark companion for outlines around glass-coloured shapes, so they read on the line and on tiles alike. */
function inkFor(look: PaintLook): number {
  return look.highContrast ? 0x000000 : look.palette.sea;
}

/** Corner radius of the land's outer corners, in tiles: the coast, and the patch under a cut-off tile. */
export const COAST_RADIUS = 0.2;

// --- The standing lantern and the cottage -----------------------------------------------------------

/** The six rays of a lit lantern, as directions across and down from its pane (shares of the pane's half width and height). */
const RAYS: readonly (readonly [number, number])[] = [
  [1, -0.15],
  [-1, -0.15],
  [0.8, -0.85],
  [-0.8, -0.85],
  [0.8, 0.6],
  [-0.8, 0.6],
];

/** The lantern's pane is centred this far above its tile's centre, in tiles. */
export const PANE_RISE = 0.02;

/** A four-point star filling the pane's box: points on the axes, pinched in on the diagonals. */
function starPane(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  const pinch = 0.34;
  polygon(ctx, [cx, cy - ry, cx + rx * pinch, cy - ry * pinch, cx + rx, cy, cx + rx * pinch, cy + ry * pinch, cx, cy + ry, cx - rx * pinch, cy + ry * pinch, cx - rx, cy, cx - rx * pinch, cy - ry * pinch]);
}

/**
 * A standing lantern on the tile centred on (cx, cy): its shadow on the stone, a foot and a small
 * roof of dark iron with a pale edge, two frame bars, a ring on top, and its pane. Dark: the pane
 * is hollow, crossed by two bars, in a pale frame (#c4d0dc: 4.9:1 or more on every shade of the
 * stone). Lit: the pane is filled from white through the light tone to the glass, with six short
 * rays, and the edges take a little of the light. `rare`: the colour of a rare lantern, whose pane
 * is a four-point star. It stands 0.68 of a tile tall, its foot 0.28 of a tile below the centre.
 */
export function paintStandingLantern(ctx: CanvasRenderingContext2D, cx: number, cy: number, look: PaintLook, lit: boolean, rare: number | null): void {
  const { m, palette } = look;
  const t = m.tile;
  const px = m.dpr;
  const hc = look.highContrast;
  const base = cy + 0.28 * t;
  const gy = cy - PANE_RISE * t;
  const rx = 0.15 * t;
  const ry = 0.22 * t;
  const iron = mix(palette.groove, palette.deep, 0.5);
  const glass = rare ?? look.glass;
  // A lit lantern's edges are one pixel wider, so that it covers the dark one under it in the island picture.
  const edge = Math.max(px, 0.016 * t) * (hc ? 1.4 : 1) + (lit ? 1 : 0);
  const pane = (grow: number): void => (rare === null ? diamond(ctx, cx, gy, rx + grow, ry + grow) : starPane(ctx, cx, gy, rx + grow, ry + grow));

  // The shadow falls to the lower right: the moon is up to the left.
  oval(ctx, cx + 0.05 * t, base + 0.02 * t, 0.2 * t, 0.055 * t);
  ctx.fillStyle = rgba(0x050a12, 0.55);
  ctx.fill();

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.fillStyle = rgba(iron);
  ctx.strokeStyle = rgba(lit && !hc ? mix(palette.fogDim, glass, 0.3) : palette.frame);
  ctx.lineWidth = edge;
  polygon(ctx, [cx - rx * 1.05, base, cx - rx * 0.75, gy + ry * 0.92, cx + rx * 0.75, gy + ry * 0.92, cx + rx * 1.05, base]);
  ctx.fill();
  ctx.stroke();
  polygon(ctx, [cx - rx * 1.15, gy - ry * 0.86, cx, gy - ry * 1.42, cx + rx * 1.15, gy - ry * 0.86]);
  ctx.fill();
  ctx.stroke();
  disc(ctx, cx, gy - ry * 1.6, 0.03 * t);
  ctx.stroke();

  ctx.strokeStyle = rgba(iron);
  ctx.lineWidth = Math.max(1.5 * px, 0.028 * t) + (lit ? 1 : 0);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(cx + side * rx * 0.95, gy - ry * 0.86);
    ctx.lineTo(cx + side * rx * 0.95, gy + ry * 0.92);
  }
  ctx.stroke();

  if (lit) {
    ctx.strokeStyle = rgba(glass);
    ctx.lineWidth = Math.max(1.6 * px, 0.032 * t) * (hc ? 1.3 : 1);
    ctx.beginPath();
    for (const [dx, dy] of RAYS) {
      ctx.moveTo(cx + dx * rx * 1.6, gy + dy * ry * 1.15);
      ctx.lineTo(cx + dx * rx * 2.25, gy + dy * ry * 1.55);
    }
    ctx.stroke();
    // A dark rim round the glass, so that it reads on the line's light.
    pane(1.5 * px + 1);
    ctx.fillStyle = rgba(0x281606, hc ? 0.9 : 0.65);
    ctx.fill();
    pane(0);
    ctx.fillStyle = radial(ctx, cx, gy, ry, [
      [0, rgba(WHITE)],
      [0.45, rgba(lightTone(glass))],
      [1, rgba(glass)],
    ]);
    ctx.fill();
    return;
  }

  pane(0);
  ctx.fillStyle = rgba(palette.groove);
  ctx.fill();
  ctx.strokeStyle = rgba(rare ?? palette.frame);
  ctx.lineWidth = Math.max(2 * px, 0.032 * t) * (hc ? 1.25 : 1);
  ctx.stroke();
  // Cross bars in the hollow pane, and a glint of moonlight on the glass.
  ctx.lineWidth = px;
  ctx.strokeStyle = rgba(palette.fogDim, hc ? 0.9 : 0.55);
  ctx.beginPath();
  ctx.moveTo(cx, gy - ry);
  ctx.lineTo(cx, gy + ry);
  ctx.moveTo(cx - rx, gy);
  ctx.lineTo(cx + rx, gy);
  ctx.stroke();
  ctx.strokeStyle = rgba(palette.moon, 0.6);
  ctx.beginPath();
  ctx.moveTo(cx - rx * 0.5, gy - ry * 0.12);
  ctx.lineTo(cx - rx * 0.18, gy - ry * 0.5);
  ctx.stroke();
}

/**
 * The keeper's cottage on the tile centred on (cx, cy): a dark house with a pale outline, a
 * chimney, a door in the glass colour with its light spilling onto the stone, and two lit windows.
 */
function paintCottage(ctx: CanvasRenderingContext2D, cx: number, cy: number, look: PaintLook): void {
  const { m, palette } = look;
  const t = m.tile;
  const hc = look.highContrast;
  const y = cy + 0.08 * t;
  const w = 0.46 * t;
  const h = 0.28 * t;
  const roof = 0.22 * t;
  const glass = look.glass;

  oval(ctx, cx + 0.04 * t, y + h * 0.55, w * 0.62, 0.07 * t);
  ctx.fillStyle = rgba(0x050a12, 0.5);
  ctx.fill();
  // The light from the door, on the stone in front of it.
  ctx.fillStyle = radial(ctx, cx, y + h / 2, 0.16 * t, [
    [0, rgba(lightTone(glass), 0.5)],
    [1, rgba(lightTone(glass), 0)],
  ]);
  ctx.fillRect(cx - 0.16 * t, y + h / 2 - 0.16 * t, 0.32 * t, 0.32 * t);

  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(1.2 * m.dpr, 0.018 * t) * (hc ? 1.4 : 1);
  ctx.strokeStyle = hc ? rgba(palette.frame) : rgba(palette.fogDim, 0.85);
  ctx.fillStyle = rgba(palette.groove);
  ctx.beginPath();
  ctx.rect(cx - w / 2, y - h / 2, w, h);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = rgba(mix(palette.groove, palette.stoneLow, 0.5));
  polygon(ctx, [cx - w * 0.62, y - h / 2 + m.dpr, cx, y - h / 2 - roof, cx + w * 0.62, y - h / 2 + m.dpr]);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.rect(cx + w * 0.22, y - h / 2 - roof * 0.85, w * 0.12, roof * 0.5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = rgba(glass);
  ctx.fillRect(cx - w * 0.09, y - h * 0.02, w * 0.18, h * 0.52);
  ctx.fillStyle = rgba(lightTone(glass));
  ctx.fillRect(cx + w * 0.2, y - h * 0.22, w * 0.16, w * 0.16);
  ctx.fillRect(cx - w * 0.36, y - h * 0.22, w * 0.16, w * 0.16);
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

/**
 * The colour of the line's rim: the stone's grooves. It is opaque, so that where a segment and a
 * joint overlap the rim is not darker (a translucent rim would show a dark knot at every turn).
 */
export function lineRimColor(palette: Palette): number {
  return palette.groove;
}

/** The keeper: a cottage with lit windows and a glowing door. */
export function keeperPainter(look: PaintLook): Painter {
  return (ctx, w, h) => paintCottage(ctx, w / 2, h / 2, look);
}

/** A lit lantern, standing, its pane filled and six rays round it. */
export function lanternPainter(look: PaintLook): Painter {
  return (ctx, w, h) => paintStandingLantern(ctx, w / 2, h / 2, look, true, null);
}

/** A lit rare lantern: the same, its pane a four-point star in the rare colour. */
export function rarePainter(look: PaintLook, color: number): Painter {
  return (ctx, w, h) => paintStandingLantern(ctx, w / 2, h / 2, look, true, color);
}

/**
 * The mark of an unlit lantern that stands under fog: the dark standing lantern of the island
 * picture once more (the star, for a rare lantern), for a sprite that lies ABOVE the veil and the
 * mist, so that the lantern is the same sign with or without fog.
 */
export function fogLanternPainter(look: PaintLook, rare: number | null): Painter {
  return (ctx, w, h) => paintStandingLantern(ctx, w / 2, h / 2, look, false, rare);
}

/**
 * A mirror: a thick bar of tin from corner to corner, brightest in its middle, with a dark edge
 * and its shadow on the stone, down and to the right. `back`: a '\' mirror, from the north-west
 * corner to the south-east one (its own frame: a flipped sprite would throw its shadow left).
 */
export function mirrorPainter(look: PaintLook, back: boolean): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const t = m.tile;
    const reach = t * 0.25;
    const turn = back ? -1 : 1;
    const x1 = w / 2 - reach * turn;
    const y1 = h / 2 + reach;
    const x2 = w / 2 + reach * turn;
    const y2 = h / 2 - reach;
    const width = Math.max(3, Math.round(t * 0.15));
    const bar = (dx: number, dy: number): void => {
      ctx.beginPath();
      ctx.moveTo(x1 + dx, y1 + dy);
      ctx.lineTo(x2 + dx, y2 + dy);
    };

    ctx.lineCap = 'round';
    ctx.strokeStyle = rgba(palette.deep, 0.45);
    ctx.lineWidth = width;
    bar(t * 0.06, t * 0.08);
    ctx.stroke();

    ctx.strokeStyle = rgba(inkFor(look), 0.85);
    ctx.lineWidth = width + 2 * Math.max(1.5, m.dpr * 1.5);
    bar(0, 0);
    ctx.stroke();

    if (look.highContrast) {
      ctx.strokeStyle = rgba(WHITE);
    } else {
      const tin = ctx.createLinearGradient(x1, y1, x2, y2);
      tin.addColorStop(0, rgba(mix(palette.fogDim, WHITE, 0.12)));
      tin.addColorStop(0.5, rgba(mix(palette.fog, WHITE, 0.5)));
      tin.addColorStop(1, rgba(mix(palette.fogDim, WHITE, 0.3)));
      ctx.strokeStyle = tin;
    }
    ctx.lineWidth = width;
    bar(0, 0);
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
    for (const [color, lineWidth] of [
      [rgba(inkFor(look), 0.85), width + 2 * Math.max(1.5, m.dpr * 1.5)],
      [rgba(look.highContrast ? WHITE : palette.fog), width],
    ] as const) {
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

// --- The pools of light --------------------------------------------------------------------------

/**
 * The light a lit lantern throws: a pool on the stone, squashed as the stone is seen from above
 * the sea, its middle a little below the lantern, plus the lamp's own light round its pane. The
 * picture stands for an area GLOW_SPAN tiles wide, no wider than it has to be: it is drawn with
 * additive blending, and every pixel of it costs fill rate on a phone. Painted small and
 * stretched: it has no detail to lose. Every lantern has its own picture, because each stands
 * somewhere else in the stage and loses a different part of its light to the stage's edges.
 */
export const GLOW_SPAN = 3.8;
export const GLOW_PX = 128;

/** A lit lantern's pool breathes: it swells to this many times its size and back. */
export const GLOW_BREATH = 1.05;

/** The pool: 1.6 tiles round across and 1.15 down (a circle squashed to 0.72), 0.22 of a tile below the lantern's centre. */
export const POOL = { radius: 1.6, squash: 0.72, drop: 0.22 } as const;
/** The pool's strength at its middle; high contrast keeps it fainter, so rims and frames under it keep their contrast. */
export const POOL_ALPHA = 0.42;
export const POOL_ALPHA_HIGH_CONTRAST = 0.25;

/** For each side of the stage, where its fading band falls in a pool's picture (see edge.ts), or null where it does not. */
export interface GlowFades {
  left: FadeSpan | null;
  top: FadeSpan | null;
  right: FadeSpan | null;
  bottom: FadeSpan | null;
}

/**
 * Paints one lantern's pool into the square of GLOW_PX pixels at (x, y), replacing what was there:
 * the pool and the lamp's light, then the stage's edges taken out of them, so that the light is
 * gone where the canvas ends instead of being cut off there.
 */
export function paintPool(ctx: CanvasRenderingContext2D, x: number, y: number, color: number, highContrast: boolean, fades: GlowFades): void {
  const size = GLOW_PX;
  const half = size / 2;
  const tile = size / GLOW_SPAN;
  const strength = (highContrast ? POOL_ALPHA_HIGH_CONTRAST : POOL_ALPHA) / POOL_ALPHA;
  ctx.save();
  ctx.translate(x, y);
  // Browsers disagree on how far 'destination-in' reaches outside the shape drawn; inside a clip they agree.
  ctx.beginPath();
  ctx.rect(0, 0, size, size);
  ctx.clip();
  ctx.clearRect(0, 0, size, size);

  const reach = POOL.radius * tile;
  ctx.save();
  ctx.translate(half, half + POOL.drop * tile);
  ctx.scale(1, POOL.squash);
  ctx.fillStyle = radial(ctx, 0, 0, reach, [
    [0, rgba(color, POOL_ALPHA * strength)],
    [0.3, rgba(color, 0.2 * strength)],
    [0.65, rgba(color, 0.06 * strength)],
    [1, rgba(color, 0)],
  ]);
  ctx.fillRect(-reach, -reach, 2 * reach, 2 * reach);
  ctx.restore();

  ctx.fillStyle = radial(ctx, half, half - 0.06 * tile, 0.6 * tile, [
    [0, rgba(coreColor(color), 0.6 * strength)],
    [0.4, rgba(color, 0.24 * strength)],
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
 * What lies under a cut-off tile: the colour of the grooves over the tile's whole square, its
 * corners rounded like the coast's (so it never shows past the island's outline). Laid over a
 * tile in the island picture it hides that tile, so that a copy of it can move and dim on top.
 */
export function bedPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    roundedRect(ctx, (w - m.tile) / 2, (h - m.tile) / 2, m.tile, m.tile, m.tile * COAST_RADIUS);
    ctx.fillStyle = rgba(palette.groove);
    ctx.fill();
  };
}

/**
 * The still mark of a tile the line has cut off: a dashed outline of the tile, 2 CSS px of moon
 * white. Dashes set it apart from the solid outlines of hints and the spotlight, and it reads
 * without colour or motion.
 */
export function cutOffPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const line = 2 * m.dpr;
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
    ctx.strokeStyle = rgba(palette.moon, look.highContrast ? 1 : 0.7);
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
      ? [
          [rgba(0x000000, 0.8), Math.max(3, t * 0.1)],
          [rgba(WHITE), Math.max(2, t * 0.06)],
        ]
      : [
          [rgba(palette.sea, 0.35), Math.max(3, t * 0.085)],
          [rgba(palette.fog, 0.92), Math.max(2, t * 0.05)],
        ];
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

/** A soft round blob of drifting mist. */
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
    const r = w / 2;
    polygon(ctx, [w / 2, h / 2 - r, w / 2 + r * 0.14, h / 2 - r * 0.14, w / 2 + r, h / 2, w / 2 + r * 0.14, h / 2 + r * 0.14, w / 2, h / 2 + r, w / 2 - r * 0.14, h / 2 + r * 0.14, w / 2 - r, h / 2, w / 2 - r * 0.14, h / 2 - r * 0.14]);
    ctx.fillStyle = radial(ctx, w / 2, h / 2, r, [
      [0, rgba(WHITE)],
      [0.5, rgba(mix(color, WHITE, 0.4))],
      [1, rgba(color)],
    ]);
    ctx.fill();
  };
}

/** The ghost's lamp is this many tiles round. */
export const GHOST_RADIUS = 0.26;

/**
 * The ghost: the keeper's lamp, an orb from #fff4de through the glass's light tone to nothing,
 * GHOST_RADIUS tiles round. High contrast rings it, so that it reads without its glow.
 */
export function ghostPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const { m, palette } = look;
    const r = m.tile * GHOST_RADIUS;
    const tone = lightTone(look.glass);
    ctx.fillStyle = radial(ctx, w / 2, h / 2, r, [
      [0, rgba(palette.hot)],
      [0.45, rgba(tone, 0.8)],
      [1, rgba(tone, 0)],
    ]);
    ctx.fillRect(0, 0, w, h);
    if (look.highContrast) {
      disc(ctx, w / 2, h / 2, r * 0.78);
      ctx.strokeStyle = rgba(WHITE);
      ctx.lineWidth = Math.max(1.5 * m.dpr, m.tile * 0.025);
      ctx.stroke();
    }
  };
}

/**
 * A puff of the ghost's warm trail: from #fff4de at its heart through the glass's light tone to
 * nothing. Mostly light tone: faint as the trail is, a whiter puff would read grey on the stone.
 */
export function trailPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    const tone = lightTone(look.glass);
    ctx.fillStyle = radial(ctx, w / 2, h / 2, w / 2, [
      [0, rgba(look.palette.hot)],
      [0.25, rgba(tone)],
      [0.6, rgba(look.glass, 0.5)],
      [1, rgba(look.glass, 0)],
    ]);
    ctx.fillRect(0, 0, w, h);
  };
}

/** The glow that rises over an unlit lantern's pane as the ghost passes it: light, and nothing more. */
export function previewPainter(look: PaintLook): Painter {
  return (ctx, w, h) => {
    ctx.fillStyle = radial(ctx, w / 2, h / 2, w / 2, [
      [0, rgba(look.palette.hot)],
      [0.4, rgba(lightTone(look.glass), 0.6)],
      [1, rgba(look.glass, 0)],
    ]);
    ctx.fillRect(0, 0, w, h);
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
