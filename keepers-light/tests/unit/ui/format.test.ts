import { describe, expect, it } from 'vitest';
import { clockStamp, compactProps, fillPercent, stepHouse } from '../../../src/ui/lib/format';

describe('compactProps', () => {
  it('joins keys and values on one line', () => {
    expect(compactProps({ mode: 'daily', stars: 3, cached: true })).toBe('mode=daily stars=3 cached=true');
  });

  it('shortens fractions', () => {
    expect(compactProps({ progress_pct: 45.8333 })).toBe('progress_pct=45.83');
  });

  it('cuts a long line and marks the cut', () => {
    const text = compactProps({ a: 'x'.repeat(200) }, 40);
    expect(text).toHaveLength(40);
    expect(text.endsWith('…')).toBe(true);
  });

  it('is empty for no properties', () => {
    expect(compactProps({})).toBe('');
  });
});

describe('clockStamp', () => {
  it('is HH:MM:SS in local time, zero padded', () => {
    expect(clockStamp(new Date(2026, 11, 12, 7, 5, 9).getTime())).toBe('07:05:09');
    expect(clockStamp(new Date(2026, 11, 12, 23, 59, 59).getTime())).toBe('23:59:59');
  });
});

describe('fillPercent', () => {
  it('turns 0..1 into a percentage', () => {
    expect(fillPercent(0.1)).toBe('10%');
    expect(fillPercent(1)).toBe('100%');
    expect(fillPercent(0.1 + (0.9 * 5) / 28)).toBe('26.1%');
  });

  it('stays inside the bar', () => {
    expect(fillPercent(-0.5)).toBe('0%');
    expect(fillPercent(1.7)).toBe('100%');
    expect(fillPercent(Number.NaN)).toBe('0%');
  });
});

describe('stepHouse', () => {
  it('starts at the first house going forward and at the last going back', () => {
    expect(stepHouse(null, 5, 1)).toBe(1);
    expect(stepHouse(null, 5, -1)).toBe(5);
  });

  it('steps through the lit houses and wraps round', () => {
    expect(stepHouse(1, 5, 1)).toBe(2);
    expect(stepHouse(5, 5, 1)).toBe(1);
    expect(stepHouse(1, 5, -1)).toBe(5);
    expect(stepHouse(3, 5, -1)).toBe(2);
  });

  it('stays on the only house', () => {
    expect(stepHouse(1, 1, 1)).toBe(1);
    expect(stepHouse(1, 1, -1)).toBe(1);
  });

  it('has nowhere to go when no house is lit', () => {
    expect(stepHouse(null, 0, 1)).toBeNull();
    expect(stepHouse(2, 0, -1)).toBeNull();
  });

  it('recovers from a selection that is not a lit house', () => {
    expect(stepHouse(9, 5, 1)).toBe(1);
    expect(stepHouse(0, 5, -1)).toBe(5);
  });
});
