import type { AnalyticsSink, SinkFactory } from './core';

/**
 * PostHog, set up so that an event leaves with the game's own properties and nothing else.
 *
 * What the client is told not to do: no autocapture, no page views, no session recording, no
 * surveys, no feature-flag calls, no cookies and nothing kept in the browser (identity lives in
 * memory and is the game's own anonymous player id), no person profiles.
 *
 * What an event carries is decided by an allow-list, not a deny list. The client adds some forty
 * properties of its own to every event (the page address, the address the session began on, the
 * referrer, the user agent, the screen, the time zone, and whatever a later version invents).
 * Its `before_send` hook rebuilds each event here from the properties the game itself passed plus
 * the names in `POSTHOG_KEPT`, so an unknown property is dropped by default. Every event also
 * says `$geoip_disable`, which asks the service not to derive a place from the address the
 * request came from. (The request itself still comes from that address and names the site's
 * origin in its Referer header, as every request a page makes does.)
 *
 * Switching statistics off stops sending at once. The hook cannot do that alone: the client runs
 * it when an event is captured, not when a request goes out, so it never sees what is already
 * waiting. Two things together do:
 * - Events are not batched (`request_batching: false`): the client sends each one as it is
 *   captured, so it never holds a queue that a later flush or a page unload could still send.
 * - While off, the sink captures nothing, the hook drops whatever else reaches it, and the
 *   client's own `__loaded` flag is lowered. Every request the client makes, a retry of one that
 *   failed included, passes one dispatcher that drops requests while that flag is down.
 * The client's own opt-out is not used: it would write a marker to localStorage.
 */

/** One event as the client hands it to `before_send` (the fields of its CaptureResult used here). */
export interface PosthogEvent {
  uuid?: string;
  event: string;
  properties: Record<string, unknown>;
  timestamp?: Date;
}

export type PosthogHook = (captured: PosthogEvent | null) => PosthogEvent | null;

/** The part of the PostHog client this sink uses, so tests can pass a fake. */
export interface PosthogLike {
  init(token: string, config: Record<string, unknown>): unknown;
  capture(event: string, properties?: Record<string, unknown>): unknown;
  /**
   * True once `init` has run. The client's request dispatcher and its `capture` both do nothing
   * while it is false, which is what makes "off" final for requests waiting to be retried.
   * (Declared in the client's public types; tests/unit/services pin the dispatcher's check.)
   */
  __loaded?: boolean;
}

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';

/**
 * The only properties of the client's own that leave: the project key and the anonymous id (the
 * service rejects an event without them) and the name and version of the client library (so the
 * service can tell which format it is reading). None of them describes the visitor.
 */
export const POSTHOG_KEPT: readonly string[] = ['token', 'distinct_id', '$lib', '$lib_version'];

/** Set on every event: never build a person profile, never look the request's address up. */
const POSTHOG_FORCED: Readonly<Record<string, boolean>> = { $process_person_profile: false, $geoip_disable: true };

/** A game property may not pose as one of the client's: those names are the allow-list's to set. */
function isOwnName(name: string): boolean {
  return !name.startsWith('$') && !POSTHOG_KEPT.includes(name);
}

/**
 * The event as it leaves: `own` (what the game passed to `capture`), the kept client properties
 * and the forced ones. Person updates (`$set`, `$set_once`, `$unset`) are not carried over.
 */
export function posthogOutgoing(captured: PosthogEvent, own: Readonly<Record<string, unknown>>): PosthogEvent {
  const properties: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(own)) {
    if (isOwnName(name)) properties[name] = value;
  }
  for (const name of POSTHOG_KEPT) {
    if (name in captured.properties) properties[name] = captured.properties[name];
  }
  Object.assign(properties, POSTHOG_FORCED);
  return { uuid: captured.uuid, event: captured.event, properties, timestamp: captured.timestamp };
}

export function posthogConfig(host: string, playerId: string, beforeSend: PosthogHook): Record<string, unknown> {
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
    // One request per event, sent as it is captured: nothing waits in the client.
    request_batching: false,
    before_send: beforeSend,
    bootstrap: { distinctID: playerId, isIdentifiedID: false },
  };
}

export interface PosthogOptions {
  key: string;
  /** Default: DEFAULT_POSTHOG_HOST. */
  host?: string;
  playerId: string;
}

interface OwnEvent {
  name: string;
  properties: Record<string, unknown>;
}

/** Starts the client (`init`) and wraps it. The analytics core calls this only while statistics may be sent. */
export function createPosthogSink(client: PosthogLike, options: PosthogOptions): AnalyticsSink {
  let on = true;
  /** The game's event being captured right now: the hook runs inside `capture`, synchronously. */
  let own: OwnEvent | null = null;

  // Only an event the game is capturing right now passes. One the client makes up by itself
  // (none is configured, a later version might) or anything that reaches the hook while
  // statistics are off finds no capture of the game's under way, and is dropped.
  const beforeSend: PosthogHook = (captured) => {
    if (own === null || captured === null || captured.event !== own.name) return null;
    return posthogOutgoing(captured, own.properties);
  };

  client.init(options.key, posthogConfig(options.host ?? DEFAULT_POSTHOG_HOST, options.playerId, beforeSend));
  // Only a client that really started is switched: raising the flag on one whose `init` refused
  // would make it look initialised.
  const started = client.__loaded === true;

  return {
    event(event, context): void {
      if (!on) return;
      own = { name: event.name, properties: { ...context, ...event.props, session: event.session } };
      try {
        client.capture(event.name, own.properties);
      } finally {
        own = null;
      }
    },
    setEnabled(next): void {
      on = next;
      if (started) client.__loaded = next;
    },
  };
}

/**
 * Fetches the client's file and hands over the factory that starts it. The file alone starts
 * nothing: it defines a client that does not run until `init`, and `init` is in the factory.
 */
export async function loadPosthog(options: PosthogOptions): Promise<SinkFactory> {
  // The slim build that never downloads further scripts: nothing but capture is needed.
  const module = await import('posthog-js/dist/module.slim.no-external');
  const client = module.default as unknown as PosthogLike;
  return () => createPosthogSink(client, options);
}
