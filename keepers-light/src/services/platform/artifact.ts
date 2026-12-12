import type { Platform } from '../../contracts/services';
import { NO_CAPABILITIES, hasWebShare, plainPlatform } from './shared';

/**
 * A sandboxed preview frame: no service worker, no notifications, no downloads, no links out and
 * nothing to install. Sharing works only where the frame is allowed to use the share sheet.
 */
export function createArtifactPlatform(): Platform {
  return plainPlatform('artifact', { ...NO_CAPABILITIES, webShare: hasWebShare() });
}
