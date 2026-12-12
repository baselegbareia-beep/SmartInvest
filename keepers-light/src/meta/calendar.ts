import { GAME, MS_PER_DAY, WEEKDAYS } from '../config/game';

/**
 * The game's calendar. A "night" is one UTC day: night 1 starts at GAME.launchEpochUtcMs and a new
 * night starts at every 00:00 UTC after it, for every player at the same instant. Nothing here
 * reads a clock; the caller passes the time in (Clock.now()), so tests and the debug panel can move it.
 */

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;

/** 1970-01-01 was a Thursday. */
const WEEKDAY_OF_UNIX_DAY_ZERO = 4;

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
 * 0 Sunday .. 6 Saturday, the real UTC weekday of that night. Night 1 is a Monday because the
 * launch epoch is one; reading the weekday off the date keeps the name true even if the epoch moves.
 */
export function weekdayOfNight(night: number): number {
  const weekday = (utcDayNumber(nightStartMs(night)) + WEEKDAY_OF_UNIX_DAY_ZERO) % 7;
  return (weekday + 7) % 7;
}

/** 'Monday' for night 1. */
export function weekdayName(night: number): string {
  return WEEKDAYS[weekdayOfNight(night)]!;
}

function wholeMinutes(ms: number): { hours: number; minutes: number } {
  const total = Math.floor(ms / MS_PER_MINUTE);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

function atLeastZero(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

/**
 * Time left until something, for a sentence: 'in 5 h 12 min', 'in 5 h', 'in 12 min',
 * 'in under a minute'. Whole minutes are rounded down, so it never promises more time than is left.
 */
export function formatCountdown(ms: number): string {
  const left = atLeastZero(ms);
  if (left < MS_PER_MINUTE) return 'in under a minute';
  const { hours, minutes } = wholeMinutes(left);
  if (hours === 0) return `in ${minutes} min`;
  return minutes === 0 ? `in ${hours} h` : `in ${hours} h ${minutes} min`;
}

/**
 * A length of time for the stats screen: '1 h 05 min', '12 min', '45 s'. Rounded down. Minutes
 * are always shown, two digits wide, once there are hours, so a column of values lines up.
 */
export function formatDuration(ms: number): string {
  const length = atLeastZero(ms);
  if (length < MS_PER_MINUTE) return `${Math.floor(length / 1000)} s`;
  if (length < MS_PER_HOUR) return `${Math.floor(length / MS_PER_MINUTE)} min`;
  const { hours, minutes } = wholeMinutes(length);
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
