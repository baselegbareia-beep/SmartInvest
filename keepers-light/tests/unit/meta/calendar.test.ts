import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import {
  formatCountdown,
  formatDuration,
  formatTime,
  nextNightAtMs,
  nightAt,
  nightStartMs,
  parseTime,
  utcDayNumber,
  weekdayName,
  weekdayOfNight,
} from '../../../src/meta/calendar';
import { DAY, HOUR, MINUTE } from './helpers';

const EPOCH = GAME.launchEpochUtcMs;

describe('nightAt', () => {
  it.each([
    ['the epoch itself', EPOCH, 1],
    ['one millisecond before the epoch', EPOCH - 1, 1],
    ['a year before the epoch', EPOCH - 365 * DAY, 1],
    ['the Unix epoch', 0, 1],
    ['the last millisecond of night 1', EPOCH + DAY - 1, 1],
    ['the first millisecond of night 2', EPOCH + DAY, 2],
    ['noon of night 2', EPOCH + DAY + 12 * HOUR, 2],
    ['today at 00:00 UTC (2026-12-12)', Date.UTC(2026, 11, 12), 6],
    ['today in the evening', Date.UTC(2026, 11, 12, 18, 48), 6],
    ['the last millisecond of today', Date.UTC(2026, 11, 12, 23, 59, 59, 999), 6],
    ['tomorrow at 00:00 UTC', Date.UTC(2026, 11, 13), 7],
    ['night 400', EPOCH + 399 * DAY + 5 * HOUR, 400],
  ])('%s', (_name, ms, night) => {
    expect(nightAt(ms)).toBe(night);
  });

  it('agrees with nightStartMs for every pre-generated night, first and last millisecond', () => {
    for (let night = 1; night <= GAME.pregeneratedNights + 50; night++) {
      expect(nightAt(nightStartMs(night))).toBe(night);
      expect(nightAt(nightStartMs(night + 1) - 1)).toBe(night);
    }
  });
});

describe('nightStartMs', () => {
  it('night 1 starts at the launch epoch, which is 00:00 UTC', () => {
    expect(nightStartMs(1)).toBe(EPOCH);
    expect(EPOCH % DAY).toBe(0);
  });

  it('night 6 starts on 2026-12-12', () => {
    expect(new Date(nightStartMs(6)).toISOString()).toBe('2026-12-12T00:00:00.000Z');
  });
});

describe('nextNightAtMs', () => {
  it.each([
    ['mid evening', Date.UTC(2026, 11, 12, 18, 48), Date.UTC(2026, 11, 13)],
    ['the last millisecond of a night', Date.UTC(2026, 11, 12, 23, 59, 59, 999), Date.UTC(2026, 11, 13)],
    ['exactly midnight: the one after, never now', Date.UTC(2026, 11, 12), Date.UTC(2026, 11, 13)],
    ['one millisecond past midnight', Date.UTC(2026, 11, 13, 0, 0, 0, 1), Date.UTC(2026, 11, 14)],
    ['before the launch', EPOCH - 1, EPOCH],
  ])('%s', (_name, now, next) => {
    expect(nextNightAtMs(now)).toBe(next);
  });

  it('is always the start of the night after the current one, once the game has launched', () => {
    for (const offset of [0, 1, HOUR, DAY - 1, DAY, 17 * DAY + 5 * HOUR]) {
      const now = EPOCH + offset;
      expect(nextNightAtMs(now)).toBe(nightStartMs(nightAt(now) + 1));
      expect(nextNightAtMs(now)).toBeGreaterThan(now);
    }
  });
});

describe('weekdays', () => {
  it.each([
    [1, 1, 'Monday'],
    [2, 2, 'Tuesday'],
    [3, 3, 'Wednesday'],
    [4, 4, 'Thursday'],
    [5, 5, 'Friday'],
    [6, 6, 'Saturday'],
    [7, 0, 'Sunday'],
    [8, 1, 'Monday'],
    [15, 1, 'Monday'],
    [22, 1, 'Monday'],
    [28, 0, 'Sunday'],
  ])('night %i is weekday %i, %s', (night, weekday, name) => {
    expect(weekdayOfNight(night)).toBe(weekday);
    expect(weekdayName(night)).toBe(name);
  });

  it('every mechanic debuts on a Monday', () => {
    for (const night of Object.values(GAME.mechanicDebutNight)) expect(weekdayName(night)).toBe('Monday');
  });

  it('matches the real UTC weekday of the date for 500 nights', () => {
    for (let night = 1; night <= 500; night++) {
      expect(weekdayOfNight(night)).toBe(new Date(nightStartMs(night)).getUTCDay());
    }
  });

  it('today, 2026-12-12, is night 6 and a Saturday', () => {
    const tonight = nightAt(Date.UTC(2026, 11, 12, 21, 30));
    expect(tonight).toBe(6);
    expect(weekdayName(tonight)).toBe('Saturday');
  });
});

describe('utcDayNumber', () => {
  it.each([
    [0, 0],
    [1, 0],
    [DAY - 1, 0],
    [DAY, 1],
    [-1, -1],
    [Date.UTC(2026, 11, 12, 13), 20799],
  ])('%i ms is day %i', (ms, day) => {
    expect(utcDayNumber(ms)).toBe(day);
  });
});

describe('formatCountdown', () => {
  it.each([
    [5 * HOUR + 12 * MINUTE, 'in 5 h 12 min'],
    [5 * HOUR + 12 * MINUTE + 59_999, 'in 5 h 12 min'],
    [5 * HOUR + 5 * MINUTE, 'in 5 h 5 min'],
    [5 * HOUR, 'in 5 h'],
    [23 * HOUR + 59 * MINUTE, 'in 23 h 59 min'],
    [HOUR, 'in 1 h'],
    [HOUR - 1, 'in 59 min'],
    [12 * MINUTE, 'in 12 min'],
    [MINUTE, 'in 1 min'],
    [MINUTE - 1, 'in under a minute'],
    [0, 'in under a minute'],
    [-5000, 'in under a minute'],
    [Number.NaN, 'in under a minute'],
  ])('%d ms reads "%s"', (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });
});

describe('formatDuration', () => {
  it.each([
    [0, '0 s'],
    [999, '0 s'],
    [45_000, '45 s'],
    [59_999, '59 s'],
    [MINUTE, '1 min'],
    [12 * MINUTE + 30_000, '12 min'],
    [HOUR - 1, '59 min'],
    [HOUR, '1 h 00 min'],
    [HOUR + 5 * MINUTE, '1 h 05 min'],
    [HOUR + 12 * MINUTE, '1 h 12 min'],
    [26 * HOUR + 59 * MINUTE + 59_000, '26 h 59 min'],
    [-1, '0 s'],
    [Number.POSITIVE_INFINITY, '0 s'],
  ])('%d ms reads "%s"', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });
});

describe('parseTime', () => {
  it.each([
    ['20:00', { hour: 20, minute: 0 }],
    ['00:00', { hour: 0, minute: 0 }],
    ['23:59', { hour: 23, minute: 59 }],
    ['07:05', { hour: 7, minute: 5 }],
    ['7:05', { hour: 7, minute: 5 }],
    [' 08:30 ', { hour: 8, minute: 30 }],
    ['08:30:15', { hour: 8, minute: 30 }],
    ['08:30:15.250', { hour: 8, minute: 30 }],
  ])('"%s" is a time', (text, time) => {
    expect(parseTime(text)).toEqual(time);
  });

  it.each(['', '24:00', '12:60', '12', '12:5', 'ab:cd', '12-30', '-1:30', '8:30 pm', '123:00', '12:300', '12:30:'])(
    '"%s" is not',
    (text) => {
      expect(parseTime(text)).toBeNull();
    },
  );
});

describe('formatTime', () => {
  it.each([
    [20, 0, '20:00'],
    [0, 0, '00:00'],
    [7, 5, '07:05'],
    [23, 59, '23:59'],
    [24, 60, '23:59'],
    [-1, -1, '00:00'],
    [7.9, 5.9, '07:05'],
    [Number.NaN, Number.NaN, '00:00'],
  ])('%d and %d read "%s"', (hour, minute, text) => {
    expect(formatTime(hour, minute)).toBe(text);
  });

  it('round-trips every minute of the day through parseTime', () => {
    for (let hour = 0; hour < 24; hour++) {
      for (let minute = 0; minute < 60; minute++) {
        expect(parseTime(formatTime(hour, minute))).toEqual({ hour, minute });
      }
    }
  });
});
