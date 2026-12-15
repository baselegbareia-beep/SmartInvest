import { GAME, MS_PER_DAY, WEEKDAYS } from '../config/game';
import { weekdayOf } from '../core/recipes';

/**
 * The game's calendar. A "night" is one UTC day: night 1 starts at GAME.launchEpochUtcMs and a new
 * night starts at every 00:00 UTC after it, for every player at the same instant. Nothing here
 * reads a clock; the caller passes the time in (Clock.now()), so tests and the debug panel can move it.
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

/** Whole UTC days since the Unix epoch. */
export function utcDayNumber(ms: number): number {
  return Math.floor(ms / MS_PER_DAY);
}

/** The night (1-based) that `nowMs` falls in. Never below 1: any time before night 2, including before the launch, is night 1. */
export function nightAt(nowMs: number): number {
  return Math.max(1, Math.floor((nowMs - GAME.launchEpochUtcMs) / MS_PER_DAY) + 1);
}

/** 00:00 UTC at the start of `night`. */
export function nightStartMs(night: number): number {
  return GAME.launchEpochUtcMs + (night - 1) * MS_PER_DAY;
}

/** The first 00:00 UTC strictly after `nowMs`: the moment the next puzzle arrives. */
export function nextNightAtMs(nowMs: number): number {
  return (utcDayNumber(nowMs) + 1) * MS_PER_DAY;
}

/**
 * 0 Sunday .. 6 Saturday, the UTC weekday of that night: the puzzle's own week
 * (src/core/recipes.ts, 0 Monday .. 6 Sunday) shifted by one. One weekday for the board and its
 * name; night 1 is a Monday because the launch epoch is one (tests/unit/meta/calendar.test.ts
 * holds both against the real date).
 */
export function weekdayOfNight(night: number): number {
  return (weekdayOf(night) + 1) % 7;
}

/** 'Monday' for night 1. */
export function weekdayName(night: number): string {
  return WEEKDAYS[weekdayOfNight(night)]!;
}

/** `total` whole minutes as hours and the minutes left over. */
function hoursAndMinutes(total: number): { hours: number; minutes: number } {
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

function atLeastZero(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Time left until something, for a sentence: 'in 5 h 12 min', 'in 5 h', 'in 12 min', 'in 1 min'.
 * Rounded UP to the whole minute, the same way as the line under the board (src/ui/lib/time.ts),
 * so the two never disagree and neither promises the next puzzle sooner than it comes: 14 h 22 min
 * and one second is 'in 14 h 23 min', exactly five hours is 'in 5 h', the last minute is
 * 'in 1 min'. Nothing left (or not a time at all) is 'in under a minute'.
 */
export function formatCountdown(ms: number): string {
  const left = atLeastZero(ms);
  if (left === 0) return 'in under a minute';
  const { hours, minutes } = hoursAndMinutes(Math.ceil(left / MS_PER_MINUTE));
  if (hours === 0) return `in ${minutes} min`;
  return minutes === 0 ? `in ${hours} h` : `in ${hours} h ${minutes} min`;
}

/**
 * The time of day of `ms` on the player's own clock, in their own way of writing it: '01:00' in
 * Berlin, '4:00 PM' in Los Angeles, for 00:00 UTC in December. The game passes only `ms`, so the
 * device's locale and time zone decide; `locale` and `timeZone` let a test pin both. A 24-hour
 * clock writes the hour with two digits, as clocks there do ('01:00'; newer Intl data gives '1:00'
 * for a numeric hour), a 12-hour clock with as many as it needs ('4:00 PM'). Where the browser has
 * no Intl, or it refuses (an unknown locale or zone, a time out of range), the time is said in
 * UTC: '00:00 UTC'.
 */
export function clockTimeText(ms: number, locale?: string, timeZone?: string): string {
  if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
    try {
      const numeric = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone });
      const cycle = numeric.resolvedOptions().hourCycle;
      if (cycle !== 'h23' && cycle !== 'h24') return numeric.format(ms);
      return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(ms);
    } catch {
      // Refused: fall through to UTC, which needs nothing from the browser.
    }
  }
  const at = new Date(ms);
  return `${formatTime(at.getUTCHours(), at.getUTCMinutes())} UTC`;
}

/**
 * A length of time for the stats screen: '1 h 05 min', '12 min', '45 s'. Rounded down. Minutes
 * are always shown, two digits wide, once there are hours, so a column of values lines up.
 */
export function formatDuration(ms: number): string {
  const length = atLeastZero(ms);
  if (length < MS_PER_MINUTE) return `${Math.floor(length / 1000)} s`;
  if (length < MS_PER_HOUR) return `${Math.floor(length / MS_PER_MINUTE)} min`;
  const { hours, minutes } = hoursAndMinutes(Math.floor(length / MS_PER_MINUTE));
  return `${hours} h ${String(minutes).padStart(2, '0')} min`;
}

/**
 * A time of day as a time input gives it: 'HH:MM', also 'H:MM' and 'HH:MM:SS' (seconds are
 * ignored). Null for anything else or out of range.
 */
export function parseTime(text: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(text.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

/** 'HH:MM', 24-hour. Values outside a day are clamped, so the result always parses back. */
export function formatTime(hour: number, minute: number): string {
  const part = (value: number, max: number): string => {
    const whole = Number.isFinite(value) ? Math.trunc(value) : 0;
    return String(Math.min(max, Math.max(0, whole))).padStart(2, '0');
  };
  return `${part(hour, 23)}:${part(minute, 59)}`;
}
