/**
 * Seeded randomness for everything that makes or grades a board.
 *
 * Every function here works on 32-bit integers only (`Math.imul`, shifts, `%` on non-negative
 * integers), so the same seed gives the same sequence on every JavaScript engine. Nothing in
 * src/core may call `Math.random`.
 */

/** Returns the next unsigned 32-bit integer of the sequence. */
export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Mixes any number of integers into one unsigned 32-bit integer. Order matters; so does the count. */
export function hash32(...values: number[]): number {
  let h = 0x9e3779b9 ^ values.length;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 0x85ebca6b);
    h ^= h >>> 15;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 13;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** An integer in 0..n-1. The modulo bias is below one part in a million for the small n used here. */
export function randInt(rng: Rng, n: number): number {
  return n > 1 ? rng() % n : 0;
}

/** Fisher-Yates, in place. Returns the same array. */
export function shuffle<T>(rng: Rng, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = randInt(rng, i + 1);
    const held = items[i]!;
    items[i] = items[j]!;
    items[j] = held;
  }
  return items;
}

/** One element, each with the same probability. Throws on an empty list. */
export function pick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) throw new Error('pick: nothing to pick from');
  return items[randInt(rng, items.length)]!;
}

/**
 * An index into `weights` chosen with probability proportional to its weight, or -1 when every
 * weight is zero. Weights are non-negative integers.
 */
export function pickWeighted(rng: Rng, weights: ArrayLike<number>): number {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i]!;
  if (total <= 0) return -1;
  let roll = randInt(rng, total);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i]!;
    if (roll < 0) return i;
  }
  return -1;
}
