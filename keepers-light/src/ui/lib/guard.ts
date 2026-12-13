/**
 * The interface reacts to every state change in a few steps (the toast's timer, the sheet's
 * bookkeeping, the focus, the live region) and then schedules its redraw. Each step calls the
 * browser, and any browser call may refuse: an embedded browser or a privacy tool can replace
 * one with something that throws. One refusal must not cost the other steps or the redraw, or
 * the interface stops answering while the game goes on under it.
 */

/** The page, as far as asking for the system's motion setting goes. */
interface MediaHost {
  matchMedia?: (query: string) => { matches: boolean };
}

const REDUCE_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * Does the system ask for less motion? A page without `matchMedia`, or one whose `matchMedia`
 * throws, answers no: the game's own "Reduce motion" setting still counts, since it is already
 * in the state the interface draws. Called as a method of `host`, as the browser requires.
 */
export function systemReducesMotion(host: MediaHost | undefined): boolean {
  try {
    return typeof host?.matchMedia === 'function' && host.matchMedia(REDUCE_MOTION_QUERY).matches === true;
  } catch {
    return false;
  }
}

/** Runs one named step; an error in it stays inside it. */
export type StepRunner = (name: string, step: () => void) => void;

/**
 * A runner for the interface's steps. A step that throws is stopped there and the caller goes
 * on. The error is handed to `report` the first time that step fails, and not again: a step
 * that fails on every state change would otherwise report on every state change.
 */
export function createStepRunner(report: (error: unknown) => void = rethrowLater): StepRunner {
  const reported = new Set<string>();
  return (name, step) => {
    try {
      step();
    } catch (error) {
      if (reported.has(name)) return;
      reported.add(name);
      report(error);
    }
  };
}

/**
 * Throws `error` again from a fresh task, where the page's error listener (src/main.ts) reports
 * it like any other error, and the console still shows it.
 */
export function rethrowLater(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}
