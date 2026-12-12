import type { KeyValueStore } from '../../../src/contracts/services';

/** A small seeded generator (mulberry32) returning values in [0, 1), so tests are repeatable. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface MemoryStore extends KeyValueStore {
  readonly values: Map<string, string>;
  /** Every set() call, in order. */
  readonly writes: Array<{ key: string; value: string }>;
}

/** An in-memory KeyValueStore that records its writes. `accept: false` makes every set() report failure. */
export function memoryStore(options: { persistent?: boolean; accept?: boolean } = {}): MemoryStore {
  const values = new Map<string, string>();
  const writes: Array<{ key: string; value: string }> = [];
  return {
    persistent: options.persistent ?? true,
    values,
    writes,
    get: (key) => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value);
      writes.push({ key, value });
      return options.accept ?? true;
    },
    remove: (key) => {
      values.delete(key);
    },
  };
}

/** A scheduler that runs nothing until told to: stands in for setTimeout. */
export function manualScheduler(): {
  schedule: (run: () => void, ms: number) => void;
  pending: Array<{ run: () => void; ms: number }>;
  runAll: () => void;
} {
  const pending: Array<{ run: () => void; ms: number }> = [];
  return {
    schedule: (run, ms) => {
      pending.push({ run, ms });
    },
    pending,
    runAll: () => {
      for (const task of pending.splice(0)) task.run();
    },
  };
}

export const DAY = 86_400_000;
export const HOUR = 3_600_000;
export const MINUTE = 60_000;
