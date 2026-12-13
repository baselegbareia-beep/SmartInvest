/**
 * The CrazyGames SDK's script tag, described once for the two places that must agree on it: the
 * build (vite.config.ts adds the tag to the portal build's page) and the adapter (./crazygames,
 * which finds the tag and waits for it). Plain data only: the build tool loads this file too.
 */

export const CRAZYGAMES_SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js';

export const CRAZYGAMES_TAG_ID = 'kl-crazygames-sdk';

/** Left on the tag by its own error handler when the script could not be loaded. */
export const CRAZYGAMES_TAG_FAILED = 'data-failed';

/**
 * `async`: the tag never holds up the page or the game's own script, however slow the portal's
 * host is. The price is that the SDK may arrive before or after the game starts, so the tag
 * records a failed load on itself: an `error` event that fired before the game listened would
 * otherwise be lost, and the adapter would wait its full time limit for a script that is not coming.
 */
export function crazyGamesTagAttributes(): Record<string, string | boolean> {
  return {
    id: CRAZYGAMES_TAG_ID,
    src: CRAZYGAMES_SDK_URL,
    async: true,
    onerror: `this.setAttribute('${CRAZYGAMES_TAG_FAILED}','')`,
  };
}
