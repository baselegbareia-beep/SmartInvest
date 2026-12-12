import type { WatchKey } from '../contracts/levels';
import { generateLevel } from './generator';
import { normalizeWatchKey, watchRecipe, watchSeed } from './recipes';
import type { Level } from './types';
import { encodeWatchCode } from './watchCode';

/**
 * Generated Night Watch boards. This module is what the generator worker runs, so it must stay
 * free of the JSON data files and of anything that touches the DOM.
 */

/** 'watch-<code>': the id of a Night Watch board, whether it comes from the pack or the generator. */
export function watchLevelId(key: WatchKey): string {
  return `watch-${encodeWatchCode(key)}`;
}

/** Generates the board of a key. Pure and deterministic: the worker and the main thread give the same board. */
export function generateWatchLevel(key: WatchKey): Level {
  const k = normalizeWatchKey(key);
  return generateLevel(watchRecipe(k), watchSeed(k), watchLevelId(k));
}
