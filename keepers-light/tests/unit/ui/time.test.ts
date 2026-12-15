import { describe, expect, it } from 'vitest';
import { isClockTime, msUntilNextPuzzleTextChanges, nextPuzzleText } from '../../../src/ui/lib/time';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 12, 18, 48, 0);

describe('nextPuzzleText', () => {
  const at = (left: number): string => nextPuzzleText(NOW + left, NOW, '02:00');

  it('says when the next island arrives on the player\'s clock, and how long that is, never seconds', () => {
    expect(at(7 * HOUR)).toBe('The next island arrives at 02:00, in 7 h');
    expect(at(5 * HOUR + 12 * MIN)).toBe('The next island arrives at 02:00, in 5 h 12 min');
  });

  it('writes the clock as the app gives it', () => {
    expect(nextPuzzleText(NOW + 3 * HOUR, NOW, '4:00 PM')).toBe('The next island arrives at 4:00 PM, in 3 h');
    expect(nextPuzzleText(NOW + 3 * HOUR, NOW, '00:00 UTC')).toBe('The next island arrives at 00:00 UTC, in 3 h');
  });

  it('rounds up to the whole minute, so it never claims less time than is left', () => {
    expect(at(5 * HOUR + 11 * MIN + 1)).toBe('The next island arrives at 02:00, in 5 h 12 min');
    expect(at(5 * HOUR + 11 * MIN + 59_999)).toBe('The next island arrives at 02:00, in 5 h 12 min');
    expect(at(5 * HOUR + 11 * MIN)).toBe('The next island arrives at 02:00, in 5 h 11 min');
  });

  it('drops the part that is zero', () => {
    expect(at(3 * HOUR)).toBe('The next island arrives at 02:00, in 3 h');
    expect(at(45 * MIN)).toBe('The next island arrives at 02:00, in 45 min');
    expect(at(59 * MIN + 1)).toBe('The next island arrives at 02:00, in 1 h');
  });

  it('never shows zero minutes while time is left', () => {
    expect(at(1)).toBe('The next island arrives at 02:00, in 1 min');
    expect(at(20_000)).toBe('The next island arrives at 02:00, in 1 min');
  });

  it('covers a whole day', () => {
    expect(at(24 * HOUR)).toBe('The next island arrives at 02:00, in 24 h');
    expect(at(23 * HOUR + 59 * MIN)).toBe('The next island arrives at 02:00, in 23 h 59 min');
  });

  it('says the island is ready once the time has come, or when the time makes no sense', () => {
    expect(at(0)).toBe('The next island is ready');
    expect(at(-5 * MIN)).toBe('The next island is ready');
    expect(nextPuzzleText(Number.NaN, NOW, '02:00')).toBe('The next island is ready');
  });

  it('contains nothing that reads as pressure', () => {
    for (const left of [1, 30_000, 59 * MIN, 5 * HOUR + 12 * MIN, 24 * HOUR, 0, -1]) {
      expect(at(left)).not.toMatch(/!|\bs\b|sec|hurry|only|left|puzzle/i);
    }
  });
});

describe('msUntilNextPuzzleTextChanges', () => {
  it('is the time to the next whole-minute boundary of the time left', () => {
    expect(msUntilNextPuzzleTextChanges(NOW + 5 * HOUR + 11 * MIN + 20_000, NOW)).toBe(20_000);
    expect(msUntilNextPuzzleTextChanges(NOW + 1, NOW)).toBe(1);
  });

  it('is a full minute when exactly on a boundary', () => {
    expect(msUntilNextPuzzleTextChanges(NOW + 2 * MIN, NOW)).toBe(MIN);
  });

  it('agrees with the text: the text is the same just before the wait is over and different just after', () => {
    for (const left of [20_000, MIN, 7 * MIN + 1, 5 * HOUR + 59_999, 61 * MIN]) {
      const nextAt = NOW + left;
      const wait = msUntilNextPuzzleTextChanges(nextAt, NOW)!;
      expect(wait).toBeGreaterThan(0);
      expect(wait).toBeLessThanOrEqual(MIN);
      expect(nextPuzzleText(nextAt, NOW + wait - 1, '02:00')).toBe(nextPuzzleText(nextAt, NOW, '02:00'));
      expect(nextPuzzleText(nextAt, NOW + wait, '02:00')).not.toBe(nextPuzzleText(nextAt, NOW, '02:00'));
    }
  });

  it('is null when nothing will change again', () => {
    expect(msUntilNextPuzzleTextChanges(NOW, NOW)).toBeNull();
    expect(msUntilNextPuzzleTextChanges(NOW - 1, NOW)).toBeNull();
    expect(msUntilNextPuzzleTextChanges(Number.NaN, NOW)).toBeNull();
  });
});

describe('isClockTime', () => {
  it('accepts 24-hour HH:MM', () => {
    for (const ok of ['00:00', '07:05', '19:30', '23:59']) expect(isClockTime(ok)).toBe(true);
  });

  it('refuses everything else', () => {
    for (const bad of ['', '7:05', '24:00', '12:60', '19:30:00', '7pm', ' 19:30', '19.30']) expect(isClockTime(bad)).toBe(false);
  });
});
