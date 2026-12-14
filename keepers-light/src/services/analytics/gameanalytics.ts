import { GAME } from '../../config/game';
import type { EventName, EventProps, LoggedEvent } from '../../contracts/events';
import { hasOwn } from '../hasOwn';
import type { AnalyticsContext, AnalyticsSink, SinkFactory } from './core';

/**
 * GameAnalytics. Level events become progression events (Start / Complete / Fail with the mode
 * and the level id), everything else becomes a design event `event:subevent` with a numeric
 * value where the event has a natural one. The event's own properties, the session number and
 * the context (app version, platform, experiment variants) travel as custom fields, so nothing
 * the catalogue declares is lost on the way: see `gaCustomFields` for what the SDK's limits do
 * to them.
 */

/** The part of the GameAnalytics SDK this sink uses, so tests can pass a fake. */
export interface GameAnalyticsLike {
  configureBuild(build: string): void;
  configureUserId(id: string): void;
  setEnabledInfoLog?(on: boolean): void;
  setEnabledEventSubmission?(on: boolean): void;
  initialize(gameKey: string, secretKey: string): void;
  addProgressionEvent(
    status: number,
    progression01: string,
    progression02?: string,
    progression03?: string,
    score?: number,
    customFields?: Record<string, unknown>,
  ): void;
  addDesignEvent(eventId: string, value?: number, customFields?: Record<string, unknown>): void;
  /** Ends the SDK's session and sends what is queued. */
  onStop?(): void;
  onResume?(): void;
}

/**
 * Two calls into classes inside the SDK (both public in its type declarations). The methods of
 * `GameAnalyticsLike` only queue what they are asked. The SDK runs that queue every 100 ms and
 * lets it stand still while its init call is unanswered, which takes as long as the connection
 * takes: a switch that has to wait in it comes after whatever the SDK sends in between.
 */
export interface GameAnalyticsInner {
  /** `state.GAState.setEnabledEventSubmission`: the flag every send checks, set at once. */
  setEnabledEventSubmission(on: boolean): void;
  /** `threading.GAThreading.flush`: runs what is queued now instead of at the next 100 ms. */
  runQueue(): void;
}

/** gameanalytics.EGAProgressionStatus */
export const GA_PROGRESSION = { start: 1, complete: 2, fail: 3 } as const;

export type GaCall =
  | { kind: 'progression'; status: number; mode: string; id: string; score?: number }
  | { kind: 'design'; id: string; value?: number };

type LevelEvent = 'level_start' | 'level_complete' | 'level_abandon';
type DesignEvent = Exclude<EventName, LevelEvent>;
type DesignMapping = { [K in DesignEvent]: (props: EventProps[K]) => { parts: string[]; value?: number } };

/** One row per event, so a new event in the catalogue cannot be forgotten here. */
const DESIGN: DesignMapping = {
  session_start: (p) => ({ parts: [p.source], value: p.session_n }),
  session_end: (p) => ({ parts: [], value: p.duration_s }),
  ftue_step_1: (p) => ({ parts: [], value: p.t_ms }),
  ftue_step_2: (p) => ({ parts: [], value: p.t_ms }),
  ftue_step_3: (p) => ({ parts: [], value: p.t_ms }),
  ftue_step_4: (p) => ({ parts: [], value: p.t_ms }),
  ftue_step_5: (p) => ({ parts: [], value: p.t_ms }),
  ftue_step_6: (p) => ({ parts: [], value: p.t_ms }),
  restart: (p) => ({ parts: [p.mode], value: p.progress_pct }),
  hint_used: (p) => ({ parts: [p.kind, p.mode], value: p.hint_n }),
  daily_complete: (p) => ({ parts: [`stars_${p.stars}`], value: p.time_s }),
  streak_freeze_used: (p) => ({ parts: [], value: p.streak }),
  journal_page_view: (p) => ({ parts: [p.source, p.id], value: p.read_time_s }),
  map_view: (p) => ({ parts: [], value: p.houses_lit }),
  done_for_today_shown: (p) => ({ parts: [], value: p.streak }),
  night_watch_start: (p) => ({ parts: [p.source], value: p.level }),
  cosmetic_unlock: (p) => ({ parts: [p.source, p.id] }),
  share_click: (p) => ({ parts: [p.type, p.method, p.wording] }),
  notif_prompt_shown: (p) => ({ parts: [p.capability], value: p.dailies }),
  notif_prompt_accepted: (p) => ({ parts: [p.capability], value: p.hour }),
  notif_prompt_declined: (p) => ({ parts: [], value: p.dailies }),
  notif_open: (p) => ({ parts: [], value: p.day }),
  settings_change: (p) => ({ parts: [p.key, p.value] }),
  error: (p) => ({ parts: [p.where] }),
  load_time: (p) => ({ parts: [p.cached ? 'cached' : 'fresh'], value: p.ms }),
  experiment_exposure: (p) => ({ parts: [p.key, p.variant] }),
  wellbeing_survey: (p) => ({ parts: [p.answer] }),
  streak_repair: (p) => ({ parts: [p.choice], value: p.previous }),
  discovery: (p) => ({ parts: [p.id, p.mode] }),
};

/** GameAnalytics accepts letters, digits, space and -_.()!? in an id part, 64 characters at most. */
export function gaPart(text: string): string {
  const cleaned = text.replace(/[^A-Za-z0-9\s\-_.()!?]/g, '_').slice(0, 64);
  return cleaned.length > 0 ? cleaned : '_';
}

function finite(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function isEvent<K extends EventName>(event: LoggedEvent, name: K): event is LoggedEvent<K> {
  return event.name === name;
}

export function mapToGameAnalytics(event: LoggedEvent): GaCall {
  if (isEvent(event, 'level_start')) {
    return { kind: 'progression', status: GA_PROGRESSION.start, mode: gaPart(event.props.mode), id: gaPart(event.props.id) };
  }
  if (isEvent(event, 'level_complete')) {
    const { mode, id, stars } = event.props;
    return { kind: 'progression', status: GA_PROGRESSION.complete, mode: gaPart(mode), id: gaPart(id), score: finite(stars) };
  }
  if (isEvent(event, 'level_abandon')) {
    const { mode, id, progress_pct } = event.props;
    return { kind: 'progression', status: GA_PROGRESSION.fail, mode: gaPart(mode), id: gaPart(id), score: finite(progress_pct) };
  }
  const name = event.name as DesignEvent;
  // The table is keyed by the event's own name, so the mapper gets the props that belong to it.
  const mapper = DESIGN[name] as (props: EventProps[DesignEvent]) => { parts: string[]; value?: number };
  const mapped = mapper(event.props as EventProps[DesignEvent]);
  // A design event id has five parts at most.
  const id = [name, ...mapped.parts.map((part) => gaPart(String(part)))].slice(0, 5).join(':');
  return { kind: 'design', id, value: finite(mapped.value) };
}

/** The SDK's limits on custom fields (GAState.MAX_CUSTOM_FIELDS_* in gameanalytics 5.1.0). */
export const GA_FIELD_LIMITS = { count: 50, keyLength: 64, textLength: 256 } as const;

const GA_FIELD_KEY = new RegExp(`^[a-zA-Z0-9_]{1,${GA_FIELD_LIMITS.keyLength}}$`);

export type GaFields = Record<string, string | number>;

/**
 * One value as the SDK will take it. It accepts strings (1 to 256 characters) and numbers, and
 * silently leaves out anything falsy, so a zero cannot be sent as a number: it is left out here
 * on purpose (an absent count reads as zero) rather than sent as the text '0', which would make
 * the field a number in one event and a text in the next. A boolean becomes 'true' or 'false',
 * a text that is too long is cut.
 */
function gaFieldValue(value: unknown): string | number | undefined {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) && value !== 0 ? value : undefined;
  if (typeof value === 'string') return value.length > 0 ? value.slice(0, GA_FIELD_LIMITS.textLength) : undefined;
  return undefined;
}

/**
 * The custom fields of one event: its own properties, then `session`, then the context. That is
 * also the order of precedence (a property of the event is never replaced by a context value of
 * the same name) and the order in which fields give way at the SDK's limit of fifty.
 */
export function gaCustomFields(event: LoggedEvent, context: Readonly<AnalyticsContext>): GaFields {
  const fields: GaFields = {};
  let count = 0;
  for (const source of [event.props, { session: event.session }, context]) {
    for (const [key, raw] of Object.entries(source)) {
      if (count >= GA_FIELD_LIMITS.count) return fields;
      if (hasOwn(fields, key) || !GA_FIELD_KEY.test(key)) continue;
      const value = gaFieldValue(raw);
      if (value === undefined) continue;
      fields[key] = value;
      count += 1;
    }
  }
  return fields;
}

export interface GameAnalyticsOptions {
  gameKey: string;
  secretKey: string;
  playerId: string;
}

/**
 * Starts the SDK (`initialize`) and wraps it. A started SDK reports by itself: its init call
 * leaves here, and a session-start event follows the answer. So the analytics core calls this
 * only at a moment when statistics may be sent, and what follows keeps "off" final from then on.
 */
export function createGameAnalyticsSink(sdk: GameAnalyticsLike, options: GameAnalyticsOptions, inner: GameAnalyticsInner): AnalyticsSink {
  sdk.setEnabledInfoLog?.(false);
  sdk.configureBuild(`web ${GAME.version}`);
  sdk.configureUserId(options.playerId);
  sdk.initialize(options.gameKey, options.secretKey);
  // The init call leaves now, while statistics are on, and not up to 100 ms later, when they may
  // have been switched off again.
  try {
    inner.runQueue();
  } catch {
    /* the SDK's own timer runs the queue */
  }
  // flush() stops the SDK's session (that is how it sends at once); the next event resumes it.
  let stopped = false;

  return {
    event(event, context): void {
      if (stopped) {
        stopped = false;
        sdk.onResume?.();
      }
      const call = mapToGameAnalytics(event);
      const fields = gaCustomFields(event, context);
      if (call.kind === 'progression') sdk.addProgressionEvent(call.status, call.mode, call.id, undefined, call.score, fields);
      else sdk.addDesignEvent(call.id, call.value, fields);
    },
    flush(): void {
      if (stopped) return;
      stopped = true;
      sdk.onStop?.();
    },
    setEnabled(on): void {
      // The flag itself first: with it down, the session-start event that follows the init
      // call's answer is not sent, nor anything queued or stored. The SDK's own call is kept as
      // well; it says the same once the queue reaches it, and is all there is if the inner class
      // should ever be missing.
      try {
        inner.setEnabledEventSubmission(on);
      } finally {
        sdk.setEnabledEventSubmission?.(on);
      }
    },
  };
}

/**
 * Fetches the SDK's file and hands over the factory that starts it. The file alone sends nothing:
 * it sets the SDK up, and the SDK makes no request before `initialize`, which is in the factory.
 */
export async function loadGameAnalytics(options: GameAnalyticsOptions): Promise<SinkFactory> {
  const { gameanalytics: ga } = await import('gameanalytics');
  // The SDK's class of static methods lives in the exported namespace (the default export is its
  // command-queue function, whatever the type declarations say).
  const sdk = ga.GameAnalytics as unknown as GameAnalyticsLike;
  const inner: GameAnalyticsInner = {
    setEnabledEventSubmission: (on) => ga.state.GAState.setEnabledEventSubmission(on),
    runQueue: () => ga.threading.GAThreading.flush(),
  };
  return () => createGameAnalyticsSink(sdk, options, inner);
}
