import type { LevelSource, WatchKey } from '../contracts/levels';
import dailiesFile from '../data/dailies.json';
import packFile from '../data/first-nights.json';
import { unpackLevel, type PackedLevel } from './codec';
import { generateLevel } from './generator';
import type { GenReply, GenRequest } from './genWorker';
import { dailyRecipe, dailySeed, normalizeWatchKey, WATCH_PACK_BOARDS } from './recipes';
import type { Level } from './types';
import { generateWatchLevel, watchLevelId } from './watchBoard';
import { decodeWatchCode, encodeWatchCode } from './watchCode';

/**
 * Where boards come from at run time (the LevelSource contract).
 *
 *  - First-night boards and the first Night Watch boards: src/data/first-nights.json.
 *  - Daily puzzles: src/data/dailies.json while it lasts, then the same generator the file was
 *    made with, so a night past the end of the file is still the same board for everyone.
 *  - Later Night Watch boards: generated in a Web Worker. Workers are refused in some places the
 *    game runs (sandboxed frames, strict content security policies) and do not exist in Node, so
 *    every failure mode ends in the same place: generate on the main thread instead, after a
 *    zero-delay timer so the screen can paint first, and leave the worker alone from then on.
 *
 * Levels handed out are shared and cached: treat them as read-only.
 */

/** How long the worker may take over one board before the main thread takes the job back. */
const WORKER_TIMEOUT_MS = 4000;
/** Boards kept ready by prefetchWatch. */
const PREFETCH_LIMIT = 2;
/** First-night boards come first in the pack; the Night Watch openers follow. */
const FTUE_BOARDS = 3;

const DAILIES = (dailiesFile as { nights: PackedLevel[] }).nights;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

interface Pending {
  key: WatchKey;
  resolve: (level: Level) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function createLevelSource(options: { useWorker?: boolean } = {}): LevelSource {
  const packCache = new Map<number, Level>();
  const dailyCache = new Map<number, Level>();
  /** Watch code -> the board being prepared or ready, oldest first. */
  const prefetched = new Map<string, Promise<Level>>();
  const pending = new Map<number, Pending>();

  /** False once the worker has failed in any way: the rest of the session generates on the main thread. */
  let workerUsable = options.useWorker !== false;
  let worker: Worker | null = null;
  let nextTicket = 1;

  const packBoard = (index: number): Level => {
    let level = packCache.get(index);
    if (!level) {
      level = unpackLevel(PACK[index]!);
      packCache.set(index, level);
    }
    return level;
  };

  /** Generating on the main thread can only fail through a bug; even then watch() must resolve, so a pack board stands in. */
  const generateHere = (key: WatchKey): Level => {
    try {
      return generateWatchLevel(key);
    } catch {
      return { ...packBoard(FTUE_BOARDS + (key.index % WATCH_PACK_BOARDS)), id: watchLevelId(key) };
    }
  };

  const generateSoon = (key: WatchKey, resolve: (level: Level) => void): void => {
    setTimeout(() => resolve(generateHere(key)), 0);
  };

  /** Stops the worker and finishes its open jobs on the main thread, so no promise is left waiting. */
  const stopWorker = (): void => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
        /* a worker that cannot be stopped is simply left alone */
      }
      worker = null;
    }
    const open = Array.from(pending.values());
    pending.clear();
    for (const job of open) {
      clearTimeout(job.timer);
      generateSoon(job.key, job.resolve);
    }
  };

  const abandonWorker = (): void => {
    workerUsable = false;
    stopWorker();
  };

  const startWorker = (): Worker | null => {
    if (worker) return worker;
    if (!workerUsable || typeof Worker === 'undefined') return null;
    try {
      const started = new Worker(new URL('./genWorker.ts', import.meta.url), { type: 'module' });
      started.onmessage = (event: MessageEvent<GenReply>) => {
        const reply = event.data;
        const job = pending.get(reply.ticket);
        if (!job) return;
        if ('level' in reply) {
          pending.delete(reply.ticket);
          clearTimeout(job.timer);
          job.resolve(reply.level);
        } else {
          abandonWorker();
        }
      };
      started.onerror = abandonWorker;
      started.onmessageerror = abandonWorker;
      worker = started;
      return started;
    } catch {
      workerUsable = false;
      return null;
    }
  };

  const generate = (key: WatchKey): Promise<Level> =>
    new Promise<Level>((resolve) => {
      const running = startWorker();
      if (!running) {
        generateSoon(key, resolve);
        return;
      }
      const ticket = nextTicket++;
      pending.set(ticket, { key, resolve, timer: setTimeout(abandonWorker, WORKER_TIMEOUT_MS) });
      try {
        const request: GenRequest = { ticket, key };
        running.postMessage(request);
      } catch {
        abandonWorker();
      }
    });

  /** The board of a key: from the pack, from an earlier request for the same key, or freshly generated. */
  const request = (key: WatchKey): Promise<Level> => {
    const k = normalizeWatchKey(key);
    const code = encodeWatchCode(k);
    const ready = prefetched.get(code);
    if (ready) return ready;
    if (k.index < WATCH_PACK_BOARDS) return Promise.resolve({ ...packBoard(FTUE_BOARDS + k.index), id: watchLevelId(k) });
    const made = generate(k);
    prefetched.set(code, made);
    while (prefetched.size > PREFETCH_LIMIT) {
      const oldest = prefetched.keys().next();
      if (oldest.done) break;
      prefetched.delete(oldest.value);
    }
    return made;
  };

  return {
    ftue(board) {
      return packBoard(board - 1);
    },

    daily(night) {
      const n = Number.isFinite(night) && night >= 1 ? Math.floor(night) : 1;
      let level = dailyCache.get(n);
      if (!level) {
        const id = `daily-${n}`;
        level = n <= DAILIES.length ? { ...unpackLevel(DAILIES[n - 1]!), id } : generateLevel(dailyRecipe(n), dailySeed(n), id);
        dailyCache.set(n, level);
      }
      return level;
    },

    watch(key) {
      return request(key);
    },

    prefetchWatch(key) {
      void request(key);
    },

    watchCode(key) {
      return encodeWatchCode(key);
    },

    parseWatchCode(code) {
      return decodeWatchCode(code);
    },

    dispose() {
      stopWorker();
      prefetched.clear();
    },
  };
}
