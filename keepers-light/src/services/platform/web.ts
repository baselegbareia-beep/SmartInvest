import type { Platform, PlatformCapabilities } from '../../contracts/services';
import { SKIP_WAITING } from '../workerMessages';
import { hasWebShare, isFramed, plainPlatform, probe } from './shared';

/**
 * The plain web and the installed PWA: the install prompt, the service worker and its updates.
 * A new version never takes over by itself: the waiting worker activates only when the player
 * accepts the update, and only then does the page reload.
 */

/** Chrome's install prompt event; it is not in the DOM typings. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** What this browser, this frame and this build can do. */
function detectWebCapabilities(): PlatformCapabilities {
  const topLevel = !isFramed();
  return {
    // Only production builds ship a worker, and a framed game must not install one for its host.
    serviceWorker:
      import.meta.env.PROD &&
      topLevel &&
      probe(() => typeof navigator !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext, false),
    notifications: topLevel && probe(() => typeof Notification === 'function', false),
    fileDownload: probe(
      () =>
        typeof document !== 'undefined' &&
        typeof Blob === 'function' &&
        typeof URL.createObjectURL === 'function' &&
        'download' in document.createElement('a'),
      false,
    ),
    externalLinks: true,
    webShare: hasWebShare(),
  };
}

/**
 * Calls `onWaiting` each time a new worker has installed and waits to replace the one in control.
 * A first install (no worker in control yet) is not an update and is not reported.
 */
export function watchForUpdates(registration: ServiceWorkerRegistration, container: ServiceWorkerContainer, onWaiting: () => void): void {
  const report = (): void => {
    if (registration.waiting && container.controller) onWaiting();
  };
  const follow = (worker: ServiceWorker | null): void => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') report();
    });
  };
  report();
  follow(registration.installing);
  registration.addEventListener('updatefound', () => follow(registration.installing));
}

export function createWebPlatform(): Platform {
  const capabilities = detectWebCapabilities();

  // --- Install ------------------------------------------------------------------------------
  let installPrompt: InstallPromptEvent | null = null;
  const installListeners: Array<() => void> = [];

  // --- Update -------------------------------------------------------------------------------
  let registration: ServiceWorkerRegistration | null = null;
  let updateWaiting = false;
  let applying = false;
  const updateListeners: Array<(apply: () => void) => void> = [];

  function quietly(action: () => void): void {
    try {
      action();
    } catch {
      /* a listener's own failure is not the platform's to pass on */
    }
  }

  function applyUpdate(): void {
    if (applying) return;
    applying = true;
    const waiting = registration?.waiting;
    if (!waiting) {
      // Another tab already let the new worker in: a reload is all that is left to do.
      location.reload();
      return;
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
    waiting.postMessage({ type: SKIP_WAITING });
  }

  function announceUpdate(): void {
    updateWaiting = true;
    for (const listener of updateListeners) quietly(() => listener(applyUpdate));
  }

  /**
   * Another tab accepted the update: this one now runs old code beside a new worker. It reloads
   * the next time it is out of sight, so nothing changes under the player's eyes.
   */
  function reloadWhenHidden(): void {
    const reloadIfHidden = (): void => {
      if (document.visibilityState === 'hidden') location.reload();
    };
    document.addEventListener('visibilitychange', reloadIfHidden);
    reloadIfHidden();
  }

  async function registerWorker(): Promise<void> {
    try {
      const container = navigator.serviceWorker;
      let controlled = container.controller !== null;
      container.addEventListener('controllerchange', () => {
        // The first worker taking control of a fresh page is not an update.
        if (controlled && !applying) reloadWhenHidden();
        controlled = true;
      });
      registration = await container.register('./sw.js', { scope: './' });
      watchForUpdates(registration, container, announceUpdate);
      // An installed game can stay open for days: look for a new version when it comes back to
      // the front, at most once an hour.
      let lastCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
        lastCheck = Date.now();
        registration?.update().catch(() => undefined);
      });
    } catch {
      /* no worker: the game still runs, only offline play and reminders are missing */
    }
  }

  if (typeof window !== 'undefined') {
    probe(() => {
      window.addEventListener('beforeinstallprompt', (event) => {
        // The game offers installing in its own words, in More, instead of the browser's banner.
        event.preventDefault();
        installPrompt = event as InstallPromptEvent;
        for (const listener of installListeners) quietly(listener);
      });
      window.addEventListener('appinstalled', () => {
        installPrompt = null;
      });
    }, undefined);

    if (capabilities.serviceWorker) {
      // After the page has loaded, so the worker's downloads never compete with the first board.
      if (document.readyState === 'complete') void registerWorker();
      else window.addEventListener('load', () => void registerWorker(), { once: true });
    }
  }

  return {
    ...plainPlatform('web', capabilities),

    canInstall: () => installPrompt !== null,
    async promptInstall(): Promise<boolean> {
      const prompt = installPrompt;
      if (!prompt) return false;
      // The browser allows one use of each prompt event.
      installPrompt = null;
      try {
        await prompt.prompt();
        return (await prompt.userChoice).outcome === 'accepted';
      } catch {
        return false;
      }
    },
    onInstallAvailable(listener): void {
      installListeners.push(listener);
      if (installPrompt) quietly(listener);
    },
    onUpdateReady(listener): void {
      updateListeners.push(listener);
      if (updateWaiting) quietly(() => listener(applyUpdate));
    },
  };
}
