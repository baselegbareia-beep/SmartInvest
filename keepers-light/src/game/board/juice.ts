/**
 * The few numbers behind the board's feedback that are worth getting exactly right, kept apart
 * from Phaser so they can be unit-tested: how many particles a win may throw, when the sounds of a
 * fast swipe are played, and the shape of the win's warm wash.
 */

/** Most particles alive on the board at once, the win's bursts included. */
export const MAX_PARTICLES = 80;
/** Most particles one lantern or the head throws at the win. */
export const BURST_EACH = 14;

/**
 * How many particles each of `points` sources may throw so that, with `alive` particles already
 * in the air, the board never holds more than MAX_PARTICLES. Zero when there is no room.
 */
export function burstShare(points: number, alive: number): number {
  if (points < 1) return 0;
  return Math.max(0, Math.min(BURST_EACH, Math.floor((MAX_PARTICLES - alive) / points)));
}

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

/** The win's warm wash takes this long on one tile, and reaches each ring of tiles this much later than the one before. */
export const WASH_MS = 460;
export const WASH_RING_MS = 70;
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
 * The wash on one tile: its warmth goes from `from` up to a flash and settles at `target` while the
 * tile swells a little and comes back. One rise and one fall: a single soft swell, quick up (a
 * third of the time, with this ease) and slow down.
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
