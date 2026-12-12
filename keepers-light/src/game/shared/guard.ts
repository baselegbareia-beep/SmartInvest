/**
 * Runs `task` so that an error inside it cannot interrupt the caller. The view calls out to code it
 * does not own (event handlers, sound, haptics) in the middle of applying a step; if one of them
 * throws, the board must still end up fully updated. The error is not swallowed: it is thrown again
 * from a fresh task, where `window.onerror` and the console still see it.
 */
export function guard(task: () => void): void {
  try {
    task();
  } catch (error) {
    setTimeout(() => {
      throw error;
    }, 0);
  }
}
