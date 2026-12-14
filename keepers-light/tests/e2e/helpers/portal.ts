import type { BrowserContext } from '@playwright/test';
import { PORTAL_SDK_HOST } from './addresses';
import type { Outside } from './fixtures';
import type { Surface } from './game';

/**
 * A stand-in for the games portal's SDK, answered by the context's route instead of the portal's
 * host. It records every call in `window.__cg`. With `links` it hands out invite links the way
 * the portal does (its own page for the game, with the game's parameters).
 */

/** What the portal's page for the game is, in the stand-in's invite links. */
export const PORTAL_GAME_PAGE = 'https://www.crazygames.com/game/keepers-light';

declare global {
  interface Window {
    /** Calls the stand-in SDK received: its name and, for some, an argument. */
    __cg?: Array<[string, string | null]>;
    /** What the stand-in's `getInviteParam` answers: the parameters of the invite link this visit came from. */
    __cgInvite?: Record<string, string>;
    /** Where the portal's SDK script puts itself once it has run. */
    CrazyGames?: unknown;
  }
}

function sdkScript(links: boolean): string {
  return `(() => {
  const log = (name, arg) => (window.__cg = window.__cg || []).push([name, arg === undefined ? null : arg]);
  const game = {};
  for (const name of ['loadingStart', 'loadingStop', 'gameplayStart', 'gameplayStop', 'happytime']) game[name] = () => log(name);
  game.settings = { muteAudio: false };
  game.addSettingsChangeListener = () => {};
  game.getInviteParam = (name) => (window.__cgInvite || {})[name] || null;
  ${links ? `game.inviteLink = (params) => { log('inviteLink', JSON.stringify(params)); return ${JSON.stringify(PORTAL_GAME_PAGE)} + '?' + new URLSearchParams(params).toString(); };` : ''}
  window.CrazyGames = { SDK: { init: async () => { log('init'); }, game } };
})();`;
}

export type PortalSdk = 'links' | 'no-links' | 'refused';

/**
 * Answers the portal build's request for its SDK: with the stand-in (with or without invite
 * links), or by refusing the connection. `hold` keeps the answer back until it settles.
 */
export function answerPortalSdk(outside: Outside, how: PortalSdk, hold?: Promise<unknown>): void {
  outside.expected(PORTAL_SDK_HOST);
  outside.answer((request) => {
    if (request.host !== PORTAL_SDK_HOST) return undefined;
    if (how === 'refused') return { abort: true };
    return { contentType: 'text/javascript', body: sdkScript(how === 'links'), ...(hold ? { hold } : {}) };
  });
}

/** The visits of this context come through a portal invite link with these parameters. */
export async function arriveByInvite(context: BrowserContext, params: Record<string, string>): Promise<void> {
  await context.addInitScript((invite) => {
    window.__cgInvite = invite;
  }, params);
}

/** Whether the portal's SDK script has run in this page. */
export async function sdkPresent(surface: Surface): Promise<boolean> {
  return surface.evaluate(() => window.CrazyGames !== undefined);
}

export async function portalCalls(surface: Surface): Promise<Array<[string, string | null]>> {
  return surface.evaluate(() => window.__cg ?? []);
}
