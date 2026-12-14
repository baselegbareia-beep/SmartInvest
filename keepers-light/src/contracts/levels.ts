import type { Mechanic } from '../config/game';
import type { LevelRun } from '../core/run';
import type { Hint, Level } from '../core/types';

/**
 * Where boards come from. Implemented in src/core/levelSource.ts; the app depends on this
 * interface only, so its flows can be tested with a fake source.
 *
 * Level ids: 'ftue-1'..'ftue-4', 'daily-<night>', 'watch-<code>' where <code> is watchCode(key).
 */

/** Identifies one Night Watch board. The same key gives the same board on every device. */
export interface WatchKey {
  /** The run's random base (SaveData.watch.seedBase): an unsigned 32-bit integer. */
  seedBase: number;
  /** 0-based position in the run. The first boards come from the hand-checked pack whatever the seed. */
  index: number;
  /** Mechanics the board may use (the ones the player has discovered), in the order mirror, fog, bridge. */
  mechanics: Mechanic[];
  curve: 'saw' | 'linear';
}

export interface LevelSource {
  /** First-night boards 1..4. Instant. */
  ftue(board: 1 | 2 | 3 | 4): Level;
  /** The daily puzzle of a night (1-based). Instant for pre-generated nights; generated on the spot past them. */
  daily(night: number): Level;
  /** A Night Watch board. Resolves at once when it comes from the pack or was prefetched. Never rejects. */
  watch(key: WatchKey): Promise<Level>;
  /** Start generating a board in the background so that the next watch(key) is instant. */
  prefetchWatch(key: WatchKey): void;
  /** The short code that reproduces a Night Watch board: ASCII letters, digits and hyphens only. */
  watchCode(key: WatchKey): string;
  /** The key a code stands for, or null when it is malformed or from an incompatible generator version. */
  parseWatchCode(code: string): WatchKey | null;
  /** Stop the background worker and drop prefetched boards. */
  dispose(): void;
}

/** Implemented in src/core/hint.ts. Null when there is nothing to show (the board is complete). */
export type ComputeHint = (run: LevelRun, steps: number) => Hint | null;
