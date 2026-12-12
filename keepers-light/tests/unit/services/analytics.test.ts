import { describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import type { EventName, EventProps, LevelRef, LoggedEvent } from '../../../src/contracts/events';
import type { Analytics, Clock } from '../../../src/contracts/services';
import { createAnalytics, privacySignal } from '../../../src/services/analytics';
import { PENDING_CAPACITY, RING_CAPACITY, createAnalyticsCore, readEventLog } from '../../../src/services/analytics/core';
import type { AnalyticsContext, AnalyticsSink, SinkSpec } from '../../../src/services/analytics/core';
import { GA_PROGRESSION, createGameAnalyticsSink, gaPart, mapToGameAnalytics } from '../../../src/services/analytics/gameanalytics';
import type { GameAnalyticsLike } from '../../../src/services/analytics/gameanalytics';
import { DEFAULT_POSTHOG_HOST, createPosthogSink, posthogConfig } from '../../../src/services/analytics/posthog';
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
      [logged('session_start', { session_n: 3, days_since_install: 2, platform: 'web', installed: false, source: 'share' }), 'session_start:share', 3],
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

  it('configures the SDK once and sends each call with the context as custom fields', () => {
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
    sink.event(logged('level_start', level), context);
    sink.event(logged('map_view', { houses_lit: 4 }), context);
    sink.event(logged('wellbeing_survey', { answer: 'yes' }), context);
    expect(calls).toEqual([
      ['progression', GA_PROGRESSION.start, 'daily', 'daily-12', undefined, undefined, context],
      ['design', 'map_view', 4, context],
      ['design', 'wellbeing_survey:yes', undefined, context],
    ]);
    calls.length = 0;

    // flush stops the SDK session once; the next event resumes it first.
    sink.flush?.();
    sink.flush?.();
    sink.event(logged('map_view', { houses_lit: 5 }), context);
    sink.setEnabled?.(false);
    expect(calls).toEqual([['onStop'], ['onResume'], ['design', 'map_view', 5, context], ['submission', false]]);
  });
});

describe('the PostHog sink', () => {
  it('initialises for the minimum of data', () => {
    const config = posthogConfig('https://ph.example', 'anon-1');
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
      bootstrap: { distinctID: 'anon-1', isIdentifiedID: false },
    });
    expect(config.property_denylist).toEqual(expect.arrayContaining(['$current_url', '$referrer', '$raw_user_agent']));
  });

  it('captures events with context, props and the session, and sends on flush', () => {
    const calls: unknown[][] = [];
    const client = {
      init: (token: string, config: Record<string, unknown>) => void calls.push(['init', token, config.api_host, config.bootstrap]),
      capture: (event: string, properties?: Record<string, unknown>) => void calls.push(['capture', event, properties]),
      _handle_unload: () => void calls.push(['unload']),
    };
    const sink = createPosthogSink(client, { key: 'phc_test', playerId: 'anon-1' });
    expect(calls).toEqual([['init', 'phc_test', DEFAULT_POSTHOG_HOST, { distinctID: 'anon-1', isIdentifiedID: false }]]);
    calls.length = 0;

    sink.event({ name: 'session_start', props: { session_n: 2, days_since_install: 1, platform: 'web', installed: true, source: 'installed' }, at: 5, session: 2 }, { app_version: '0.1.0', platform: 'artifact', ab_juice: 'full' });
    sink.flush?.();
    expect(calls).toEqual([
      // An event's own property wins over a context property of the same name.
      ['capture', 'session_start', { app_version: '0.1.0', platform: 'web', ab_juice: 'full', session_n: 2, days_since_install: 1, installed: true, source: 'installed', session: 2 }],
      ['unload'],
    ]);
  });

  it('honours a configured host and works with a client that has no unload hook', () => {
    let host: unknown;
    const client = { init: (_token: string, config: Record<string, unknown>) => void (host = config.api_host), capture: () => undefined };
    const sink = createPosthogSink(client, { key: 'k', host: 'https://us.i.posthog.com', playerId: 'p' });
    expect(host).toBe('https://us.i.posthog.com');
    expect(() => sink.flush?.()).not.toThrow();
  });
});
