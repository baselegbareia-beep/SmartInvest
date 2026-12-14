import type { Haptics } from '../contracts/services';

/**
 * Touch feedback through the Vibration API. Devices and browsers without it (all of iOS Safari)
 * simply get none. Every call is safe when vibration is missing, blocked or switched off.
 *
 * Patterns are in ms (on, off, on, ...). Pulses shorter than about 10 ms are not felt on the
 * cheap motors of low-cost phones, so no tick is shorter than that.
 */
export const PATTERNS = {
  step: 12,
  lantern: 24,
  bump: [14, 40, 14],
  stranded: [12, 60, 12],
  undo: 10,
} as const;

/**
 * The win, in time with its chord (sfx.ts): three stars pulse on its three G's at 0, 255 and
 * 510 ms; two stars on the first two; one star on the root and the octave, 170 ms apart.
 */
export function winPattern(stars: number): number[] {
  if (stars >= 3) return [18, 237, 22, 233, 30];
  if (stars === 2) return [18, 237, 30];
  return [18, 152, 30];
}

/** How long a win refused for want of a gesture is still worth feeling (ms). */
export const KEEP_WIN_MS = 3000;

/** Steps closer together than this (ms) are one tick, never a continuous buzz. */
const STEP_GAP_MS = 35;

const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

type Outcome = 'played' | 'refused' | 'none';

export function createHaptics(): Haptics {
  let enabled = true;
  let lastStepAt = -Infinity;
  /** A win the browser would not play yet: the first gesture plays it, if it comes soon enough. */
  let kept: { pattern: number[]; at: number } | null = null;

  /**
   * One call to the Vibration API. 'refused': the browser would refuse it, and say so in the
   * console, because the player has not yet completed a first gesture (for a touch: lifted the
   * finger once). 'none': no Vibration API, or it threw.
   */
  function vibrate(pattern: number | number[]): Outcome {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return 'none';
      const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (activation && !activation.hasBeenActive) return 'refused';
      navigator.vibrate(pattern);
      return 'played';
    } catch {
      /* blocked in this frame: no feedback, no problem */
      return 'none';
    }
  }

  function buzz(pattern: number | number[]): void {
    if (enabled) vibrate(pattern);
  }

  return {
    configure(options): void {
      enabled = options.enabled;
      if (enabled) return;
      // Switched off: a kept win is let go for good (it is never felt with haptics off), and a
      // pattern that may still be running is stopped. Before the first gesture nothing can be
      // running, and asking would only put a refusal in the console (the game applies the saved
      // settings at start, long before any touch).
      kept = null;
      vibrate(0);
    },
    unlock(): void {
      // A win is kept only while haptics are on: switching them off has let it go already.
      const win = kept;
      if (win === null) return;
      if (clock() - win.at > KEEP_WIN_MS) {
        kept = null;
        return;
      }
      // A touch going down grants no activation; the lift after it does. Until then, keep it.
      if (vibrate(win.pattern) !== 'refused') kept = null;
    },
    step(): void {
      const now = clock();
      if (now - lastStepAt < STEP_GAP_MS) return;
      lastStepAt = now;
      buzz(PATTERNS.step);
    },
    lantern(): void {
      buzz(PATTERNS.lantern);
    },
    bump(): void {
      buzz([...PATTERNS.bump]);
    },
    stranded(): void {
      buzz([...PATTERNS.stranded]);
    },
    undo(): void {
      buzz(PATTERNS.undo);
    },
    win(stars): void {
      if (!enabled) return;
      const pattern = winPattern(stars);
      // Only the win is kept for the first gesture: a train of ticks after the fact would feel like a buzz.
      kept = vibrate(pattern) === 'refused' ? { pattern, at: clock() } : null;
    },
  };
}
