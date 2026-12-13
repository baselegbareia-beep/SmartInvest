import { BOOT } from '../content/strings';
import type { Shortcut } from './ports';

/**
 * The pure parts of the entry point (src/main.ts), here so that they can be tested without a
 * page: which key is which shortcut, and what the "could not start" note says and looks like.
 */

const SHORTCUTS: ReadonlyMap<string, Shortcut> = new Map([
  ['z', 'undo'],
  ['backspace', 'undo'],
  ['r', 'restart'],
  ['h', 'hint'],
]);

/**
 * The shortcut a key stands for, or null. `key` is KeyboardEvent.key, which a synthetic event or
 * an unusual keyboard can leave out: anything but a string stands for nothing.
 */
export function shortcutFor(key: unknown): Shortcut | null {
  if (typeof key !== 'string') return null;
  return SHORTCUTS.get(key.toLowerCase()) ?? null;
}

/**
 * The style of the "could not start" note: the very text the page's own script (index.html) gives
 * its note, so that this one is laid out wherever that one is. A unit test keeps the two equal.
 */
export const FAILURE_NOTE_STYLE =
  'position:fixed;top:0;right:0;bottom:0;left:0;margin:0;padding:2rem 1.25rem;display:flex;align-items:center;justify-content:center;text-align:center;font:1rem/1.5 system-ui,sans-serif;z-index:1000;background:#0b1420';

/**
 * The words of the game's own note. `existing`: the words of the note the page's script has put up
 * already, or null. The game's note takes that one's place with its words, so a browser that is
 * too old is still told so; anything else is "could not start".
 */
export function failureText(existing: string | null): string {
  return existing === BOOT.tooOld ? BOOT.tooOld : BOOT.failed;
}
