/**
 * Browsers keep audio suspended and refuse to vibrate until the player has done something, and
 * they differ on what counts: a mouse button going down does, a touch only when the finger lifts.
 * They may also take audio away again (a phone call, the lock screen). So every gesture asks, for
 * the life of the page; asking is cheap when audio is already running and nothing is waiting.
 */
export const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

/** Something that waits for a gesture: Sfx and Haptics. */
export interface Unlockable {
  unlock(): void;
}

/**
 * Asks every one of `waiting`, in order, on each gesture `target` hears, before the page itself
 * handles it (capture), so a sound or a vibration the gesture's own handling asks for finds audio
 * and vibration already asked for. One that throws does not keep the others from being asked.
 */
export function unlockOnGestures(target: Pick<EventTarget, 'addEventListener'>, waiting: readonly Unlockable[]): void {
  const unlock = (): void => {
    for (const one of waiting) {
      try {
        one.unlock();
      } catch {
        /* the others are still asked */
      }
    }
  };
  for (const name of GESTURES) target.addEventListener(name, unlock, { capture: true, passive: true });
}
