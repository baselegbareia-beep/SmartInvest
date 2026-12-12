import type { Platform } from '../../contracts/services';
import { createArtifactPlatform } from './artifact';
import { createCrazyGamesPlatform } from './crazygames';
import { createWebPlatform } from './web';

export { parseLaunch, validWatchCode } from './launch';
export type { LaunchDetails, LaunchInput } from './launch';

/** The platform this build was made for: VITE_PLATFORM, or the plain web when it is unset or unknown. */
export function createPlatform(): Platform {
  // Compared against the build variable directly, so a build keeps only its own platform's code.
  if (import.meta.env.VITE_PLATFORM === 'crazygames') return createCrazyGamesPlatform();
  if (import.meta.env.VITE_PLATFORM === 'artifact') return createArtifactPlatform();
  return createWebPlatform();
}
