import { createBrowserPort, createTimers } from './app/browserPort';
import { countSession, createApp } from './app/controller';
import { FAILURE_NOTE_STYLE, failureText, shortcutFor, unseenBefore } from './app/entry';
import type { TestApi } from './app/ports';
import { computeHint } from './core/hint';
import { createLevelSource } from './core/levelSource';
import { createGameView } from './game';
import { createSaveStore } from './meta/save';
import { createClock, createServices, createStore } from './services';
import { erasedMarkSet } from './services/analytics/erase';
import { createUi } from './ui';

/**
 * The entry point: builds every part once, hands them to the controller, and connects the page
 * (visibility, errors, the first gesture, the keyboard) to it. Nothing here waits for the
 * network, for a permission or for a worker: the first board must never be held up.
 */

declare global {
  interface Window {
    /** The test hook (DESIGN.md section 10). Present only in development, debug mode or with `?e2e=1`. */
    __kl?: TestApi;
    /**
     * Set by the page's own script (index.html): it hands over the record of the page's visibility
     * since its first moment and stops noting. Missing where the host refused that script.
     */
    klTakeVisibility?: () => unknown;
  }
}

/** True while the keys belong to a text field, a time field or a list, not to the board. */
function typingIn(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

function messageOf(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return typeof reason === 'string' ? reason : 'Unhandled rejection';
}

/**
 * The game could not start at all (no canvas, a script blocked): say so instead of showing an
 * empty night. The page's own script may have put up its note already, and takes that note away
 * once the game has drawn into #app, which boot() may have done before it failed: this note
 * takes the place of that one, with its words, and is one the page's script does not know.
 */
function showFailure(): void {
  const previous = document.getElementById('kl-failed');
  const note = document.createElement('p');
  note.textContent = failureText(previous ? previous.textContent : null);
  previous?.remove();
  note.id = 'kl-failed';
  note.setAttribute('role', 'alert');
  note.style.cssText = FAILURE_NOTE_STYLE;
  document.body.appendChild(note);
}

function boot(): void {
  const root = document.getElementById('app') ?? document.body.appendChild(document.createElement('div'));

  const store = createStore();
  // Asked before the services exist: creating the statistics finishes the erase and takes its mark away.
  const erased = erasedMarkSet(store);
  const clock = createClock(store);
  const saves = createSaveStore(store, clock.now, Math.random);
  const session = countSession(saves, clock.now());
  const { services, assignments } = createServices({
    store,
    clock,
    playerId: saves.data.playerId,
    session: session.session,
    sticky: saves.data.ab,
    analyticsEnabled: saves.data.settings.analytics,
  });
  const levels = createLevelSource();
  const timers = createTimers();
  // Until here only the page's own script heard whether the page was hidden: on a slow line that
  // is most of the wait. Its record is taken over (which ends its noting) in the same task in which
  // the game starts listening below, so no change of visibility falls between the two.
  const hiddenNow = document.visibilityState === 'hidden';
  const record = typeof window.klTakeVisibility === 'function' ? window.klTakeVisibility() : null;
  const app = createApp({
    services,
    saves,
    levels,
    computeHint,
    port: createBrowserPort(),
    timers,
    session,
    assignments,
    erased,
    unseen: unseenBefore(record, timers.now(), hiddenNow),
  });

  const launch = services.platform.launchParams();
  if (import.meta.env.DEV || launch.debug || launch.e2e) window.__kl = app.testApi();

  // Listening before the interface and the canvas are built: an error while they start is reported too.
  window.addEventListener('error', (event) => app.reportError(event.message || 'Script error', 'window.onerror'));
  window.addEventListener('unhandledrejection', (event) => app.reportError(messageOf(event.reason), 'unhandledrejection'));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') app.pageHidden();
    else app.pageVisible();
  });
  // Some browsers close a page without ever calling it hidden, and bring one back without calling it visible.
  window.addEventListener('pagehide', () => app.pageHidden());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && document.visibilityState === 'visible') app.pageVisible();
  });
  // A page loaded in the background (a link opened in a new tab, a restored window) hears of no
  // change until it is first shown. It is told how it starts, before the canvas does: the time
  // until then is not time on screen, and it reloads if another copy has played meanwhile.
  if (hiddenNow) app.pageHidden();
  // Another copy of the game on this device (a second tab, the installed app) wrote to storage.
  window.addEventListener('storage', (event) => app.storageChanged(event.key));
  // A challenge link followed while the game is open changes only the fragment: no page load.
  window.addEventListener('hashchange', () => app.linkChanged());

  // Browsers keep audio suspended until the player has done something, and they differ on what
  // counts: a mouse button going down does, a touch only when the finger lifts. They may also take
  // audio away again (a phone call, the lock screen). So every gesture asks, for the life of the
  // page; asking is cheap when audio is already running.
  const unlock = (): void => services.sfx.unlock();
  for (const name of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) {
    window.addEventListener(name, unlock, { capture: true, passive: true });
  }

  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typingIn(event.target)) return;
    if (launch.debug && event.key === '`') {
      app.dispatch({ type: 'debug', action: 'toggle' });
      return;
    }
    const shortcut = shortcutFor(event.key);
    if (!shortcut || app.getState().sheet !== null) return;
    // Held keys repeat: fine for stepping back, never for a restart or a hint.
    if (event.repeat && shortcut !== 'undo') return;
    if (event.key === 'Backspace') event.preventDefault();
    app.shortcut(shortcut);
  });

  const ui = createUi(root, app, app.dispatch);
  const view = createGameView(ui.stage, { sfx: services.sfx, haptics: services.haptics });
  app.start(view);
}

try {
  boot();
} catch (error) {
  showFailure();
  throw error;
}
