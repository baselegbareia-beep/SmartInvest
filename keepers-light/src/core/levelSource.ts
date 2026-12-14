import type { LevelSource, WatchKey } from '../contracts/levels';
import dailiesFile from '../data/dailies.json';
import packFile from '../data/first-nights.json';
import { unpackLevel, type PackedLevel } from './codec';
import type { DailiesFile } from './dailiesFile';
import { generateLevel } from './generator';
import type { GenReply, GenRequest } from './genWorker';
import { dailyRecipe, dailySeed, normalizeWatchKey, WATCH_PACK_BOARDS } from './recipes';
import type { Steps } from './steps';
import type { Level } from './types';
import { watchLevelId, watchLevelSteps } from './watchBoard';
import { decodeWatchCode, encodeWatchCode } from './watchCode';

/**
 * Where boards come from at run time (the LevelSource contract).
 *
 *  - First-night boards and the first Night Watch boards: src/data/first-nights.json.
 *  - Daily puzzles: the stored nights of src/data/dailies.json, served exactly as stored whatever
 *    the generator would make today (a published night never changes). Past the end of the file:
 *    the generator, so such a night is still the same board for everyone on the same version.
 *  - Later Night Watch boards: generated in a Web Worker. Workers are refused in some places the
 *    game runs (sandboxed frames, strict content security policies) and do not exist in Node, so
 *    every failure mode ends in the same place: the main thread makes the board itself, and
 *    leaves the worker alone from then on.
 *
 * ON THE MAIN THREAD a board is never made in one go: that would hold up frames for as long as
 * the board takes, a quarter of a second on a slow phone. The generator works in pieces (see
 * steps.ts) and this file runs them in slices of SLICE_MS with the event loop in between, one
 * board at a time. A board somebody is waiting for (watch) goes first and its slices follow one
 * another closely; a board that was only prefetched takes one slice a frame. The first slice
 * always waits for a timer, so the screen can paint first. watch() for a prefetched board that is
 * not ready moves it to the front and to the faster pace from wherever its build is, without
 * starting it again; dispose() stops every build.
 *
 * Levels handed out are shared and cached: treat them as read-only.
 */

/** How long the worker may take over one board before the main thread takes the job back. */
const WORKER_TIMEOUT_MS = 4000;
/** Boards kept ready by prefetchWatch. */
const PREFETCH_LIMIT = 2;
/** The first-night boards are the first boards of the pack, ftue-1 to ftue-4. */
const FTUE_BOARDS = 4;

/**
 * Night Watch boards 1 to 20 (indices 0 to 19), by pack id: four laps of five. In each lap the
 * first three boards are the easier ones, the careful player's wins falling from the first to the
 * third, the fourth is the lap's peak and the fifth a rest. The generated boards from index 20 go
 * on in the same laps (recipes.ts), so the shape of a lap is the same from board 1.
 */
export const PACK_ORDER: readonly string[] = [
  'pack-6', 'pack-4', 'pack-7', 'peak-1', 'pack-5',
  'pack-12', 'pack-11', 'pack-8', 'pack-14', 'pack-10',
  'pack-17', 'pack-9', 'pack-16', 'peak-2', 'pack-15',
  'pack-19', 'pack-18', 'pack-13', 'peak-3', 'pack-20',
];
/** How long the main thread generates before it gives the event loop back, in milliseconds: a quarter of a frame at 60 frames a second. */
const SLICE_MS = 4;
/**
 * The rest between two slices of a board nobody is waiting for, in milliseconds: with SLICE_MS it
 * makes one slice a frame, so three quarters of every frame stay free for the game. A board
 * somebody is waiting for rests 0 ms (browsers stretch that to about 4 ms between timers).
 */
const BACKGROUND_PAUSE_MS = 12;

const DAILIES = (dailiesFile as DailiesFile).nights;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

/** PACK_ORDER as positions in the pack, found once. A name the pack does not hold is a programming error. */
const WATCH_PACK_POSITIONS: readonly number[] = PACK_ORDER.map((id) => {
  const position = PACK.findIndex((board) => board.id === id);
  if (position < 0) throw new Error(`PACK_ORDER names ${id}, which first-nights.json does not hold`);
  return position;
});

export interface LevelSourceOptions {
  /** False keeps generation on the main thread. Default true: use a worker where one can be started. */
  useWorker?: boolean;
  /**
   * The stored daily puzzles, night 1 first. Default: the nights of src/data/dailies.json. They are
   * served as they are and are never compared with the generator.
   */
  dailies?: readonly PackedLevel[];
}

/** A generated board that has been asked for and is not ready yet. */
interface Job {
  /** Normalised. */
  key: WatchKey;
  resolve: (level: Level) => void;
  /** A watch() caller holds the promise of this board. False while it has only been prefetched. */
  wanted: boolean;
  /** At the worker: the number of the request, and the timer that takes the job back if no answer comes. */
  ticket: number;
  timer: ReturnType<typeof setTimeout> | null;
  /** On the main thread: the board in the making, from its first piece on. */
  steps: Steps<Level> | null;
}

/** What is kept for a watch code: the promise of its board and, until the board is ready, its job. */
interface Kept {
  promise: Promise<Level>;
  job: Job | null;
}

/**
 * Milliseconds on a steady clock, for the length of a slice. This is the only clock read in
 * src/core: it decides when generation pauses, never what is generated.
 */
function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function createLevelSource(options: LevelSourceOptions = {}): LevelSource {
  const stored = options.dailies ?? DAILIES;
  const packCache = new Map<number, Level>();
  const dailyCache = new Map<number, Level>();
  /** Watch code -> the board being prepared or ready, oldest first. */
  const kept = new Map<string, Kept>();
  /** Jobs the worker is working on, by ticket. */
  const pending = new Map<number, Job>();
  /** Jobs of the main thread in the order they are built: boards somebody is waiting for first. */
  const queue: Job[] = [];

  /** False once the worker has failed in any way: the rest of the session generates on the main thread. */
  let workerUsable = options.useWorker !== false;
  let worker: Worker | null = null;
  let nextTicket = 1;
  let sliceTimer: ReturnType<typeof setTimeout> | null = null;

  const packBoard = (index: number): Level => {
    let level = packCache.get(index);
    if (!level) {
      level = unpackLevel(PACK[index]!);
      packCache.set(index, level);
    }
    return level;
  };

  /** The pack board that is Night Watch board `index` (0 .. WATCH_PACK_BOARDS - 1). */
  const watchPackBoard = (index: number): Level => packBoard(WATCH_PACK_POSITIONS[index]!);

  /**
   * Runs one piece of a board on the main thread. True when the board is finished and handed over.
   * Generating can only fail through a bug; even then watch() must resolve, so a pack board stands in.
   */
  const advance = (job: Job): boolean => {
    let level: Level;
    try {
      job.steps ??= watchLevelSteps(job.key);
      const step = job.steps.next();
      if (!step.done) return false;
      level = step.value;
    } catch {
      level = { ...watchPackBoard(job.key.index % WATCH_PACK_BOARDS), id: watchLevelId(job.key) };
    }
    const at = queue.indexOf(job);
    if (at >= 0) queue.splice(at, 1);
    job.resolve(level);
    return true;
  };

  /** Runs what is left of a board without a pause. */
  const finishNow = (job: Job): void => {
    while (!advance(job)) {
      /* piece after piece */
    }
  };

  /** (Re)starts the timer of the next slice: at once for a board somebody waits for, after a rest otherwise. */
  const schedule = (): void => {
    if (sliceTimer !== null) clearTimeout(sliceTimer);
    const head = queue[0];
    sliceTimer = head ? setTimeout(runSlice, head.wanted ? 0 : BACKGROUND_PAUSE_MS) : null;
  };

  /** One slice: pieces of the first board in the queue until SLICE_MS have passed or the board is done. */
  const runSlice = (): void => {
    sliceTimer = null;
    const job = queue[0];
    if (job) {
      const end = now() + SLICE_MS;
      while (!advance(job) && now() < end) {
        /* piece after piece */
      }
    }
    schedule();
  };

  /** Puts a job in the main thread's queue: behind the boards somebody is waiting for, ahead of the others if it is wanted itself. */
  const enqueue = (job: Job): void => {
    let at = queue.length;
    if (job.wanted) {
      at = queue.findIndex((other) => !other.wanted);
      if (at < 0) at = queue.length;
    }
    queue.splice(at, 0, job);
    schedule();
  };

  /** Stops the worker and returns the jobs it had not answered. */
  const stopWorker = (): Job[] => {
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
      if (job.timer !== null) clearTimeout(job.timer);
      job.timer = null;
    }
    return open;
  };

  /** The worker has failed: its open jobs move to the main thread, so no promise is left waiting. */
  const abandonWorker = (): void => {
    workerUsable = false;
    for (const job of stopWorker()) enqueue(job);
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
          if (job.timer !== null) clearTimeout(job.timer);
          job.timer = null;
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

  /** Starts a job: at the worker where there is one, else in the main thread's queue. */
  const generate = (job: Job): void => {
    const running = startWorker();
    if (!running) {
      enqueue(job);
      return;
    }
    job.ticket = nextTicket++;
    pending.set(job.ticket, job);
    job.timer = setTimeout(abandonWorker, WORKER_TIMEOUT_MS);
    try {
      const request: GenRequest = { ticket: job.ticket, key: job.key };
      running.postMessage(request);
    } catch {
      abandonWorker();
    }
  };

  /**
   * A watch() caller is now waiting for a board that so far was only prefetched. On the main thread
   * the board moves ahead of those nobody is waiting for and loses the rest between its slices. A
   * build that has begun carries on from where it is: nothing is made twice, and it is still made
   * in slices, because finishing it in one go would hold up frames for as long as the rest takes.
   */
  const hurry = (job: Job): void => {
    if (job.wanted) return;
    job.wanted = true;
    const queued = queue.indexOf(job);
    if (queued < 0) return;
    queue.splice(queued, 1);
    enqueue(job);
  };

  /** Gives up a job nobody can ask for any more. The worker cannot be interrupted; its answer is ignored. */
  const cancel = (job: Job): void => {
    if (pending.delete(job.ticket) && job.timer !== null) clearTimeout(job.timer);
    job.timer = null;
    const queued = queue.indexOf(job);
    if (queued >= 0) {
      queue.splice(queued, 1);
      schedule();
    }
  };

  /**
   * Keeps PREFETCH_LIMIT boards: the older ones go, up to `newest`. A board somebody is still
   * waiting for stays until it is delivered; one that was only prefetched and is not ready is given up.
   */
  const trim = (newest: Kept): void => {
    for (const [code, entry] of kept) {
      if (kept.size <= PREFETCH_LIMIT || entry === newest) break;
      if (entry.job?.wanted) continue;
      kept.delete(code);
      if (entry.job) cancel(entry.job);
    }
  };

  /** The board of a key: from the pack, from an earlier request for the same key, or freshly generated. */
  const request = (key: WatchKey, wanted: boolean): Promise<Level> => {
    const k = normalizeWatchKey(key);
    const code = encodeWatchCode(k);
    const ready = kept.get(code);
    if (ready) {
      if (wanted && ready.job) hurry(ready.job);
      return ready.promise;
    }
    if (k.index < WATCH_PACK_BOARDS) return Promise.resolve({ ...watchPackBoard(k.index), id: watchLevelId(k) });

    let deliver!: (level: Level) => void;
    const promise = new Promise<Level>((resolve) => {
      deliver = resolve;
    });
    const job: Job = {
      key: k,
      wanted,
      ticket: 0,
      timer: null,
      steps: null,
      resolve: (level) => {
        entry.job = null;
        deliver(level);
      },
    };
    const entry: Kept = { promise, job };
    kept.set(code, entry);
    generate(job);
    trim(entry);
    return promise;
  };

  return {
    ftue(board) {
      // Only the first FTUE_BOARDS boards of the pack are first-night boards: a number past them gets the last one.
      return packBoard(Math.min(board, FTUE_BOARDS) - 1);
    },

    daily(night) {
      const n = Number.isFinite(night) && night >= 1 ? Math.floor(night) : 1;
      let level = dailyCache.get(n);
      if (!level) {
        const id = `daily-${n}`;
        level = n <= stored.length ? { ...unpackLevel(stored[n - 1]!), id } : generateLevel(dailyRecipe(n), dailySeed(n), id);
        dailyCache.set(n, level);
      }
      return level;
    },

    watch(key) {
      return request(key, true);
    },

    prefetchWatch(key) {
      void request(key, false);
    },

    watchCode(key) {
      return encodeWatchCode(key);
    },

    parseWatchCode(code) {
      return decodeWatchCode(code);
    },

    dispose() {
      const open = stopWorker().concat(queue);
      queue.length = 0;
      schedule();
      kept.clear();
      // Nothing keeps running after this. A board a watch() caller still holds the promise of is
      // finished here and now, so that the promise is not left waiting; the others are dropped.
      for (const job of open) if (job.wanted) finishNow(job);
    },
  };
}
