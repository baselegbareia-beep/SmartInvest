import { describe, expect, it } from 'vitest';
import { isClockTime, msUntilNextPuzzleTextChanges, nextPuzzleText } from '../../../src/ui/lib/time';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 12, 18, 48, 0);

describe('nextPuzzleText', () => {
  it('shows hours and minutes, never seconds', () => {
    expect(nextPuzzleText(NOW + 5 * HOUR + 12 * MIN, NOW)).toBe('Next puzzle in 5 h 12 min');
  });

  it('rounds up to the whole minute, so it never claims less time than is left', () => {
    expect(nextPuzzleText(NOW + 5 * HOUR + 11 * MIN + 1, NOW)).toBe('Next puzzle in 5 h 12 min');
    expect(nextPuzzleText(NOW + 5 * HOUR + 11 * MIN + 59_999, NOW)).toBe('Next puzzle in 5 h 12 min');
    expect(nextPuzzleText(NOW + 5 * HOUR + 11 * MIN, NOW)).toBe('Next puzzle in 5 h 11 min');
  });

  it('drops the part that is zero', () => {
    expect(nextPuzzleText(NOW + 3 * HOUR, NOW)).toBe('Next puzzle in 3 h');
    expect(nextPuzzleText(NOW + 45 * MIN, NOW)).toBe('Next puzzle in 45 min');
    expect(nextPuzzleText(NOW + 59 * MIN + 1, NOW)).toBe('Next puzzle in 1 h');
  });

  it('never shows zero minutes while time is left', () => {
    expect(nextPuzzleText(NOW + 1, NOW)).toBe('Next puzzle in 1 min');
    expect(nextPuzzleText(NOW + 20_000, NOW)).toBe('Next puzzle in 1 min');
  });

  it('covers a whole day', () => {
    expect(nextPuzzleText(NOW + 24 * HOUR, NOW)).toBe('Next puzzle in 24 h');
    expect(nextPuzzleText(NOW + 23 * HOUR + 59 * MIN, NOW)).toBe('Next puzzle in 23 h 59 min');
  });

  it('says the puzzle is ready once the time has come, or when the time makes no sense', () => {
    expect(nextPuzzleText(NOW, NOW)).toBe('The next puzzle is ready');
    expect(nextPuzzleText(NOW - 5 * MIN, NOW)).toBe('The next puzzle is ready');
    expect(nextPuzzleText(Number.NaN, NOW)).toBe('The next puzzle is ready');
  });

  it('contains nothing that reads as pressure', () => {
    for (const left of [1, 30_000, 59 * MIN, 5 * HOUR + 12 * MIN, 24 * HOUR, 0, -1]) {
      const text = nextPuzzleText(NOW + left, NOW);
      expect(text).not.toMatch(/!|\bs\b|sec|hurry|only|left/i);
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
      expect(nextPuzzleText(nextAt, NOW + wait - 1)).toBe(nextPuzzleText(nextAt, NOW));
      expect(nextPuzzleText(nextAt, NOW + wait)).not.toBe(nextPuzzleText(nextAt, NOW));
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
