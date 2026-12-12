import { describe, expect, it } from 'vitest';
import { BURST_EACH, MAX_PARTICLES, STAGGER_MAX_MS, STAGGER_MS, burstShare, cueTime } from '../../../src/game/board/juice';

describe('burstShare', () => {
  it('gives every source the same share and never exceeds the cap in total', () => {
    for (let points = 1; points <= 30; points++) {
      for (const alive of [0, 5, 12, 40, 79, 80, 200]) {
        const each = burstShare(points, alive);
        expect(each).toBeGreaterThanOrEqual(0);
        expect(each).toBeLessThanOrEqual(BURST_EACH);
        expect(Number.isInteger(each)).toBe(true);
        if (each > 0) expect(alive + each * points).toBeLessThanOrEqual(MAX_PARTICLES);
      }
    }
  });

  it('caps a small board at the per-source limit', () => {
    expect(burstShare(2, 0)).toBe(BURST_EACH);
  });

  it('shares the cap out on a board with many lanterns', () => {
    expect(burstShare(9, 0)).toBe(8);
    expect(burstShare(9, 12)).toBe(7);
  });

  it('throws nothing when the air is full or there are no sources', () => {
    expect(burstShare(6, MAX_PARTICLES)).toBe(0);
    expect(burstShare(6, MAX_PARTICLES + 30)).toBe(0);
    expect(burstShare(0, 0)).toBe(0);
  });
});

describe('cueTime', () => {
  it('plays the first tile of a sample at once when nothing is waiting', () => {
    expect(cueTime(1000, 0, null)).toBe(1000);
  });

  it('spreads the later tiles of one sample out', () => {
    expect(cueTime(1000, 1, null)).toBe(1000 + STAGGER_MS);
    expect(cueTime(1000, 2, 1000 + STAGGER_MS)).toBe(1000 + 2 * STAGGER_MS);
  });

  it('never plays before a cue that was queued earlier', () => {
    const last = 1000 + 3 * STAGGER_MS;
    expect(cueTime(1010, 0, last)).toBe(last + STAGGER_MS);
  });

  it('never trails its step by more than the cap', () => {
    expect(cueTime(1000, 20, null)).toBe(1000 + STAGGER_MAX_MS);
    expect(cueTime(1000, 0, 1000 + STAGGER_MAX_MS)).toBe(1000 + STAGGER_MAX_MS);
  });

  it('keeps a whole fast swipe in order', () => {
    let last: number | null = null;
    const times: number[] = [];
    for (let batch = 0; batch < 8; batch++) {
      const at = cueTime(500, batch, last);
      times.push(at);
      if (at > 500) last = at;
    }
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    expect(times[times.length - 1]).toBeLessThanOrEqual(500 + STAGGER_MAX_MS);
  });
});
