/**
 * Messages between the page and the service worker (src/sw.ts). Both sides import this file, so
 * it must stay free of anything that exists on only one of them.
 */

/** Page -> waiting worker: the player accepted the update, take over now. */
export const SKIP_WAITING = 'SKIP_WAITING';
