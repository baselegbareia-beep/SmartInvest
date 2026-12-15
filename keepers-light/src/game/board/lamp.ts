import { rgba } from '../shared/color';
import { lampRoomBox } from './backdrop';
import type { SkyFrame } from './backdrop';

/**
 * The far lighthouse's lamp as rules and pictures, without the engine (lighthouse.ts shows them):
 * how bright the lamp and its halo are for the lanterns lit, when a new board's lamp dims, how the
 * win's light plays (ignition, beam, haze, path), where the light's sprites stand, and the
 * painters of its six textures.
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

// --- The win's light (H14, design Appendix C) -------------------------------------------------------

/**
 * The lamp ignites at the win's resolution (R). Times from then: the lamp room is white for
 * IGNITE_HOT_MS and cools to its own tone over IGNITE_COOL_MS; the halo reaches its full size in
 * IGNITE_HALO_MS.
 */
export const IGNITE_HOT_MS = 120;
export const IGNITE_COOL_MS = 200;
export const IGNITE_HALO_MS = 200;
/** The beam sweeps once, from BEAM_FROM to BEAM_UNTIL after R: in over BEAM_IN_MS, out over the last BEAM_OUT_MS. */
export const BEAM_FROM = 50;
export const BEAM_UNTIL = 1400;
export const BEAM_SWEEP_MS = BEAM_UNTIL - BEAM_FROM;
export const BEAM_IN_MS = 150;
export const BEAM_OUT_MS = 300;
/** The front and the back beam at their brightest. */
export const BEAM_ALPHA = { front: 0.55, back: 0.25 } as const;
export const BEAM_ALPHA_HIGH_CONTRAST = { front: 0.7, back: 0.35 } as const;
/** While the beam faces the player (its turn within BEAM_FACING of 0) the halo flares, up to HALO_FLARE. */
export const BEAM_FACING = 0.2;
export const HALO_FLARE = 1.3;
/** The horizon warms from HAZE_FROM to HAZE_UNTIL after R: up to HAZE_PEAK, settling at SETTLED_HAZE. No haze in high contrast. */
export const HAZE_FROM = 100;
export const HAZE_UNTIL = 700;
export const HAZE_PEAK = 0.22;
/** The light path rolls down the sea from PATH_FROM to PATH_UNTIL after R: up to PATH_PEAK, settling at SETTLED_PATH. */
export const PATH_FROM = 200;
export const PATH_UNTIL = 1000;
export const PATH_PEAK = 0.4;
export const PATH_PEAK_HIGH_CONTRAST = 0.45;
/** The haze and the path rise over this share of their window and settle over the rest: one rise, one settle. */
export const RISE_SHARE = 0.4;
/**
 * Reduced motion or minimal juice: the lamp, the haze and the path fade to the lit look over
 * QUIET_FADE_MS, and the beam rests toward the island at BEAM_REST, faded in and out over
 * QUIET_FADE_MS, until QUIET_BEAM_UNTIL.
 */
export const QUIET_FADE_MS = 300;
export const BEAM_REST = 0.35;
export const BEAM_REST_HIGH_CONTRAST = 0.45;
export const QUIET_BEAM_UNTIL = 1400;

/** Sine.easeOut and Sine.easeInOut, for `p` in 0..1. */
const easeOut = (p: number): number => Math.sin((Math.min(1, Math.max(0, p)) * Math.PI) / 2);
const easeInOut = (p: number): number => (1 - Math.cos(Math.min(1, Math.max(0, p)) * Math.PI)) / 2;

/**
 * The beam's turn `t` ms into its sweep: the cosine of its angle from pointing right, +1 where it
 * starts (pointing right), 0 facing the player, -1 where it ends (pointing left, at the island).
 * The angle runs from 0 to 180 degrees with Sine.easeInOut, so the beam starts and ends slowly.
 */
export function beamTurn(t: number): number {
  return Math.cos(Math.PI * easeInOut(t / BEAM_SWEEP_MS));
}

/** The beam's strength, 0..1 of its peak, `t` ms into its sweep: in over BEAM_IN_MS, out over the last BEAM_OUT_MS. */
export function beamStrength(t: number): number {
  if (!(t > 0) || t >= BEAM_SWEEP_MS) return 0;
  return Math.min(1, t / BEAM_IN_MS, (BEAM_SWEEP_MS - t) / BEAM_OUT_MS);
}

/** The halo's size, as a share of its own, for a beam at `turn`: one smooth rise to HALO_FLARE and back while it faces the player. */
export function haloFlare(turn: number): number {
  const facing = 1 - Math.abs(turn) / BEAM_FACING;
  if (facing <= 0) return 1;
  return 1 + (HALO_FLARE - 1) * facing * facing * (3 - 2 * facing);
}

/**
 * A light that rises once and settles once in the window `from`..`until` (ms): nothing before
 * it, up to `peak` over the first RISE_SHARE of it (Sine.easeOut), down to `settled` by its end
 * (Sine.easeInOut), and `settled` after it.
 */
export function riseAndSettle(t: number, from: number, until: number, peak: number, settled: number): number {
  if (!(t > from)) return 0;
  if (t >= until) return settled;
  const rise = (until - from) * RISE_SHARE;
  if (t < from + rise) return peak * easeOut((t - from) / rise);
  return peak + (settled - peak) * easeInOut((t - from - rise) / (until - from - rise));
}

/** What the far light shows `t` ms after the win's resolution (R): the ignition, then the sweep. */
export interface WinLight {
  /** The white lamp room over the lit one. */
  hot: number;
  /** How far the halo has come from where it was at R (0) to its full size and alpha (1). */
  grown: number;
  /** The halo's size as a share of that, flaring while the beam faces the player. */
  flare: number;
  /** The front beam's turn: +1 pointing right, -1 left (the back beam points the other way). */
  turn: number;
  /** The beams' alphas. */
  front: number;
  back: number;
  haze: number;
  path: number;
  /** The light path's length, as a share of its own: it rolls down from the horizon as it rises. */
  reach: number;
}

/**
 * The win's light at `t` ms after R (H14, Appendix C): white for IGNITE_HOT_MS, cooling over
 * IGNITE_COOL_MS; the halo full in IGNITE_HALO_MS; the beam from BEAM_FROM to BEAM_UNTIL, the
 * haze from HAZE_FROM to HAZE_UNTIL and the path from PATH_FROM to PATH_UNTIL, each settling where
 * a burning lamp keeps it. High contrast: brighter beams, no haze, a brighter path.
 */
export function winLight(t: number, highContrast: boolean): WinLight {
  const sweep = t - BEAM_FROM;
  const strength = beamStrength(sweep);
  const turn = beamTurn(sweep);
  const beam = highContrast ? BEAM_ALPHA_HIGH_CONTRAST : BEAM_ALPHA;
  const pathPeak = highContrast ? PATH_PEAK_HIGH_CONTRAST : PATH_PEAK;
  const pathSettled = highContrast ? SETTLED_PATH_HIGH_CONTRAST : SETTLED_PATH;
  return {
    hot: t < IGNITE_HOT_MS ? 1 : 1 - easeInOut((t - IGNITE_HOT_MS) / IGNITE_COOL_MS),
    grown: easeOut(t / IGNITE_HALO_MS),
    flare: strength > 0 ? haloFlare(turn) : 1,
    turn,
    front: beam.front * strength,
    back: beam.back * strength,
    haze: highContrast ? 0 : riseAndSettle(t, HAZE_FROM, HAZE_UNTIL, HAZE_PEAK, SETTLED_HAZE),
    path: riseAndSettle(t, PATH_FROM, PATH_UNTIL, pathPeak, pathSettled),
    reach: easeOut((t - PATH_FROM) / ((PATH_UNTIL - PATH_FROM) * RISE_SHARE)),
  };
}

/** The quiet win's beam, at rest toward the island, `t` ms after the last step: its alpha (in and out over QUIET_FADE_MS). */
export function restingBeam(t: number, highContrast: boolean): number {
  if (!(t > 0) || t >= QUIET_BEAM_UNTIL) return 0;
  const rest = highContrast ? BEAM_REST_HIGH_CONTRAST : BEAM_REST;
  return rest * Math.min(1, t / QUIET_FADE_MS, (QUIET_BEAM_UNTIL - t) / QUIET_FADE_MS);
}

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
  /** The lamp in its lamp room: the halo's centre and the beams' root. */
  lamp: { x: number; y: number };
  /**
   * The lit glass (the lamp, its white flash and its high-contrast outline): over the lamp room the
   * night paints dark (lampRoomBox), centred on it at the size it is painted (lampRoomSize), so
   * that a full lamp fills the room.
   */
  room: Placed;
  /** Each beam, anchored at its left middle on the lamp; `tilt` radians, down. */
  beam: Placed & { tilt: number };
  /** The haze on the horizon, anchored 0.62 down its height. */
  haze: Placed;
  /** The light path, hanging from the horizon under the lamp. */
  path: Placed;
}

/** The beam leans down by this much, never up: level with the sea's far edge. */
export const BEAM_TILT = (2 * Math.PI) / 180;

/** The rotation of a beam shown at `turn` (its scaleX's sign): the far end always below the lamp, whichever way it points. */
export function beamRotation(turn: number): number {
  return turn < 0 ? -BEAM_TILT : BEAM_TILT;
}

export function lightPlan(frame: SkyFrame, stage: LightStage): LightPlan {
  const dpr = stage.dpr;
  const lamp = { x: frame.lamp.x * dpr, y: frame.lamp.y * dpr };
  const box = lampRoomBox(frame.tower);
  const horizon = frame.horizon * dpr;
  return {
    lamp,
    room: { x: (box.x + box.w / 2) * dpr, y: (box.y + box.h / 2) * dpr, ...lampRoomSize(frame.tower.height, dpr) },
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

/**
 * The lamp room's size in device px for a tower `towerHeight` CSS px tall: the room the night
 * paints dark (lampRoomBox) to the nearest pixel, and never less than its soft edge round one
 * pixel of glass.
 */
export function lampRoomSize(towerHeight: number, dpr: number): { w: number; h: number } {
  const box = lampRoomBox({ x: 0, y: 0, height: towerHeight });
  return { w: Math.max(3, Math.round(box.w * dpr)), h: Math.max(3, Math.round(box.h * dpr)) };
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
