import type { WatchKey } from '../contracts/levels';
import { generateLevelSteps } from './generator';
import { normalizeWatchKey, watchRecipe, watchSeed } from './recipes';
import { finish, type Steps } from './steps';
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
  return finish(watchLevelSteps(key));
}

/**
 * generateWatchLevel(), a piece at a time (see steps.ts). The main thread runs these pieces in
 * short slices where no worker is allowed; the worker runs the same pieces back to back.
 */
export function watchLevelSteps(key: WatchKey): Steps<Level> {
  const k = normalizeWatchKey(key);
  return generateLevelSteps(watchRecipe(k), watchSeed(k), watchLevelId(k));
}
