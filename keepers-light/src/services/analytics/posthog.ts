import type { AnalyticsSink } from './core';

/**
 * PostHog, set up to collect the minimum: the game's own events and nothing else. No autocapture,
 * no page views, no session recording, no surveys, no feature-flag calls, no cookies and nothing
 * kept in the browser (identity lives in memory and is the game's own anonymous player id), no
 * person profiles, no page address, no referrer and no full user-agent string.
 *
 * Switching statistics off needs no call into the client: the facade stops forwarding events and
 * the client collects nothing by itself. (Its own opt-out would write a marker to localStorage.)
 */

/** The part of the PostHog client this sink uses, so tests can pass a fake. */
export interface PosthogLike {
  init(token: string, config: Record<string, unknown>): unknown;
  capture(event: string, properties?: Record<string, unknown>): unknown;
  /** What the client itself runs when the page goes away: sends queued batches by beacon. */
  _handle_unload?(): void;
}

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';

export function posthogConfig(host: string, playerId: string): Record<string, unknown> {
  return {
    api_host: host,
    autocapture: false,
    rageclick: false,
    capture_pageview: false,
    capture_pageleave: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_performance: false,
    capture_exceptions: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_surveys_automatic_display: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    disable_external_dependency_loading: true,
    // No call for flags or remote settings: every feature stays as configured here.
    advanced_disable_flags: true,
    persistence: 'memory',
    person_profiles: 'never',
    save_referrer: false,
    save_campaign_params: false,
    respect_dnt: true,
    property_denylist: [
      '$current_url',
      '$pathname',
      '$host',
      '$referrer',
      '$referring_domain',
      '$initial_current_url',
      '$initial_pathname',
      '$initial_referrer',
      '$initial_referring_domain',
      '$raw_user_agent',
    ],
    bootstrap: { distinctID: playerId, isIdentifiedID: false },
  };
}

export interface PosthogOptions {
  key: string;
  /** Default: DEFAULT_POSTHOG_HOST. */
  host?: string;
  playerId: string;
}

export function createPosthogSink(client: PosthogLike, options: PosthogOptions): AnalyticsSink {
  client.init(options.key, posthogConfig(options.host ?? DEFAULT_POSTHOG_HOST, options.playerId));
  return {
    event(event, context): void {
      client.capture(event.name, { ...context, ...event.props, session: event.session });
    },
    flush(): void {
      client._handle_unload?.();
    },
  };
}

export async function loadPosthogSink(options: PosthogOptions): Promise<AnalyticsSink> {
  // The slim build that never downloads further scripts: nothing but capture is needed.
  const module = await import('posthog-js/dist/module.slim.no-external');
  return createPosthogSink(module.default as unknown as PosthogLike, options);
}
