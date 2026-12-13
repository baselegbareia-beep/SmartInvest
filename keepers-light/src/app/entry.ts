import { BOOT } from '../content/strings';
import type { Shortcut, UnseenBefore } from './ports';

/**
 * The pure parts of the entry point (src/main.ts), here so that they can be tested without a
 * page: which key is which shortcut, what the "could not start" note says and looks like, and how
 * long the page was hidden before the game started.
 */

/**
 * How long the page was hidden before the game took over, from the record the page's own script
 * keeps from the page's first moment (index.html, `klTakeVisibility`): `[time, state]` pairs on
 * the page's clock, the first for time 0. `nowMs` is that clock now and `hiddenNow` the page's
 * state now, which closes the record: a hidden stretch the record leaves open ends now if the page
 * is in front, and a page that is hidden though the record never saw it go is hidden from now.
 * Anything that is not such a record (a host that refused the inline script) tells nothing: the
 * hidden time is then counted from now, as the controller always could.
 */
export function unseenBefore(record: unknown, nowMs: number, hiddenNow: boolean): UnseenBefore {
  let ms = 0;
  let since: number | null = null;
  let last = 0;
  for (const entry of Array.isArray(record) ? (record as unknown[]) : []) {
    if (!Array.isArray(entry)) continue;
    const at: unknown = entry[0];
    if (typeof at !== 'number' || !Number.isFinite(at)) continue;
    // One clock, read in order: an entry is never before the one above it, nor after now.
    const time = Math.min(nowMs, Math.max(last, at));
    last = time;
    if (entry[1] === 'hidden') {
      since ??= time;
    } else if (since !== null) {
      ms += time - since;
      since = null;
    }
  }
  if (hiddenNow) return { ms, since: since ?? nowMs };
  if (since !== null) ms += nowMs - since;
  return { ms, since: null };
}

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
