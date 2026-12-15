import { hash32 } from '../../core/rng';
import { paintTowerAt } from '../island/paint';
import type { IslandLook } from '../island/paint';
import { paletteFor } from '../palette';
import type { Palette } from '../palette';
import { mix, rgba } from '../shared/color';

/**
 * The night behind every board: a sky with stars and a crescent moon, haze on the horizon, a dark
 * sea with swell and a moon path, and the lighthouse standing on the horizon.
 *
 * It is one still picture on a DOM canvas of its own under the game's (transparent) canvas,
 * painted once per stage size, pixel ratio and contrast, and never per frame or per board. Only a
 * few sprites in the board scene move over it (twinkles and glints, see BoardScene).
 *
 * The frame of the night is also the frame of the board: skyFrame() fixes the horizon, the tower
 * and the column for a stage size, and layout.ts fits the board under them, so the horizon and
 * the lighthouse never move between boards.
 *
 * Units: CSS pixels of the stage throughout. The painter scales by the pixel ratio itself.
 */

export type SkyMode = 'over' | 'beside' | 'short';

export interface SkyFrame {
  /** The stage. */
  width: number;
  height: number;
  /** Distance of the horizon from the top of the stage. */
  horizon: number;
  /** The column the board is centred in: the stage's middle, at most COLUMN_CSS wide. */
  column: { left: number; width: number };
  /** The tower's foot (on the horizon) and its height. */
  tower: { x: number; y: number; height: number };
  /** The centre of the lamp room. */
  lamp: { x: number; y: number };
  moon: { x: number; y: number; r: number };
  /**
   * Where the tower stands: over the column (a phone), beside it in the margin (a wide stage), or
   * near the right edge of a short stage (a phone held sideways), where the board may cover the sky.
   */
  mode: SkyMode;
}

export interface Star {
  x: number;
  y: number;
  /** Radius. */
  r: number;
  alpha: number;
}

export interface NightLook {
  highContrast: boolean;
  /** Canvas pixels per CSS pixel. */
  dpr: number;
}

/** The board and the controls keep to a column this wide; the night spans the whole stage. */
export const COLUMN_CSS = 520;
/** The horizon is this share of the stage height down, within the bounds. */
const HORIZON_SHARE = 0.19;
const HORIZON_MIN = 44;
const HORIZON_MAX = 150;
/** The tower is this share of the horizon's height tall, within the bounds. */
const TOWER_SHARE = 0.92;
const TOWER_MIN = 36;
const TOWER_MAX = 112;
/** The lamp room's centre, as a share of the tower's height above its foot (the island painter's tower). */
const LAMP_SHARE = 0.78;
/** A stage at least this much wider than tall, and lower than SHORT_HEIGHT, is a phone held sideways. */
const SHORT_ASPECT = 1.15;
const SHORT_HEIGHT = 420;
/** The tower stands beside the column when the margin there is at least this wide. */
const BESIDE_MARGIN = 72;

/** Stars over a phone's sky (390 x 108): before those near the moon are left out. Wider skies get as many per pixel. */
const STARS_PER_PHONE = 100;
const PHONE_SKY = 390 * 108;
/** No star within this many moon radii of the moon's centre. */
const MOON_CLEAR = 4;
const STAR_SEED = 0x51a7;
/** The sprites that twinkle over the brightest painted stars (BoardScene). */
export const TWINKLES = 7;
/** The glints that drift on the moon path (BoardScene). */
export const GLINTS = 3;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** A number in [0, 1) from integers: the same on every engine (see core/rng.ts). */
function unit(...values: number[]): number {
  return hash32(...values) / 4294967296;
}

/** The frame of the night for a stage of `stage` CSS pixels. Pure; the same stage always gives the same frame. */
export function skyFrame(stage: { width: number; height: number }): SkyFrame {
  const { width, height } = stage;
  const columnWidth = Math.min(width, COLUMN_CSS);
  const columnLeft = (width - columnWidth) / 2;
  const horizon = clamp(Math.round(HORIZON_SHARE * height), HORIZON_MIN, HORIZON_MAX);
  const towerHeight = clamp(Math.round(TOWER_SHARE * horizon), TOWER_MIN, TOWER_MAX);
  const lampY = horizon - Math.round(LAMP_SHARE * towerHeight);
  const mode: SkyMode = width >= SHORT_ASPECT * height && height < SHORT_HEIGHT ? 'short' : columnLeft >= BESIDE_MARGIN ? 'beside' : 'over';
  const towerX = Math.round(
    mode === 'short' ? width - Math.max(28, 0.06 * width) : mode === 'beside' ? columnLeft + columnWidth + columnLeft / 2 : columnLeft + 0.8 * columnWidth,
  );
  return {
    width,
    height,
    horizon,
    column: { left: columnLeft, width: columnWidth },
    tower: { x: towerX, y: horizon, height: towerHeight },
    lamp: { x: towerX, y: lampY },
    moon: {
      x: Math.round(mode === 'beside' ? columnLeft / 2 : columnLeft + 0.15 * columnWidth),
      y: Math.round(0.45 * horizon),
      r: clamp(Math.round(0.09 * horizon), 7, 14),
    },
    mode,
  };
}

/**
 * The stars of a frame's sky, from a fixed seed: about 90 over a phone, as many per pixel over a
 * wider sky, more of them high up and dimmer toward the horizon, none near the moon.
 */
export function starsFor(frame: SkyFrame): Star[] {
  const { width, horizon, moon } = frame;
  const count = Math.round((STARS_PER_PHONE * width * horizon) / PHONE_SKY);
  const clear = MOON_CLEAR * moon.r;
  const stars: Star[] = [];
  for (let i = 0; i < count; i++) {
    const x = unit(STAR_SEED, i, 0) * width;
    // Squeezed toward the top: the sky near the horizon is hazy.
    const y = Math.pow(unit(STAR_SEED, i, 1), 1.35) * horizon * 0.93;
    if (Math.hypot(x - moon.x, y - moon.y) < clear) continue;
    const near = y / horizon;
    // Most stars are small; a few are big.
    const r = 0.6 + Math.pow(unit(STAR_SEED, i, 2), 2.2);
    const alpha = clamp((0.4 + 0.4 * unit(STAR_SEED, i, 3)) * (1 - 0.55 * near), 0.25, 0.8);
    stars.push({ x, y, r, alpha });
  }
  return stars;
}

/** The tower's box, with a little room round it: no twinkle may sit in front of the tower. */
function inTowerBox(frame: SkyFrame, x: number, y: number): boolean {
  const { tower } = frame;
  return Math.abs(x - tower.x) <= tower.height * 0.36 && y >= tower.y - tower.height * 1.05;
}

/** The stars that twinkle: the brightest of `stars` (painted ones, so a twinkle always has its star) clear of the tower. */
export function twinkleStars(frame: SkyFrame, stars: readonly Star[]): Star[] {
  return stars
    .filter((star) => star.y < frame.horizon && !inTowerBox(frame, star.x, star.y))
    .sort((a, b) => b.alpha * b.r - a.alpha * a.r || a.x - b.x)
    .slice(0, TWINKLES);
}

/** Where the moon path runs: from just under the horizon to 60% of the way down the sea. */
function moonPathRows(frame: SkyFrame): { top: number; bottom: number } {
  const top = frame.horizon + 2;
  return { top, bottom: frame.horizon + (frame.height - frame.horizon) * 0.6 };
}

/** Points on the moon path for the glints, spread along it. */
export function glintSpots(frame: SkyFrame): { x: number; y: number }[] {
  const { top, bottom } = moonPathRows(frame);
  const spots: { x: number; y: number }[] = [];
  for (let i = 0; i < GLINTS; i++) {
    const along = (i + 0.6) / (GLINTS + 0.4);
    const y = top + (bottom - top) * along * along;
    const spread = 4 + (y - top) * 0.18;
    spots.push({ x: frame.moon.x + (unit(STAR_SEED, i, 7) - 0.5) * spread, y });
  }
  return spots;
}

/**
 * The tower far away on the horizon is the Island tab's tower (island/paint.ts) in colours of its
 * own, as the mock has it: a body of moonlit stone (the painter darkens it by a fifth) with dark
 * bands, a dark gallery and a muted edge, so the board stays the brightest thing on the stage.
 */
function farTowerLook(highContrast: boolean, dpr: number): IslandLook {
  const palette = paletteFor(highContrast);
  const outline = highContrast ? palette.moon : mix(palette.rim, palette.stoneLow, 0.3);
  const far: Palette = {
    ...palette,
    slate: palette.groove,
    slateDeep: palette.stoneHigh,
    slateLight: mix(palette.cliffFoot, palette.groove, 0.5),
    fog: outline,
    fogDim: outline,
  };
  return { palette: far, glass: palette.amber, highContrast, px: 1 / dpr };
}

/** A soft round glow. */
function halo(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: number, alpha: number): void {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(0.4, rgba(color, alpha * 0.4));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** The crescent: the moon's disc less a slightly smaller disc offset up and to the right. */
function paintMoon(ctx: CanvasRenderingContext2D, frame: SkyFrame, palette: Palette, highContrast: boolean): void {
  const { x, y, r } = frame.moon;
  const cutX = x + r * 0.45;
  const cutY = y - r * 0.18;
  const cutR = r * 0.9;
  halo(ctx, x, y, r * 4, palette.moon, 0.1);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.beginPath();
  ctx.rect(x - r - 1, y - r - 1, r * 2 + 2, r * 2 + 2);
  ctx.arc(cutX, cutY, cutR, 0, Math.PI * 2);
  ctx.fillStyle = rgba(palette.moon, 1);
  ctx.fill('evenodd');
  if (highContrast) {
    // The crescent's inner edge: the cut circle where it lies on the moon.
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(palette.moon, 1);
    ctx.beginPath();
    ctx.arc(cutX, cutY, cutR, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  if (highContrast) {
    // Its outer edge: the moon's circle where the cut does not cover it.
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - r - 3, y - r - 3, r * 2 + 6, r * 2 + 6);
    ctx.arc(cutX, cutY, cutR, 0, Math.PI * 2);
    ctx.clip('evenodd');
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = rgba(palette.moon, 1);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function paintStars(ctx: CanvasRenderingContext2D, frame: SkyFrame, palette: Palette): void {
  // One fill per step of brightness, not one per star.
  const steps = new Map<number, Star[]>();
  for (const star of starsFor(frame)) {
    const step = Math.round(star.alpha * 20);
    const list = steps.get(step);
    if (list) list.push(star);
    else steps.set(step, [star]);
  }
  for (const [step, stars] of [...steps].sort((a, b) => a[0] - b[0])) {
    ctx.fillStyle = rgba(palette.moon, step / 20);
    ctx.beginPath();
    for (const star of stars) {
      ctx.moveTo(star.x + star.r, star.y);
      ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  // The few biggest stars high in the sky have faint spikes.
  ctx.lineWidth = 0.7;
  ctx.strokeStyle = rgba(palette.moon, 0.22);
  ctx.beginPath();
  for (const star of starsFor(frame)) {
    if (star.r < 1.35 || star.y > frame.horizon * 0.6) continue;
    ctx.moveTo(star.x - 3.5, star.y);
    ctx.lineTo(star.x + 3.5, star.y);
    ctx.moveTo(star.x, star.y - 3.5);
    ctx.lineTo(star.x, star.y + 3.5);
  }
  ctx.stroke();
}

/** The first row of swell lies SWELL_STEP pixels under the one at the horizon; each row after that is SWELL_GROWTH times further on. */
const SWELL_STEP = 2.6;
const SWELL_GROWTH = 1.085;

/**
 * Rows of short arcs: close and fine at the horizon, longer, wider and further apart toward the
 * viewer, the rows spaced as the mock spaces them. One stroke for each row.
 */
function paintSwell(ctx: CanvasRenderingContext2D, frame: SkyFrame, palette: Palette, highContrast: boolean): void {
  const { width, height, horizon } = frame;
  const sea = height - horizon;
  const across = width / 390;
  ctx.lineCap = 'round';
  let row = 0;
  for (let y = horizon + 3, step = SWELL_STEP; y < height; y += step, step *= SWELL_GROWTH, row++) {
    const depth = (y - horizon) / sea;
    const strokes = Math.round((3 + 4 * unit(STAR_SEED, row, 20)) * across);
    ctx.lineWidth = 0.8 + 1.2 * depth;
    ctx.strokeStyle = rgba(palette.swell, highContrast ? 0.2 : 0.28 + 0.42 * unit(STAR_SEED, row, 21));
    ctx.beginPath();
    for (let k = 0; k < strokes; k++) {
      const x = unit(STAR_SEED, row, k, 22) * width;
      const length = 5 + unit(STAR_SEED, row, k, 23) * (8 + 46 * depth);
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + length / 2, y - 1.2 - 1.6 * depth, x + length, y);
    }
    ctx.stroke();
  }
}

/** The moon's light on the water: short strokes under the moon, the band widening toward the viewer. */
function paintMoonPath(ctx: CanvasRenderingContext2D, frame: SkyFrame, palette: Palette): void {
  const { top, bottom } = moonPathRows(frame);
  ctx.lineWidth = 1;
  ctx.lineCap = 'round';
  for (let y = top, i = 0; y < bottom; i++) {
    const along = (y - top) / (bottom - top);
    const spread = 4 + i * 1.3;
    const length = 4 + unit(STAR_SEED, i, 30) * (6 + i * 0.7);
    const x = frame.moon.x + (unit(STAR_SEED, i, 31) - 0.5) * spread * 2;
    ctx.strokeStyle = rgba(palette.fogDim, (0.22 - 0.12 * along) * (0.7 + 0.3 * unit(STAR_SEED, i, 32)));
    ctx.beginPath();
    ctx.moveTo(x - length / 2, y);
    ctx.lineTo(x + length / 2, y);
    ctx.stroke();
    y += 2.2 + i * 0.22;
  }
}

/** The low rock the far tower stands on, a dark hump on the horizon with moonlight on its left slope. */
function paintFarRock(ctx: CanvasRenderingContext2D, frame: SkyFrame, palette: Palette): void {
  const { x, y, height: h } = frame.tower;
  ctx.fillStyle = rgba(mix(palette.deep, palette.seaMid, 0.5), 1);
  ctx.beginPath();
  ctx.moveTo(x - h * 1.05, y + 2);
  ctx.quadraticCurveTo(x - h * 0.5, y - h * 0.07, x - h * 0.16, y - h * 0.01);
  ctx.lineTo(x + h * 0.2, y - h * 0.02);
  ctx.quadraticCurveTo(x + h * 0.62, y + h * 0.03, x + h * 1.1, y + 2);
  ctx.closePath();
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = rgba(mix(palette.rim, palette.haze, 0.5), 0.6);
  ctx.beginPath();
  ctx.moveTo(x - h * 0.7, y + h * 0.02);
  ctx.quadraticCurveTo(x - h * 0.4, y - h * 0.05, x - h * 0.16, y - h * 0.01);
  ctx.stroke();
}

/**
 * Paints the whole night on a canvas of frame.width x frame.height CSS pixels at `look.dpr`.
 * Back to front: sky, stars, moon, haze, sea, swell, moon path, the far rock and the tower with
 * its lamp room dark (the lighthouse's light is the board scene's, over it).
 */
export function paintBackdrop(ctx: CanvasRenderingContext2D, frame: SkyFrame, look: NightLook): void {
  const palette = paletteFor(look.highContrast);
  const { width, height, horizon } = frame;
  ctx.setTransform(look.dpr, 0, 0, look.dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, rgba(palette.zenith, 1));
  sky.addColorStop(0.7, rgba(palette.sky, 1));
  sky.addColorStop(1, rgba(palette.haze, 1));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, horizon + 1);

  paintStars(ctx, frame, palette);
  paintMoon(ctx, frame, palette, look.highContrast);

  // Haze over the horizon. The sea, painted next, cuts it off at the horizon line.
  const haze = ctx.createLinearGradient(0, horizon - 20, 0, horizon + 6);
  haze.addColorStop(0, rgba(palette.haze, 0));
  haze.addColorStop(0.75, rgba(mix(palette.haze, palette.swell, 0.6), look.highContrast ? 0.3 : 0.55));
  haze.addColorStop(1, rgba(palette.haze, 0));
  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - 20, width, 26);

  const sea = ctx.createLinearGradient(0, horizon, 0, height);
  sea.addColorStop(0, rgba(palette.seaTop, 1));
  sea.addColorStop(clamp((0.45 * height - horizon) / (height - horizon), 0.01, 0.99), rgba(palette.seaMid, 1));
  sea.addColorStop(1, rgba(palette.deep, 1));
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizon, width, height - horizon);

  paintSwell(ctx, frame, palette, look.highContrast);
  paintMoonPath(ctx, frame, palette);
  paintFarRock(ctx, frame, palette);
  const tower = farTowerLook(look.highContrast, look.dpr);
  paintTowerAt(ctx, frame.tower, tower, false);
  paintDarkLampRoom(ctx, frame.tower, tower);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * The lamp room of paintTowerAt, as island/paint.ts draws it: 0.156 of the tower's height wide,
 * from 0.88 of the height above the foot down to the gallery's top at 0.715. CSS px.
 */
export function lampRoomBox(tower: { x: number; y: number; height: number }): { x: number; y: number; w: number; h: number } {
  const { x, y, height: h } = tower;
  return { x: x - h * 0.078, y: y - h * 0.88, w: h * 0.156, h: h * 0.165 };
}

/**
 * The far tower's lamp room as dark glass, over the one paintTowerAt drew. The island map's dim
 * glass reads pale on the night's muted tower, and the unlit lamp must read dark: the board's
 * lighthouse fills it as the lanterns are lit (H4). Its outline and glazing bar are drawn again
 * as paintTowerAt draws them.
 */
function paintDarkLampRoom(ctx: CanvasRenderingContext2D, tower: { x: number; y: number; height: number }, look: IslandLook): void {
  const room = lampRoomBox(tower);
  const { palette, highContrast } = look;
  ctx.beginPath();
  ctx.rect(room.x, room.y, room.w, room.h);
  ctx.fillStyle = rgba(highContrast ? palette.deep : palette.groove, 1);
  ctx.fill();
  ctx.lineWidth = Math.max(look.px * (highContrast ? 1.5 : 1), tower.height * 0.022 * (highContrast ? 1.4 : 1));
  ctx.strokeStyle = highContrast ? rgba(palette.fog, 1) : rgba(mix(palette.fogDim, palette.fog, 0.25), 0.9);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tower.x, room.y);
  ctx.lineTo(tower.x, room.y + room.h);
  ctx.stroke();
}

/** What the night is painted for. Two keys alike need one paint. */
export interface NightKey {
  /** The stage, CSS pixels. */
  width: number;
  height: number;
  dpr: number;
  highContrast: boolean;
}

function sameNight(a: NightKey | null, b: NightKey | null): boolean {
  return a !== null && b !== null && a.width === b.width && a.height === b.height && a.dpr === b.dpr && a.highContrast === b.highContrast;
}

/**
 * When the night is painted. Never before the first board takes input (allow()): its paint must
 * not delay the board. After that, on the next animation frame whenever the stage asks for a
 * night it does not have (want()): a storm of resizes within one frame costs one paint, and
 * asking again for the night already painted (a restart, a new board, a tab change) costs nothing.
 */
export class NightSchedule {
  private readonly nextFrame: (run: () => void) => void;
  private readonly paint: (key: NightKey) => void;
  private allowed = false;
  private waiting = false;
  private stopped = false;
  private wanted: NightKey | null = null;
  private painted: NightKey | null = null;

  /** `nextFrame` runs a callback on the next animation frame; `paint` paints the night for a key. */
  constructor(nextFrame: (run: () => void) => void, paint: (key: NightKey) => void) {
    this.nextFrame = nextFrame;
    this.paint = paint;
  }

  /** True once the night has been painted at least once. */
  get shown(): boolean {
    return this.painted !== null;
  }

  /** The first board takes input: from the next animation frame on, the night may be painted. */
  allow(): void {
    if (this.allowed) return;
    this.allowed = true;
    this.ask();
  }

  /** The night the stage needs now. */
  want(key: NightKey): void {
    this.wanted = { ...key };
    this.ask();
  }

  /** Nothing is painted any more (the view is gone). */
  stop(): void {
    this.stopped = true;
  }

  private ask(): void {
    if (!this.allowed || this.waiting || this.stopped || this.wanted === null || sameNight(this.wanted, this.painted)) return;
    this.waiting = true;
    this.nextFrame(() => {
      this.waiting = false;
      const key = this.wanted;
      if (this.stopped || key === null || sameNight(key, this.painted)) return;
      this.painted = key;
      this.paint(key);
    });
  }
}
