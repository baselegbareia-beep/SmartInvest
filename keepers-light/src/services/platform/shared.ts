import type { Platform, PlatformCapabilities, PlatformId } from '../../contracts/services';
import { parseLaunch } from './launch';
import type { LaunchDetails } from './launch';

/**
 * What the three platforms have in common: careful feature detection (every probe may throw in a
 * sandboxed frame), the share link, and a platform on which every optional feature is absent.
 */

/** Runs a probe that may throw where the browser refuses the feature; a refusal counts as `fallback`. */
export function probe<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** True inside any frame. An unreadable `top` means a cross-origin parent, so also true. */
export function isFramed(): boolean {
  return probe(() => typeof window !== 'undefined' && window.self !== window.top, true);
}

/** The game runs as an installed app. */
export function isStandalone(): boolean {
  return probe(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches === true ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true),
    false,
  );
}

export function hasWebShare(): boolean {
  return probe(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function', false);
}

/** `base` without its own fragment, plus `#watch-<code>` when a code is given. No base, no link. */
export function shareLink(base: string, watchCode?: string): string {
  const address = base.split('#')[0] ?? '';
  if (address === '') return '';
  return watchCode ? `${address}#watch-${watchCode}` : address;
}

/** The address the game is served from, or '' where there is none worth sharing (blob:, about:, file:). */
export function pageAddress(): string {
  return probe(() => {
    if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
    return location.origin + location.pathname;
  }, '');
}

/** VITE_PUBLIC_URL when the build sets it, else the address the game is served from. */
export function publicAddress(): string {
  return import.meta.env.VITE_PUBLIC_URL || pageAddress();
}

export function readLaunch(platform: PlatformId, inviteCode?: string | null): LaunchDetails {
  const hash = probe(() => location.hash, '');
  const search = probe(() => location.search, '');
  return parseLaunch({ hash, search, standalone: isStandalone(), platform, inviteCode });
}

export const NO_CAPABILITIES: PlatformCapabilities = {
  serviceWorker: false,
  notifications: false,
  fileDownload: false,
  externalLinks: false,
  webShare: false,
};

/** A platform with no SDK, no install and no updates. Each real platform overrides what it has. */
export function plainPlatform(id: PlatformId, capabilities: PlatformCapabilities): Platform {
  return {
    id,
    capabilities,
    init: () => Promise.resolve(),
    launchParams: () => readLaunch(id),
    loadingStart(): void {},
    loadingStop(): void {},
    gameplayStart(): void {},
    gameplayStop(): void {},
    happytime(): void {},
    shareUrl: (watchCode) => shareLink(publicAddress(), watchCode),
    onMuteChange(): void {},
    canInstall: () => false,
    promptInstall: () => Promise.resolve(false),
    onInstallAvailable(): void {},
    onUpdateReady(): void {},
  };
}
