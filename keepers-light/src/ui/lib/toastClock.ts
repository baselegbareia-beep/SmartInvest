import type { ToastVM } from '../../app/state';

/** The two timer calls the clock needs, so a test can run it on a fake clock. Handles are never 0. */
export interface Timers {
  set(run: () => void, ms: number): number;
  clear(handle: number): void;
}

export interface ToastClock {
  /** The toast the state shows now (null: none). Called with every state; only a new id starts a new time. */
  follow(toast: ToastVM | null): void;
  /** No time-up after this (the interface is going away). */
  stop(): void;
}

/**
 * Times the toast on screen. A toast's time starts when it is shown, so one shown early because
 * the toast in front of it left the state before its time (the app withdrew it) still gets its
 * full time. The time-up intent names no toast and drops whichever one is first, so it is sent
 * only while the toast it was timing is still the one shown (`shownId`): a toast that has gone
 * already never takes the one after it along. A toast that stays until answered (duration 0) has
 * no time.
 */
export function toastClock(timers: Timers, shownId: () => number | null, timeUp: () => void): ToastClock {
  let followed: number | null = null;
  let handle = 0;
  const clear = (): void => {
    if (handle !== 0) timers.clear(handle);
    handle = 0;
  };
  return {
    follow(toast) {
      const id = toast?.id ?? null;
      if (id === followed) return;
      followed = id;
      clear();
      if (toast === null || toast.durationMs <= 0) return;
      handle = timers.set(() => {
        handle = 0;
        if (shownId() === id) timeUp();
      }, toast.durationMs);
    },
    stop: clear,
  };
}
