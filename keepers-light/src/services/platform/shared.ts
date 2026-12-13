import type { ShareType } from '../../contracts/events';
import type { LaunchParams, Platform, PlatformCapabilities, PlatformId, ShareLink } from '../../contracts/services';
import { parseLaunch } from './launch';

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

/**
 * The mark each kind of share puts on its link (`?source=<mark>`), so that a visit arriving
 * through it reports where it came from (LaunchParams.source).
 */
export const SHARE_MARK: Readonly<Record<ShareType, string>> = {
  daily_result: 'share_daily',
  watch_challenge: 'share_watch',
  challenge_reply: 'share_reply',
  game_link: 'share_game',
};

/**
 * `base` without its own fragment, with `source=<mark of the kind>` in its query (replacing a
 * source the base already states), plus `#watch-<code>` when a code is given: the code stays in
 * the fragment, the only part of an address every host leaves alone. No base, no link.
 */
export function shareLink(base: string, kind: ShareType, watchCode?: string): string {
  const address = base.split('#')[0] ?? '';
  if (address === '') return '';
  const queryAt = address.indexOf('?');
  const path = queryAt < 0 ? address : address.slice(0, queryAt);
  const query = new URLSearchParams(queryAt < 0 ? '' : address.slice(queryAt + 1));
  query.set('source', SHARE_MARK[kind]);
  const marked = `${path}?${query.toString()}`;
  return watchCode ? `${marked}#watch-${watchCode}` : marked;
}

/**
 * shareLink() on an address of the game itself, as a platform answers it: never the portal's
 * link, whichever platform it is asked on.
 */
export function ownShareLink(base: string, kind: ShareType, watchCode?: string): ShareLink {
  return { url: shareLink(base, kind, watchCode), portal: false };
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

/** `invite`: what the portal's own invite link handed over, where there is a portal. */
export function readLaunch(platform: PlatformId, invite: { code?: string | null; source?: string | null } = {}): LaunchParams {
  const hash = probe(() => location.hash, '');
  const search = probe(() => location.search, '');
  return parseLaunch({ hash, search, standalone: isStandalone(), platform, inviteCode: invite.code, inviteSource: invite.source });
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
    shareUrl: (kind, watchCode) => ownShareLink(publicAddress(), kind, watchCode),
    onMuteChange(): void {},
    canInstall: () => false,
    promptInstall: () => Promise.resolve(false),
    onInstallAvailable(): void {},
    onUpdateReady(): void {},
  };
}
