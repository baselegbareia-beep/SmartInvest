import type { Haptics } from '../contracts/services';

/**
 * Touch feedback through the Vibration API. Devices and browsers without it (all of iOS Safari)
 * simply get none. Every call is safe when vibration is missing, blocked or switched off.
 */
export function createHaptics(): Haptics {
  let enabled = true;
  let lastStepAt = 0;

  /** One call to the Vibration API, or none where it is missing, blocked or not yet allowed. */
  function vibrate(pattern: number | number[]): void {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
      // Browsers refuse to vibrate, and say so in the console, until the player has completed a
      // first gesture (for a touch: lifted the finger once). Where that can be known, wait for it.
      const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
      if (activation && !activation.hasBeenActive) return;
      navigator.vibrate(pattern);
    } catch {
      /* blocked in this frame: no feedback, no problem */
    }
  }

  function buzz(pattern: number | number[]): void {
    if (enabled) vibrate(pattern);
  }

  return {
    // No pattern: nothing in this build calls unlock() or undo().
    unlock(): void {},
    configure(options): void {
      enabled = options.enabled;
      // Switched off: stop a pattern that may still be running. Before the first gesture nothing
      // can be running, and asking would only put a refusal in the console (the game applies the
      // saved settings at start, long before any touch).
      if (!enabled) vibrate(0);
    },
    step(): void {
      // One tick per step, but never a continuous buzz when several tiles are crossed in a frame.
      const now = Date.now();
      if (now - lastStepAt < 35) return;
      lastStepAt = now;
      buzz(7);
    },
    lantern(): void {
      buzz(16);
    },
    bump(): void {
      buzz([10, 40, 10]);
    },
    stranded(): void {
      buzz([6, 50, 6]);
    },
    undo(): void {},
    win(): void {
      buzz([18, 60, 26, 60, 34]);
    },
  };
}
