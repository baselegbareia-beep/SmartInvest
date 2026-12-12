/**
 * The few numbers behind the board's feedback that are worth getting exactly right, kept apart
 * from Phaser so they can be unit-tested: how many particles a win may throw, and when the sounds
 * of a fast swipe are played.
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
