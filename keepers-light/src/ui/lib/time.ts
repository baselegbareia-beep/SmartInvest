const MINUTE_MS = 60_000;

/**
 * "The next island arrives at 02:00, in 5 h 12 min". `clock` is the time of day the next night
 * starts on the player's own clock, as the app gives it (PlayVM.done.nextAtClock). The countdown is
 * in whole minutes, rounded up, so the line never claims less time than is left and never shows
 * seconds: it informs, it does not count down.
 */
export function nextPuzzleText(nextAtMs: number, nowMs: number, clock: string): string {
  const minutes = Math.ceil((nextAtMs - nowMs) / MINUTE_MS);
  if (!Number.isFinite(minutes) || minutes <= 0) return 'The next island is ready';
  return `The next island arrives at ${clock}, in ${countdown(minutes)}`;
}

function countdown(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const min = minutes % 60;
  if (h === 0) return `${min} min`;
  if (min === 0) return `${h} h`;
  return `${h} h ${min} min`;
}

/**
 * Milliseconds until the text above next changes (1..60000), or null once the puzzle is ready and
 * the text will not change again.
 */
export function msUntilNextPuzzleTextChanges(nextAtMs: number, nowMs: number): number | null {
  const left = nextAtMs - nowMs;
  if (!Number.isFinite(left) || left <= 0) return null;
  const intoMinute = left % MINUTE_MS;
  return intoMinute === 0 ? MINUTE_MS : intoMinute;
}

/** True for a 24-hour 'HH:MM' string, the only shape a reminder time may be reported in. */
export function isClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
