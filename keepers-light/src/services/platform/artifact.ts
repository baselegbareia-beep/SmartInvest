import type { Platform } from '../../contracts/services';
import { NO_CAPABILITIES, hasWebShare, ownShareLink, plainPlatform } from './shared';

/**
 * A sandboxed preview frame: no service worker, no notifications, no downloads, no links out and
 * nothing to install. Sharing works only where the frame is allowed to use the share sheet.
 */
export function createArtifactPlatform(): Platform {
  return {
    ...plainPlatform('artifact', { ...NO_CAPABILITIES, webShare: hasWebShare() }),
    // The frame's own address opens for nobody else, so it is never shared: a link goes out only
    // when the build names a public address, and texts are sent without one otherwise.
    shareUrl: (kind, watchCode) => ownShareLink(import.meta.env.VITE_PUBLIC_URL || '', kind, watchCode),
  };
}
