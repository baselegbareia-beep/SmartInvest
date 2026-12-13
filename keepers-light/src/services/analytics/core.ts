import { GAME } from '../../config/game';
import type { EventName, EventProps, LoggedEvent } from '../../contracts/events';
import type { Analytics, Clock, KeyValueStore } from '../../contracts/services';

/**
 * The analytics facade. `track` stamps an event, keeps it in a local ring buffer and forwards it
 * to every sink. Sinks never see each other and a sink that throws is cut off from the game: the
 * failure is swallowed here, the other sinks still get the event.
 *
 * Two kinds of sink exist. Local sinks (the ring buffer, the development console) stay on this
 * device and always run. Remote sinks send data elsewhere: they run only while the player's
 * "anonymous statistics" setting is on AND the browser sends no privacy signal (Global Privacy
 * Control or Do Not Track). A remote sink's SDK is not even loaded until both hold, and a sink
 * that is loaded is told the moment either stops holding: its `setEnabled(false)` must leave
 * nothing waiting to be sent.
 */

export type AnalyticsContext = Record<string, string | number | boolean>;

export interface AnalyticsSink {
  event(event: LoggedEvent, context: Readonly<AnalyticsContext>): void;
  /** The page is being hidden: send whatever is buffered. */
  flush?(): void;
  /**
   * The player's setting turned this sink off or on again. After `false` the sink sends nothing,
   * not even what it had already accepted; after `true` it carries on with later events.
   */
  setEnabled?(on: boolean): void;
}

export interface SinkSpec {
  name: string;
  /** Remote sinks obey setEnabled(false) and the browser's privacy signal. */
  remote: boolean;
  /** Called at most once, the first time the sink is needed. May resolve later (a lazy SDK). */
  load(): AnalyticsSink | Promise<AnalyticsSink>;
}

export interface AnalyticsCoreDeps {
  store: KeyValueStore;
  clock: Clock;
  /** The session number at start; `setSession` moves it on without a page load. */
  session: number;
  sinks: SinkSpec[];
  /** The browser asks not to be tracked (see `privacySignal` in ./index). Fixed for the visit. */
  privacySignal: boolean;
  /** The "anonymous statistics" setting at start. Default on; the app sets the saved value. */
  enabled?: boolean;
}

export const RING_CAPACITY = 200;
/** Events waiting for a sink whose SDK is still loading. Older ones are dropped beyond this. */
export const PENDING_CAPACITY = 100;

interface Slot {
  spec: SinkSpec;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  sink: AnalyticsSink | null;
  pending: Array<{ event: LoggedEvent; context: AnalyticsContext }>;
}

function isLoggedEvent(value: unknown): value is LoggedEvent {
  if (value === null || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.name === 'string' &&
    typeof entry.at === 'number' &&
    typeof entry.session === 'number' &&
    entry.props !== null &&
    typeof entry.props === 'object'
  );
}

/** The stored ring buffer, oldest first; anything unreadable gives an empty list. */
export function readEventLog(store: KeyValueStore): LoggedEvent[] {
  try {
    const parsed: unknown = JSON.parse(store.get(GAME.storage.eventLog) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isLoggedEvent).slice(-RING_CAPACITY) : [];
  } catch {
    return [];
  }
}

function isThenable(value: AnalyticsSink | Promise<AnalyticsSink>): value is Promise<AnalyticsSink> {
  return typeof (value as Promise<AnalyticsSink>).then === 'function';
}

export function createAnalyticsCore(deps: AnalyticsCoreDeps): Analytics {
  const { store, clock } = deps;
  let session = deps.session;
  const ring = readEventLog(store);
  let ringDirty = false;
  let enabled = deps.enabled ?? true;
  let context: AnalyticsContext = {};
  const slots: Slot[] = deps.sinks.map((spec) => ({ spec, state: 'idle', sink: null, pending: [] }));

  const allowed = (slot: Slot): boolean => !slot.spec.remote || (enabled && !deps.privacySignal);

  function guarded(action: () => void): void {
    try {
      action();
    } catch {
      /* a broken sink must never reach the game or the other sinks */
    }
  }

  function ready(slot: Slot, sink: AnalyticsSink): void {
    slot.sink = sink;
    slot.state = 'ready';
    const waiting = slot.pending;
    slot.pending = [];
    if (!allowed(slot)) {
      guarded(() => sink.setEnabled?.(false));
      return;
    }
    for (const item of waiting) guarded(() => sink.event(item.event, item.context));
  }

  function fail(slot: Slot): void {
    slot.state = 'failed';
    slot.pending = [];
  }

  function ensureLoaded(slot: Slot): void {
    if (slot.state !== 'idle') return;
    slot.state = 'loading';
    try {
      const loaded = slot.spec.load();
      if (isThenable(loaded)) {
        loaded.then(
          (sink) => ready(slot, sink),
          () => fail(slot),
        );
      } else {
        ready(slot, loaded);
      }
    } catch {
      fail(slot);
    }
  }

  function forward(slot: Slot, event: LoggedEvent): void {
    if (!allowed(slot)) return;
    ensureLoaded(slot);
    const sink = slot.sink;
    if (slot.state === 'ready' && sink) {
      guarded(() => sink.event(event, context));
    } else if (slot.state === 'loading') {
      slot.pending.push({ event, context });
      if (slot.pending.length > PENDING_CAPACITY) slot.pending.shift();
    }
  }

  return {
    track<K extends EventName>(name: K, props: EventProps[K]): void {
      let event: LoggedEvent;
      try {
        event = { name, props: { ...props }, at: clock.now(), session };
      } catch {
        return;
      }
      ring.push(event);
      if (ring.length > RING_CAPACITY) ring.splice(0, ring.length - RING_CAPACITY);
      ringDirty = true;
      for (const slot of slots) forward(slot, event);
    },

    setEnabled(on): void {
      if (on === enabled) return;
      enabled = on;
      for (const slot of slots) {
        if (!slot.spec.remote) continue;
        if (!on) slot.pending = [];
        const sink = slot.sink;
        // Under the privacy signal a remote sink stays off whatever the setting says.
        if (sink && !deps.privacySignal) guarded(() => sink.setEnabled?.(on));
      }
    },

    setContext(next): void {
      // A new object each time: events already queued keep the context they were tracked with.
      context = { ...context, ...next };
    },

    setSession(next): void {
      session = next;
    },

    flush(): void {
      if (ringDirty) {
        ringDirty = false;
        try {
          store.set(GAME.storage.eventLog, JSON.stringify(ring));
        } catch {
          /* an event that cannot be serialised is not worth losing the session over */
        }
      }
      for (const slot of slots) {
        const sink = slot.sink;
        if (sink && allowed(slot)) guarded(() => sink.flush?.());
      }
    },

    recent: () => ring.slice(),

    sinks: () => ['local', ...slots.filter((slot) => slot.state !== 'failed' && allowed(slot)).map((slot) => slot.spec.name)],

    // Decided by the build and the browser alone, so the privacy text built from it cannot change
    // while the player reads it: neither the switch nor an SDK that failed to load moves it.
    remoteSinks: () => (deps.privacySignal ? [] : slots.filter((slot) => slot.spec.remote).map((slot) => slot.spec.name)),

    forget(): void {
      ring.length = 0;
      ringDirty = false;
      store.remove(GAME.storage.eventLog);
    },
  };
}
