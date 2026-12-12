import { describe, expect, it } from 'vitest';
import {
  SHIVER_MOVE_MS,
  SHIVER_PERIOD_MS,
  SHIVER_SPREAD_MS,
  diffStranded,
  shiverDelay,
  shiverOffset,
  shiverReach,
} from '../../../src/game/board/stranded';
import { openLevel, runOf } from './helpers';

describe('diffStranded', () => {
  it('reports nothing when nothing changed', () => {
    expect(diffStranded([], [])).toEqual({ started: [], stopped: [] });
    expect(diffStranded([2, 5, 8], [2, 5, 8])).toEqual({ started: [], stopped: [] });
  });

  it('reports the tiles that are newly cut off', () => {
    expect(diffStranded([], [3, 6])).toEqual({ started: [3, 6], stopped: [] });
    expect(diffStranded([3], [3, 6, 7])).toEqual({ started: [6, 7], stopped: [] });
  });

  it('reports the tiles that can be reached again', () => {
    expect(diffStranded([3, 6], [])).toEqual({ started: [], stopped: [3, 6] });
    expect(diffStranded([3, 6, 7], [6])).toEqual({ started: [], stopped: [3, 7] });
  });

  it('reports both at once, whatever order the tiles come in', () => {
    expect(diffStranded([9, 1, 4], [4, 12, 2])).toEqual({ started: [12, 2], stopped: [9, 1] });
  });

  it('leaves its arguments alone', () => {
    const before = [1, 2];
    const after = [2, 3];
    diffStranded(before, after);
    expect(before).toEqual([1, 2]);
    expect(after).toEqual([2, 3]);
  });

  it('follows a real line that walls off a column and then gives it back', () => {
    // 4 x 4, keeper at 0. Down the second column the line keeps the first column within reach
    // (13 is next to 12); one step on, to 14, and tiles 4, 8 and 12 are behind the line for good.
    const run = runOf(openLevel(), [0, 1, 5, 9, 13]);
    const open = run.line.stranded();
    expect(open).toEqual([]);

    expect(run.step(14).ok).toBe(true);
    const cut = run.line.stranded();
    expect(diffStranded(open, cut)).toEqual({ started: [4, 8, 12], stopped: [] });

    // Drawing on leaves the same tiles cut off: no change, so nothing to announce a second time.
    expect(run.step(10).ok).toBe(true);
    const still = run.line.stranded();
    expect(diffStranded(cut, still)).toEqual({ started: [], stopped: [] });

    run.undo('button');
    run.undo('button');
    expect(diffStranded(still, run.line.stranded())).toEqual({ started: [], stopped: [4, 8, 12] });
  });

  it('gives every tile back when the line starts over', () => {
    const run = runOf(openLevel(), [0, 1, 5, 9, 13, 14]);
    const cut = run.line.stranded();
    run.restart();
    expect(diffStranded(cut, run.line.stranded())).toEqual({ started: [], stopped: [4, 8, 12] });
  });
});

describe('shiverOffset', () => {
  it('is still before the tile has begun', () => {
    expect(shiverOffset(0)).toBe(0);
    expect(shiverOffset(-200)).toBe(0);
    expect(shiverOffset(Number.NaN)).toBe(0);
  });

  it('never leaves its reach, and sways to both sides', () => {
    let least = 0;
    let most = 0;
    for (let age = 0; age <= 3 * SHIVER_PERIOD_MS; age++) {
      const at = shiverOffset(age);
      expect(Math.abs(at)).toBeLessThanOrEqual(1);
      least = Math.min(least, at);
      most = Math.max(most, at);
    }
    expect(most).toBeGreaterThan(0.6);
    expect(least).toBeLessThan(-0.6);
  });

  it('rests for the remainder of every period', () => {
    for (let age = SHIVER_MOVE_MS; age < SHIVER_PERIOD_MS; age += 7) {
      expect(shiverOffset(age)).toBe(0);
      expect(shiverOffset(age + 4 * SHIVER_PERIOD_MS)).toBe(0);
    }
  });

  it('repeats about once a second', () => {
    expect(SHIVER_PERIOD_MS).toBeGreaterThanOrEqual(900);
    expect(SHIVER_PERIOD_MS).toBeLessThanOrEqual(1300);
    for (let age = 1; age < SHIVER_PERIOD_MS; age += 13) {
      expect(shiverOffset(age + SHIVER_PERIOD_MS)).toBeCloseTo(shiverOffset(age), 9);
    }
  });

  it('starts and stops softly, with no jolt in between', () => {
    expect(Math.abs(shiverOffset(8))).toBeLessThan(0.01);
    expect(Math.abs(shiverOffset(SHIVER_MOVE_MS - 8))).toBeLessThan(0.01);
    for (let age = 0; age < 2 * SHIVER_PERIOD_MS; age++) {
      expect(Math.abs(shiverOffset(age + 1) - shiverOffset(age))).toBeLessThan(0.03);
    }
  });
});

describe('shiverDelay', () => {
  it('is the same every time for the same tile, and inside the spread', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const delay = shiverDelay(x, y);
        expect(delay).toBe(shiverDelay(x, y));
        expect(delay).toBeGreaterThanOrEqual(0);
        expect(delay).toBeLessThan(SHIVER_SPREAD_MS);
      }
    }
  });

  it('puts neighbouring tiles out of step', () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        expect(shiverDelay(x + 1, y)).not.toBe(shiverDelay(x, y));
        expect(shiverDelay(x, y + 1)).not.toBe(shiverDelay(x, y));
      }
    }
  });

  it('stays inside the resting part, so the last tile has finished before the first begins again', () => {
    expect(SHIVER_MOVE_MS + SHIVER_SPREAD_MS).toBeLessThan(SHIVER_PERIOD_MS);
  });
});

describe('shiverReach', () => {
  it('is one to two CSS pixels at any tile size and pixel density', () => {
    for (const dpr of [1, 2, 3]) {
      for (const tile of [20, 48, 96, 152, 228, 400]) {
        const reach = shiverReach(tile, dpr);
        expect(reach).toBeGreaterThanOrEqual(dpr);
        expect(reach).toBeLessThanOrEqual(2 * dpr);
      }
    }
  });

  it('grows a little with the tile', () => {
    expect(shiverReach(48, 2)).toBe(2);
    expect(shiverReach(100, 2)).toBeCloseTo(2.4, 9);
    expect(shiverReach(400, 2)).toBe(4);
  });
});
