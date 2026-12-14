import { isKeyboardUse, type InputEventLike } from './inputKind';
import { isClockTime } from './time';

/**
 * More's reminder time field: one entry is one change (DESIGN.md section 7, `settings_change`: one
 * per changed setting). On a desktop Chromium fires `change` after each segment of a time typed
 * with the keyboard (the hour, the minutes, AM or PM), and each would be kept, handed to the worker
 * and reported, three of them times the player never chose. So a typed time is sent once, when its
 * entry is finished: the focus leaves the field, Enter is pressed, the field has been still for
 * ENTRY_QUIET_MS, or the page is hidden (so nothing typed is lost). A pointer or touch picker fires
 * `change` once, when the player is done with it, and is sent at once.
 *
 * After a finished entry the field shows the kept time where it differs from what it holds: after
 * a clear (no clock time: nothing is sent), and after a time the app did not keep (a copy that
 * another copy has saved over keeps none). Never in the middle of an entry, where it would fight
 * the typing.
 */

/** How long a typed entry rests before it counts as finished, in ms. */
export const ENTRY_QUIET_MS = 1500;

/** What happened at the field. */
export type FieldEvent =
  /** A key that is keyboard use (inputKind's isKeyboardUse), pressed in the field. */
  | { kind: 'key'; key: string }
  /** A pointer went down on the field: a click, a tap, the picker's button. */
  | { kind: 'press' }
  /** The browser's `change`: the field holds a new value. */
  | { kind: 'change' }
  /** The focus left the field. */
  | { kind: 'leave' }
  /** ENTRY_QUIET_MS went by with no key and no change in the field while an entry waited. */
  | { kind: 'quiet' }
  /** The page was hidden or is being closed. */
  | { kind: 'hidden' };

export interface Entry {
  /**
   * A key was pressed in the field since the last press on it and the last finished entry: a
   * change now was typed. Each key comes before the change it makes.
   */
  readonly typing: boolean;
  /** A typed change waits for its entry to be finished. */
  readonly pending: boolean;
}

/** The field before anything happens in it, and after each finished entry. */
export const NO_ENTRY: Entry = { typing: false, pending: false };

export interface EntryStep {
  readonly entry: Entry;
  /** The entry is finished now: send the field's time (sentTime), then show the kept one (shownAfter). */
  readonly finish: boolean;
  /** The quiet clock: started again, stopped, or left as it is. It runs only while an entry waits. */
  readonly clock: 'restart' | 'stop' | 'keep';
}

/** The field after `event`. */
export function entryStep(entry: Entry, event: FieldEvent): EntryStep {
  switch (event.kind) {
    case 'key':
      if (event.key === 'Enter' && entry.pending) return { entry: NO_ENTRY, finish: true, clock: 'stop' };
      return { entry: { typing: true, pending: entry.pending }, finish: false, clock: entry.pending ? 'restart' : 'keep' };
    case 'press':
      // A segment clicked in the middle of an entry keeps it waiting; a picker opened now sends at once.
      return { entry: { typing: false, pending: entry.pending }, finish: false, clock: 'keep' };
    case 'change':
      if (entry.typing) return { entry: { typing: true, pending: true }, finish: false, clock: 'restart' };
      return { entry: NO_ENTRY, finish: true, clock: 'stop' };
    case 'leave':
    case 'quiet':
    case 'hidden':
      return { entry: NO_ENTRY, finish: entry.pending, clock: 'stop' };
  }
}

/**
 * What a DOM event on the field means, or null for one that means nothing here: a modifier on its
 * own, a browser's shortcut, or a key or press made by a script.
 */
export function fieldEvent(event: InputEventLike): FieldEvent | null {
  switch (event.type) {
    case 'keydown':
      return event.isTrusted && isKeyboardUse(event) ? { kind: 'key', key: typeof event.key === 'string' ? event.key : '' } : null;
    case 'pointerdown':
      return event.isTrusted ? { kind: 'press' } : null;
    case 'change':
      return { kind: 'change' };
    case 'blur':
      return { kind: 'leave' };
    default:
      return null;
  }
}

/** The time a finished entry sends: the field's value when it is a clock time ('HH:MM'); a cleared field sends none. */
export function sentTime(value: string): string | null {
  return isClockTime(value) ? value : null;
}

/** What the field shows after a finished entry: the kept time where it differs from `value`, else null (leave it be). */
export function shownAfter(value: string, kept: string | null): string | null {
  return kept !== null && kept !== value ? kept : null;
}
