import type { Analytics, Clock, KeyValueStore, PlatformId } from '../../contracts/services';
import { createAnalyticsCore } from './core';
import type { SinkSpec } from './core';

/**
 * The game's analytics, wired from build-time variables. With no keys set (the default, and every
 * build in this repository) there is no remote sink at all: events fill the local ring buffer and,
 * in development, the console. The SDK of a remote sink is a separate chunk that is fetched only
 * when its keys are set, statistics are on and the browser sends no privacy signal.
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

/** The browser's Global Privacy Control signal: the visitor asks not to be tracked. */
export function privacySignal(): boolean {
  try {
    return typeof navigator !== 'undefined' && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
  } catch {
    return false;
  }
}

const consoleSink: SinkSpec = {
  name: 'console',
  remote: false,
  load: () => ({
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
      load: async () => (await import('./posthog')).loadPosthogSink({ key: posthogKey, host, playerId: deps.playerId }),
    });
  }

  const gameKey = import.meta.env.VITE_GA_GAME_KEY;
  const secretKey = import.meta.env.VITE_GA_SECRET_KEY;
  if (gameKey && secretKey) {
    sinks.push({
      name: 'gameanalytics',
      remote: true,
      load: async () => (await import('./gameanalytics')).loadGameAnalyticsSink({ gameKey, secretKey, playerId: deps.playerId }),
    });
  }

  const analytics = createAnalyticsCore({
    store: deps.store,
    clock: deps.clock,
    session: deps.session,
    sinks,
    privacySignal: privacySignal(),
    enabled: deps.enabled,
  });
  analytics.setContext({ platform: deps.platform });
  return analytics;
}
