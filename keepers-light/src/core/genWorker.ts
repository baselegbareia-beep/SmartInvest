import type { WatchKey } from '../contracts/levels';
import type { Level } from './types';
import { generateWatchLevel } from './watchBoard';

/**
 * The generator worker: Night Watch boards are made here, off the main thread, so the board on
 * screen never stutters while the next one is prepared. levelSource.ts owns the other end and
 * falls back to generating on the main thread whenever this worker cannot run.
 */

export interface GenRequest {
  /** Echoed in the reply so the main thread can match it to its request. */
  ticket: number;
  key: WatchKey;
}

export type GenReply = { ticket: number; level: Level } | { ticket: number; error: string };

/** The two members of the worker's global scope used here (the project compiles against the DOM library, not the worker one). */
interface WorkerScope {
  onmessage: ((event: MessageEvent<GenRequest>) => void) | null;
  postMessage(reply: GenReply): void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = (event) => {
  const { ticket, key } = event.data;
  try {
    scope.postMessage({ ticket, level: generateWatchLevel(key) });
  } catch (error) {
    scope.postMessage({ ticket, error: error instanceof Error ? error.message : String(error) });
  }
};
