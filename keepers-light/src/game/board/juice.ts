import type { WinVoicing } from '../../contracts/services';
import type { Celebration } from '../contract';

/**
 * The numbers behind the board's feedback that are worth getting exactly right, kept apart from
 * Phaser so they can be unit-tested: how a tile, a lantern, an undo and a stray tap answer, how
 * many particles may fly, when the sounds of a fast swipe are played, and the win's timeline
 * (design Appendix C). Times are milliseconds, sizes tiles unless a name says otherwise.
 */

// --- The line ---------------------------------------------------------------------------------------

/** Time for the drawn line to grow by one tile, and to draw back by one. */
export const GROW_MS = 90;
export const RETRACT_MS = 55;

// --- A tile takes the light (H9) --------------------------------------------------------------------

/**
 * A tile the line enters takes the light: its warm overlay flashes up to TILE_FLASH in
 * TILE_FLASH_MS, then settles to the covered tint over TILE_SETTLE_MS, while the overlay pops from
 * TILE_POP_FROM of its size to whole over TILE_POP_MS (Back.easeOut with TILE_POP_BACK). One rise
 * and one fall per tile, never a strobe. With reduced motion there is no pop and no flash: the
 * tint fades straight to its settled value over TILE_QUIET_MS, as before.
 */
export const TILE_FLASH = 0.3;
export const TILE_FLASH_MS = 70;
export const TILE_SETTLE_MS = 220;
export const TILE_POP_FROM = 0.92;
export const TILE_POP_MS = 160;
export const TILE_POP_BACK = 1.6;
export const TILE_QUIET_MS = 200;
/** The new stretch of the line's bright core comes up over this long (Sine.easeOut): bright right behind the finger. */
export const CORE_IN_MS = 160;

// --- A lantern lights (H8) --------------------------------------------------------------------------

/** A lantern's ripple grows from RIPPLE_FROM to at most RIPPLE_TO of its frame (stage room allowing) over RIPPLE_MS. */
export const RIPPLE_FROM = 0.5;
export const RIPPLE_TO = 3.4;
export const RIPPLE_MS = 640;
/**
 * The flare: an additive glow that spreads from FLARE_FROM to at most FLARE_TO tiles across in
 * FLARE_GROW_MS (Cubic.easeOut) while it fades from FLARE_ALPHA to nothing over FLARE_FADE_MS
 * (Quad.easeIn): light that reaches past the thumb.
 */
export const FLARE_FROM = 0.4;
export const FLARE_TO = 2;
export const FLARE_GROW_MS = 260;
export const FLARE_ALPHA = 0.85;
export const FLARE_FADE_MS = 420;
/** Embers a lantern sends up as it lights, from the win's emitter and within MAX_PARTICLES. */
export const LANTERN_EMBERS = 6;
/** After a lantern's muted note (a lantern lit into a dead end, H10), the sigh comes this much later. */
export const STRANDED_AFTER_MS = 120;

// --- Undo exhales (H12) -----------------------------------------------------------------------------

/** The bright core of a stretch of line taken off stays where it was and fades over this long. */
export const UNDO_FADE_MS = 120;
/** After an undo the head settles from this scale to whole over HEAD_SETTLE_MS (Sine.easeOut). */
export const HEAD_SETTLE_FROM = 0.9;
export const HEAD_SETTLE_MS = 140;
/** Restart's figure: at most this many undo notes, this far apart. */
export const RESTART_NOTES = 4;
export const RESTART_GAP_MS = 35;

/**
 * The island covered before an undo, 0..1, as the undo note wants it: `length` is the line's
 * length before the undo, keeper included, and `spaces` the tiles there are to cover (the land
 * tiles less the keeper's). The same share the step onto the last tile taken off was played at.
 */
export function undoProgress(length: number, spaces: number): number {
  return spaces <= 0 ? 1 : Math.min(1, Math.max(0, (length - 1) / spaces));
}

/**
 * Restart's figure: an undo note for each of the last RESTART_NOTES tiles taken off, the last
 * tile first, RESTART_GAP_MS apart, so it falls the way the line was drawn up. `length` is the
 * line's length before the restart. The first note is at 0 (played at once); the rest are only
 * scheduled, so the restart itself is not slowed.
 */
export function restartFigure(length: number, spaces: number): { at: number; progress: number }[] {
  const notes: { at: number; progress: number }[] = [];
  for (let k = length; k > 1 && notes.length < RESTART_NOTES; k--) {
    notes.push({ at: notes.length * RESTART_GAP_MS, progress: undoProgress(k, spaces) });
  }
  return notes;
}

// --- A tap always answers (H13) ---------------------------------------------------------------------

/** A tap that changes nothing pulses the head (or the cottage) to NUDGE_PULSE of its size and back over NUDGE_MS. */
export const NUDGE_PULSE = 1.15;
export const NUDGE_MS = 180;
/** With reduced motion the glow over the head brightens to this, and back, over NUDGE_MS instead. */
export const NUDGE_GLOW = 0.5;
/** At most one answer to such taps in this long: a drumming finger is not answered on every tap. */
export const NUDGE_GAP_MS = 400;

/** True when a tap at `now` may be answered: none was in the NUDGE_GAP_MS before it. `last` is null before the first. */
export function nudgeAllowed(now: number, last: number | null): boolean {
  return last === null || now - last >= NUDGE_GAP_MS;
}

// --- Particles --------------------------------------------------------------------------------------

/** Most particles alive on the board at once, the win's embers and the lanterns' included. */
export const MAX_PARTICLES = 80;
/** Most embers one lantern or the last tile sends up at the win. */
export const BURST_EACH = 10;

/**
 * How many particles each of `points` sources may throw so that, with `alive` particles already
 * in the air, the board never holds more than MAX_PARTICLES. Zero when there is no room.
 */
export function burstShare(points: number, alive: number): number {
  if (points < 1) return 0;
  return Math.max(0, Math.min(BURST_EACH, Math.floor((MAX_PARTICLES - alive) / points)));
}

/**
 * How an ember flies (H14), in tiles, seconds and milliseconds: up out of the board in a narrow
 * cone and a little faster as it climbs, like an ember over a fire, so that nothing falls back
 * into the hand. Angles in degrees, 0 pointing right and 90 down the canvas, so 240 to 300 is a
 * cone about straight up. `scale` is of the spark frame. Additive.
 */
export const EMBER = {
  /** Tiles per second squared; below zero pulls up. */
  gravity: -0.9,
  angle: { min: 240, max: 300 },
  /** Tiles per second. */
  speed: { min: 0.6, max: 1.6 },
  life: { min: 700, max: 1400 },
  scale: { start: 0.9, end: 0.2 },
  alpha: { start: 1, end: 0 },
} as const;

// --- The win (H14, H15; design Appendix C) ----------------------------------------------------------

/** The line reaches the last tile GROW_MS after its step and holds this long: the head swells to HEAD_SWELL, the last tile warms to LAST_WARM. */
export const HOLD_MS = 120;
export const HEAD_SWELL = 1.25;
export const LAST_WARM = 0.2;
/** The comet runs the player's line from the keeper at this pace, and never for longer than SWEEP_MAX_MS. */
export const SWEEP_TILE_MS = 28;
export const SWEEP_MAX_MS = 600;
/** The comet's three sprites, head first. */
export const COMET_ALPHAS = [0.9, 0.5, 0.25] as const;
/** A lantern's pool swells to this as the comet passes it (over POOL_PASS_MS), and on tonight's puzzle all together (over POOL_SWELL_MS). */
export const POOL_SWELL = 1.25;
export const POOL_PASS_MS = 200;
export const POOL_SWELL_MS = 600;
/** At the resolution the board breathes out: to this scale and back over BOARD_BREATH_MS (Sine.easeInOut). */
export const BOARD_BREATH = 1.025;
export const BOARD_BREATH_MS = 240;
/** On tonight's puzzle every lantern rings together this long after the resolution. */
export const CHORD_AFTER_MS = 300;
/** From the resolution to `celebrated`, by how the win is played out. */
export const CELEBRATE_AFTER: Readonly<Record<Celebration, number>> = { brief: 1100, watch: 400, daily: 1300 };
/** With reduced motion or minimal juice there is no beat to wait for: `celebrated` this long after the last step, in every mode. */
export const CELEBRATE_QUIET_MS = 250;

/** How long the comet takes over a line of `cells` tiles, keeper included: SWEEP_TILE_MS a tile, SWEEP_MAX_MS at most. */
export function sweepMs(cells: number): number {
  return Math.min(SWEEP_MAX_MS, SWEEP_TILE_MS * Math.max(1, cells));
}

/**
 * The moments of one win, in milliseconds after the last tile's step. The comet is at path index
 * i at `sweep + i * tileMs` (each tile's wash starts then, each lantern rings again then) and
 * fades into the last tile during its last `tileMs`; `resolve` (R) is when it is done.
 */
export interface WinPlan {
  /** The line has arrived and holds; null when the win is quiet. */
  hold: number | null;
  /** The comet leaves the keeper; null when the win is quiet. */
  sweep: number | null;
  /** The comet's time per tile. */
  tileMs: number;
  /** R: the win chord and vibration, the lamp's ignition, the embers, the board's breath. 0 when quiet. */
  resolve: number;
  /** Tonight's puzzle: every lantern rings together. Null on other boards. */
  chord: number | null;
  /** Tonight's puzzle with motion: every pool swells. Null otherwise. */
  swell: number | null;
  /** `celebrated` is emitted, on the wall clock. */
  celebrated: number;
}

/**
 * The win of a line `cells` tiles long, keeper included, played out as `celebration` asks.
 * `quiet`: reduced motion or minimal juice: everything lit at once, the chord and vibration at
 * once, `celebrated` after CELEBRATE_QUIET_MS; tonight's chord still sounds (sound is not motion).
 */
export function winPlan(cells: number, celebration: Celebration, quiet: boolean): WinPlan {
  const daily = celebration === 'daily';
  if (quiet) {
    return { hold: null, sweep: null, tileMs: 0, resolve: 0, chord: daily ? CHORD_AFTER_MS : null, swell: null, celebrated: CELEBRATE_QUIET_MS };
  }
  const sweep = GROW_MS + HOLD_MS;
  const span = sweepMs(cells);
  const resolve = sweep + span;
  return {
    hold: GROW_MS,
    sweep,
    tileMs: span / Math.max(1, cells),
    resolve,
    chord: daily ? resolve + CHORD_AFTER_MS : null,
    swell: daily ? resolve + CHORD_AFTER_MS : null,
    celebrated: resolve + CELEBRATE_AFTER[celebration],
  };
}

/**
 * The win chord's voicing: Night Watch wins in one page alternate major and minor, the first
 * major, so that a run of watches does not end the same way twice (H15). `watchWins` counts the
 * watch wins of this page before this one. Every other win is major.
 */
export function winVoicing(celebration: Celebration, watchWins: number): WinVoicing {
  return celebration === 'watch' && watchWins % 2 === 1 ? 'minor' : 'major';
}

// --- A fast swipe -----------------------------------------------------------------------------------

/**
 * A fast swipe adds several tiles in one pointer sample: their sounds and haptic ticks are spread
 * out by this much each, so they are heard and felt as a run and not as one click. Longer than the
 * 35 ms within which the haptics service drops a repeated tick.
 */
export const STAGGER_MS = 40;
/** No sound trails its step by more than this. */
export const STAGGER_MAX_MS = 160;

/**
 * When to play the feedback of a step. `now` is the clock the cues run on, `batch` the step's place
 * among the tiles its pointer sample added (0 for the first), and `lastAt` the time of the cue
 * queued before it, or null when nothing is waiting. A cue never plays before one queued earlier,
 * and never later than STAGGER_MAX_MS after its step. A result of `now` or less means: play at once.
 */
export function cueTime(now: number, batch: number, lastAt: number | null): number {
  const wanted = now + Math.max(0, batch) * STAGGER_MS;
  const afterLast = lastAt === null ? wanted : Math.max(wanted, lastAt + STAGGER_MS);
  return Math.min(now + STAGGER_MAX_MS, afterLast);
}

// --- The wash that follows the comet ----------------------------------------------------------------

/** The wash takes this long on one tile. */
export const WASH_MS = 460;
/**
 * At its brightest a tile is this much warmer than it ends up, and never warmer than the cap: low
 * enough that the stone's texture still shows through the flash (H3).
 */
const WASH_FLASH = 0.22;
const WASH_CAP = 0.3;
/** A tile swells to this many times its size as the wash passes. */
const WASH_SWELL = 1.06;

/** The part of a tween's config that shapes the wash on one tile. */
export interface WashTween {
  alpha: [number, number, number];
  scale: [number, number, number];
  interpolation: 'linear';
  duration: number;
  ease: 'Sine.easeOut';
}

/**
 * The wash on one tile as the comet passes it: its warmth goes from `from` up to a flash and
 * settles at `target` while the tile swells a little and comes back. One rise and one fall: a
 * single soft swell, quick up (a third of the time, with this ease) and slow down.
 *
 * The values are lists, and Phaser walks a list only when the config names an `interpolation`.
 * Without one it tweens from the first value straight to the last, and the flash and the swell
 * are never seen.
 */
export function washTween(from: number, target: number): WashTween {
  const peak = Math.max(from, target, Math.min(WASH_CAP, target + WASH_FLASH));
  return {
    alpha: [from, peak, target],
    scale: [1, WASH_SWELL, 1],
    interpolation: 'linear',
    duration: WASH_MS,
    ease: 'Sine.easeOut',
  };
}
