import { GAME } from '../../config/game';
import type { EventName, EventProps, LoggedEvent } from '../../contracts/events';
import type { Analytics, Clock, KeyValueStore } from '../../contracts/services';
import { markErased, removeSdkEntries, settleErase, type SdkStorage } from './erase';

/**
 * The analytics facade. `track` stamps an event, keeps it in a local ring buffer and forwards it
 * to every sink. Sinks never see each other and a sink that throws is cut off from the game: the
 * failure is swallowed here, the other sinks still get the event.
 *
 * Two kinds of sink exist. Local sinks (the ring buffer, the development console) stay on this
 * device and always run. Remote sinks send data elsewhere: they run only while the player's
 * "anonymous statistics" setting is on AND the browser sends no privacy signal (Global Privacy
 * Control or Do Not Track). While either fails, a remote sink is **allowed** nothing:
 *
 * - Its SDK file is not asked for until an event is tracked while it is allowed.
 * - Loading the file starts nothing: `load()` hands over a factory, and the factory (which starts
 *   the SDK) is called only for an event that is being handed over at a moment when the sink is
 *   allowed. An SDK that starts reports the visit by itself, so a file that arrives after the
 *   switch went off is kept and not started; it is started by the first event after statistics
 *   are switched on again, never by the switch itself.
 * - A sink that is built is told the moment the setting changes: its `setEnabled(false)` must
 *   leave nothing waiting to be sent.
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

/**
 * Builds a sink and starts whatever it wraps (an SDK's `init`). Called at most once, and for a
 * remote sink only at a moment when it is allowed.
 */
export type SinkFactory = () => AnalyticsSink;

export interface SinkSpec {
  name: string;
  /** Remote sinks obey setEnabled(false) and the browser's privacy signal. */
  remote: boolean;
  /**
   * Fetches what the sink needs (a lazy SDK file) and hands over its factory. Called at most
   * once, the first time an event is due to the sink. Must start nothing and send nothing: by the
   * time a file arrives the player may have switched statistics off.
   */
  load(): SinkFactory | Promise<SinkFactory>;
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
  /**
   * The browser storage a statistics SDK keeps its own entries in (localStorage), opened when it
   * is needed. After "Erase progress" those entries are removed: see ./erase. Left out where no
   * SDK could have stored anything (plain Node).
   */
  sdkStorage?: () => SdkStorage | null | undefined;
  /** How the names of this build's SDK entries begin (sdkKeyPrefixes in ./erase). Default none. */
  sdkKeyPrefixes?: readonly string[];
}

export const RING_CAPACITY = 200;
/** Events waiting for a sink whose SDK is still loading. Older ones are dropped beyond this. */
export const PENDING_CAPACITY = 100;

interface Slot {
  spec: SinkSpec;
  /**
   * idle: the file was never asked for. loading: asked for, not here yet. loaded: the file is
   * here (`factory`) and nothing is started. ready: the sink is built (`sink`). failed: the load
   * or the factory threw, or progress was erased (forget); the sink is out for the visit.
   */
  state: 'idle' | 'loading' | 'loaded' | 'ready' | 'failed';
  factory: SinkFactory | null;
  sink: AnalyticsSink | null;
  /** Events tracked while the file is on its way. */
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

function isThenable(value: SinkFactory | Promise<SinkFactory>): value is Promise<SinkFactory> {
  return typeof (value as Promise<SinkFactory>).then === 'function';
}

export function createAnalyticsCore(deps: AnalyticsCoreDeps): Analytics {
  const { store, clock } = deps;
  // First of all: after "Erase progress" in the page before this one, what an SDK kept of the
  // erased player is removed here, before a sink exists that could start one.
  const sdkPrefixes = deps.sdkKeyPrefixes ?? [];
  settleErase(store, deps.sdkStorage, sdkPrefixes);
  let session = deps.session;
  const ring = readEventLog(store);
  let ringDirty = false;
  let enabled = deps.enabled ?? true;
  let context: AnalyticsContext = {};
  const slots: Slot[] = deps.sinks.map((spec) => ({ spec, state: 'idle', factory: null, sink: null, pending: [] }));

  const allowed = (slot: Slot): boolean => !slot.spec.remote || (enabled && !deps.privacySignal);

  function guarded(action: () => void): void {
    try {
      action();
    } catch {
      /* a broken sink must never reach the game or the other sinks */
    }
  }

  /** The slot is out for the visit. What waited for it is let go; it is in the local log. */
  function fail(slot: Slot): void {
    slot.state = 'failed';
    slot.pending = [];
  }

  /**
   * Hands one event to the slot's sink, building the sink first if its file is here and it was
   * never built. The only place a factory is called, and callers come here only while the slot
   * is allowed: a remote sink is never started at a moment when it may not send.
   */
  function deliver(slot: Slot, event: LoggedEvent, eventContext: AnalyticsContext): void {
    const factory = slot.factory;
    if (slot.state === 'loaded' && factory) {
      slot.factory = null;
      try {
        slot.sink = factory();
        slot.state = 'ready';
      } catch {
        fail(slot);
      }
    }
    const sink = slot.sink;
    if (sink) guarded(() => sink.event(event, eventContext));
  }

  /**
   * The slot's file is here. Nothing is started unless an event is waiting for it, and events
   * wait only while the slot is allowed: switching statistics off empties the queue (setEnabled).
   * So a file that arrives after the switch went off finds nothing to deliver, the factory is
   * kept, and the next event after statistics are switched on again builds the sink.
   */
  function arrived(slot: Slot, factory: SinkFactory): void {
    // Progress was erased while the file was on its way: it is not kept, so nothing can start it.
    if (slot.state !== 'loading') return;
    slot.factory = factory;
    slot.state = 'loaded';
    const waiting = slot.pending;
    slot.pending = [];
    for (const item of waiting) deliver(slot, item.event, item.context);
  }

  function ensureLoaded(slot: Slot): void {
    if (slot.state !== 'idle') return;
    slot.state = 'loading';
    try {
      const loaded = slot.spec.load();
      if (isThenable(loaded)) {
        loaded.then(
          (factory) => arrived(slot, factory),
          () => fail(slot),
        );
      } else {
        arrived(slot, loaded);
      }
    } catch {
      fail(slot);
    }
  }

  function forward(slot: Slot, event: LoggedEvent): void {
    if (!allowed(slot)) return;
    ensureLoaded(slot);
    if (slot.state === 'loading') {
      slot.pending.push({ event, context });
      if (slot.pending.length > PENDING_CAPACITY) slot.pending.shift();
    } else {
      deliver(slot, event, context);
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
        // Nothing tracked before the switch went off is sent later, and nothing is left for
        // which a file that is still on its way would be started when it arrives (see arrived).
        if (!on) slot.pending = [];
        // Only a sink that is built has anything to be told. One whose file is still on its way,
        // or here and not started, hears nothing: switching on starts no SDK, the next event does.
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

    flush(options): void {
      // `localLog: false` (a copy that another copy has saved over): the stored log is the other
      // copy's to write, perhaps a new player's after an erase. The ring stays as it is, unwritten.
      if (ringDirty && options?.localLog !== false) {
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
      // Nothing more goes out in the erased player's name from this page, whatever the switch
      // says later: every remote sink is let go at once and for good. A running SDK is switched
      // off through its own flag (setEnabled, as the switch does it), so that not even its
      // session end leaves as the page closes; a file on its way is not kept when it arrives.
      // The page that follows starts its own SDK for the new player.
      for (const slot of slots) {
        if (!slot.spec.remote) continue;
        const sink = slot.sink;
        slot.state = 'failed';
        slot.pending = [];
        slot.factory = null;
        slot.sink = null;
        if (sink) guarded(() => sink.setEnabled?.(false));
      }
      // An SDK's file may still write its entries as the page closes, so the mark has the page
      // load that follows remove them once more, before it starts any SDK.
      markErased(store);
      removeSdkEntries(deps.sdkStorage, sdkPrefixes);
    },
  };
}
