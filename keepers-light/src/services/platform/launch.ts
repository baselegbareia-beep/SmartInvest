import type { LaunchParams, PlatformId } from '../../contracts/services';

/**
 * How the game was opened, read from the address. Only a plain `#name` fragment survives every
 * host the game runs in, so a challenge travels as `#watch-<code>`; `#debug` opens the debug
 * panel; both may be joined with `&` or `,`. The query string carries `source=`, `debug=1` and
 * `e2e=1` (the end-to-end tests' hook).
 */

export interface LaunchInput {
  /** location.hash, with or without the leading '#'. */
  hash: string;
  /** location.search, with or without the leading '?'. */
  search: string;
  /** The game runs as an installed app (display-mode: standalone). */
  standalone: boolean;
  platform: PlatformId;
  /** A challenge code handed over by the portal's own invite link, if any. Wins over the fragment. */
  inviteCode?: string | null;
}

export interface LaunchDetails extends LaunchParams {
  /** `?e2e=1`: the end-to-end tests ask for the test hook. */
  e2e: boolean;
}

const WATCH_CODE = /^[A-Za-z0-9-]{4,24}$/;

/** The code if it has the shape of a challenge code, else null. */
export function validWatchCode(code: unknown): string | null {
  return typeof code === 'string' && WATCH_CODE.test(code) ? code : null;
}

export function parseLaunch(input: LaunchInput): LaunchDetails {
  let watchCode = validWatchCode(input.inviteCode);
  let debug = false;
  for (const token of input.hash.replace(/^#/, '').split(/[&,]/)) {
    if (token === 'debug') debug = true;
    else if (token.startsWith('watch-')) watchCode ??= validWatchCode(token.slice('watch-'.length));
  }

  const query = new URLSearchParams(input.search);
  if (query.get('debug') === '1') debug = true;
  const stated = query.get('source');

  let source: string;
  if (stated === 'notification') source = 'notification';
  else if (watchCode !== null || stated === 'share') source = 'share';
  else if (input.standalone || stated === 'installed') source = 'installed';
  else if (input.platform === 'crazygames') source = 'crazygames';
  else source = 'direct';

  return { watchCode, fromNotification: source === 'notification', debug, source, e2e: query.get('e2e') === '1' };
}
