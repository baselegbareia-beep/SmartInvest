import { rgba } from '../shared/color';
import type { SkyFrame } from './backdrop';

/**
 * The far lighthouse's lamp as rules and pictures, without the engine (lighthouse.ts shows them):
 * how bright the lamp and its halo are for the lanterns lit, when a new board's lamp dims, where
 * the light's sprites stand, and the painters of its six textures.
 *
 * Each lantern lit sends light to the lighthouse: its lamp room fills one step (lit / total). A
 * new board starts dark: the lamp dims to the new board's lanterns once the previous win's beam is
 * over, unless the board is played first. A lit board looked back on burns, settled.
 */

/** The share of the lanterns lit, 0..1. A board with no lanterns counts as dark. */
export function litShare(lit: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, lit / total)) : 0;
}

/** The lamp room's alpha for a share of lanterns lit: a dim glow when dark, full when all are lit. */
export function lampAlpha(share: number): number {
  return 0.15 + 0.85 * share;
}

/** The halo's radius, CSS px, for a tower `towerHeight` CSS px tall. */
export function haloRadius(towerHeight: number, share: number): number {
  return 0.35 * towerHeight * (0.6 + 0.4 * share);
}

/** The halo's alpha: none while every lantern is dark. High contrast adds 0.1. */
export function haloAlpha(share: number, highContrast: boolean): number {
  if (share <= 0) return 0;
  return 0.25 + 0.55 * share + (highContrast ? 0.1 : 0);
}

/** The lamp fills over this long when a lantern lights, and dims over this long when one goes out. */
export const LAMP_UP_MS = 250;
export const LAMP_DOWN_MS = 200;
/** As the lamp fills, the halo swells by this much and settles over HALO_PULSE_MS. */
export const HALO_PULSE = 1.15;
export const HALO_PULSE_MS = 300;
/** A new board's lamp dims over this long. */
export const DIM_MS = 600;
/** A lit board looked back on: the horizon haze and the light path at rest (H14's settled state). */
export const SETTLED_HAZE = 0.12;
export const SETTLED_PATH = 0.2;
export const SETTLED_PATH_HIGH_CONTRAST = 0.25;
/** A burning lamp's halo breathes by this much, over this long each way (motion on only). */
export const BREATH = 1.06;
export const BREATH_MS = 2400;

/** What every part of the light shows for a lamp at `share`. Alphas 0..1. */
export interface LampLook {
  lamp: number;
  halo: number;
  haze: number;
  path: number;
  /** Haze and path are hidden sprites unless the lamp burns. */
  hazeShown: boolean;
  pathShown: boolean;
}

/**
 * The light for a lamp at `share`. `burning`: a lit board looked back on, with the haze and the
 * path at rest. In high contrast a dark lamp room is its outline alone, so lit and dark differ by
 * shape, and there is no haze (a translucent wash is no help there).
 */
export function lampLook(share: number, highContrast: boolean, burning: boolean): LampLook {
  return {
    lamp: highContrast && share <= 0 ? 0 : lampAlpha(share),
    halo: haloAlpha(share, highContrast),
    haze: burning && !highContrast ? SETTLED_HAZE : 0,
    path: burning ? (highContrast ? SETTLED_PATH_HIGH_CONTRAST : SETTLED_PATH) : 0,
    hazeShown: burning && !highContrast,
    pathShown: burning,
  };
}

/**
 * Where the lamp's level is going, as rules without the engine. The lamp shows `share` once every
 * move under way is over. A new board's dimming waits for `start` (the previous win's beam); the
 * board's first play (a step, a lantern, an undo) drops a dimming that is waiting or running, and
 * the lamp follows the board from then on: a dimming never starts after the board's first step.
 */
export class LampState {
  share = 0;
  private dimming: { from: number; to: number; start: number } | null = null;

  /** The lamp is set to a share at once (a first board, a restored board, a board looked back on). */
  jump(share: number): void {
    this.dimming = null;
    this.share = share;
  }

  /** A new board with `share` of its lanterns lit: the lamp dims to it over DIM_MS from `start`. */
  dim(share: number, start: number): void {
    this.dimming = { from: this.share, to: share, start };
    this.share = share;
  }

  /** The board was played: its lit share is `share`. True when that cancelled a dimming. */
  play(share: number): boolean {
    const cancelled = this.dimming !== null;
    this.dimming = null;
    this.share = share;
    return cancelled;
  }

  /** True while a dimming waits or runs at `now`. */
  dimmingAt(now: number): boolean {
    return this.dimming !== null && now < this.dimming.start + DIM_MS;
  }

  /** Milliseconds left of a dimming that is running at `now`; 0 when none runs (one still waiting counts as none). */
  dimmingLeft(now: number): number {
    const dimming = this.dimming;
    if (!dimming || now < dimming.start) return 0;
    return Math.max(0, dimming.start + DIM_MS - now);
  }

  /** The share the lamp shows at `now` (straight-line within a dimming; the short moves of a lantern are left out). */
  at(now: number): number {
    const dimming = this.dimming;
    if (!dimming || now >= dimming.start + DIM_MS) return this.share;
    if (now <= dimming.start) return dimming.from;
    return dimming.from + ((dimming.to - dimming.from) * (now - dimming.start)) / DIM_MS;
  }
}

// --- Where the light stands ---------------------------------------------------------------------

/** The canvas, in device pixels, and how many of them make a CSS pixel. */
export interface LightStage {
  width: number;
  height: number;
  dpr: number;
}

/** A sprite's place: its anchor (x, y) and its shown size, device px. */
export interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the light's sprites stand on a stage, device px. */
export interface LightPlan {
  /** The lamp room's centre: the lamp, the halo and the beams' root. */
  lamp: { x: number; y: number };
  /** Each beam, anchored at its left middle on the lamp; `tilt` radians, down. */
  beam: Placed & { tilt: number };
  /** The haze on the horizon, anchored 0.62 down its height. */
  haze: Placed;
  /** The light path, hanging from the horizon under the lamp. */
  path: Placed;
}

/** The beam leans down by this much, never up: level with the sea's far edge. */
export const BEAM_TILT = (2 * Math.PI) / 180;

export function lightPlan(frame: SkyFrame, stage: LightStage): LightPlan {
  const dpr = stage.dpr;
  const lamp = { x: frame.lamp.x * dpr, y: frame.lamp.y * dpr };
  const horizon = frame.horizon * dpr;
  return {
    lamp,
    beam: { ...lamp, w: 1.1 * stage.width, h: 0.5 * frame.tower.height * dpr, tilt: BEAM_TILT },
    haze: { x: stage.width / 2, y: horizon, w: stage.width, h: 0.3 * horizon },
    path: { x: lamp.x, y: horizon, w: 0.5 * frame.tower.height * dpr, h: 0.55 * (frame.height - frame.horizon) * dpr },
  };
}

// --- The pictures ---------------------------------------------------------------------------------

/** The frames of the light's sheet. */
export const LIGHT_FRAME = { halo: 'halo', lamp: 'lamp', hot: 'hot', ring: 'ring' } as const;

/** The halo frame's side, pixels; it is shown scaled to the halo's radius. */
export const HALO_PX = 64;

/** The halo's scale on a stage for a tower `towerHeight` CSS px tall at `share`. */
export function haloScale(towerHeight: number, dpr: number, share: number): number {
  return (2 * haloRadius(towerHeight, share) * dpr) / HALO_PX;
}

/** The lamp room's size in device px for a tower `towerHeight` CSS px tall. */
export function lampRoomSize(towerHeight: number, dpr: number): { w: number; h: number } {
  return { w: Math.max(4, Math.round(0.18 * towerHeight * dpr)), h: Math.max(3, Math.round(0.12 * towerHeight * dpr)) };
}

/** A soft round glow of `color` filling a `size` square at (x, y). */
export function paintHalo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: number): void {
  const r = size / 2;
  const gradient = ctx.createRadialGradient(x + r, y + r, 0, x + r, y + r, r);
  gradient.addColorStop(0, rgba(color, 1));
  gradient.addColorStop(0.45, rgba(color, 0.42));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, size, size);
}

/** The lit glass of the lamp room: a rectangle with a soft one-pixel edge, `w` x `h` at (x, y). */
export function paintLampRoom(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: number): void {
  ctx.fillStyle = rgba(color, 0.45);
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = rgba(color, 1);
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
}

/** The high-contrast outline of the lamp room: hollow, `line` px wide, inside `w` x `h` at (x, y). */
export function paintLampRing(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, line: number, color: number): void {
  ctx.lineWidth = line;
  ctx.strokeStyle = rgba(color, 1);
  ctx.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
}

/** The warm haze on the horizon: brightest a little above the middle, fading to nothing at every edge. */
export function paintHaze(ctx: CanvasRenderingContext2D, w: number, h: number, color: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h * 0.62);
  ctx.scale(w / h, 1);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, h * 0.5);
  gradient.addColorStop(0, rgba(color, 1));
  gradient.addColorStop(0.5, rgba(color, 0.45));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(-h * 0.5, -h * 0.62, h, h);
  ctx.restore();
}

/** The light path on the sea: short strokes under the lamp, the band widening and fading toward the viewer. */
export function paintPath(ctx: CanvasRenderingContext2D, w: number, h: number, color: number): void {
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.5;
  for (let y = 1, i = 0; y < h; i++) {
    const along = y / h;
    const half = (0.18 + 0.32 * along) * w * (i % 3 === 1 ? 0.6 : 1);
    const shift = ((i * 7) % 5) - 2;
    ctx.strokeStyle = rgba(color, 0.95 * (1 - along) + 0.05);
    ctx.beginPath();
    ctx.moveTo(w / 2 - half + shift, y);
    ctx.lineTo(w / 2 + half + shift, y);
    ctx.stroke();
    y += 2 + along * 3;
  }
}

/** A star's twinkle: a soft dot filling a `size` square. */
export function paintTwinkle(ctx: CanvasRenderingContext2D, size: number, color: number): void {
  ctx.clearRect(0, 0, size, size);
  const r = size / 2;
  const gradient = ctx.createRadialGradient(r, r, 0, r, r, r * 0.75);
  gradient.addColorStop(0, rgba(color, 1));
  gradient.addColorStop(0.35, rgba(color, 0.5));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
}

/** A glint on the water: a short bright streak with soft ends. */
export function paintGlint(ctx: CanvasRenderingContext2D, w: number, h: number, color: number): void {
  ctx.clearRect(0, 0, w, h);
  const gradient = ctx.createLinearGradient(0, 0, w, 0);
  gradient.addColorStop(0, rgba(color, 0));
  gradient.addColorStop(0.5, rgba(color, 1));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, h * 0.25, w, h * 0.5);
}

/** The twinkles' breath: fixed phases and periods between 2.3 and 4.1 s, so no two twinkle together. */
export function twinkleTiming(i: number): { duration: number; delay: number } {
  return { duration: 1150 + ((i * 397) % 900), delay: (i * 613) % 1700 };
}

/** The glints' drift on the moon path: each its own period and pause. */
export function glintTiming(i: number): { duration: number; delay: number; repeatDelay: number } {
  return { duration: 800 + i * 250, delay: 400 + i * 900, repeatDelay: 1200 + i * 700 };
}
