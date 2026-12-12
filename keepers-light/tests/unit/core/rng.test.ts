import { describe, expect, it } from 'vitest';
import { hash32, mulberry32, pick, pickWeighted, randInt, shuffle } from '../../../src/core/rng';

describe('seeded randomness', () => {
  it('mulberry32 gives the published sequence: the same on every engine, forever', () => {
    const rng = mulberry32(1);
    expect([rng(), rng(), rng(), rng()]).toEqual([2693262067, 11749833, 2265367787, 4213581821]);
    const other = mulberry32(0xdeadbeef);
    expect([other(), other()]).toEqual([4043151706, 1147597007]);
  });

  it('returns unsigned 32-bit integers and repeats exactly for the same seed', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 1000; i++) {
      const value = a();
      expect(value).toBe(b());
      expect(Number.isInteger(value) && value >= 0 && value <= 0xffffffff).toBe(true);
    }
  });

  it('hash32 is pinned, sensitive to order and count, and takes seeds above 2^31', () => {
    expect(hash32(1, 2, 3)).toBe(hash32(1, 2, 3));
    expect(hash32(1, 2, 3)).not.toBe(hash32(3, 2, 1));
    expect(hash32(0)).not.toBe(hash32(0, 0));
    expect(hash32()).not.toBe(hash32(0));
    expect(hash32(0xffffffff)).toBe(hash32(-1));
    expect([hash32(), hash32(0), hash32(1, 2, 3), hash32(4000000000, 7)]).toEqual([33350994, 3787926964, 1695731675, 3062192866]);
  });

  it('randInt stays in range and reaches every value', () => {
    const rng = mulberry32(7);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const value = randInt(rng, 6);
      expect(value >= 0 && value < 6).toBe(true);
      seen.add(value);
    }
    expect(seen.size).toBe(6);
    expect(randInt(rng, 1)).toBe(0);
    expect(randInt(rng, 0)).toBe(0);
  });

  it('shuffle permutes in place and deterministically', () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffle(mulberry32(3), items);
    expect(out).toBe(items);
    expect(items.slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(shuffle(mulberry32(3), [1, 2, 3, 4, 5, 6, 7, 8])).toEqual(items);
    expect(items).not.toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('pick chooses an element and refuses an empty list', () => {
    const rng = mulberry32(11);
    for (let i = 0; i < 50; i++) expect(['a', 'b', 'c']).toContain(pick(rng, ['a', 'b', 'c']));
    expect(() => pick(rng, [])).toThrow();
  });

  it('pickWeighted never picks a zero weight and follows the weights', () => {
    const rng = mulberry32(21);
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) counts[pickWeighted(rng, [1, 0, 3, 0])]!++;
    expect(counts[1]).toBe(0);
    expect(counts[3]).toBe(0);
    expect(counts[2]! / counts[0]!).toBeGreaterThan(2.5);
    expect(counts[2]! / counts[0]!).toBeLessThan(3.5);
    expect(pickWeighted(rng, [0, 0])).toBe(-1);
    expect(pickWeighted(rng, [])).toBe(-1);
  });
});
