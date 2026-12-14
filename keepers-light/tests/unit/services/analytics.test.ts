import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import type { EventName, EventProps, LevelRef, LoggedEvent } from '../../../src/contracts/events';
import type { Analytics, Clock } from '../../../src/contracts/services';
import { createAnalytics, privacySignal } from '../../../src/services/analytics';
import { PENDING_CAPACITY, RING_CAPACITY, createAnalyticsCore, readEventLog } from '../../../src/services/analytics/core';
import type { AnalyticsContext, AnalyticsSink, SinkFactory, SinkSpec } from '../../../src/services/analytics/core';
import { ERASED_MARK_KEY, erasedMarkSet, removeSdkEntries, sdkKeyPrefixes } from '../../../src/services/analytics/erase';
import type { SdkStorage } from '../../../src/services/analytics/erase';
import { GA_FIELD_LIMITS, GA_PROGRESSION, createGameAnalyticsSink, gaCustomFields, gaPart, loadGameAnalytics, mapToGameAnalytics } from '../../../src/services/analytics/gameanalytics';
import type { GameAnalyticsInner, GameAnalyticsLike } from '../../../src/services/analytics/gameanalytics';
import { DEFAULT_POSTHOG_HOST, POSTHOG_KEPT, createPosthogSink, loadPosthog, posthogConfig } from '../../../src/services/analytics/posthog';
import type { PosthogEvent, PosthogHook, PosthogLike } from '../../../src/services/analytics/posthog';
import { createMemoryStore } from '../../../src/services/storage';
import { codeOf, sourceOf } from '../game/source';

function fixedClock(start = 1_000): Clock & { advance(ms: number): void } {
  let now = start;
  return { now: () => now, setDayOffset: () => undefined, dayOffset: () => 0, advance: (ms) => void (now += ms) };
}

/**
 * The two SDK files, replaced by stand-ins that write down every call, so that the real loaders
 * (and `createAnalytics` with keys) can run here. Each is what the loader takes from its file:
 * the PostHog client, and GameAnalytics' namespace with its class of static methods and the two
 * inner classes the sink calls directly.
 */
const sdkFiles = vi.hoisted(() => {
  const calls: unknown[][] = [];
  const note =
    (sdk: string, method: string) =>
    (...args: unknown[]): void =>
      void calls.push([sdk, method, ...args]);
  const posthog = {
    __loaded: false,
    init(...args: unknown[]): void {
      calls.push(['posthog', 'init', ...args]);
      posthog.__loaded = true;
    },
    capture: note('posthog', 'capture'),
  };
  const gameanalytics = {
    setEnabledInfoLog: note('gameanalytics', 'setEnabledInfoLog'),
    configureBuild: note('gameanalytics', 'configureBuild'),
    configureUserId: note('gameanalytics', 'configureUserId'),
    setEnabledEventSubmission: note('gameanalytics', 'setEnabledEventSubmission'),
    initialize: note('gameanalytics', 'initialize'),
    addProgressionEvent: note('gameanalytics', 'addProgressionEvent'),
    addDesignEvent: note('gameanalytics', 'addDesignEvent'),
    onStop: note('gameanalytics', 'onStop'),
    onResume: note('gameanalytics', 'onResume'),
  };
  const gameanalyticsFile = {
    GameAnalytics: gameanalytics,
    state: { GAState: { setEnabledEventSubmission: note('gameanalytics', 'GAState.setEnabledEventSubmission') } },
    threading: { GAThreading: { flush: note('gameanalytics', 'GAThreading.flush') } },
  };
  return {
    calls,
    posthog,
    gameanalyticsFile,
    reset(): void {
      calls.length = 0;
      posthog.__loaded = false;
    },
  };
});
vi.mock('posthog-js/dist/module.slim.no-external', () => ({ default: sdkFiles.posthog }));
vi.mock('gameanalytics', () => ({ gameanalytics: sdkFiles.gameanalyticsFile }));

interface Recorder {
  spec: SinkSpec;
  /** What `spec.load()` hands over. A test that holds the file back hands it over itself. */
  factory: SinkFactory;
  events: Array<{ event: LoggedEvent; context: AnalyticsContext }>;
  flushes: number;
  switches: boolean[];
  /** How often the file was asked for. */
  loads: number;
  /** How often a sink was built from it (for a real sink: how often its SDK was started). */
  builds: number;
}

function recorder(name: string, remote: boolean): Recorder {
  const record: Recorder = {
    events: [],
    flushes: 0,
    switches: [],
    loads: 0,
    builds: 0,
    factory(): AnalyticsSink {
      record.builds++;
      return {
        event: (event, context) => void record.events.push({ event, context: { ...context } }),
        flush: () => void record.flushes++,
        setEnabled: (on) => void record.switches.push(on),
      };
    },
    spec: {
      name,
      remote,
      load(): SinkFactory {
        record.loads++;
        return record.factory;
      },
    },
  };
  return record;
}

/** A sink whose file is on its way until the test lets it arrive (or lets the download fail). */
function slowFile(name: string, factory: SinkFactory, remote = true): { spec: SinkSpec; asked(): number; arrive(): Promise<void>; fail(): Promise<void> } {
  let asked = 0;
  let resolve: (factory: SinkFactory) => void = () => undefined;
  let reject: (reason: Error) => void = () => undefined;
  const spec: SinkSpec = {
    name,
    remote,
    load(): Promise<SinkFactory> {
      asked++;
      return new Promise<SinkFactory>((onArrival, onFailure) => {
        resolve = onArrival;
        reject = onFailure;
      });
    },
  };
  return {
    spec,
    asked: () => asked,
    async arrive(): Promise<void> {
      resolve(factory);
      await Promise.resolve();
    },
    async fail(): Promise<void> {
      reject(new Error('offline'));
      await Promise.resolve();
    },
  };
}

const housesLit = (events: Array<{ event: LoggedEvent }>): number[] => events.map((entry) => (entry.event as LoggedEvent<'map_view'>).props.houses_lit);

function core(sinks: SinkSpec[], options: { privacySignal?: boolean; enabled?: boolean } = {}): { analytics: Analytics; store: ReturnType<typeof createMemoryStore>; clock: ReturnType<typeof fixedClock> } {
  const store = createMemoryStore();
  const clock = fixedClock();
  const analytics = createAnalyticsCore({ store, clock, session: 4, sinks, privacySignal: options.privacySignal ?? false, enabled: options.enabled });
  return { analytics, store, clock };
}

const level: LevelRef = { mode: 'daily', id: 'daily-12', difficulty: 40, tier: 'medium', seed: 7, cells: 20, mechanics: 'base' };

describe('the analytics facade', () => {
  it('stamps each event with the clock and the session and keeps it locally', () => {
    const { analytics, clock } = core([]);
    analytics.track('map_view', { houses_lit: 3 });
    clock.advance(500);
    analytics.track('notif_open', { day: 9 });
    expect(analytics.recent()).toEqual([
      { name: 'map_view', props: { houses_lit: 3 }, at: 1_000, session: 4 },
      { name: 'notif_open', props: { day: 9 }, at: 1_500, session: 4 },
    ]);
    expect(analytics.sinks()).toEqual(['local']);
  });

  it('keeps only the last 200 events, oldest first', () => {
    const { analytics } = core([]);
    for (let i = 0; i < RING_CAPACITY + 37; i++) analytics.track('map_view', { houses_lit: i });
    const recent = analytics.recent();
    expect(recent).toHaveLength(RING_CAPACITY);
    expect((recent[0] as LoggedEvent<'map_view'>).props.houses_lit).toBe(37);
    expect((recent[RING_CAPACITY - 1] as LoggedEvent<'map_view'>).props.houses_lit).toBe(RING_CAPACITY + 36);
  });

  it('hands out a copy of the buffer and copies the props it is given', () => {
    const { analytics } = core([]);
    const props = { houses_lit: 1 };
    analytics.track('map_view', props);
    props.houses_lit = 99;
    analytics.recent().pop();
    expect(analytics.recent()).toHaveLength(1);
    expect((analytics.recent()[0] as LoggedEvent<'map_view'>).props.houses_lit).toBe(1);
  });

  it('writes the buffer on flush, not on every event, and reads it back after a reload', () => {
    const { analytics, store } = core([]);
    const writes = vi.spyOn(store, 'set');
    analytics.track('map_view', { houses_lit: 1 });
    analytics.track('map_view', { houses_lit: 2 });
    expect(writes).not.toHaveBeenCalled();
    analytics.flush();
    expect(writes).toHaveBeenCalledTimes(1);
    analytics.flush();
    expect(writes).toHaveBeenCalledTimes(1);

    const reloaded = createAnalyticsCore({ store, clock: fixedClock(9_000), session: 5, sinks: [], privacySignal: false });
    reloaded.track('map_view', { houses_lit: 3 });
    expect(reloaded.recent().map((event) => [event.session, (event as LoggedEvent<'map_view'>).props.houses_lit])).toEqual([
      [4, 1],
      [4, 2],
      [5, 3],
    ]);
  });

  it('ignores a stored log that is not what it wrote', () => {
    const store = createMemoryStore();
    for (const stored of ['nonsense', '{"a":1}', 'null']) {
      store.set(GAME.storage.eventLog, stored);
      expect(readEventLog(store)).toEqual([]);
    }
    store.set(GAME.storage.eventLog, JSON.stringify([{ name: 'map_view', props: { houses_lit: 1 }, at: 1, session: 1 }, { name: 5 }, 'x', null]));
    expect(readEventLog(store)).toHaveLength(1);
  });

  it('forwards every event with the merged context to every sink', () => {
    const a = recorder('a', false);
    const b = recorder('b', true);
    const { analytics } = core([a.spec, b.spec]);
    analytics.setContext({ app_version: '0.1.0', platform: 'web' });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setContext({ ab_juice: 'minimal', platform: 'artifact' });
    analytics.track('map_view', { houses_lit: 2 });

    for (const sink of [a, b]) {
      expect(sink.events.map((entry) => entry.context)).toEqual([
        { app_version: '0.1.0', platform: 'web' },
        { app_version: '0.1.0', platform: 'artifact', ab_juice: 'minimal' },
      ]);
      expect(sink.events[1]?.event).toEqual({ name: 'map_view', props: { houses_lit: 2 }, at: 1_000, session: 4 });
    }
    expect(analytics.sinks()).toEqual(['local', 'a', 'b']);
  });

  it('sends nothing to remote sinks while disabled, and the local buffer still fills', () => {
    const local = recorder('console', false);
    const remote = recorder('posthog', true);
    const { analytics } = core([local.spec, remote.spec]);
    analytics.setEnabled(false);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.flush();

    expect(remote.loads).toBe(0);
    expect(remote.builds).toBe(0);
    expect(remote.events).toHaveLength(0);
    expect(remote.flushes).toBe(0);
    expect(local.events).toHaveLength(1);
    expect(analytics.recent()).toHaveLength(1);
    expect(analytics.sinks()).toEqual(['local', 'console']);

    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    expect(housesLit(remote.events)).toEqual([2]);
    expect(analytics.sinks()).toEqual(['local', 'console', 'posthog']);
  });

  it('starts disabled when the saved setting says so', () => {
    const remote = recorder('posthog', true);
    const { analytics } = core([remote.spec], { enabled: false });
    analytics.track('map_view', { houses_lit: 1 });
    expect(remote.loads).toBe(0);
    expect(remote.builds).toBe(0);
    expect(analytics.sinks()).toEqual(['local']);
  });

  it('tells a loaded remote sink when the setting changes', () => {
    const remote = recorder('gameanalytics', true);
    const { analytics } = core([remote.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    expect(remote.switches).toEqual([false, true]);
  });

  it('keeps remote sinks off under Global Privacy Control whatever the setting says', () => {
    const local = recorder('console', false);
    const remote = recorder('posthog', true);
    const { analytics } = core([local.spec, remote.spec], { privacySignal: true });
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();

    expect(remote.loads).toBe(0);
    expect(remote.builds).toBe(0);
    expect(remote.events).toHaveLength(0);
    expect(remote.switches).toEqual([]);
    expect(local.events).toHaveLength(2);
    expect(analytics.recent()).toHaveLength(2);
    expect(analytics.sinks()).toEqual(['local', 'console']);
  });

  it('isolates a sink that throws', () => {
    const good = recorder('good', true);
    const bad: SinkSpec = {
      name: 'bad',
      remote: true,
      load: () => () => ({
        event: () => {
          throw new Error('sink failed');
        },
        flush: () => {
          throw new Error('flush failed');
        },
        setEnabled: () => {
          throw new Error('switch failed');
        },
      }),
    };
    const { analytics } = core([bad, good.spec]);
    expect(() => analytics.track('map_view', { houses_lit: 1 })).not.toThrow();
    expect(() => analytics.flush()).not.toThrow();
    expect(() => analytics.setEnabled(false)).not.toThrow();
    expect(good.events).toHaveLength(1);
    expect(good.flushes).toBe(1);
    expect(analytics.recent()).toHaveLength(1);
  });

  it('drops a sink whose loader throws or rejects, without touching the others', async () => {
    const good = recorder('good', true);
    const throws: SinkSpec = {
      name: 'throws',
      remote: true,
      load: () => {
        throw new Error('no sdk');
      },
    };
    const rejects: SinkSpec = { name: 'rejects', remote: true, load: () => Promise.reject(new Error('offline')) };
    const { analytics } = core([throws, rejects, good.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    await Promise.resolve();
    await Promise.resolve();
    analytics.track('map_view', { houses_lit: 2 });
    expect(good.events).toHaveLength(2);
    expect(analytics.sinks()).toEqual(['local', 'good']);
  });

  it('queues events for a sink that is still loading and delivers them in order with their own context', async () => {
    const late = recorder('late', true);
    const file = slowFile('late', late.factory);
    const { analytics } = core([file.spec]);

    analytics.setContext({ step: 1 });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setContext({ step: 2 });
    analytics.track('map_view', { houses_lit: 2 });
    expect(late.events).toHaveLength(0);
    expect(analytics.sinks()).toEqual(['local', 'late']);

    await file.arrive();
    expect(late.builds).toBe(1);
    expect(late.events.map((entry) => [(entry.event as LoggedEvent<'map_view'>).props.houses_lit, entry.context.step])).toEqual([
      [1, 1],
      [2, 2],
    ]);

    analytics.track('map_view', { houses_lit: 3 });
    expect(late.events).toHaveLength(3);
    expect(late.builds).toBe(1);
  });

  it('bounds the queue of a slow sink, keeping the newest events', async () => {
    const late = recorder('late', true);
    const file = slowFile('late', late.factory);
    const { analytics } = core([file.spec]);
    for (let i = 0; i < PENDING_CAPACITY + 25; i++) analytics.track('map_view', { houses_lit: i });
    await file.arrive();
    expect(late.events).toHaveLength(PENDING_CAPACITY);
    expect((late.events[0]?.event as LoggedEvent<'map_view'>).props.houses_lit).toBe(25);
  });

  it('asks for a sink\'s file once and builds the sink once', () => {
    const sink = recorder('once', true);
    const { analytics } = core([sink.spec]);
    for (let i = 0; i < 5; i++) analytics.track('map_view', { houses_lit: i });
    expect(sink.loads).toBe(1);
    expect(sink.builds).toBe(1);
  });

  it('builds a local sink at its first event, whatever the switch and the browser say', async () => {
    const local = recorder('console', false);
    const lazy = recorder('lazy', false);
    const file = slowFile('lazy', lazy.factory, false);
    const { analytics } = core([local.spec, file.spec], { enabled: false, privacySignal: true });
    expect(local.builds).toBe(0);
    analytics.track('map_view', { houses_lit: 1 });
    expect(local.builds).toBe(1);
    expect(housesLit(local.events)).toEqual([1]);

    // A local sink that is fetched lazily gets what waited for it: the switch is not about it.
    analytics.setEnabled(true);
    analytics.setEnabled(false);
    await file.arrive();
    expect(housesLit(lazy.events)).toEqual([1]);
    expect(analytics.sinks()).toEqual(['local', 'console', 'lazy']);
  });

  it('asks only active sinks to send on flush', () => {
    const local = recorder('console', false);
    const remote = recorder('posthog', true);
    const { analytics } = core([local.spec, remote.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.flush();
    analytics.setEnabled(false);
    analytics.flush();
    expect(local.flushes).toBe(2);
    expect(remote.flushes).toBe(1);
  });

  it('flush with `localLog: false` leaves the stored log alone, and the sinks send as before', () => {
    const remote = recorder('posthog', true);
    const { analytics, store } = core([remote.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.flush();
    // Another copy of the game has since stored a log of its own (a new player's, after an erase).
    const theirs = JSON.stringify([{ name: 'map_view', props: { houses_lit: 9 }, at: 5, session: 1 }]);
    store.set(GAME.storage.eventLog, theirs);

    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush({ localLog: false });
    expect(store.get(GAME.storage.eventLog)).toBe(theirs);
    expect(remote.flushes).toBe(2);
    expect(housesLit(remote.events)).toEqual([1, 2]);

    // Nothing was written where nothing was stored either.
    store.remove(GAME.storage.eventLog);
    analytics.flush({ localLog: false });
    expect(store.get(GAME.storage.eventLog)).toBeNull();

    // The log in memory is whole, and a flush that may write it does: with the option on, or without it.
    expect(analytics.recent()).toHaveLength(2);
    analytics.flush({ localLog: true });
    expect(readEventLog(store).map((event) => (event as LoggedEvent<'map_view'>).props.houses_lit)).toEqual([1, 2]);
    analytics.track('map_view', { houses_lit: 3 });
    analytics.flush({});
    expect(readEventLog(store)).toHaveLength(3);
  });
});

describe('the session number, the built-in sinks and forgetting', () => {
  it('stamps events tracked after setSession with the new number, locally and in every sink', () => {
    const remote = recorder('posthog', true);
    const { analytics } = core([remote.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setSession(5);
    analytics.track('map_view', { houses_lit: 2 });
    expect(analytics.recent().map((event) => event.session)).toEqual([4, 5]);
    expect(remote.events.map((item) => item.event.session)).toEqual([4, 5]);
  });

  it('names the remote sinks built in, whatever the switch says', () => {
    const local = recorder('console', false);
    const posthog = recorder('posthog', true);
    const gameanalytics = recorder('gameanalytics', true);
    const { analytics } = core([local.spec, posthog.spec, gameanalytics.spec], { enabled: false });
    expect(analytics.remoteSinks()).toEqual(['posthog', 'gameanalytics']);
    // sinks() keeps meaning "where events go right now".
    expect(analytics.sinks()).toEqual(['local', 'console']);
    analytics.setEnabled(true);
    expect(analytics.remoteSinks()).toEqual(['posthog', 'gameanalytics']);
    expect(analytics.sinks()).toEqual(['local', 'console', 'posthog', 'gameanalytics']);
    analytics.setEnabled(false);
    expect(analytics.remoteSinks()).toEqual(['posthog', 'gameanalytics']);
  });

  it('names no remote sink under the browser\'s privacy signal, or where none is built in', () => {
    const posthog = recorder('posthog', true);
    expect(core([posthog.spec], { privacySignal: true }).analytics.remoteSinks()).toEqual([]);
    expect(core([recorder('console', false).spec]).analytics.remoteSinks()).toEqual([]);
    expect(core([]).analytics.remoteSinks()).toEqual([]);
  });

  it('keeps naming a built-in sink whose SDK failed to load', () => {
    const broken: SinkSpec = {
      name: 'posthog',
      remote: true,
      load(): SinkFactory {
        throw new Error('blocked');
      },
    };
    const { analytics } = core([broken]);
    analytics.track('map_view', { houses_lit: 1 });
    expect(analytics.sinks()).toEqual(['local']);
    expect(analytics.remoteSinks()).toEqual(['posthog']);
  });

  it('forget empties the local log and removes its stored copy', () => {
    const { analytics, store } = core([]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    expect(readEventLog(store)).toHaveLength(2);

    analytics.forget();
    expect(analytics.recent()).toEqual([]);
    expect(store.get(GAME.storage.eventLog)).toBeNull();
    // Nothing of the old log comes back with the next write.
    analytics.flush();
    expect(store.get(GAME.storage.eventLog)).toBeNull();
  });

  it('logs as usual after forget', () => {
    const { analytics, store } = core([]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.forget();
    analytics.track('map_view', { houses_lit: 7 });
    analytics.flush();
    expect(analytics.recent().map((event) => event.props)).toEqual([{ houses_lit: 7 }]);
    expect(readEventLog(store).map((event) => event.props)).toEqual([{ houses_lit: 7 }]);
  });

  it('forgets events that were tracked but not yet written', () => {
    const { analytics, store } = core([]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.forget();
    analytics.flush();
    expect(store.get(GAME.storage.eventLog)).toBeNull();
  });
});

/** A browser's localStorage, as far as finding and removing entries goes. */
function browserStorage(entries: Record<string, string>): SdkStorage & { names(): string[]; put(name: string, value: string): void } {
  const values = new Map(Object.entries(entries));
  return {
    get length(): number {
      return values.size;
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (name) => void values.delete(name),
    names: () => Array.from(values.keys()),
    put: (name, value) => void values.set(name, value),
  };
}

describe('what "Erase progress" leaves in the browser for a statistics service', () => {
  /**
   * What GameAnalytics keeps for this build (GAStore.KeyFormat, 'GA::{0}::{1}'), beside the game's
   * own keys, a stranger's, and what GameAnalytics keeps for another game on the same origin.
   */
  const GA_ENTRIES = { 'GA::made-up-key::session_num': '7', 'GA::made-up-key::ga_event_store': '[{"category":"design"}]' };
  const KEPT = {
    [GAME.storage.save]: '{"v":1}',
    [GAME.storage.remoteConfig]: '{}',
    [GAME.storage.debug]: '1',
    'another.app': 'x',
    'GA:not-quite': 'y',
    'xGA::z': 'z',
    'GA::another-game::session_num': '2',
    'GA::made-up-key-two::session_num': '3',
  };
  const PREFIXES = sdkKeyPrefixes('made-up-key');

  const withBrowser = (sinks: SinkSpec[] = []): { analytics: Analytics; store: ReturnType<typeof createMemoryStore>; browser: ReturnType<typeof browserStorage>; next(nextSinks?: SinkSpec[]): Analytics } => {
    const store = createMemoryStore();
    const browser = browserStorage({ ...GA_ENTRIES, ...KEPT });
    const create = (list: SinkSpec[]): Analytics =>
      createAnalyticsCore({ store, clock: fixedClock(), session: 1, sinks: list, privacySignal: false, sdkStorage: () => browser, sdkKeyPrefixes: PREFIXES });
    return { analytics: create(sinks), store, browser, next: (nextSinks = []) => create(nextSinks) };
  };

  it('knows the names GameAnalytics really stores under', () => {
    const source = readFileSync('node_modules/gameanalytics/dist/GameAnalytics.esm.js', 'utf8');
    expect(source).toContain('GAStore.KeyFormat = "GA::{0}::{1}"');
    // Only this build's own game key: the separator after it keeps a longer key's entries apart.
    expect(PREFIXES).toEqual(['GA::made-up-key::']);
    // A build without GameAnalytics has nothing of the kind to remove.
    expect(sdkKeyPrefixes(undefined)).toEqual([]);
    expect(sdkKeyPrefixes('')).toEqual([]);
    // The game's own names can never be taken for a service's.
    for (const name of [...Object.values(GAME.storage), `${GAME.storage.save}.future`, ERASED_MARK_KEY]) {
      expect(PREFIXES.some((prefix) => name.startsWith(prefix))).toBe(false);
    }
  });

  it('a build without a game key removes nothing, and still leaves and settles the mark', () => {
    const store = createMemoryStore();
    const browser = browserStorage({ ...GA_ENTRIES, ...KEPT });
    const create = (): Analytics => createAnalyticsCore({ store, clock: fixedClock(), session: 1, sinks: [], privacySignal: false, sdkStorage: () => browser });
    create().forget();
    expect(erasedMarkSet(store)).toBe(true);
    create();
    expect(erasedMarkSet(store)).toBe(false);
    expect(browser.names().sort()).toEqual([...Object.keys(GA_ENTRIES), ...Object.keys(KEPT)].sort());
  });

  it('forget removes every entry of a statistics service at once, touches nothing else, and leaves a mark for the next page load', () => {
    const { analytics, store, browser } = withBrowser();
    expect(erasedMarkSet(store)).toBe(false);
    analytics.forget();
    expect(browser.names().sort()).toEqual(Object.keys(KEPT).sort());
    expect(erasedMarkSet(store)).toBe(true);
    expect(store.get(ERASED_MARK_KEY)).not.toBeNull();
  });

  it('the next page load removes what the closing page wrote meanwhile, before any service is started, and takes the mark away', () => {
    const { analytics, store, browser, next } = withBrowser();
    analytics.forget();
    // The SDK of the page that erased is still running: it stores its state again as the page closes.
    browser.put('GA::made-up-key::session_num', '7');
    browser.put('GA::made-up-key::ga_event_store', '[{"category":"session_end"}]');

    /** What a service finds in the browser at the moment it is started. */
    let foundAtStart: string[] | null = null;
    const service: SinkSpec = {
      name: 'gameanalytics',
      remote: true,
      load: () => () => {
        foundAtStart = browser.names().filter((name) => name.startsWith('GA::made-up-key::'));
        browser.put('GA::made-up-key::session_num', '1');
        return { event: () => undefined };
      },
    };
    const fresh = next([service]);
    expect(browser.names().sort()).toEqual(Object.keys(KEPT).sort());
    expect(erasedMarkSet(store)).toBe(false);
    expect(store.get(ERASED_MARK_KEY)).toBeNull();

    fresh.track('map_view', { houses_lit: 1 });
    expect(foundAtStart).toEqual([]);

    // From here the entries are the new player's: the page load after that leaves them alone.
    next();
    expect(browser.names()).toContain('GA::made-up-key::session_num');
  });

  it('a page load that follows no erase removes nothing', () => {
    const { browser, next } = withBrowser();
    next();
    expect(browser.names().sort()).toEqual([...Object.keys(GA_ENTRIES), ...Object.keys(KEPT)].sort());
  });

  it('where the browser refuses storage nothing throws, and the mark is still settled', () => {
    const refusals: Array<() => SdkStorage | null | undefined> = [
      () => {
        throw new Error('SecurityError');
      },
      () => null,
      () => undefined,
      () => ({
        get length(): number {
          throw new Error('gone');
        },
        key: () => null,
        removeItem: () => undefined,
      }),
      () => ({
        length: 1,
        key: () => 'GA::made-up-key::session_num',
        removeItem: () => {
          throw new Error('read-only');
        },
      }),
    ];
    for (const open of refusals) {
      const store = createMemoryStore();
      const create = (): Analytics => createAnalyticsCore({ store, clock: fixedClock(), session: 1, sinks: [], privacySignal: false, sdkStorage: open, sdkKeyPrefixes: PREFIXES });
      const analytics = create();
      expect(() => analytics.forget()).not.toThrow();
      expect(erasedMarkSet(store)).toBe(true);
      expect(() => create()).not.toThrow();
      expect(erasedMarkSet(store)).toBe(false);
      expect(() => removeSdkEntries(open, PREFIXES)).not.toThrow();
    }
    // No browser storage at all (plain Node): forget still empties the log and leaves the mark.
    const { analytics, store } = core([]);
    expect(() => analytics.forget()).not.toThrow();
    expect(erasedMarkSet(store)).toBe(true);
    expect(() => removeSdkEntries(undefined, PREFIXES)).not.toThrow();
  });

  it('the game\'s analytics look in the page\'s own localStorage, for the entries of the build\'s own game key', () => {
    const browser = browserStorage({ ...GA_ENTRIES, ...KEPT });
    vi.stubGlobal('window', { localStorage: browser });
    vi.stubEnv('VITE_GA_GAME_KEY', 'made-up-key');
    try {
      const store = createMemoryStore();
      const analytics = createAnalytics({ store, clock: fixedClock(), platform: 'web', playerId: 'p', session: 1 });
      analytics.forget();
      expect(browser.names().sort()).toEqual(Object.keys(KEPT).sort());

      browser.put('GA::made-up-key::session_num', '7');
      createAnalytics({ store, clock: fixedClock(), platform: 'web', playerId: 'q', session: 1 });
      expect(browser.names().sort()).toEqual(Object.keys(KEPT).sort());
      expect(erasedMarkSet(store)).toBe(false);

      // A frame that may not even read the property.
      vi.stubGlobal('window', {
        get localStorage(): Storage {
          throw new Error('SecurityError');
        },
      });
      const framed = createAnalytics({ store, clock: fixedClock(), platform: 'artifact', playerId: 'r', session: 1 });
      expect(() => framed.forget()).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });
});

/**
 * FIX-LAST 12a. "Erase progress" asks for nothing more to leave in the erased player's name. The
 * page reloads after it, but a remote sink that is still running would report the visit's end as
 * the page closes, and a file still on its way could be started by an event tracked meanwhile.
 */
describe('forget lets every remote sink go for the rest of the page', () => {
  it('a running sink is switched off, and nothing reaches it afterwards, whatever the switch says', () => {
    const remote = recorder('posthog', true);
    const local = recorder('console', false);
    const { analytics } = core([remote.spec, local.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    expect(remote.builds).toBe(1);

    analytics.forget();
    expect(remote.switches).toEqual([false]);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 3 });
    analytics.flush();
    expect(housesLit(remote.events)).toEqual([1]);
    expect(remote.flushes).toBe(0);
    expect(remote.switches).toEqual([false]);
    expect(remote.builds).toBe(1);
    expect(remote.loads).toBe(1);
    expect(analytics.sinks()).toEqual(['local', 'console']);
    // The build still says which services it has: the privacy text does not change under the player.
    expect(analytics.remoteSinks()).toEqual(['posthog']);

    // The page's own log and its local sinks carry on.
    expect(housesLit(local.events)).toEqual([1, 2, 3]);
    expect(analytics.recent().map((event) => (event as LoggedEvent<'map_view'>).props.houses_lit)).toEqual([2, 3]);
  });

  it('a file still on its way is not started when it arrives, and its waiting events are dropped', async () => {
    const remote = recorder('gameanalytics', true);
    const file = slowFile('gameanalytics', remote.factory);
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    expect(file.asked()).toBe(1);

    analytics.forget();
    await file.arrive();
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    expect(remote.builds).toBe(0);
    expect(remote.events).toEqual([]);
    expect(file.asked()).toBe(1);
  });

  it('a file that is here and not started is dropped', () => {
    const remote = recorder('posthog', true);
    const { analytics } = core([remote.spec], { enabled: false });
    analytics.setEnabled(true);
    analytics.forget();
    analytics.track('map_view', { houses_lit: 1 });
    expect(remote.builds).toBe(0);
    expect(remote.loads).toBe(0);
  });

  it('a sink that throws when it is switched off does not stop the erase', () => {
    const { analytics, store } = core([
      {
        name: 'posthog',
        remote: true,
        load: () => () => ({
          event: () => undefined,
          setEnabled: () => {
            throw new Error('gone');
          },
        }),
      },
    ]);
    analytics.track('map_view', { houses_lit: 1 });
    expect(() => analytics.forget()).not.toThrow();
    expect(erasedMarkSet(store)).toBe(true);
  });

  it('GameAnalytics is switched off through its state class at once, so the session end it sends as the page closes stays home', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = core([{ name: 'gameanalytics', remote: true, load: () => () => createGameAnalyticsSink(fake.sdk, { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' }, fake.inner) }]);
    analytics.track('map_view', { houses_lit: 1 });
    fake.answerInit();
    fake.tick();
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 1']);
    fake.calls.length = 0;

    analytics.forget();
    expect(fake.calls).toEqual([
      ['GAState.setEnabledEventSubmission', false],
      ['setEnabledEventSubmission', false],
    ]);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    analytics.setEnabled(true);
    fake.tick();
    expect(fake.calls.some((call) => call[0] === 'onStop' || call[0] === 'addDesignEvent' || call[0] === 'setEnabledEventSubmission' && call[1] === true)).toBe(false);
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 1']);
  });

  it('relies on what the installed SDK does as the page closes', () => {
    const sdk = readFileSync('node_modules/gameanalytics/dist/GameAnalytics.esm.js', 'utf8');
    // The page's beforeunload ends the session through the queue's end...
    expect(sdk).toMatch(/window\.addEventListener\("beforeunload", function \(\) \{[\s\S]{0,240}?GAThreading\.endSessionAndStopQueue\(\);/);
    expect(sdk).toMatch(/GAThreading\.endSessionAndStopQueue = function \(\) \{[\s\S]{0,300}?GAEvents\.addHealthEvent\(\);\s*GAEvents\.addSessionEndEvent\(\);/);
    // ...and both events it adds ask the state class's flag first.
    expect(sdk).toMatch(/GAEvents\.addSessionEndEvent = function \(\) \{\s*if \(!GAState\.isEventSubmissionEnabled\(\)\) \{\s*return;/);
    expect(sdk).toMatch(/GAEvents\.addHealthEvent = function \(\) \{\s*try \{\s*if \(!GAState\.isEventSubmissionEnabled\(\)\) \{\s*return;/);
  });
});

describe('createAnalytics', () => {
  it('has only local sinks when no keys are configured', () => {
    const quiet = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const analytics = createAnalytics({ store: createMemoryStore(), clock: fixedClock(), platform: 'web', playerId: 'p', session: 1 });
    analytics.track('map_view', { houses_lit: 1 });
    // The unit tests run as a development build, so the console sink is on.
    expect(analytics.sinks()).toEqual(['local', 'console']);
    expect(quiet).toHaveBeenCalledWith('[analytics] map_view', { houses_lit: 1 }, { platform: 'web' });
    quiet.mockRestore();
  });

  it('reads no privacy signal where there is no navigator setting', () => {
    expect(privacySignal()).toBe(false);
  });

  it('takes Global Privacy Control and Do Not Track as the signal, and nothing else', () => {
    expect(privacySignal({ globalPrivacyControl: true })).toBe(true);
    expect(privacySignal({ doNotTrack: '1' })).toBe(true);
    expect(privacySignal({ doNotTrack: 'yes' })).toBe(true);
    expect(privacySignal({ globalPrivacyControl: false, doNotTrack: '0' })).toBe(false);
    expect(privacySignal({ doNotTrack: null })).toBe(false);
    expect(privacySignal({ doNotTrack: 'unspecified' })).toBe(false);
    expect(privacySignal({})).toBe(false);
  });

  it('reads no signal from a browser that refuses the question', () => {
    const refusing = {
      get globalPrivacyControl(): boolean {
        throw new Error('blocked');
      },
    };
    expect(privacySignal(refusing)).toBe(false);
  });

  it('names no remote sink in a build without keys', () => {
    const analytics = createAnalytics({ store: createMemoryStore(), clock: fixedClock(), platform: 'web', playerId: 'p', session: 1 });
    expect(analytics.remoteSinks()).toEqual([]);
  });
});

describe('the GameAnalytics mapping', () => {
  const logged = <K extends EventName>(name: K, props: EventProps[K]): LoggedEvent => ({ name, props, at: 0, session: 1 });

  it('maps level events to progression events with mode and level id', () => {
    expect(mapToGameAnalytics(logged('level_start', level))).toEqual({ kind: 'progression', status: GA_PROGRESSION.start, mode: 'daily', id: 'daily-12' });
    expect(mapToGameAnalytics(logged('level_complete', { ...level, time_s: 31, moves: 22, undos: 0, hints: 0, stars: 3, attempts: 1 }))).toEqual({
      kind: 'progression',
      status: GA_PROGRESSION.complete,
      mode: 'daily',
      id: 'daily-12',
      score: 3,
    });
    expect(mapToGameAnalytics(logged('level_abandon', { ...level, mode: 'watch', id: 'watch-7', time_s: 12, progress_pct: 45, reason: 'skipped' }))).toEqual({
      kind: 'progression',
      status: GA_PROGRESSION.fail,
      mode: 'watch',
      id: 'watch-7',
      score: 45,
    });
  });

  it('uses the status numbers of the SDK', () => {
    expect(GA_PROGRESSION).toEqual({ start: 1, complete: 2, fail: 3 });
  });

  it('maps everything else to design events, with a value where one exists', () => {
    const cases: Array<[LoggedEvent, string, number | undefined]> = [
      [logged('session_start', { session_n: 3, days_since_install: 2, platform: 'web', installed: false, source: 'share_daily', first_source: 'direct' }), 'session_start:share_daily', 3],
      [logged('session_end', { duration_s: 120, levels_completed: 2, levels_started: 3 }), 'session_end', 120],
      [logged('ftue_step_3', { t_ms: 8200 }), 'ftue_step_3', 8200],
      [logged('restart', { ...level, time_s: 4, progress_pct: 60 }), 'restart:daily', 60],
      [logged('hint_used', { ...level, progress_pct: 10, hint_n: 2, kind: 'step_back' }), 'hint_used:step_back:daily', 2],
      [logged('daily_complete', { day: 12, attempts: 1, stars: 2, time_s: 44, streak: 5, weekday: 3 }), 'daily_complete:stars_2', 44],
      [logged('journal_page_view', { id: 'page-4', read_time_s: 9, source: 'reward', expanded: true }), 'journal_page_view:reward:page-4', 9],
      [logged('night_watch_start', { source: 'done_screen', level: 6 }), 'night_watch_start:done_screen', 6],
      [logged('cosmetic_unlock', { id: 'glass-teal', source: 'rare_lantern' }), 'cosmetic_unlock:rare_lantern:glass-teal', undefined],
      [logged('share_click', { type: 'daily_result', method: 'clipboard', wording: 'a' }), 'share_click:daily_result:clipboard:a', undefined],
      [logged('notif_prompt_accepted', { hour: 19, capability: 'calendar' }), 'notif_prompt_accepted:calendar', 19],
      [logged('settings_change', { key: 'text_size', value: 'large' }), 'settings_change:text_size:large', undefined],
      [logged('error', { message: 'x is not a function', where: 'window.onerror' }), 'error:window.onerror', undefined],
      [logged('load_time', { ms: 840, cached: true }), 'load_time:cached', 840],
      [logged('load_time', { ms: 1900, cached: false }), 'load_time:fresh', 1900],
      [logged('experiment_exposure', { key: 'juice', variant: 'minimal' }), 'experiment_exposure:juice:minimal', undefined],
      [logged('wellbeing_survey', { answer: 'unsure' }), 'wellbeing_survey:unsure', undefined],
      [logged('streak_repair', { choice: 'mended', previous: 9 }), 'streak_repair:mended', 9],
      [logged('discovery', { id: 'mirror', mode: 'watch' }), 'discovery:mirror:watch', undefined],
    ];
    for (const [event, id, value] of cases) {
      expect(mapToGameAnalytics(event), event.name).toEqual({ kind: 'design', id, value });
    }
  });

  it('sends every first-night step, board 4 lit (ftue_step_6) included, as a design event valued in ms (H17)', () => {
    const steps = ['ftue_step_1', 'ftue_step_2', 'ftue_step_3', 'ftue_step_4', 'ftue_step_5', 'ftue_step_6'] as const;
    steps.forEach((name, i) => {
      const t_ms = 4000 + i * 9000;
      expect(mapToGameAnalytics(logged(name, { t_ms })), name).toEqual({ kind: 'design', id: name, value: t_ms });
    });

    // Through the sink, as the SDK hears it: the id, the time as its value, and the time among the fields.
    const designs: unknown[][] = [];
    const sdk: GameAnalyticsLike = {
      configureBuild: () => undefined,
      configureUserId: () => undefined,
      initialize: () => undefined,
      addProgressionEvent: () => undefined,
      addDesignEvent: (...args: unknown[]) => void designs.push(args),
    };
    const sink = createGameAnalyticsSink(sdk, { gameKey: 'g', secretKey: 's', playerId: 'p' }, { setEnabledEventSubmission: () => undefined, runQueue: () => undefined });
    sink.event({ ...logged('ftue_step_6', { t_ms: 41_250 }), session: 2 }, { app_version: '0.1.0' });
    expect(designs).toEqual([['ftue_step_6', 41_250, { t_ms: 41_250, session: 2, app_version: '0.1.0' }]]);
  });

  it('produces ids GameAnalytics accepts', () => {
    expect(gaPart('challenge-AB/CD:12')).toBe('challenge-AB_CD_12');
    expect(gaPart('')).toBe('_');
    expect(gaPart('x'.repeat(80))).toHaveLength(64);
    const event = logged('settings_change', { key: 'glass', value: 'sea:green/2' });
    const call = mapToGameAnalytics(event);
    expect(call).toEqual({ kind: 'design', id: 'settings_change:glass:sea_green_2', value: undefined });
  });

  describe('custom fields', () => {
    const context = { app_version: '0.1.0', platform: 'web', ab_juice: 'full' };
    const carried = { session: 1, ...context };

    it('level_start keeps the whole level reference', () => {
      expect(gaCustomFields(logged('level_start', level), context)).toEqual({
        mode: 'daily',
        id: 'daily-12',
        difficulty: 40,
        tier: 'medium',
        seed: 7,
        cells: 20,
        mechanics: 'base',
        ...carried,
      });
    });

    it('level_complete keeps time, moves, undos, hints, stars and attempts', () => {
      const event = logged('level_complete', { ...level, time_s: 31, moves: 22, undos: 2, hints: 1, stars: 3, attempts: 4 });
      expect(gaCustomFields(event, context)).toEqual({ ...level, time_s: 31, moves: 22, undos: 2, hints: 1, stars: 3, attempts: 4, ...carried });
    });

    it('leaves a count of zero out, because the SDK cannot carry it', () => {
      const event = logged('level_complete', { ...level, time_s: 31, moves: 22, undos: 0, hints: 0, stars: 3, attempts: 1 });
      const fields = gaCustomFields(event, context);
      expect(fields).toEqual({ ...level, time_s: 31, moves: 22, stars: 3, attempts: 1, ...carried });
      expect(fields).not.toHaveProperty('undos');
      expect(fields).not.toHaveProperty('hints');
    });

    it('level_abandon keeps time, progress and the reason', () => {
      const event = logged('level_abandon', { ...level, mode: 'watch', id: 'watch-7', time_s: 12, progress_pct: 45, reason: 'skipped' });
      expect(gaCustomFields(event, context)).toEqual({ ...level, mode: 'watch', id: 'watch-7', time_s: 12, progress_pct: 45, reason: 'skipped', ...carried });
    });

    it('daily_complete keeps day, attempts, stars, time, streak and weekday', () => {
      const event = logged('daily_complete', { day: 12, attempts: 1, stars: 2, time_s: 44, streak: 5, weekday: 3 });
      expect(gaCustomFields(event, context)).toEqual({ day: 12, attempts: 1, stars: 2, time_s: 44, streak: 5, weekday: 3, ...carried });
    });

    it('carries the session number of the event', () => {
      expect(gaCustomFields({ ...logged('map_view', { houses_lit: 4 }), session: 9 }, {})).toEqual({ houses_lit: 4, session: 9 });
    });

    it('turns a boolean into a word and lets the event win over the context', () => {
      const event = logged('session_start', { session_n: 3, days_since_install: 2, platform: 'web', installed: false, source: 'share_daily', first_source: 'direct' });
      expect(gaCustomFields(event, { platform: 'artifact', app_version: '0.1.0' })).toEqual({
        session_n: 3,
        days_since_install: 2,
        platform: 'web',
        installed: 'false',
        source: 'share_daily',
        first_source: 'direct',
        session: 1,
        app_version: '0.1.0',
      });
      expect(gaCustomFields(logged('load_time', { ms: 840, cached: true }), {})).toEqual({ ms: 840, cached: 'true', session: 1 });
    });

    it('stays inside the limits of the SDK', () => {
      const long = 'm'.repeat(GA_FIELD_LIMITS.textLength + 40);
      const fields = gaCustomFields(logged('error', { message: long, where: '' }), {
        'bad key': 'x',
        ['k'.repeat(GA_FIELD_LIMITS.keyLength + 1)]: 'x',
        nan: Number.NaN,
        endless: Number.POSITIVE_INFINITY,
        ok_1: 'kept',
      });
      expect(fields).toEqual({ message: 'm'.repeat(GA_FIELD_LIMITS.textLength), session: 1, ok_1: 'kept' });

      const crowded: Record<string, number> = {};
      for (let i = 0; i < 80; i++) crowded[`ctx_${i}`] = i + 1;
      const capped = gaCustomFields(logged('level_start', level), crowded);
      expect(Object.keys(capped)).toHaveLength(GA_FIELD_LIMITS.count);
      // The event's own properties and the session come first; the context fills what is left.
      expect(capped).toMatchObject({ ...level, session: 1, ctx_0: 1 });
      expect(capped).not.toHaveProperty('ctx_79');
    });

    it('matches the limits the installed SDK enforces', () => {
      const sdk = readFileSync('node_modules/gameanalytics/dist/GameAnalytics.esm.js', 'utf8');
      expect(sdk).toContain(`MAX_CUSTOM_FIELDS_COUNT = ${GA_FIELD_LIMITS.count};`);
      expect(sdk).toContain(`MAX_CUSTOM_FIELDS_KEY_LENGTH = ${GA_FIELD_LIMITS.keyLength};`);
      expect(sdk).toContain(`MAX_CUSTOM_FIELDS_VALUE_STRING_LENGTH = ${GA_FIELD_LIMITS.textLength};`);
      // The reason a zero is left out: the SDK omits every falsy value.
      expect(sdk).toContain('if (!key || !value)');
    });
  });

  it('configures the SDK once and sends each call with its custom fields', () => {
    const calls: unknown[][] = [];
    const sdk: GameAnalyticsLike = {
      setEnabledInfoLog: (on) => void calls.push(['setEnabledInfoLog', on]),
      configureBuild: (build) => void calls.push(['configureBuild', build]),
      configureUserId: (id) => void calls.push(['configureUserId', id]),
      initialize: (gameKey, secretKey) => void calls.push(['initialize', gameKey, secretKey]),
      addProgressionEvent: (...args) => void calls.push(['progression', ...args]),
      addDesignEvent: (...args) => void calls.push(['design', ...args]),
      setEnabledEventSubmission: (on) => void calls.push(['submission', on]),
      onStop: () => void calls.push(['onStop']),
      onResume: () => void calls.push(['onResume']),
    };
    const inner: GameAnalyticsInner = {
      setEnabledEventSubmission: (on) => void calls.push(['submission now', on]),
      runQueue: () => void calls.push(['runQueue']),
    };
    const sink = createGameAnalyticsSink(sdk, { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' }, inner);
    expect(calls).toEqual([
      ['setEnabledInfoLog', false],
      ['configureBuild', `web ${GAME.version}`],
      ['configureUserId', 'anon-1'],
      ['initialize', 'game', 'secret'],
      // The SDK only queued those calls: its queue is run at once, so the init call leaves now.
      ['runQueue'],
    ]);
    calls.length = 0;

    const context = { app_version: '0.1.0', platform: 'web', ab_juice: 'full' };
    const carried = { session: 1, ...context };
    sink.event(logged('level_start', level), context);
    sink.event(logged('map_view', { houses_lit: 4 }), context);
    sink.event(logged('wellbeing_survey', { answer: 'yes' }), context);
    expect(calls).toEqual([
      ['progression', GA_PROGRESSION.start, 'daily', 'daily-12', undefined, undefined, { ...level, ...carried }],
      ['design', 'map_view', 4, { houses_lit: 4, ...carried }],
      ['design', 'wellbeing_survey:yes', undefined, { answer: 'yes', ...carried }],
    ]);
    calls.length = 0;

    // flush stops the SDK session once; the next event resumes it first.
    sink.flush?.();
    sink.flush?.();
    sink.event(logged('map_view', { houses_lit: 5 }), context);
    expect(calls).toEqual([['onStop'], ['onResume'], ['design', 'map_view', 5, { houses_lit: 5, ...carried }]]);
    calls.length = 0;

    // The switch: the SDK's flag at once, then its own queued call.
    sink.setEnabled?.(false);
    sink.setEnabled?.(true);
    expect(calls).toEqual([
      ['submission now', false],
      ['submission', false],
      ['submission now', true],
      ['submission', true],
    ]);
  });

  it('still starts when the SDK\'s queue cannot be run from outside, and still passes the switch on when its flag cannot be set', () => {
    const calls: unknown[][] = [];
    const sdk: GameAnalyticsLike = {
      configureBuild: () => undefined,
      configureUserId: () => undefined,
      initialize: (gameKey) => void calls.push(['initialize', gameKey]),
      addProgressionEvent: () => undefined,
      addDesignEvent: () => undefined,
      setEnabledEventSubmission: (on) => void calls.push(['submission', on]),
    };
    const missing: GameAnalyticsInner = {
      setEnabledEventSubmission: () => {
        throw new TypeError('no such class');
      },
      runQueue: () => {
        throw new TypeError('no such class');
      },
    };
    const sink = createGameAnalyticsSink(sdk, { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' }, missing);
    expect(calls).toEqual([['initialize', 'game']]);
    // The failure is the caller's to swallow (the analytics core does); the SDK's own call was made first.
    expect(() => sink.setEnabled?.(false)).toThrow(TypeError);
    expect(calls).toEqual([['initialize', 'game'], ['submission', false]]);
  });
});

/** What posthog-js 1.458.9 adds to an event by itself, plus a name no version has used yet. */
const CLIENT_PROPERTIES: Record<string, unknown> = {
  $os: 'Android',
  $browser: 'Chrome',
  $browser_version: 131,
  $device_type: 'Mobile',
  $timezone: 'Europe/Berlin',
  $timezone_offset: -60,
  $browser_language: 'de-DE',
  $screen_height: 844,
  $screen_width: 390,
  $viewport_height: 760,
  $viewport_width: 390,
  $current_url: 'https://example.org/kl/?from=dana#watch-1E000-2G003-RJ0Z',
  $host: 'example.org',
  $pathname: '/kl/',
  $referrer: 'https://forum.example.test/private/thread/4711?user=dana',
  $referring_domain: 'forum.example.test',
  $raw_user_agent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
  $session_entry_url: 'https://example.org/kl/?from=dana#watch-1E000-2G003-RJ0Z',
  $session_entry_referrer: 'https://forum.example.test/private/thread/4711?user=dana',
  $session_entry_referring_domain: 'forum.example.test',
  $session_entry_host: 'example.org',
  $session_entry_pathname: '/kl/',
  $initial_current_url: 'https://example.org/kl/',
  $initial_referrer: 'https://forum.example.test/',
  $session_id: 'session-uuid',
  $window_id: 'window-uuid',
  $device_id: 'device-uuid',
  $insert_id: 'insert-id',
  $time: 1.5,
  $lib: 'web',
  $lib_version: '1.458.9',
  $is_identified: false,
  $process_person_profile: true,
  $lib_rate_limit_remaining_tokens: 99,
  $invented_by_a_later_version: 'anything',
};

/**
 * A stand-in that behaves like posthog-js 1.458.9 wherever the sink relies on it: `capture` does
 * nothing before `init`; it adds the client's own properties and runs `before_send` at capture
 * time (not when a request goes out); the event is then queued for a later batch, or sent at
 * once when `request_batching` is false; every request, a retry included, passes one dispatcher
 * that drops it while `__loaded` is false.
 */
function fakePosthog(): {
  client: PosthogLike & { __loaded: boolean };
  delivered: PosthogEvent[];
  captured: string[];
  /** How often `init` ran. */
  inits(): number;
  config(): Record<string, unknown>;
  setOnline(online: boolean): void;
  /** The client's timers: send the waiting batch, try failed requests again. */
  runTimers(): void;
} {
  const delivered: PosthogEvent[] = [];
  const captured: string[] = [];
  let config: Record<string, unknown> = {};
  let token = '';
  let online = true;
  let batch: PosthogEvent[] = [];
  let retries: PosthogEvent[] = [];
  let inits = 0;

  function dispatch(event: PosthogEvent): void {
    if (!client.__loaded) return;
    if (online) delivered.push(event);
    else retries.push(event);
  }

  const client = {
    __loaded: false,
    init(key: string, next: Record<string, unknown>): void {
      inits++;
      token = key;
      config = next;
      client.__loaded = true;
    },
    capture(event: string, properties: Record<string, unknown> = {}): void {
      if (!client.__loaded) return;
      captured.push(event);
      const distinctId = (config.bootstrap as { distinctID: string }).distinctID;
      const built = {
        uuid: `uuid-${captured.length}`,
        event,
        properties: { ...properties, ...CLIENT_PROPERTIES, token, distinct_id: distinctId },
        $set: { $browser: 'Chrome' },
        $set_once: { $initial_referrer: 'https://forum.example.test/' },
        timestamp: new Date(5_000),
      };
      const hook = config.before_send as PosthogHook | undefined;
      const outgoing = hook ? hook(built) : built;
      if (!outgoing) return;
      if (config.request_batching === false) dispatch(outgoing);
      else batch.push(outgoing);
    },
  };

  return {
    client,
    delivered,
    captured,
    inits: () => inits,
    config: () => config,
    setOnline: (next) => void (online = next),
    runTimers(): void {
      const waiting = [...batch, ...retries];
      batch = [];
      retries = [];
      waiting.forEach(dispatch);
    },
  };
}

describe('the PostHog sink', () => {
  const sessionStart: LoggedEvent = {
    name: 'session_start',
    props: { session_n: 2, days_since_install: 1, platform: 'web', installed: true, source: 'share_watch', first_source: 'direct' },
    at: 5,
    session: 2,
  };
  const context = { app_version: '0.1.0', platform: 'artifact', ab_juice: 'full' };
  const options = { key: 'phc_test', playerId: 'anon-1' };

  it('initialises for the minimum of data', () => {
    const hook: PosthogHook = (captured) => captured;
    const config = posthogConfig('https://ph.example', 'anon-1', hook);
    expect(config).toMatchObject({
      api_host: 'https://ph.example',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      persistence: 'memory',
      person_profiles: 'never',
      save_referrer: false,
      save_campaign_params: false,
      respect_dnt: true,
      request_batching: false,
      bootstrap: { distinctID: 'anon-1', isIdentifiedID: false },
    });
    expect(config.before_send).toBe(hook);
    // The deny list is gone: what leaves is decided by the allow-list in the hook.
    expect(config).not.toHaveProperty('property_denylist');
  });

  it('starts the client with the key, the host and the anonymous id', () => {
    const fake = fakePosthog();
    createPosthogSink(fake.client, options);
    expect(fake.config()).toMatchObject({ api_host: DEFAULT_POSTHOG_HOST, bootstrap: { distinctID: 'anon-1', isIdentifiedID: false } });

    const elsewhere = fakePosthog();
    createPosthogSink(elsewhere.client, { ...options, host: 'https://us.i.posthog.com' });
    expect(elsewhere.config().api_host).toBe('https://us.i.posthog.com');
  });

  it('sends an event with the game\'s own properties, four of the client\'s and nothing else', () => {
    const fake = fakePosthog();
    const sink = createPosthogSink(fake.client, options);
    sink.event(sessionStart, context);

    // Sent as it is captured: nothing waits for the client's timers.
    expect(fake.delivered).toHaveLength(1);
    expect(fake.delivered[0]).toStrictEqual({
      uuid: 'uuid-1',
      event: 'session_start',
      timestamp: new Date(5_000),
      properties: {
        // The game's own: the context, the event's properties (which win), the session.
        app_version: '0.1.0',
        ab_juice: 'full',
        platform: 'web',
        session_n: 2,
        days_since_install: 1,
        installed: true,
        source: 'share_watch',
        first_source: 'direct',
        session: 2,
        // The client's: the project key, the anonymous id, the library and its version.
        token: 'phc_test',
        distinct_id: 'anon-1',
        $lib: 'web',
        $lib_version: '1.458.9',
        // Forced: no person profile, no place derived from the request.
        $process_person_profile: false,
        $geoip_disable: true,
      },
    });
    expect(POSTHOG_KEPT).toEqual(['token', 'distinct_id', '$lib', '$lib_version']);
  });

  it('lets nothing that names the page, the referrer or the device through', () => {
    const fake = fakePosthog();
    const sink = createPosthogSink(fake.client, options);
    sink.event(sessionStart, context);
    const text = JSON.stringify(fake.delivered);
    for (const leak of ['example.org', 'forum.example.test', 'watch-1E000', 'dana', 'Mozilla', 'Android', 'Europe/Berlin', 'session-uuid', 'device-uuid', '$set']) {
      expect(text, leak).not.toContain(leak);
    }
  });

  it('does not let a game property pose as one of the client\'s', () => {
    const fake = fakePosthog();
    const sink = createPosthogSink(fake.client, options);
    sink.event({ name: 'map_view', props: { houses_lit: 3 }, at: 5, session: 2 }, { $current_url: 'https://example.org/', token: 'forged', distinct_id: 'forged', $geoip_disable: false });
    expect(fake.delivered[0]?.properties).toStrictEqual({
      houses_lit: 3,
      session: 2,
      token: 'phc_test',
      distinct_id: 'anon-1',
      $lib: 'web',
      $lib_version: '1.458.9',
      $process_person_profile: false,
      $geoip_disable: true,
    });
  });

  it('drops an event the client makes up by itself', () => {
    const fake = fakePosthog();
    createPosthogSink(fake.client, options);
    fake.client.capture('$pageleave');
    fake.client.capture('$identify', { $anon_distinct_id: 'x' });
    expect(fake.captured).toEqual(['$pageleave', '$identify']);
    expect(fake.delivered).toEqual([]);
  });

  it('capture, switch off: nothing is delivered, not even what was waiting for another try', () => {
    const fake = fakePosthog();
    const sink = createPosthogSink(fake.client, options);

    // The request for this event fails (no connection): the client keeps it to try again.
    fake.setOnline(false);
    sink.event(sessionStart, context);
    expect(fake.delivered).toEqual([]);

    sink.setEnabled?.(false);
    fake.setOnline(true);
    fake.runTimers();
    expect(fake.delivered).toEqual([]);

    // Captured while off: it never reaches the client.
    sink.event({ name: 'map_view', props: { houses_lit: 1 }, at: 6, session: 2 }, context);
    fake.runTimers();
    expect(fake.captured).toEqual(['session_start']);
    expect(fake.delivered).toEqual([]);
  });

  it('carries on with later events when statistics are switched on again', () => {
    const fake = fakePosthog();
    const sink = createPosthogSink(fake.client, options);
    sink.setEnabled?.(false);
    sink.event({ name: 'map_view', props: { houses_lit: 1 }, at: 6, session: 2 }, context);
    sink.setEnabled?.(true);
    sink.event({ name: 'map_view', props: { houses_lit: 2 }, at: 7, session: 2 }, context);
    fake.runTimers();
    expect(fake.delivered.map((event) => event.properties.houses_lit)).toEqual([2]);
  });

  it('never marks a client as started that did not start, and still keeps events from it while off', () => {
    const calls: string[] = [];
    const client: PosthogLike = { init: () => undefined, capture: (event) => void calls.push(event) };
    const sink = createPosthogSink(client, options);
    sink.setEnabled?.(false);
    expect(client.__loaded).toBeUndefined();
    // No flag to lower on this client: the sink itself holds the event back.
    sink.event({ name: 'map_view', props: { houses_lit: 1 }, at: 6, session: 2 }, context);
    expect(calls).toEqual([]);
    sink.setEnabled?.(true);
    expect(client.__loaded).toBeUndefined();
    sink.event({ name: 'map_view', props: { houses_lit: 2 }, at: 7, session: 2 }, context);
    expect(calls).toEqual(['map_view']);
  });

  it('relies only on what the installed client really does', () => {
    // The dispatcher every request passes (queue, retry and unload alike) drops while not loaded.
    const dispatcher = readFileSync('node_modules/posthog-js/lib/src/request-dispatch.js', 'utf8');
    expect(dispatcher).toMatch(/function sendRequest\(instance, options, onResponse\) \{[\s\S]{0,900}?if \(!instance\.__loaded\) \{[\s\S]{0,200}?return;/);
    // The flag, the hook and the switch for batching are part of the client's declared surface.
    expect(readFileSync('node_modules/posthog-js/dist/module.slim.no-external.d.ts', 'utf8')).toContain('__loaded: boolean;');
    const settings = readFileSync('node_modules/@posthog/types/dist/posthog-config.d.ts', 'utf8');
    expect(settings).toContain('before_send?: BeforeSendFn');
    expect(settings).toContain('request_batching: boolean;');
    // ...and are in the file the game loads.
    const bundle = readFileSync('node_modules/posthog-js/dist/module.slim.no-external.js', 'utf8');
    for (const name of ['__loaded', 'before_send', 'request_batching', '$geoip_disable']) expect(bundle, name).toContain(name);
  });
});

/**
 * A stand-in that behaves like gameanalytics 5.1.0 where the faults were. Its static methods only
 * queue. The queue is run by a timer (`tick`; every 100 ms in the SDK) or from outside
 * (`inner.runQueue`), and stands still from the moment `initialize` runs, which is when the init
 * call leaves, until that call is answered (`answerInit`). The answer starts the session: a
 * session-start event leaves, unless the flag in the SDK's state is down. Only after that does
 * the queue move again, and with it a queued `setEnabledEventSubmission`. (One simplification:
 * an event counts as sent when the queue reaches it with the flag up. The SDK stores it then and
 * sends it at its next 8 s tick, if the flag is still up.)
 */
function fakeGameAnalytics(): {
  sdk: GameAnalyticsLike;
  inner: GameAnalyticsInner;
  /** Every call made to the SDK from outside, in order. */
  calls: unknown[][];
  /** What left for the service, in order. */
  sent: string[];
  starts(): number;
  tick(): void;
  answerInit(): void;
} {
  const calls: unknown[][] = [];
  const sent: string[] = [];
  const queue: Array<() => void> = [];
  let held = false;
  let submitting = true;

  function run(): void {
    while (!held && queue.length > 0) queue.shift()?.();
  }
  const queued =
    <A extends unknown[]>(method: string, task: (...args: A) => void = () => undefined) =>
    (...args: A): void => {
      calls.push([method, ...args]);
      queue.push(() => task(...args));
    };

  const sdk: GameAnalyticsLike = {
    setEnabledInfoLog: (on) => void calls.push(['setEnabledInfoLog', on]),
    configureBuild: queued('configureBuild'),
    configureUserId: queued('configureUserId'),
    initialize: queued('initialize', () => {
      held = true;
      sent.push('init');
    }),
    setEnabledEventSubmission: queued('setEnabledEventSubmission', (on: boolean) => {
      submitting = on;
    }),
    addProgressionEvent: queued('addProgressionEvent', (status: number, mode: string, id?: string) => {
      if (submitting) sent.push(`progression ${status} ${mode}:${id}`);
    }),
    addDesignEvent: queued('addDesignEvent', (id: string, value?: number) => {
      if (submitting) sent.push(`${id} ${value}`);
    }),
    onStop: queued('onStop'),
    onResume: queued('onResume'),
  };
  const inner: GameAnalyticsInner = {
    setEnabledEventSubmission(on): void {
      calls.push(['GAState.setEnabledEventSubmission', on]);
      submitting = on;
    },
    runQueue(): void {
      calls.push(['GAThreading.flush']);
      run();
    },
  };
  return {
    sdk,
    inner,
    calls,
    sent,
    starts: () => calls.filter((call) => call[0] === 'initialize').length,
    tick: run,
    answerInit(): void {
      if (!held) return;
      held = false;
      if (submitting) sent.push('session_start');
    },
  };
}

/**
 * fixcheck-engine-1. A returning player switches "Anonymous statistics" off while an SDK file is
 * still downloading. The file must not be started when it arrives: a started GameAnalytics SDK
 * reports the visit by itself, before it can be told to stay quiet.
 */
describe('a statistics file that arrives after the switch went off', () => {
  const gaOptions = { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' };
  const phOptions = { key: 'phc_test', playerId: 'anon-1' };

  /** The SDK as it is a moment later: the init call answered, the queue run by its timer. */
  function settle(fake: ReturnType<typeof fakeGameAnalytics>): void {
    fake.answerInit();
    fake.tick();
  }

  it('is the fault it repairs: a GameAnalytics SDK that is started has reported, and no "off" takes that back', () => {
    const fake = fakeGameAnalytics();
    createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner).setEnabled?.(false);
    expect(fake.sent).toEqual(['init']);
  });

  it('GameAnalytics is not started: no call reaches the SDK and nothing is sent', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    expect(file.asked()).toBe(1);
    analytics.setEnabled(false);
    await file.arrive();
    expect(fake.calls).toEqual([]);

    // ...and whatever happens while the switch stays off starts nothing either.
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    settle(fake);
    expect(fake.calls).toEqual([]);
    expect(fake.sent).toEqual([]);
    expect(analytics.recent()).toHaveLength(2);
  });

  it('GameAnalytics is started once, by the first event after statistics are switched on again, not by the switch', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.arrive();
    analytics.track('map_view', { houses_lit: 2 });

    analytics.setEnabled(true);
    expect(fake.calls).toEqual([]);

    analytics.track('map_view', { houses_lit: 3 });
    expect(fake.starts()).toBe(1);
    settle(fake);
    // The event that started it is delivered; the two tracked before are not.
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 3']);

    analytics.track('map_view', { houses_lit: 4 });
    fake.tick();
    expect(fake.starts()).toBe(1);
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 3', 'map_view 4']);
    expect(file.asked()).toBe(1);
  });

  it('PostHog is not started: `init` never runs for a file that arrives while the switch is off', async () => {
    const fake = fakePosthog();
    const file = slowFile('posthog', () => createPosthogSink(fake.client, phOptions));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.arrive();
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    fake.runTimers();
    expect(fake.inits()).toBe(0);
    expect(fake.client.__loaded).toBe(false);
    expect(fake.captured).toEqual([]);
    expect(fake.delivered).toEqual([]);
  });

  it('PostHog is started once, by the first event after statistics are switched on again', async () => {
    const fake = fakePosthog();
    const file = slowFile('posthog', () => createPosthogSink(fake.client, phOptions));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.arrive();

    analytics.setEnabled(true);
    expect(fake.inits()).toBe(0);

    analytics.track('map_view', { houses_lit: 3 });
    analytics.track('map_view', { houses_lit: 4 });
    expect(fake.inits()).toBe(1);
    expect(fake.delivered.map((event) => event.properties.houses_lit)).toEqual([3, 4]);
  });

  it('off and on twice while the file loads: started once, with only what was tracked since the last "on"', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 3 });
    expect(fake.calls).toEqual([]);
    expect(file.asked()).toBe(1);

    await file.arrive();
    expect(fake.starts()).toBe(1);
    settle(fake);
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 3']);
  });

  it('off, on, off while the file loads: not started, and what was tracked in between is gone for good', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.setEnabled(false);
    await file.arrive();
    expect(fake.calls).toEqual([]);

    analytics.setEnabled(true);
    expect(fake.calls).toEqual([]);
    analytics.track('map_view', { houses_lit: 4 });
    expect(fake.starts()).toBe(1);
    settle(fake);
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 4']);
  });

  it('switched off and on again with nothing tracked since: the file that arrives waits for an event', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    await file.arrive();
    // Nothing is started without an event to send.
    expect(fake.calls).toEqual([]);

    analytics.track('map_view', { houses_lit: 2 });
    expect(fake.starts()).toBe(1);
    settle(fake);
    expect(fake.sent).toEqual(['init', 'session_start', 'map_view 2']);
  });

  it('under the browser\'s privacy signal the file is never asked for', async () => {
    const fake = fakeGameAnalytics();
    const file = slowFile('gameanalytics', () => createGameAnalyticsSink(fake.sdk, gaOptions, fake.inner));
    const { analytics } = core([file.spec], { privacySignal: true });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    expect(file.asked()).toBe(0);
    expect(fake.calls).toEqual([]);
    expect(analytics.sinks()).toEqual(['local']);
  });

  it('a file that arrived and was not started hears nothing: no switch, no flush', async () => {
    const sink = recorder('posthog', true);
    const file = slowFile('posthog', sink.factory);
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.arrive();
    analytics.flush();
    analytics.setEnabled(true);
    analytics.flush();
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    expect(sink.builds).toBe(0);
    expect(sink.switches).toEqual([]);
    expect(sink.flushes).toBe(0);

    // Once built it is a sink like any other.
    analytics.track('map_view', { houses_lit: 2 });
    analytics.flush();
    analytics.setEnabled(false);
    expect(sink.builds).toBe(1);
    expect(housesLit(sink.events)).toEqual([2]);
    expect(sink.flushes).toBe(1);
    expect(sink.switches).toEqual([false]);
  });

  it('sinks() says where events go right now, in every state of a remote sink', async () => {
    const sink = recorder('posthog', true);
    const file = slowFile('posthog', sink.factory);
    const { analytics } = core([file.spec]);

    // Never asked for.
    expect(analytics.sinks()).toEqual(['local', 'posthog']);
    analytics.setEnabled(false);
    expect(analytics.sinks()).toEqual(['local']);
    analytics.setEnabled(true);

    // On its way.
    analytics.track('map_view', { houses_lit: 1 });
    expect(analytics.sinks()).toEqual(['local', 'posthog']);
    analytics.setEnabled(false);
    expect(analytics.sinks()).toEqual(['local']);

    // Arrived, not started.
    await file.arrive();
    expect(analytics.sinks()).toEqual(['local']);
    analytics.setEnabled(true);
    expect(analytics.sinks()).toEqual(['local', 'posthog']);
    expect(sink.builds).toBe(0);

    // Built.
    analytics.track('map_view', { houses_lit: 2 });
    expect(sink.builds).toBe(1);
    expect(analytics.sinks()).toEqual(['local', 'posthog']);
    analytics.setEnabled(false);
    expect(analytics.sinks()).toEqual(['local']);

    // The build and the browser decide remoteSinks(), never the state of the file.
    expect(analytics.remoteSinks()).toEqual(['posthog']);
  });

  it('sinks() drops a sink whose download failed, switched off or on', async () => {
    const sink = recorder('posthog', true);
    const file = slowFile('posthog', sink.factory);
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.fail();
    expect(analytics.sinks()).toEqual(['local']);
    analytics.setEnabled(true);
    expect(analytics.sinks()).toEqual(['local']);
    analytics.track('map_view', { houses_lit: 2 });
    expect(file.asked()).toBe(1);
    expect(sink.builds).toBe(0);
  });

  it('a factory that throws takes its sink out for the visit and never reaches the game', async () => {
    const good = recorder('good', true);
    let attempts = 0;
    const refuses: SinkFactory = () => {
      attempts++;
      throw new Error('the SDK refused to start');
    };
    const file = slowFile('late', refuses);
    const atOnce: SinkSpec = { name: 'at-once', remote: true, load: () => refuses };
    const { analytics } = core([file.spec, atOnce, good.spec]);

    expect(() => analytics.track('map_view', { houses_lit: 1 })).not.toThrow();
    expect(attempts).toBe(1);
    expect(analytics.sinks()).toEqual(['local', 'late', 'good']);

    await file.arrive();
    expect(attempts).toBe(2);
    expect(analytics.sinks()).toEqual(['local', 'good']);

    expect(() => analytics.track('map_view', { houses_lit: 2 })).not.toThrow();
    expect(() => analytics.flush()).not.toThrow();
    expect(() => analytics.setEnabled(false)).not.toThrow();
    expect(() => analytics.setEnabled(true)).not.toThrow();
    // Each factory was tried once; a sink that failed is not tried again.
    expect(attempts).toBe(2);
    expect(housesLit(good.events)).toEqual([1, 2]);
    expect(analytics.remoteSinks()).toEqual(['late', 'at-once', 'good']);
  });

  it('a factory that throws when it is called at last (its file arrived while off) fails the same way', async () => {
    let attempts = 0;
    const file = slowFile('late', () => {
      attempts++;
      throw new Error('the SDK refused to start');
    });
    const { analytics } = core([file.spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await file.arrive();
    expect(attempts).toBe(0);

    analytics.setEnabled(true);
    expect(attempts).toBe(0);
    expect(() => analytics.track('map_view', { houses_lit: 2 })).not.toThrow();
    expect(attempts).toBe(1);
    expect(analytics.sinks()).toEqual(['local']);
    analytics.track('map_view', { houses_lit: 3 });
    expect(attempts).toBe(1);
    expect(analytics.recent()).toHaveLength(3);
  });

  it('a factory that tracks an event while it starts its SDK is not called a second time for it', () => {
    const delivered: number[] = [];
    let builds = 0;
    const tracker: { analytics: Analytics | null } = { analytics: null };
    const spec: SinkSpec = {
      name: 'talks-back',
      remote: true,
      load: () => () => {
        builds++;
        tracker.analytics?.track('map_view', { houses_lit: 99 });
        return { event: (event) => void delivered.push((event as LoggedEvent<'map_view'>).props.houses_lit) };
      },
    };
    const { analytics } = core([spec]);
    tracker.analytics = analytics;

    analytics.track('map_view', { houses_lit: 1 });
    analytics.track('map_view', { houses_lit: 2 });
    expect(builds).toBe(1);
    // The event tracked from inside the factory found no sink yet; it is in the local log only.
    expect(delivered).toEqual([1, 2]);
    expect(analytics.recent()).toHaveLength(3);
  });
});

/**
 * Found while fixing fixcheck-engine-1, in the same SDK: once GameAnalytics is started, its own
 * `setEnabledEventSubmission` is only queued, and the queue stands still while the init call is
 * unanswered. The sink therefore sets the SDK's flag directly, and lets the init call leave at
 * the moment it is built.
 */
describe('GameAnalytics switched off right after it was started', () => {
  const gaOptions = { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' };
  const started = (fake: ReturnType<typeof fakeGameAnalytics>, inner: GameAnalyticsInner = fake.inner): { analytics: Analytics } =>
    core([{ name: 'gameanalytics', remote: true, load: () => () => createGameAnalyticsSink(fake.sdk, gaOptions, inner) }]);

  it('while the init call is unanswered: no session-start event follows the answer, and the waiting event is dropped', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = started(fake);
    analytics.track('map_view', { houses_lit: 1 });
    expect(fake.sent).toEqual(['init']);

    analytics.setEnabled(false);
    fake.answerInit();
    fake.tick();
    fake.tick();
    expect(fake.sent).toEqual(['init']);
  });

  it('is the fault it repairs: told only through the SDK\'s queue, the session start leaves after the switch went off', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = started(fake, { ...fake.inner, setEnabledEventSubmission: () => undefined });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    const before = fake.sent.length;
    fake.answerInit();
    // The first thing to leave after the switch went off.
    expect(fake.sent.slice(before)).toEqual(['session_start']);
  });

  it('the init call leaves when the sink is built, not at the SDK\'s next timer tick', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = started(fake);
    analytics.track('map_view', { houses_lit: 1 });
    expect(fake.sent).toEqual(['init']);

    // Switched off before the SDK's timer has run once: nothing leaves after the switch.
    analytics.setEnabled(false);
    fake.tick();
    fake.answerInit();
    fake.tick();
    expect(fake.sent).toEqual(['init']);
  });

  it('is the fault it repairs: left to the SDK\'s timer, the init call leaves after a switch that follows at once', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = started(fake, { ...fake.inner, runQueue: () => undefined });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    expect(fake.sent).toEqual([]);
    fake.tick();
    expect(fake.sent).toEqual(['init']);
  });

  it('switched on again: later events are sent, and the session goes on', () => {
    const fake = fakeGameAnalytics();
    const { analytics } = started(fake);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    fake.answerInit();
    fake.tick();
    analytics.track('map_view', { houses_lit: 2 });

    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 3 });
    fake.tick();
    expect(fake.starts()).toBe(1);
    expect(fake.sent).toEqual(['init', 'map_view 3']);
  });

  it('relies only on what the installed SDK really does', () => {
    const sdk = readFileSync('node_modules/gameanalytics/dist/GameAnalytics.esm.js', 'utf8');
    // The static methods queue; a timer runs the queue every 100 ms; `flush` runs it now.
    expect(sdk).toMatch(/GameAnalytics\.setEnabledEventSubmission = function \(flag\) \{[\s\S]{0,80}?GAThreading\.performTaskOnGAThread\(/);
    expect(sdk).toMatch(/GameAnalytics\.initialize = function \(gameKey, gameSecret\) \{[\s\S]{0,200}?GAThreading\.performTaskOnGAThread\(/);
    expect(sdk).toContain('GAThreading.pumpId = setInterval(GAThreading.run, 100);');
    expect(sdk).toContain('GAThreading.flush = function () { GAThreading.run(); };');
    // The queue stands still from the init call until its answer...
    expect(sdk).toMatch(/GameAnalytics\.newSession = function \(\) \{[\s\S]{0,200}?GAThreading\.held = true;[\s\S]{0,80}?requestInit\(/);
    expect(sdk).toContain('while (!GAThreading.held && GAThreading.instance.taskQueue.length > 0)');
    // ...and the answer adds the session start at once, without passing the queue.
    expect(sdk).toMatch(/GameAnalytics\.startNewSessionCallback = function \(initResponse, initResponseDict\) \{\s*GAThreading\.held = false;[\s\S]*?GAEvents\.addSessionStartEvent\(\);/);
    // The flag in the state class is set at once, and every send asks for it.
    expect(sdk).toMatch(/GAState\.setEnabledEventSubmission = function \(flag\) \{\s*GAState\.instance\._isEventSubmissionEnabled = flag;/);
    expect(sdk).toMatch(/GAEvents\.addSessionStartEvent = function \(\) \{\s*if \(!GAState\.isEventSubmissionEnabled\(\)\) \{\s*return;/);
    expect(sdk).toMatch(/GAEvents\.processEvents = function \(category, performCleanUp\) \{\s*if \(!GAState\.isEventSubmissionEnabled\(\)\) \{\s*return;/);
    // Both inner classes are exported with the namespace and declared public.
    expect(sdk).toContain('state.GAState = GAState;');
    expect(sdk).toContain('threading.GAThreading = GAThreading;');
    const declared = readFileSync('node_modules/gameanalytics/dist/GameAnalytics.d.ts', 'utf8');
    expect(declared).toMatch(/namespace state \{\s*class GAState \{[\s\S]*?\n {12}static setEnabledEventSubmission\(flag: boolean\): void;/);
    expect(declared).toMatch(/namespace threading \{\s*class GAThreading \{[\s\S]*?\n {12}static flush\(\): void;/);
    // The file the browser build takes is the one read above.
    const manifest = JSON.parse(readFileSync('node_modules/gameanalytics/package.json', 'utf8')) as { exports: { '.': { import: string } } };
    expect(manifest.exports['.'].import).toBe('./dist/GameAnalytics.esm.js');
  });
});

describe('the SDK files and the build that fetches them', () => {
  const calls = (sdk: string, method: string): unknown[][] => sdkFiles.calls.filter((call) => call[0] === sdk && call[1] === method);

  beforeEach(() => {
    sdkFiles.reset();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The game's analytics as a build made with all three keys wires them. */
  function keyedBuild(): Analytics {
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');
    vi.stubEnv('VITE_GA_GAME_KEY', 'game');
    vi.stubEnv('VITE_GA_SECRET_KEY', 'secret');
    return createAnalytics({ store: createMemoryStore(), clock: fixedClock(), platform: 'web', playerId: 'anon-1', session: 1 });
  }

  it('loading the GameAnalytics file starts nothing; its factory starts the SDK', async () => {
    const factory = await loadGameAnalytics({ gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' });
    expect(sdkFiles.calls).toEqual([]);
    const sink = factory();
    expect(sdkFiles.calls).toEqual([
      ['gameanalytics', 'setEnabledInfoLog', false],
      ['gameanalytics', 'configureBuild', `web ${GAME.version}`],
      ['gameanalytics', 'configureUserId', 'anon-1'],
      ['gameanalytics', 'initialize', 'game', 'secret'],
      ['gameanalytics', 'GAThreading.flush'],
    ]);

    // The switch reaches the flag in the SDK's state class at once, and its queued call too.
    sdkFiles.calls.length = 0;
    sink.setEnabled?.(false);
    expect(sdkFiles.calls).toEqual([
      ['gameanalytics', 'GAState.setEnabledEventSubmission', false],
      ['gameanalytics', 'setEnabledEventSubmission', false],
    ]);
  });

  it('loading the PostHog file starts nothing; its factory starts the client', async () => {
    const factory = await loadPosthog({ key: 'phc_test', playerId: 'anon-1' });
    expect(sdkFiles.calls).toEqual([]);
    expect(sdkFiles.posthog.__loaded).toBe(false);
    factory();
    expect(sdkFiles.calls).toHaveLength(1);
    expect(sdkFiles.calls[0]?.slice(0, 3)).toEqual(['posthog', 'init', 'phc_test']);
  });

  it('a keyed build names both services and starts neither before an event', () => {
    const analytics = keyedBuild();
    expect(analytics.remoteSinks()).toEqual(['posthog', 'gameanalytics']);
    expect(analytics.sinks()).toEqual(['local', 'console', 'posthog', 'gameanalytics']);
    expect(sdkFiles.calls).toEqual([]);
  });

  it('a keyed build left switched on: both SDKs start when their files arrive and get the waiting event', async () => {
    const analytics = keyedBuild();
    analytics.track('map_view', { houses_lit: 1 });
    // The files are separate chunks, still on their way.
    expect(sdkFiles.calls).toEqual([]);

    await vi.dynamicImportSettled();
    expect(calls('posthog', 'init')).toHaveLength(1);
    expect(calls('gameanalytics', 'initialize')).toEqual([['gameanalytics', 'initialize', 'game', 'secret']]);
    expect(calls('posthog', 'capture').map((call) => [call[2], (call[3] as { houses_lit: number }).houses_lit])).toEqual([['map_view', 1]]);
    expect(calls('gameanalytics', 'addDesignEvent').map((call) => call.slice(2, 4))).toEqual([['map_view', 1]]);
  });

  it('a keyed build switched off while both files are on their way: neither SDK is started when they arrive', async () => {
    const analytics = keyedBuild();
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    await vi.dynamicImportSettled();
    expect(sdkFiles.calls).toEqual([]);
    expect(analytics.sinks()).toEqual(['local', 'console']);

    analytics.setEnabled(true);
    expect(sdkFiles.calls).toEqual([]);

    // Both start at this event, at once: so both files had arrived, and arriving started nothing.
    analytics.track('map_view', { houses_lit: 2 });
    expect(calls('posthog', 'init')).toHaveLength(1);
    expect(calls('gameanalytics', 'initialize')).toHaveLength(1);
    expect(calls('posthog', 'capture').map((call) => (call[3] as { houses_lit: number }).houses_lit)).toEqual([2]);
    expect(calls('gameanalytics', 'addDesignEvent').map((call) => call[3])).toEqual([2]);
  });

  it('a keyed build under Global Privacy Control names no service and starts nothing', async () => {
    vi.stubGlobal('navigator', { globalPrivacyControl: true });
    const analytics = keyedBuild();
    expect(analytics.remoteSinks()).toEqual([]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    await vi.dynamicImportSettled();
    expect(sdkFiles.calls).toEqual([]);
    expect(analytics.sinks()).toEqual(['local', 'console']);
  });
});

/**
 * FIX-LAST 8. `Object.hasOwn` (Safari 15.4, Chrome 93) kept the game from starting in older
 * browsers; the GameAnalytics mapping was the last caller left in the source.
 */
describe('the built-in older browsers lack', () => {
  const CALL = /Object\s*\.\s*hasOwn\b(?!Property)/;

  /** Every TypeScript file under `dir`, as paths from the project root. */
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }

  it('is called by no file of the game', () => {
    const files = sourceFiles('src');
    expect(files).toContain('src/services/analytics/gameanalytics.ts');
    expect(files.filter((path) => CALL.test(codeOf(sourceOf(path))))).toEqual([]);
  });

  it('the GameAnalytics mapping asks the helper instead', () => {
    const code = codeOf(sourceOf('src/services/analytics/gameanalytics.ts'));
    expect(code).toMatch(/import \{ hasOwn \} from '\.\.\/hasOwn';/);
    expect(code).toMatch(/hasOwn\(fields, key\)/);
  });

  it('the pattern finds the call it is there to find', () => {
    expect(CALL.test('if (Object.hasOwn(fields, key)) return;')).toBe(true);
    expect(CALL.test('Object . hasOwn (a, b)')).toBe(true);
    expect(CALL.test('Object.prototype.hasOwnProperty.call(a, b)')).toBe(false);
  });
});
