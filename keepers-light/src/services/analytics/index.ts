import type { Analytics, Clock, KeyValueStore, PlatformId } from '../../contracts/services';
import { createAnalyticsCore } from './core';
import type { SinkSpec } from './core';
import { sdkKeyPrefixes } from './erase';

/**
 * The game's analytics, wired from build-time variables. With no keys set (the default, and every
 * build in this repository) there is no remote sink at all: events fill the local ring buffer and,
 * in development, the console. The SDK of a remote sink is a separate chunk that is fetched only
 * when its keys are set, statistics are on and the browser sends no privacy signal; fetching it
 * starts nothing (see `SinkSpec.load` in ./core).
 */

export interface AnalyticsDeps {
  store: KeyValueStore;
  clock: Clock;
  platform: PlatformId;
  playerId: string;
  session: number;
  /** The saved "anonymous statistics" setting. Default on; setEnabled changes it later. */
  enabled?: boolean;
}

interface PrivacySignals {
  globalPrivacyControl?: unknown;
  doNotTrack?: unknown;
}

/**
 * The browser asks, on the visitor's behalf, not to be tracked: Global Privacy Control, or the
 * older Do Not Track ('1'; some browsers said 'yes'). Either one keeps every remote sink off for
 * the whole visit, whatever the player's own switch says.
 */
export function privacySignal(source?: PrivacySignals): boolean {
  try {
    const signals = source ?? (typeof navigator === 'undefined' ? {} : (navigator as PrivacySignals));
    return signals.globalPrivacyControl === true || signals.doNotTrack === '1' || signals.doNotTrack === 'yes';
  } catch {
    return false;
  }
}

const consoleSink: SinkSpec = {
  name: 'console',
  remote: false,
  load: () => () => ({
    event(event, context): void {
      console.debug(`[analytics] ${event.name}`, event.props, context);
    },
  }),
};

export function createAnalytics(deps: AnalyticsDeps): Analytics {
  const sinks: SinkSpec[] = [];
  if (import.meta.env.DEV) sinks.push(consoleSink);

  const posthogKey = import.meta.env.VITE_POSTHOG_KEY;
  if (posthogKey) {
    const host = import.meta.env.VITE_POSTHOG_HOST || undefined;
    sinks.push({
      name: 'posthog',
      remote: true,
      load: async () => (await import('./posthog')).loadPosthog({ key: posthogKey, host, playerId: deps.playerId }),
    });
  }

  const gameKey = import.meta.env.VITE_GA_GAME_KEY;
  const secretKey = import.meta.env.VITE_GA_SECRET_KEY;
  if (gameKey && secretKey) {
    sinks.push({
      name: 'gameanalytics',
      remote: true,
      load: async () => (await import('./gameanalytics')).loadGameAnalytics({ gameKey, secretKey, playerId: deps.playerId }),
    });
  }

  const analytics = createAnalyticsCore({
    store: deps.store,
    clock: deps.clock,
    session: deps.session,
    sinks,
    privacySignal: privacySignal(),
    enabled: deps.enabled,
    // A function: merely reading the property throws in a sandboxed frame.
    sdkStorage: () => (typeof window === 'undefined' ? null : window.localStorage),
    // Only this build's own entries: another game on the same origin keeps its own.
    sdkKeyPrefixes: sdkKeyPrefixes(gameKey),
  });
  analytics.setContext({ platform: deps.platform });
  return analytics;
}
