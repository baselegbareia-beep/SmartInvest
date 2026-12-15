import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import { weekdayOf } from '../../../src/core/recipes';
import {
  clockTimeText,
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

  it('is the weekday the puzzle is made for (src/core/recipes.ts), told from Sunday, for nights 1 to 400', () => {
    const MONDAY_FIRST = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    for (let night = 1; night <= 400; night++) {
      expect(weekdayOfNight(night)).toBe((weekdayOf(night) + 1) % 7);
      expect(weekdayName(night)).toBe(MONDAY_FIRST[weekdayOf(night)]);
    }
  });

  it('is asked of the recipes, not worked out a second time', () => {
    const source = readFileSync('src/meta/calendar.ts', 'utf8');
    expect(source).toContain("import { weekdayOf } from '../core/recipes';");
    expect(source).not.toMatch(/Thursday|% 7\) \+ 7|WEEKDAY_OF_UNIX/);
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
    [5 * HOUR + 11 * MINUTE + 1, 'in 5 h 12 min'],
    [5 * HOUR + 12 * MINUTE + 1, 'in 5 h 13 min'],
    [5 * HOUR + 12 * MINUTE + 59_999, 'in 5 h 13 min'],
    [5 * HOUR + 5 * MINUTE, 'in 5 h 5 min'],
    [5 * HOUR, 'in 5 h'],
    [5 * HOUR - 1, 'in 5 h'],
    [5 * HOUR + 1, 'in 5 h 1 min'],
    [23 * HOUR + 59 * MINUTE, 'in 23 h 59 min'],
    [23 * HOUR + 59 * MINUTE + 30_000, 'in 24 h'],
    [DAY, 'in 24 h'],
    [HOUR, 'in 1 h'],
    [HOUR - 1, 'in 1 h'],
    [59 * MINUTE, 'in 59 min'],
    [12 * MINUTE, 'in 12 min'],
    [MINUTE + 1, 'in 2 min'],
    [MINUTE, 'in 1 min'],
    [MINUTE - 1, 'in 1 min'],
    [1, 'in 1 min'],
    [0, 'in under a minute'],
    [-5000, 'in under a minute'],
    [Number.NaN, 'in under a minute'],
    [Number.POSITIVE_INFINITY, 'in under a minute'],
  ])('%d ms reads "%s"', (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });

  // ui-8: the sheet said 'in 14 h 22 min' and, a second later, the line under the board 'in 14 h 23 min'.
  it('rounds up like the line under the board, so the two agree at the same instant', () => {
    expect(formatCountdown(14 * HOUR + 22 * MINUTE + 20_000)).toBe('in 14 h 23 min');
    expect(formatCountdown(HOUR + 1000)).toBe('in 1 h 1 min');
  });

  it('never promises the next puzzle sooner than it comes, and never more than a minute later', () => {
    const minutesIn = (text: string): number => {
      const match = /^in (?:(\d+) h)?(?: ?(\d+) min)?$/.exec(text)!;
      return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
    };
    for (let ms = 1; ms <= 26 * HOUR; ms += 7919) {
      const promised = minutesIn(formatCountdown(ms)) * MINUTE;
      expect(promised).toBeGreaterThanOrEqual(ms);
      expect(promised - ms).toBeLessThan(MINUTE);
    }
  });

  it('the time until the next night, at any moment of a day, is between 1 min and 24 h', () => {
    const start = nightStartMs(7);
    expect(formatCountdown(nextNightAtMs(start) - start)).toBe('in 24 h');
    expect(formatCountdown(nextNightAtMs(start + 1) - (start + 1))).toBe('in 24 h');
    expect(formatCountdown(nextNightAtMs(start + DAY - 1) - (start + DAY - 1))).toBe('in 1 min');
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

describe("clockTimeText: the time of day on the player's own clock", () => {
  /** 00:00 UTC on a December night: the evening before in Los Angeles, one in the morning in Berlin. */
  const MIDNIGHT_UTC = Date.UTC(2026, 11, 16);
  /** Some ICU versions write a narrow no-break space before PM: the words are the same. */
  const spaced = (text: string): string => text.replace(/\s/g, ' ');

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('in Los Angeles with en-US: the twelve-hour clock, the evening before', () => {
    expect(spaced(clockTimeText(MIDNIGHT_UTC, 'en-US', 'America/Los_Angeles'))).toBe('4:00 PM');
    expect(spaced(clockTimeText(MIDNIGHT_UTC + 90 * MINUTE, 'en-US', 'America/Los_Angeles'))).toBe('5:30 PM');
  });

  it('in Berlin with en-GB: the 24-hour clock, the hour in two digits', () => {
    expect(clockTimeText(MIDNIGHT_UTC, 'en-GB', 'Europe/Berlin')).toBe('01:00');
    expect(clockTimeText(MIDNIGHT_UTC + 13 * HOUR, 'en-GB', 'Europe/Berlin')).toBe('14:00');
    expect(clockTimeText(MIDNIGHT_UTC, 'de-DE', 'Europe/Berlin')).toBe('01:00');
  });

  it("the game names neither: the device's own locale and time zone decide", () => {
    const device = Intl.DateTimeFormat().resolvedOptions();
    expect(clockTimeText(MIDNIGHT_UTC)).not.toContain('UTC');
    expect(clockTimeText(MIDNIGHT_UTC)).toBe(clockTimeText(MIDNIGHT_UTC, device.locale, device.timeZone));
  });

  it('with no Intl in the browser, the time in UTC', () => {
    vi.stubGlobal('Intl', undefined);
    expect(clockTimeText(MIDNIGHT_UTC)).toBe('00:00 UTC');
    expect(clockTimeText(MIDNIGHT_UTC + 9 * HOUR + 5 * MINUTE)).toBe('09:05 UTC');
  });

  it('where Intl refuses (a time zone it does not know), the time in UTC', () => {
    expect(clockTimeText(MIDNIGHT_UTC, 'en-GB', 'Nowhere/Never')).toBe('00:00 UTC');
  });
});
