import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WatchKey } from '../../../src/contracts/levels';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { generateLevel } from '../../../src/core/generator';
import type { GenReply, GenRequest } from '../../../src/core/genWorker';
import { createLevelSource } from '../../../src/core/levelSource';
import { dailyRecipe, dailySeed } from '../../../src/core/recipes';
import { isSolution } from '../../../src/core/rules';
import { generateWatchLevel } from '../../../src/core/watchBoard';
import { encodeWatchCode } from '../../../src/core/watchCode';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';

// The board generator behind the source is wrapped so that the tests can count how often the main
// thread generates, and can make it fail. It behaves exactly like the real one otherwise.
vi.mock('../../../src/core/watchBoard', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../src/core/watchBoard')>();
  return { ...real, generateWatchLevel: vi.fn(real.generateWatchLevel) };
});

const real = await vi.importActual<typeof import('../../../src/core/watchBoard')>('../../../src/core/watchBoard');
const onMainThread = vi.mocked(generateWatchLevel);

const NIGHTS = (dailiesFile as { nights: PackedLevel[] }).nights;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

const key = (index: number, extra: Partial<WatchKey> = {}): WatchKey => ({ seedBase: 0x5eed1234, index, mechanics: ['mirror', 'fog'], curve: 'saw', ...extra });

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
  onMainThread.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('first-night boards', () => {
  it('are boards 1 to 3 of the pack, ready at once', () => {
    const source = createLevelSource();
    expect([source.ftue(1).id, source.ftue(2).id, source.ftue(3).id]).toEqual(['ftue-1', 'ftue-2', 'ftue-3']);
    expect(source.ftue(2)).toEqual(unpackLevel(PACK[1]!));
    expect(source.ftue(1)).toBe(source.ftue(1));
    for (const board of [1, 2, 3] as const) expect(isSolution(source.ftue(board), source.ftue(board).solution)).toBe(true);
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
  it('boards 0 to 16 of every run are pack boards 4 to 20, whatever the seed, mechanics and curve', async () => {
    const source = createLevelSource();
    for (let index = 0; index < 17; index++) {
      const k = key(index, { seedBase: index * 1000003, mechanics: index % 2 ? [] : ['bridge'], curve: index % 3 ? 'saw' : 'linear' });
      const level = await source.watch(k);
      expect(level).toEqual({ ...unpackLevel(PACK[3 + index]!), id: `watch-${encodeWatchCode(k)}` });
    }
    expect(onMainThread).not.toHaveBeenCalled();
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
    const k = key(17);
    const level = await source.watch(k);
    expect(level).toEqual(real.generateWatchLevel(k));
    expect(level.id).toBe(`watch-${source.watchCode(k)}`);
    expect(isSolution(level, level.solution)).toBe(true);
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('wait for a timer before generating, so the screen can paint first', async () => {
    vi.useFakeTimers();
    const source = createLevelSource();
    let done = false;
    void source.watch(key(18)).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(onMainThread).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
  });

  it('give the same board for the same key however the key is written', async () => {
    const source = createLevelSource();
    const tidy = await source.watch(key(23, { mechanics: ['mirror', 'bridge'] }));
    const untidy = await createLevelSource().watch(key(23.4, { mechanics: ['bridge', 'mirror', 'bridge'] }));
    expect(untidy).toEqual(tidy);
  });

  it('never reject: if generating fails, a pack board stands in under the id asked for', async () => {
    const source = createLevelSource();
    onMainThread.mockImplementationOnce(() => {
      throw new Error('a bug in the generator');
    });
    const k = key(40);
    const level = await source.watch(k);
    expect(level.id).toBe(`watch-${encodeWatchCode(k)}`);
    expect(level).toEqual({ ...unpackLevel(PACK[3 + (40 % 17)]!), id: level.id });
    expect(isSolution(level, level.solution)).toBe(true);
  });
});

describe('prefetching', () => {
  it('makes the next watch() of the same key reuse the board being prepared', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(19));
    const asked = source.watch(key(19, { mechanics: ['fog', 'mirror'] }));
    expect(source.watch(key(19))).toBe(asked);
    const level = await asked;
    expect(level).toEqual(real.generateWatchLevel(key(19)));
    expect(onMainThread).toHaveBeenCalledTimes(1);
    expect(await source.watch(key(19))).toBe(level);
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('tells keys apart by seed, index, mechanics and curve', async () => {
    const variants: WatchKey[] = [key(19), key(20), key(19, { seedBase: 1 }), key(19, { curve: 'linear' }), key(19, { mechanics: ['fog'] }), key(19, { mechanics: [] })];
    // A source of its own for each, so that none is pushed out of the two kept boards.
    const boards = await Promise.all(variants.map((k) => createLevelSource().watch(k)));
    expect(new Set(boards.map((level) => level.id)).size).toBe(variants.length);
    expect(onMainThread).toHaveBeenCalledTimes(variants.length);

    const source = createLevelSource();
    const base = source.watch(key(19));
    const other = source.watch(key(19, { seedBase: 1 }));
    expect(other).not.toBe(base);
    expect(source.watch(key(19))).toBe(base);
    expect(source.watch(key(19, { seedBase: 1 }))).toBe(other);
    await Promise.all([base, other]);
  });

  it('keeps two boards: a third pushes the oldest out', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(30));
    source.prefetchWatch(key(31));
    source.prefetchWatch(key(32));
    await source.watch(key(32));
    await source.watch(key(31));
    expect(onMainThread).toHaveBeenCalledTimes(3);
    const again = await source.watch(key(30));
    expect(onMainThread).toHaveBeenCalledTimes(4);
    expect(again).toEqual(real.generateWatchLevel(key(30)));
  });

  it('does nothing lasting for pack boards', async () => {
    const source = createLevelSource();
    source.prefetchWatch(key(3));
    expect((await source.watch(key(3))).land).toEqual(unpackLevel(PACK[6]!).land);
    expect(onMainThread).not.toHaveBeenCalled();
  });
});

describe('generated Night Watch boards with a worker', () => {
  it('are made in a module worker started lazily from genWorker.ts, one worker for the session', async () => {
    useFakeWorker('answer');
    const source = createLevelSource();
    await source.watch(key(2));
    source.daily(3);
    expect(FakeWorker.made).toHaveLength(0);

    const level = await source.watch(key(17));
    expect(FakeWorker.made).toHaveLength(1);
    const worker = FakeWorker.made[0]!;
    expect(worker.url.href.endsWith('/src/core/genWorker.ts')).toBe(true);
    expect(worker.options).toEqual({ type: 'module' });
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0]!.key).toEqual(key(17));
    expect(level).toEqual(real.generateWatchLevel(key(17)));
    expect(onMainThread).not.toHaveBeenCalled();

    const [a, b] = await Promise.all([source.watch(key(18)), source.watch(key(19))]);
    expect(a).toEqual(real.generateWatchLevel(key(18)));
    expect(b).toEqual(real.generateWatchLevel(key(19)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(new Set(worker.posted.map((request) => request.ticket)).size).toBe(3);
    expect(onMainThread).not.toHaveBeenCalled();
  });

  it('are not, when the source is created with useWorker: false', async () => {
    useFakeWorker('answer');
    const level = await createLevelSource({ useWorker: false }).watch(key(17));
    expect(FakeWorker.made).toHaveLength(0);
    expect(level).toEqual(real.generateWatchLevel(key(17)));
    expect(onMainThread).toHaveBeenCalledTimes(1);
  });

  it('fall back to the main thread when the worker cannot be constructed, and do not try again', async () => {
    useFakeWorker('refuse');
    const source = createLevelSource();
    expect(await source.watch(key(17))).toEqual(real.generateWatchLevel(key(17)));
    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(18))).toEqual(real.generateWatchLevel(key(18)));
    expect(FakeWorker.made).toHaveLength(0);
    expect(onMainThread).toHaveBeenCalledTimes(2);
  });

  it.each(['error-event', 'error-reply', 'throw-on-post'] as const)('fall back to the main thread when the worker fails (%s), and leave it alone afterwards', async (behaviour) => {
    useFakeWorker(behaviour);
    const source = createLevelSource();
    const [a, b] = await Promise.all([source.watch(key(17)), source.watch(key(18))]);
    expect(a).toEqual(real.generateWatchLevel(key(17)));
    expect(b).toEqual(real.generateWatchLevel(key(18)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);

    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(19))).toEqual(real.generateWatchLevel(key(19)));
    expect(FakeWorker.made).toHaveLength(1);
    expect(onMainThread).toHaveBeenCalledTimes(3);
  });

  it('take the job back after 4 seconds of silence, and stop using the worker', async () => {
    vi.useFakeTimers();
    useFakeWorker('silent');
    const source = createLevelSource();
    let level: unknown = null;
    void source.watch(key(17)).then((made) => {
      level = made;
    });
    await vi.advanceTimersByTimeAsync(3999);
    expect(level).toBeNull();
    expect(onMainThread).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    // The job is handed to a zero-delay timer, which the fake clock runs on its next tick.
    await vi.advanceTimersByTimeAsync(1);
    expect(level).toEqual(real.generateWatchLevel(key(17)));

    let next: unknown = null;
    void source.watch(key(18)).then((made) => {
      next = made;
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(next).toEqual(real.generateWatchLevel(key(18)));
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('ignore an answer nobody is waiting for', async () => {
    useFakeWorker('answer');
    const source = createLevelSource();
    const level = await source.watch(key(17));
    const worker = FakeWorker.made[0]!;
    worker.onmessage?.({ data: { ticket: 999, level } });
    worker.onmessage?.({ data: { ticket: 999, error: 'late' } });
    expect(worker.terminated).toBe(false);
    expect(await source.watch(key(18))).toEqual(real.generateWatchLevel(key(18)));
    expect(onMainThread).not.toHaveBeenCalled();
  });

  it('dispose stops the worker, finishes what it was asked for, and forgets prefetched boards', async () => {
    useFakeWorker('silent');
    const source = createLevelSource();
    const waiting = source.watch(key(17));
    const worker = FakeWorker.made[0]!;
    source.dispose();
    expect(worker.terminated).toBe(true);
    expect(worker.onmessage).toBeNull();
    expect(await waiting).toEqual(real.generateWatchLevel(key(17)));
    expect(onMainThread).toHaveBeenCalledTimes(1);

    // The source can be used again; it starts a new worker and generates afresh.
    FakeWorker.behaviour = 'answer';
    expect(await source.watch(key(17))).toEqual(real.generateWatchLevel(key(17)));
    expect(FakeWorker.made).toHaveLength(2);
    source.dispose();
    source.dispose();
    expect(FakeWorker.made[1]!.terminated).toBe(true);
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

    onMainThread.mockImplementationOnce(() => {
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
