/**
 * Work that can be done a piece at a time.
 *
 * Making a board takes from a few milliseconds to a few hundred on a slow phone. Where no worker is
 * allowed the main thread has to do it, and it must not hold a frame up while it does. So the
 * generator, the grading and the solver are written as `Steps`: every `next()` does one small
 * piece of the work (a fraction of a millisecond on a desktop) and the value returned at the end
 * is the result.
 *
 * There is ONE implementation of each routine. Code that wants the answer now (the worker, the
 * scripts, the tests, hints) calls `finish`, which runs the pieces back to back; levelSource.ts
 * runs the same pieces a few milliseconds at a time. Where the work pauses changes nothing about
 * the result: no routine here reads a clock, and every one keeps its state to itself, so pieces of
 * different boards may be run in any order.
 */
export type Steps<T> = Generator<void, T, void>;

/** Runs the work to its end, without a pause, and returns the result. */
export function finish<T>(steps: Steps<T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
