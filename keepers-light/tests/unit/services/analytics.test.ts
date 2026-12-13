import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import type { EventName, EventProps, LevelRef, LoggedEvent } from '../../../src/contracts/events';
import type { Analytics, Clock } from '../../../src/contracts/services';
import { createAnalytics, privacySignal } from '../../../src/services/analytics';
import { PENDING_CAPACITY, RING_CAPACITY, createAnalyticsCore, readEventLog } from '../../../src/services/analytics/core';
import type { AnalyticsContext, AnalyticsSink, SinkSpec } from '../../../src/services/analytics/core';
import { GA_FIELD_LIMITS, GA_PROGRESSION, createGameAnalyticsSink, gaCustomFields, gaPart, mapToGameAnalytics } from '../../../src/services/analytics/gameanalytics';
import type { GameAnalyticsLike } from '../../../src/services/analytics/gameanalytics';
import { DEFAULT_POSTHOG_HOST, POSTHOG_KEPT, createPosthogSink, posthogConfig } from '../../../src/services/analytics/posthog';
import type { PosthogEvent, PosthogHook, PosthogLike } from '../../../src/services/analytics/posthog';
import { createMemoryStore } from '../../../src/services/storage';

function fixedClock(start = 1_000): Clock & { advance(ms: number): void } {
  let now = start;
  return { now: () => now, setDayOffset: () => undefined, dayOffset: () => 0, advance: (ms) => void (now += ms) };
}

interface Recorder {
  spec: SinkSpec;
  events: Array<{ event: LoggedEvent; context: AnalyticsContext }>;
  flushes: number;
  switches: boolean[];
  loads: number;
}

function recorder(name: string, remote: boolean): Recorder {
  const record: Recorder = {
    events: [],
    flushes: 0,
    switches: [],
    loads: 0,
    spec: {
      name,
      remote,
      load(): AnalyticsSink {
        record.loads++;
        return {
          event: (event, context) => void record.events.push({ event, context: { ...context } }),
          flush: () => void record.flushes++,
          setEnabled: (on) => void record.switches.push(on),
        };
      },
    },
  };
  return record;
}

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
    expect(remote.events).toHaveLength(0);
    expect(remote.flushes).toBe(0);
    expect(local.events).toHaveLength(1);
    expect(analytics.recent()).toHaveLength(1);
    expect(analytics.sinks()).toEqual(['local', 'console']);

    analytics.setEnabled(true);
    analytics.track('map_view', { houses_lit: 2 });
    expect(remote.events.map((entry) => (entry.event as LoggedEvent<'map_view'>).props.houses_lit)).toEqual([2]);
    expect(analytics.sinks()).toEqual(['local', 'console', 'posthog']);
  });

  it('starts disabled when the saved setting says so', () => {
    const remote = recorder('posthog', true);
    const { analytics } = core([remote.spec], { enabled: false });
    analytics.track('map_view', { houses_lit: 1 });
    expect(remote.loads).toBe(0);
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
      load: () => ({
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
    let finishLoading: (sink: AnalyticsSink) => void = () => undefined;
    const spec: SinkSpec = { name: 'late', remote: true, load: () => new Promise<AnalyticsSink>((resolve) => (finishLoading = resolve)) };
    const { analytics } = core([spec]);

    analytics.setContext({ step: 1 });
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setContext({ step: 2 });
    analytics.track('map_view', { houses_lit: 2 });
    expect(late.events).toHaveLength(0);
    expect(analytics.sinks()).toEqual(['local', 'late']);

    finishLoading(late.spec.load() as AnalyticsSink);
    await Promise.resolve();
    expect(late.events.map((entry) => [(entry.event as LoggedEvent<'map_view'>).props.houses_lit, entry.context.step])).toEqual([
      [1, 1],
      [2, 2],
    ]);

    analytics.track('map_view', { houses_lit: 3 });
    expect(late.events).toHaveLength(3);
  });

  it('bounds the queue of a slow sink, keeping the newest events', async () => {
    const late = recorder('late', true);
    let finishLoading: (sink: AnalyticsSink) => void = () => undefined;
    const spec: SinkSpec = { name: 'late', remote: true, load: () => new Promise<AnalyticsSink>((resolve) => (finishLoading = resolve)) };
    const { analytics } = core([spec]);
    for (let i = 0; i < PENDING_CAPACITY + 25; i++) analytics.track('map_view', { houses_lit: i });
    finishLoading(late.spec.load() as AnalyticsSink);
    await Promise.resolve();
    expect(late.events).toHaveLength(PENDING_CAPACITY);
    expect((late.events[0]?.event as LoggedEvent<'map_view'>).props.houses_lit).toBe(25);
  });

  it('discards queued events when statistics are switched off before the sink is ready', async () => {
    const late = recorder('late', true);
    let finishLoading: (sink: AnalyticsSink) => void = () => undefined;
    const spec: SinkSpec = { name: 'late', remote: true, load: () => new Promise<AnalyticsSink>((resolve) => (finishLoading = resolve)) };
    const { analytics } = core([spec]);
    analytics.track('map_view', { houses_lit: 1 });
    analytics.setEnabled(false);
    finishLoading(late.spec.load() as AnalyticsSink);
    await Promise.resolve();
    expect(late.events).toHaveLength(0);
    // The SDK that arrived after the switch is told to stay quiet.
    expect(late.switches).toEqual([false]);
  });

  it('loads a sink once', () => {
    const sink = recorder('once', true);
    const { analytics } = core([sink.spec]);
    for (let i = 0; i < 5; i++) analytics.track('map_view', { houses_lit: i });
    expect(sink.loads).toBe(1);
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
      load(): AnalyticsSink {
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
    const sink = createGameAnalyticsSink(sdk, { gameKey: 'game', secretKey: 'secret', playerId: 'anon-1' });
    expect(calls).toEqual([
      ['setEnabledInfoLog', false],
      ['configureBuild', `web ${GAME.version}`],
      ['configureUserId', 'anon-1'],
      ['initialize', 'game', 'secret'],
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
    sink.setEnabled?.(false);
    expect(calls).toEqual([['onStop'], ['onResume'], ['design', 'map_view', 5, { houses_lit: 5, ...carried }], ['submission', false]]);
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

  function dispatch(event: PosthogEvent): void {
    if (!client.__loaded) return;
    if (online) delivered.push(event);
    else retries.push(event);
  }

  const client = {
    __loaded: false,
    init(key: string, next: Record<string, unknown>): void {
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
