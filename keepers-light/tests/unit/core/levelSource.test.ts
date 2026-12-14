import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchKey } from '../../../src/contracts/levels';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import type { DailiesFile } from '../../../src/core/dailiesFile';
import { generateLevel } from '../../../src/core/generator';
import type { GenReply, GenRequest } from '../../../src/core/genWorker';
import { createLevelSource, PACK_ORDER } from '../../../src/core/levelSource';
import { dailyRecipe, dailySeed, WATCH_PACK_BOARDS } from '../../../src/core/recipes';
import { isSolution } from '../../../src/core/rules';
import type { Steps } from '../../../src/core/steps';
import type { Level } from '../../../src/core/types';
import { generateWatchLevel, watchLevelSteps } from '../../../src/core/watchBoard';
import { encodeWatchCode } from '../../../src/core/watchCode';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';

// The board generator behind the source is wrapped so that the tests can see what the main thread
// builds, piece by piece, and can make it fail. It makes exactly the boards of the real one.
vi.mock('../../../src/core/watchBoard', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/core/watchBoard')>();
  return { ...real, generateWatchLevel: vi.fn(real.generateWatchLevel), watchLevelSteps: vi.fn(real.watchLevelSteps) };
});

const real = await vi.importActual<typeof import('../../../src/core/watchBoard')>('../../../src/core/watchBoard');
/** Called once for every board the main thread begins to build. */
const onMainThread = vi.mocked(watchLevelSteps);
/** What the worker script calls. */
const inWorker = vi.mocked(generateWatchLevel);

const NIGHTS = (dailiesFile as DailiesFile).nights;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

const key = (index: number, extra: Partial<WatchKey> = {}): WatchKey => ({ seedBase: 0x5eed1234, index, mechanics: ['mirror', 'fog'], curve: 'saw', ...extra });

/** Pieces of each board the main thread has run so far, by the board's index in its run. */
const ran = new Map<number, number>();
const piecesRun = (index: number): number => ran.get(index) ?? 0;

/** The real build of a board, counting its pieces as the source runs them. */
function* counted(k: WatchKey): Steps<Level> {
  const steps = real.watchLevelSteps(k);
  for (;;) {
    ran.set(k.index, piecesRun(k.index) + 1);
    const step = steps.next();
    if (step.done) return step.value;
    yield;
  }
}

/** How many pieces the board of a key takes, built alone from start to end. */
function piecesOf(k: WatchKey): number {
  const steps = real.watchLevelSteps(k);
  let pieces = 1;
  while (!steps.next().done) pieces++;
  return pieces;
}

/**
 * Fake timers, and a clock that moves on by `msPerReading` every time the source reads it. The
 * source reads it once when a slice starts and once after every piece, so with 1 ms a slice of
 * 4 ms is exactly four pieces.
 */
function useSteppedClock(msPerReading = 1): void {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let ms = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => (ms += msPerReading));
}
const PIECES_A_SLICE = 4;

/** Lets everything that is waiting on a resolved promise run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

type Behaviour = 'answer' | 'silent' | 'error-event' | 'error-reply' | 'throw-on-post' | 'refuse';

/** A stand-in for the browser's Worker: it records what it is asked and answers as the test says. */
class FakeWorker {
  static made: FakeWorker[] = [];
  static behaviour: Behaviour = 'answer';

  onmessage: ((event: { data: GenReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: GenRequest[] = [];
  terminated = false;

  constructor(
    readonly url: URL,
    readonly options: { type?: string },
  ) {
    if (FakeWorker.behaviour === 'refuse') throw new Error('workers are not allowed here');
    FakeWorker.made.push(this);
  }

  postMessage(request: GenRequest): void {
    this.posted.push(request);
    const behaviour = FakeWorker.behaviour;
    if (behaviour === 'throw-on-post') throw new Error('could not post');
    if (behaviour === 'silent') return;
    void Promise.resolve().then(() => {
      if (behaviour === 'answer') this.onmessage?.({ data: { ticket: request.ticket, level: real.generateWatchLevel(request.key) } });
      else if (behaviour === 'error-reply') this.onmessage?.({ data: { ticket: request.ticket, error: 'the generator threw' } });
      else this.onerror?.();
    });
  }

  terminate(): void {
    this.terminated = true;
  }
}

function useFakeWorker(behaviour: Behaviour): void {
  FakeWorker.behaviour = behaviour;
  vi.stubGlobal('Worker', FakeWorker);
}

beforeEach(() => {
  FakeWorker.made = [];
  ran.clear();
  onMainThread.mockReset();
  onMainThread.mockImplementation(counted);
  inWorker.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('first-night boards', () => {
  it('are boards 1 to 4 of the pack, ready at once', () => {
    const source = createLevelSource();
    expect(([1, 2, 3, 4] as const).map((board) => source.ftue(board).id)).toEqual(['ftue-1', 'ftue-2', 'ftue-3', 'ftue-4']);
    expect(source.ftue(2)).toEqual(unpackLevel(PACK[1]!));
    expect(source.ftue(4)).toEqual(unpackLevel(PACK[3]!));
    expect(source.ftue(1)).toBe(source.ftue(1));
    for (const board of [1, 2, 3, 4] as const) expect(isSolution(source.ftue(board), source.ftue(board).solution)).toBe(true);
  });

  it('a board number past the first night gets its last board', () => {
    const source = createLevelSource();
    expect(source.ftue(5 as 4)).toBe(source.ftue(4));
  });
});

describe('daily puzzles', () => {
  it('come from the file while it lasts', () => {
    const source = createLevelSource();
    for (const night of [1, 5, 8, 213, NIGHTS.length]) {
      const level = source.daily(night);
      expect(level).toEqual(unpackLevel(NIGHTS[night - 1]!));
      expect(level.id).toBe(`daily-${night}`);
      expect(source.daily(night)).toBe(level);
    }
  });

  it('are served as they are stored, even where the generator would make another board', () => {
    // Stored nights that are not what the generator makes for them: night 1 holds the board of night 9, and so on.
    const stored = [NIGHTS[8]!, NIGHTS[0]!, NIGHTS[20]!];
    const source = createLevelSource({ dailies: stored });
    stored.forEach((packed, i) => {
      const night = i + 1;
      const level = source.daily(night);
      expect(level).toEqual({ ...unpackLevel(packed), id: `daily-${night}` });
      expect(level.land).not.toEqual(generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`).land);
      expect(isSolution(level, level.solution)).toBe(true);
      expect(source.daily(night)).toBe(level);
    });
    // Past the last stored night the generator takes over.
    expect(source.daily(4)).toEqual(generateLevel(dailyRecipe(4), dailySeed(4), 'daily-4'));
    expect(createLevelSource({ dailies: [] }).daily(1)).toEqual(generateLevel(dailyRecipe(1), dailySeed(1), 'daily-1'));
    // Without the option the nights are those of the file.
    expect(createLevelSource({ useWorker: false }).daily(1)).toEqual(unpackLevel(NIGHTS[0]!));
  });

  it('are generated past the end of the file, the same board every time', () => {
    const night = NIGHTS.length + 1;
    const level = createLevelSource().daily(night);
    expect(level).toEqual(generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`));
    expect(level.id).toBe(`daily-${night}`);
    expect(isSolution(level, level.solution)).toBe(true);
    expect(createLevelSource().daily(night)).toEqual(level);
    const far = createLevelSource().daily(5000);
    expect(far.id).toBe('daily-5000');
    expect(isSolution(far, far.solution)).toBe(true);
  });

  it('treat nights below 1, fractions and nonsense as whole nights from 1', () => {
    const source = createLevelSource();
    const first = source.daily(1);
    expect(source.daily(0)).toBe(first);
    expect(source.daily(-12)).toBe(first);
    expect(source.daily(Number.NaN)).toBe(first);
    expect(source.daily(Number.POSITIVE_INFINITY)).toBe(first);
    expect(source.daily(3.9)).toBe(source.daily(3));
  });
});

describe('Night Watch boards from the pack', () => {
  /** The pack board that PACK_ORDER puts at a Night Watch index. */
  const packBoardAt = (index: number): Level => unpackLevel(PACK.find((board) => board.id === PACK_ORDER[index])!);

  it('PACK_ORDER names twenty different boards of the pack, none of them a first-night board: four laps of five', () => {
    expect(WATCH_PACK_BOARDS).toBe(20);
    expect(PACK_ORDER).toHaveLength(WATCH_PACK_BOARDS);
    expect(new Set(PACK_ORDER).size).toBe(PACK_ORDER.length);
    const ids = PACK.map((board) => board.id);
    for (const id of PACK_ORDER) {
      expect(ids, id).toContain(id);
      expect(id.startsWith('ftue-'), id).toBe(false);
    }
    // Every board of the pack that is not a first-night board is in Night Watch: the openers and the peaks.
    expect([...PACK_ORDER].sort()).toEqual(ids.filter((id) => !id.startsWith('ftue-')).sort());
    // The fourth board of every lap is its peak; the three peaks made for it lead laps 1, 3 and 4.
    expect([3, 8, 13, 18].map((index) => PACK_ORDER[index])).toEqual(['peak-1', 'pack-14', 'peak-2', 'peak-3']);
  });

  it('boards 0 to 19 of every run are the pack boards PACK_ORDER names, whatever the seed, mechanics and curve', async () => {
    const source = createLevelSource();
    for (let index = 0; index < WATCH_PACK_BOARDS; index++) {
      const k = key(index, { seedBase: index * 1000003, mechanics: index % 2 ? [] : ['bridge'], curve: index % 3 ? 'saw' : 'linear' });
      const level = await source.watch(k);
      expect(level).toEqual({ ...packBoardAt(index), id: `watch-${encodeWatchCode(k)}` });
    }
    expect(onMainThread).not.toHaveBeenCalled();
    // The fourth board of Night Watch is the first peak.
    expect((await source.watch(key(3))).land).toEqual(unpackLevel(PACK.find((board) => board.id === 'peak-1')!).land);
  });

  it('are copies: the pack board keeps its own id', async () => {
    const source = createLevelSource();
    const first = await source.watch(key(0));
    const again = await source.watch(key(0, { seedBase: 2 }));
    expect(first.id).not.toBe(again.id);
    expect(first.land).toEqual(again.land);
    expect((await source.watch(key(0))).id).toBe(first.id);
  });
});

describe('generated Night Watch boards without a worker (Node, sandboxed frames)', () => {
  it('are generated on the main thread and named after their code', async () => {
    expect(typeof Worker).toBe('undefined');
    const source = createLevelSource();
    const k = key(20);
    const level = await source.watch(k);
    expect(level).toEqual(real.generateWatchLevel(k));
    expect(level.id).toBe(`watch-${source.watchCode(k)}`);
    expect(isSolution(level, level.solution)).toBe(true);
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(piecesRun(20)).toBe(piecesOf(k));
  });

  it('wait for a timer before the first piece, so the screen can paint first', async () => {
    useSteppedClock();
    const source = createLevelSource();
    let done = false;
    void source.watch(key(21)).then(() => {
      done = true;
    });
    await settle();
    expect(onMainThread).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersToNextTimerAsync();
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(piecesRun(21)).toBe(PIECES_A_SLICE);
    expect(done).toBe(false);
    await vi.runAllTimersAsync();
    expect(done).toBe(true);
  });

  it.each([20, 21, 24, 33])('are built a slice of 4 ms at a time with the event loop in between, and come out the same board (board %i)', async (index) => {
    useSteppedClock();
    const k = key(index);
    const pieces = piecesOf(k);
    expect(pieces).toBeGreaterThan(5 * PIECES_A_SLICE);
    const source = createLevelSource();
    let level: Level | null = null;
    void source.watch(k).then((made) => {
      level = made;
    });
    let slices = 0;
    while (level === null) {
      // One timer at a time: between two slices everything else on the page gets its turn.
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersToNextTimerAsync();
      await settle();
      slices++;
      expect(piecesRun(index)).toBe(Math.min(pieces, slices * PIECES_A_SLICE));
    }
    expect(slices).toBe(Math.ceil(pieces / PIECES_A_SLICE));
    expect(level).toEqual(real.generateWatchLevel(k));
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a slice always runs one piece, however slow the device', async () => {
    // Every reading of the clock is later than the end of the slice: one piece a slice.
    useSteppedClock(5);
    const k = key(22);
    const source = createLevelSource();
    let level: Level | null = null;
    void source.watch(k).then((made) => {
      level = made;
    });
    let slices = 0;
    while (level === null) {
      await vi.advanceTimersToNextTimerAsync();
      await settle();
      slices++;
      expect(piecesRun(22)).toBe(slices);
    }
    expect(slices).toBe(piecesOf(k));
    expect(level).toEqual(real.generateWatchLevel(k));
  });

  it('a board somebody waits for is built without a rest between its slices: no timer asks for more than 0 ms', async () => {
    useSteppedClock();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const source = createLevelSource();
    const asked = source.watch(key(22));
    await vi.runAllTimersAsync();
    expect(await asked).toEqual(real.generateWatchLevel(key(22)));
    expect(timers.mock.calls.length).toBe(Math.ceil(piecesOf(key(22)) / PIECES_A_SLICE));
    for (const [, delay] of timers.mock.calls) expect(delay).toBe(0);
  });

  it('build one board at a time, in the order they were asked for', async () => {
    useSteppedClock();
    const source = createLevelSource();
    const first = source.watch(key(25));
    const second = source.watch(key(30));
    await vi.advanceTimersToNextTimerAsync();
    await vi.advanceTimersToNextTimerAsync();
    expect([piecesRun(25), piecesRun(30)]).toEqual([2 * PIECES_A_SLICE, 0]);
    // Asking for the first again does not send it to the back of the queue.
    expect(source.watch(key(25))).toBe(first);
    let firstDone = false;
    void first.then(() => {
      firstDone = true;
    });
    while (!firstDone) {
      expect(piecesRun(30)).toBe(0);
      await vi.advanceTimersToNextTimerAsync();
      await settle();
    }
    await vi.runAllTimersAsync();
    expect(await first).toEqual(real.generateWatchLevel(key(25)));
    expect(await second).toEqual(real.generateWatchLevel(key(30)));
    expect([piecesRun(25), piecesRun(30)]).toEqual([piecesOf(key(25)), piecesOf(key(30))]);
  });

  it('give the same board for the same key however the key is written', async () => {
    const source = createLevelSource();
    const tidy = await source.watch(key(23, { mechanics: ['mirror', 'bridge'] }));
    const untidy = await createLevelSource().watch(key(23.4, { mechanics: ['bridge', 'mirror', 'bridge'] }));
    expect(untidy).toEqual(tidy);
  });

  it('never reject: if generating fails, at its start or part of the way, a pack board stands in under the id asked for', async () => {
    const source = createLevelSource();
    onMainThread.mockImplementationOnce(() => {
      throw new Error('a bug in the generator');
    });
    const k = key(40);
    const level = await source.watch(k);
    expect(level.id).toBe(`watch-${encodeWatchCode(k)}`);
    // The stand-in is the pack board of the same place in its lap: Night Watch board 40 % 20 + 1.
    expect(level).toEqual({ ...unpackLevel(PACK.find((board) => board.id === PACK_ORDER[40 % 20])!), id: level.id });
    expect(isSolution(level, level.solution)).toBe(true);

    onMainThread.mockImplementationOnce(function* (failing: WatchKey): Steps<Level> {
      const steps = real.watchLevelSteps(failing);
      for (let piece = 0; piece < 6; piece++) {
        steps.next();
        yield;
      }
      throw new Error('a bug in the generator, six pieces in');
    });
    const later = await source.watch(key(41));
    expect(later).toEqual({ ...unpackLevel(PACK.find((board) => board.id === PACK_ORDER[41 % 20])!), id: `watch-${encodeWatchCode(key(41))}` });
    // The source carries on: the next board is a generated one again.
    expect(await source.watch(key(42))).toEqual(real.generateWatchLevel(key(42)));
  });
});

describe('prefetching', () => {
  it('makes the next watch() of the same key reuse the board being prepared', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(22));
    const asked = source.watch(key(22, { mechanics: ['fog', 'mirror'] }));
    expect(source.watch(key(22))).toBe(asked);
    const level = await asked;
    expect(level).toEqual(real.generateWatchLevel(key(22)));
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(await source.watch(key(22))).toBe(level);
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('tells keys apart by seed, index, mechanics and curve', async () => {
    const variants: WatchKey[] = [key(22), key(20), key(22, { seedBase: 1 }), key(22, { curve: 'linear' }), key(22, { mechanics: ['fog'] }), key(22, { mechanics: [] })];
    // A source of its own for each, so that none is pushed out of the two kept boards.
    const boards = await Promise.all(variants.map((k) => createLevelSource().watch(k)));
    expect(new Set(boards.map((level) => level.id)).size).toBe(variants.length);
    expect(onMainThread).toHaveBeenCalledTimes(variants.length);

    const source = createLevelSource();
    const base = source.watch(key(22));
    const other = source.watch(key(22, { seedBase: 1 }));
    expect(other).not.toBe(base);
    expect(source.watch(key(22))).toBe(base);
    expect(source.watch(key(22, { seedBase: 1 }))).toBe(other);
    await Promise.all([base, other]);
  });

  it('keeps two boards: a third pushes the oldest out, and a build nobody can ask for any more is given up', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(30));
    source.prefetchWatch(key(31));
    source.prefetchWatch(key(32));
    expect(await source.watch(key(32))).toEqual(real.generateWatchLevel(key(32)));
    expect(await source.watch(key(31))).toEqual(real.generateWatchLevel(key(31)));
    expect(onMainThread.mock.calls.map(([k]) => k.index).sort()).toEqual([31, 32]);
    const again = await source.watch(key(30));
    expect(onMainThread).toHaveBeenCalledTimes(3);
    expect(again).toEqual(real.generateWatchLevel(key(30)));
  });

  it('does nothing lasting for pack boards', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(3));
    expect((await source.watch(key(3))).land).toEqual(unpackLevel(PACK.find((board) => board.id === PACK_ORDER[3])!).land);
    expect(onMainThread).not.toHaveBeenCalled();
  });

  it('builds a board nobody is waiting for at one slice a frame: 4 ms of work, then 12 ms for everything else', async () => {
    useSteppedClock();
    const source = createLevelSource();
    source.prefetchWatch(key(21));
    await vi.advanceTimersByTimeAsync(11);
    expect(onMainThread).not.toHaveBeenCalled();
    for (let slice = 1; slice <= 5; slice++) {
      await vi.advanceTimersByTimeAsync(1);
      expect(piecesRun(21)).toBe(slice * PIECES_A_SLICE);
      await vi.advanceTimersByTimeAsync(11);
      expect(piecesRun(21)).toBe(slice * PIECES_A_SLICE);
    }
    await vi.runAllTimersAsync();
    expect(piecesRun(21)).toBe(piecesOf(key(21)));
    expect(await source.watch(key(21))).toEqual(real.generateWatchLevel(key(21)));
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('watch() for a prefetched board whose build has begun carries it on from where it was, in slices and without the rests', async () => {
    useSteppedClock();
    const k = key(27);
    const pieces = piecesOf(k);
    const source = createLevelSource();
    source.prefetchWatch(k);
    await vi.advanceTimersByTimeAsync(24);
    expect(piecesRun(27)).toBe(2 * PIECES_A_SLICE);

    const timers = vi.spyOn(globalThis, 'setTimeout');
    let level: Level | null = null;
    const asked = source.watch(k);
    void asked.then((made) => {
      level = made;
    });
    // Nothing is run inside watch() itself: finishing the board in one go would hold frames up.
    expect(piecesRun(27)).toBe(2 * PIECES_A_SLICE);
    expect(vi.getTimerCount()).toBe(1);
    let slices = 2;
    while (level === null) {
      await vi.advanceTimersToNextTimerAsync();
      await settle();
      slices++;
      expect(piecesRun(27)).toBe(Math.min(pieces, slices * PIECES_A_SLICE));
    }
    // Not started again, not one piece run twice, and no rest between the slices from the asking on.
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(piecesRun(27)).toBe(pieces);
    for (const [, delay] of timers.mock.calls) expect(delay).toBe(0);
    expect(timers.mock.calls.length).toBe(slices - 2);
    expect(level).toEqual(real.generateWatchLevel(k));
    expect(source.watch(k)).toBe(asked);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asking again for a board that is already being built for somebody changes nothing: the same promise, still in slices', async () => {
    useSteppedClock();
    const k = key(27);
    const source = createLevelSource();
    const asked = source.watch(k);
    await vi.advanceTimersToNextTimerAsync();
    expect(piecesRun(27)).toBe(PIECES_A_SLICE);
    expect(source.watch(k)).toBe(asked);
    source.prefetchWatch(k);
    expect(piecesRun(27)).toBe(PIECES_A_SLICE);
    await vi.advanceTimersToNextTimerAsync();
    expect(piecesRun(27)).toBe(2 * PIECES_A_SLICE);
    await vi.runAllTimersAsync();
    expect(await asked).toEqual(real.generateWatchLevel(k));
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('watch() for a prefetched board not begun yet builds it in slices, ahead of the boards nobody waits for', async () => {
    useSteppedClock();
    const source = createLevelSource();
    source.prefetchWatch(key(29));
    source.prefetchWatch(key(22));
    await vi.advanceTimersByTimeAsync(12);
    expect([piecesRun(29), piecesRun(22)]).toEqual([PIECES_A_SLICE, 0]);

    let level: Level | null = null;
    void source.watch(key(22)).then((made) => {
      level = made;
    });
    // Asked for, but not begun: it is not built in one go.
    expect(piecesRun(22)).toBe(0);
    let slices = 0;
    while (level === null) {
      await vi.advanceTimersToNextTimerAsync();
      await settle();
      slices++;
    }
    expect(slices).toBe(Math.ceil(piecesOf(key(22)) / PIECES_A_SLICE));
    expect(level).toEqual(real.generateWatchLevel(key(22)));
    // The other board waited meanwhile, and now carries on from where it stopped.
    expect(piecesRun(29)).toBe(PIECES_A_SLICE);
    await vi.runAllTimersAsync();
    expect(piecesRun(29)).toBe(piecesOf(key(29)));
    expect(await source.watch(key(29))).toEqual(real.generateWatchLevel(key(29)));
    expect(onMainThread).toHaveBeenCalledTimes(2);
  });

  it('a board somebody asks for goes ahead of a prefetched board that has begun', async () => {
    useSteppedClock();
    const source = createLevelSource();
    source.prefetchWatch(key(29));
    await vi.advanceTimersByTimeAsync(12);
    const asked = source.watch(key(24));
    let done = false;
    void asked.then(() => {
      done = true;
    });
    while (!done) {
      await vi.advanceTimersToNextTimerAsync();
      await settle();
    }
    expect([piecesRun(24), piecesRun(29)]).toEqual([piecesOf(key(24)), PIECES_A_SLICE]);
    expect(await asked).toEqual(real.generateWatchLevel(key(24)));
    await vi.runAllTimersAsync();
    expect(await source.watch(key(29))).toEqual(real.generateWatchLevel(key(29)));
    expect(piecesRun(29)).toBe(piecesOf(key(29)));
  });

  it('gives up the build of a board pushed out before anybody asked for it, begun or not', async () => {
    useSteppedClock();
    const source = createLevelSource();
    source.prefetchWatch(key(33));
    await vi.advanceTimersByTimeAsync(12);
    expect(piecesRun(33)).toBe(PIECES_A_SLICE);
    source.prefetchWatch(key(34));
    source.prefetchWatch(key(35));
    source.prefetchWatch(key(36));
    await vi.runAllTimersAsync();
    // 33 stopped where it was, 34 was never begun, and the two kept boards are whole.
    expect([33, 34, 35, 36].map(piecesRun)).toEqual([PIECES_A_SLICE, 0, piecesOf(key(35)), piecesOf(key(36))]);
    expect(vi.getTimerCount()).toBe(0);

    // Asked for after all, the board is made from its start.
    const asked = source.watch(key(33));
    await vi.runAllTimersAsync();
    expect(await asked).toEqual(real.generateWatchLevel(key(33)));
    expect(piecesRun(33)).toBe(PIECES_A_SLICE + piecesOf(key(33)));
  });

  it('never gives up a board somebody is waiting for, whatever is asked for after it', async () => {
    useSteppedClock();
    const source = createLevelSource();
    const asked = source.watch(key(26));
    source.prefetchWatch(key(27));
    source.prefetchWatch(key(28));
    source.prefetchWatch(key(40));
    expect(source.watch(key(26))).toBe(asked);
    await vi.runAllTimersAsync();
    expect(await asked).toEqual(real.generateWatchLevel(key(26)));
    expect(piecesRun(26)).toBe(piecesOf(key(26)));
    // Two boards are kept: the one that was waited for, and the newest of the three prefetched after it.
    expect([27, 28, 40].map(piecesRun)).toEqual([0, 0, piecesOf(key(40))]);
  });
});

describe('dispose without a worker', () => {
  it('stops a build in progress and leaves no timer behind', async () => {
    useSteppedClock();
    const source = createLevelSource();
    source.prefetchWatch(key(31));
    source.prefetchWatch(key(32));
    await vi.advanceTimersByTimeAsync(12);
    expect([piecesRun(31), piecesRun(32)]).toEqual([PIECES_A_SLICE, 0]);
    source.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect([piecesRun(31), piecesRun(32)]).toEqual([PIECES_A_SLICE, 0]);
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('delivers at once the boards a watch() caller is still waiting for, each from where its build was', async () => {
    useSteppedClock();
    const source = createLevelSource();
    const begun = source.watch(key(31));
    const queued = source.watch(key(32));
    source.prefetchWatch(key(34));
    await vi.advanceTimersToNextTimerAsync();
    expect([31, 32, 34].map(piecesRun)).toEqual([PIECES_A_SLICE, 0, 0]);

    source.dispose();
    expect([31, 32, 34].map(piecesRun)).toEqual([piecesOf(key(31)), piecesOf(key(32)), 0]);
    expect(vi.getTimerCount()).toBe(0);
    expect(await begun).toEqual(real.generateWatchLevel(key(31)));
    expect(await queued).toEqual(real.generateWatchLevel(key(32)));
    expect(onMainThread).toHaveBeenCalledTimes(2);

    // Nothing is kept: the source can be used again and builds afresh.
    const again = source.watch(key(31));
    expect(again).not.toBe(begun);
    await vi.runAllTimersAsync();
    expect(await again).toEqual(real.generateWatchLevel(key(31)));
    source.dispose();
    source.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('generated Night Watch boards with a worker', () => {
  it('are made in a module worker started lazily from genWorker.ts, one worker for the session', async () => {
    useFakeWorker('answer');
    const source = createLevelSource();
    await source.watch(key(2));
    source.daily(3);
    expect(FakeWorker.made).toHaveLength(0);

    const level = await source.watch(key(20));
    expect(FakeWorker.made).toHaveLength(1);
    const worker = FakeWorker.made[0]!;
    expect(worker.url.href.endsWith('/src/core/genWorker.ts')).toBe(true);
    expect(worker.options).toEqual({ type: 'module' });
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0]!.key).toEqual(key(20));
    expect(level).toEqual(real.generateWatchLevel(key(20)));
    expect(onMainThread).not.toHaveBeenCalled();

    const [a, b] = await Promise.all([source.watch(key(21)), source.watch(key(22))]);
    expect(a).toEqual(real.generateWatchLevel(key(21)));
    expect(b).toEqual(real.generateWatchLevel(key(22)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(new Set(worker.posted.map((request) => request.ticket)).size).toBe(3);
    expect(onMainThread).not.toHaveBeenCalled();
  });

  it('are asked of the worker once: a prefetched board that is then wanted is not requested again', async () => {
    useFakeWorker('silent');
    const source = createLevelSource();
    source.prefetchWatch(key(20));
    const asked = source.watch(key(20));
    expect(source.watch(key(20))).toBe(asked);
    const worker = FakeWorker.made[0]!;
    expect(worker.posted).toHaveLength(1);
    const level = real.generateWatchLevel(key(20));
    worker.onmessage?.({ data: { ticket: worker.posted[0]!.ticket, level } });
    expect(await asked).toBe(level);
    expect(onMainThread).not.toHaveBeenCalled();
    source.dispose();
  });

  it('are not, when the source is created with useWorker: false', async () => {
    useFakeWorker('answer');
    const level = await createLevelSource({ useWorker: false }).watch(key(20));
    expect(FakeWorker.made).toHaveLength(0);
    expect(level).toEqual(real.generateWatchLevel(key(20)));
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('fall back to the main thread when the worker cannot be constructed, and do not try again', async () => {
    useFakeWorker('refuse');
    const source = createLevelSource();
    expect(await source.watch(key(20))).toEqual(real.generateWatchLevel(key(20)));
    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(21))).toEqual(real.generateWatchLevel(key(21)));
    expect(FakeWorker.made).toHaveLength(0);
    expect(onMainThread).toHaveBeenCalledTimes(2);
  });

  it.each(['error-event', 'error-reply', 'throw-on-post'] as const)('fall back to the main thread when the worker fails (%s), and leave it alone afterwards', async (behaviour) => {
    useFakeWorker(behaviour);
    const source = createLevelSource();
    const [a, b] = await Promise.all([source.watch(key(20)), source.watch(key(21))]);
    expect(a).toEqual(real.generateWatchLevel(key(20)));
    expect(b).toEqual(real.generateWatchLevel(key(21)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);

    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(22))).toEqual(real.generateWatchLevel(key(22)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(onMainThread).toHaveBeenCalledTimes(3);
  });

  it('take the job back as soon as the worker answers with an error: nothing waits for the 4 second timeout', async () => {
    useSteppedClock();
    useFakeWorker('error-reply');
    const source = createLevelSource();
    let level: Level | null = null;
    void source.watch(key(22)).then((made) => {
      level = made;
    });
    // The worker's answer arrives; no time has passed.
    await settle();
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    // The main thread builds the board in its slices: a millisecond of the fake clock for each.
    const slices = Math.ceil(piecesOf(key(22)) / PIECES_A_SLICE);
    await vi.advanceTimersByTimeAsync(slices);
    expect(level).toEqual(real.generateWatchLevel(key(22)));
    // The timeout of the request went with the worker.
    expect(vi.getTimerCount()).toBe(0);
  });

  it('take the job back after 4 seconds of silence, and stop using the worker', async () => {
    useSteppedClock();
    useFakeWorker('silent');
    const source = createLevelSource();
    let level: unknown = null;
    void source.watch(key(22)).then((made) => {
      level = made;
    });
    await vi.advanceTimersByTimeAsync(3999);
    expect(level).toBeNull();
    expect(onMainThread).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    // The job is built in slices from the next tick of the fake clock on.
    await vi.advanceTimersByTimeAsync(1 + Math.ceil(piecesOf(key(22)) / PIECES_A_SLICE));
    expect(level).toEqual(real.generateWatchLevel(key(22)));

    let next: unknown = null;
    void source.watch(key(20)).then((made) => {
      next = made;
    });
    await vi.runAllTimersAsync();
    expect(next).toEqual(real.generateWatchLevel(key(20)));
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('move every open job to the main thread when the worker fails, the boards somebody waits for first', async () => {
    useSteppedClock();
    useFakeWorker('silent');
    const source = createLevelSource();
    source.prefetchWatch(key(22));
    const asked = source.watch(key(20));
    const worker = FakeWorker.made[0]!;
    expect(worker.posted.map((request) => request.key.index)).toEqual([22, 20]);
    worker.onerror?.();
    expect(worker.terminated).toBe(true);
    await vi.runAllTimersAsync();
    expect(onMainThread.mock.calls.map(([k]) => k.index)).toEqual([20, 22]);
    expect(await asked).toEqual(real.generateWatchLevel(key(20)));
    expect(await source.watch(key(22))).toEqual(real.generateWatchLevel(key(22)));
    expect(onMainThread).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignore an answer nobody is waiting for', async () => {
    useFakeWorker('answer');
    const source = createLevelSource();
    const level = await source.watch(key(20));
    const worker = FakeWorker.made[0]!;
    worker.onmessage?.({ data: { ticket: 999, level } });
    worker.onmessage?.({ data: { ticket: 999, error: 'late' } });
    expect(worker.terminated).toBe(false);
    expect(await source.watch(key(21))).toEqual(real.generateWatchLevel(key(21)));
    expect(onMainThread).not.toHaveBeenCalled();
  });

  it('ignore the answer for a prefetched board that was pushed out meanwhile, and its timeout', async () => {
    useSteppedClock();
    useFakeWorker('silent');
    const source = createLevelSource();
    source.prefetchWatch(key(30));
    source.prefetchWatch(key(31));
    source.prefetchWatch(key(32));
    const worker = FakeWorker.made[0]!;
    expect(worker.posted.map((request) => request.key.index)).toEqual([30, 31, 32]);
    // Two requests are still open, each with its timeout; the one for board 30 was given up.
    expect(vi.getTimerCount()).toBe(2);
    worker.onmessage?.({ data: { ticket: worker.posted[0]!.ticket, level: real.generateWatchLevel(key(30)) } });
    worker.onmessage?.({ data: { ticket: worker.posted[1]!.ticket, level: real.generateWatchLevel(key(31)) } });
    worker.onmessage?.({ data: { ticket: worker.posted[2]!.ticket, level: real.generateWatchLevel(key(32)) } });
    expect(vi.getTimerCount()).toBe(0);
    expect(worker.terminated).toBe(false);
    expect(await source.watch(key(31))).toEqual(real.generateWatchLevel(key(31)));
    // Board 30 is asked of the worker afresh.
    void source.watch(key(30));
    expect(worker.posted.map((request) => request.key.index)).toEqual([30, 31, 32, 30]);
    expect(onMainThread).not.toHaveBeenCalled();
    source.dispose();
  });

  it('dispose stops the worker, finishes what it was asked for, and forgets prefetched boards', async () => {
    useSteppedClock();
    useFakeWorker('silent');
    const source = createLevelSource();
    const waiting = source.watch(key(20));
    source.prefetchWatch(key(21));
    const worker = FakeWorker.made[0]!;
    source.dispose();
    expect(worker.terminated).toBe(true);
    expect(worker.onmessage).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    expect(await waiting).toEqual(real.generateWatchLevel(key(20)));
    expect(onMainThread.mock.calls.map(([k]) => k.index)).toEqual([20]);

    // The source can be used again; it starts a new worker and generates afresh.
    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(20))).toEqual(real.generateWatchLevel(key(20)));
    expect(await source.watch(key(21))).toEqual(real.generateWatchLevel(key(21)));
    expect(FakeWorker.made).toHaveLength(2);
    expect(FakeWorker.made[1]!.posted.map((request) => request.key.index)).toEqual([20, 21]);
    source.dispose();
    source.dispose();
    expect(FakeWorker.made[1]!.terminated).toBe(true);
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });
});

describe('the worker script', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'onmessage');
    vi.resetModules();
  });

  it('answers a request with the board of its key, and with an error message when generating throws', async () => {
    const replies: GenReply[] = [];
    vi.stubGlobal('postMessage', (reply: GenReply) => {
      replies.push(reply);
    });
    await import('../../../src/core/genWorker');
    const scope = globalThis as unknown as { onmessage: (event: { data: GenRequest }) => void };
    expect(typeof scope.onmessage).toBe('function');

    scope.onmessage({ data: { ticket: 7, key: key(21) } });
    expect(replies).toEqual([{ ticket: 7, level: real.generateWatchLevel(key(21)) }]);

    inWorker.mockImplementationOnce(() => {
      throw new Error('no board');
    });
    scope.onmessage({ data: { ticket: 8, key: key(22) } });
    expect(replies[1]).toEqual({ ticket: 8, error: 'no board' });
  });
});

describe('watch codes through the source', () => {
  it('encode and parse as the watch code module does', () => {
    const source = createLevelSource();
    const k = key(123, { mechanics: ['mirror', 'fog', 'bridge'], curve: 'linear' });
    const code = source.watchCode(k);
    expect(code).toBe(encodeWatchCode(k));
    expect(code).toMatch(/^[A-Za-z0-9-]{1,16}$/);
    expect(source.parseWatchCode(code)).toEqual(k);
    expect(source.parseWatchCode(code.toLowerCase())).toEqual(k);
    expect(source.parseWatchCode('not a code')).toBeNull();
    expect(source.parseWatchCode('')).toBeNull();
  });
});
