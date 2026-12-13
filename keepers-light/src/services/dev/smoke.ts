import type { ReminderState, Services } from '../../contracts/services';
import { createClock, createServices, createStore } from '../index';

/**
 * A page for checking the services by hand and from Playwright, without the game: what this
 * browser offers, what the platform reports, and buttons for the things that need a tap.
 * Used by the build check (the worker installs, the page works offline, reminders are wired).
 */

declare global {
  interface Window {
    __klSmoke?: { services: Services; assignments: Record<string, string>; report(): Record<string, unknown> };
  }
}

const store = createStore();
const clock = createClock(store);
const { services, assignments } = createServices({ store, clock, playerId: 'smoke-player', session: 1, sticky: {} });
const { analytics, config, platform, reminders } = services;

let lastAction = 'none';
let updateReady = false;
let installAvailable = false;

function report(): Record<string, unknown> {
  return {
    storePersistent: store.persistent,
    now: new Date(clock.now()).toISOString(),
    dayOffset: clock.dayOffset(),
    platform: platform.id,
    capabilities: platform.capabilities,
    launch: platform.launchParams(),
    shareUrl: platform.shareUrl('watch_challenge', 'ABCD-1234'),
    gameLink: platform.shareUrl('game_link'),
    canInstall: platform.canInstall(),
    installAvailable,
    updateReady,
    workerControlsPage: typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null,
    analyticsSinks: analytics.sinks(),
    remoteSinks: analytics.remoteSinks(),
    fetchesSettingsFile: config.fetchesFile,
    recentEvents: analytics.recent().length,
    variants: config.variants,
    assignments,
    juice: config.tunables.juice,
    reminderCapability: reminders.capability(),
    reminderPermission: reminders.permission(),
    lastAction,
  };
}

const output = document.getElementById('report');
function render(): void {
  if (output) output.textContent = JSON.stringify(report(), null, 2);
}

function button(label: string, action: () => unknown): void {
  const element = document.createElement('button');
  element.textContent = label;
  element.addEventListener('click', () => {
    void Promise.resolve(action())
      .then((result) => {
        lastAction = `${label}: ${String(result)}`;
      })
      .catch((error: unknown) => {
        lastAction = `${label} failed: ${String(error)}`;
      })
      .finally(render);
  });
  document.getElementById('actions')?.append(element);
}

const reminderState: ReminderState = { enabled: true, hour: 0, minute: 0, lastCompletedNight: null };

button('Track an event', () => {
  analytics.track('map_view', { houses_lit: 3 });
  analytics.flush();
  return analytics.recent().length;
});
button('Reminders on (00:00)', async () => {
  const result = await reminders.enable(reminderState.hour, reminderState.minute);
  if (result === 'enabled') reminders.sync(reminderState);
  return result;
});
button('Reminders off', () => reminders.disable().then(() => 'off'));
button('Calendar file', async () => {
  const file = reminders.calendarFile(19, 30);
  return file ? await file.text() : 'no file on this platform';
});
button('Install', () => platform.promptInstall());

platform.onInstallAvailable(() => {
  installAvailable = true;
  render();
});
platform.onUpdateReady((apply) => {
  updateReady = true;
  button('Apply the update', () => {
    apply();
    return 'reloading';
  });
  render();
});
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', render);
}

window.__klSmoke = { services, assignments, report };
void platform.init().then(render);
render();
