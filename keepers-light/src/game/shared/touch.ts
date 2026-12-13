/**
 * A repair for one handler of Phaser 4.2.1's touch manager.
 *
 * While the manager captures touches it calls preventDefault() on every touch event it handles.
 * Its handlers for touchstart, touchmove and touchend first ask whether the event can be
 * cancelled; its handler for touchcancel does not. A phone sends touchcancel when the system takes
 * a touch away (a gesture from the screen's edge, an incoming call), and that event cannot be
 * cancelled: the call does nothing and the browser writes an error to the console, once for every
 * cancelled touch.
 *
 * Capture itself has to stay on. Without it the browser follows every tap with compatibility
 * mouse events, the engine takes those for a second press, and the island map reports each tap on
 * a house twice.
 */

/** The part of Phaser's touch manager that decides whether its handlers call preventDefault(). */
export interface TouchCapture {
  capture: boolean;
}

/**
 * Wraps one of the touch manager's handlers so that an event which cannot be cancelled is handled
 * as if capture were off: the engine takes the event in as always and prevents nothing. Any other
 * event reaches the handler unchanged.
 */
export function withoutVainCancel<E extends { readonly cancelable: boolean }>(touch: TouchCapture, handler: (event: E) => void): (event: E) => void {
  return (event) => {
    if (event.cancelable || !touch.capture) {
      handler(event);
      return;
    }
    touch.capture = false;
    try {
      handler(event);
    } finally {
      touch.capture = true;
    }
  };
}
