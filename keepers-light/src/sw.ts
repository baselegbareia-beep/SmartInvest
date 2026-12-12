import { cleanupOutdatedCaches, getCacheKeyForURL, matchPrecache, precache } from 'workbox-precaching';
import type { PrecacheEntry } from 'workbox-precaching';
import { MS_PER_DAY } from './config/game';
import {
  REMINDER_BODY,
  REMINDER_TAG,
  REMINDER_TITLE,
  localDayNumber,
  nightNumber,
  readSentRecord,
  readWorkerState,
  shouldNotify,
  writeSentRecord,
} from './services/reminderState';
import { SKIP_WAITING } from './services/workerMessages';

/**
 * The service worker of the web build.
 *
 * Offline: the whole app shell (HTML, scripts, styles, fonts, icons) is precached at install, so
 * the game opens with no network after the first visit, whatever query string or fragment it is
 * opened with.
 *
 * Updates: a new worker installs in the background and then WAITS. It takes over only when the
 * page sends `{ type: 'SKIP_WAITING' }`, which the game does when the player accepts the update.
 *
 * Reminders: on a `periodicsync` wake-up the worker reads the player's choice from the Cache API
 * and shows at most one notification a night (see shouldNotify in services/reminderState.ts).
 */

// The project is type-checked with the DOM library, which does not describe a worker's global
// scope. These are the few members used here.
interface WaitableEvent {
  waitUntil(work: Promise<unknown>): void;
}
interface FetchRequestEvent extends WaitableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response> | Response): void;
}
interface MessageFromPage extends WaitableEvent {
  readonly data: unknown;
}
interface PeriodicSyncWake extends WaitableEvent {
  readonly tag: string;
}
interface NotificationTap extends WaitableEvent {
  readonly notification: Notification;
}
interface GameWindow {
  readonly url: string;
  readonly visibilityState: DocumentVisibilityState;
  focus(): Promise<unknown>;
  navigate(url: string): Promise<GameWindow | null>;
}
interface WorkerScope {
  readonly registration: ServiceWorkerRegistration;
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<GameWindow[]>;
    openWindow(url: string): Promise<unknown>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'activate', listener: (event: WaitableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchRequestEvent) => void): void;
  addEventListener(type: 'message', listener: (event: MessageFromPage) => void): void;
  addEventListener(type: 'periodicsync', listener: (event: PeriodicSyncWake) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: NotificationTap) => void): void;
}

const sw = self as unknown as WorkerScope;
const scope = sw.registration.scope;

// --- App shell ------------------------------------------------------------------------------

// The build replaces `self.__WB_MANIFEST` with the list of files and their revisions.
precache((self as unknown as { __WB_MANIFEST: Array<PrecacheEntry | string> }).__WB_MANIFEST);
cleanupOutdatedCaches();

const SHELL = new URL('index.html', scope).href;

sw.addEventListener('activate', (event) => {
  // Take control of the page that installed the worker, so the first visit already works offline.
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  // Query strings (?source=installed, ?e2e=1) never change which file is meant.
  const file = url.origin + url.pathname;

  // The game is one page at the root of the scope. Its URLs are relative, so index.html served for
  // a deeper address would not find its files: such addresses, and every file that is not part of
  // the shell, go to the network untouched.
  const opensGame = request.mode === 'navigate' && file === scope;
  const target = getCacheKeyForURL(file) ? file : opensGame ? SHELL : null;
  if (target) event.respondWith(matchPrecache(target).then((cached) => cached ?? fetch(request)));
});

sw.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown } | null;
  if (data?.type === SKIP_WAITING) event.waitUntil(sw.skipWaiting());
});

// --- Daily reminder -------------------------------------------------------------------------

async function remind(): Promise<void> {
  const state = await readWorkerState(scope);
  const sent = await readSentRecord(scope);
  const now = Date.now() + (state?.dayOffset ?? 0) * MS_PER_DAY;
  const local = new Date(now);
  const tonight = nightNumber(now);
  const localDay = localDayNumber(local);

  if (!shouldNotify({ state, localHour: local.getHours(), localMinute: local.getMinutes(), tonight, localDay, sent })) return;
  if (Notification.permission !== 'granted') return;
  // The player is looking at the game right now: they do not need to be told it is there.
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (windows.some((client) => client.url.startsWith(scope) && client.visibilityState === 'visible')) return;

  await sw.registration.showNotification(REMINDER_TITLE, {
    body: REMINDER_BODY,
    // One tag: a new reminder replaces an unread one instead of stacking.
    tag: REMINDER_TAG,
    icon: new URL('icons/icon-192.png', scope).href,
  });
  await writeSentRecord(scope, { night: tonight, localDay });
}

sw.addEventListener('periodicsync', (event) => {
  if (event.tag === REMINDER_TAG) event.waitUntil(remind().catch(() => undefined));
});

/**
 * A tapped reminder always lands on `?source=notification`, so the game counts the visit the same
 * way whether it was closed or waiting in the background. (A game in the background has saved
 * its state when it was hidden; loading it afresh also brings tonight's board if the night
 * changed meanwhile.)
 */
async function openGame(): Promise<void> {
  const target = new URL('./?source=notification', scope).href;
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = windows.find((client) => client.url.startsWith(scope));
  if (!open) {
    await sw.clients.openWindow(target);
    return;
  }
  // Only a window this worker controls can be navigated; any other is simply brought forward.
  const shown = await open.navigate(target).catch(() => null);
  await (shown ?? open).focus();
}

sw.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(openGame().catch(() => undefined));
});
