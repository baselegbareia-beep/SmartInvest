import type { LaunchParams, PlatformId } from '../../contracts/services';

/**
 * How the game was opened, read from the address. Only a plain `#name` fragment survives every
 * host the game runs in, so a challenge travels as `#watch-<code>`; `#debug` opens the debug
 * panel; both may be joined with `&` or `,`. The query string carries where the visit came from
 * (`source=`, or a campaign's `utm_source=` or `ref=`), `debug=1` and `e2e=1` (the end-to-end
 * tests' hook).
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
  /** The `source` parameter of the portal's invite link, if any. The page's own query wins over it. */
  inviteSource?: string | null;
}

const WATCH_CODE = /^[A-Za-z0-9-]{4,24}$/;

/** The code if it has the shape of a challenge code, else null. */
export function validWatchCode(code: unknown): string | null {
  return typeof code === 'string' && WATCH_CODE.test(code) ? code : null;
}

/**
 * What a source may look like once lower-cased. The value goes into analytics as it is, so it is
 * a short token or it is nothing: free text, an address or markup never passes.
 */
const SOURCE_TOKEN = /^[a-z0-9_-]{1,24}$/;

/** The parameters a link may state its source in, in order of precedence. */
const SOURCE_PARAMETERS = ['source', 'utm_source', 'ref'] as const;

/** The value as a source token (lower-cased), or null when it is not one. */
export function validSource(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const token = value.toLowerCase();
  return SOURCE_TOKEN.test(token) ? token : null;
}

/** The first stated source that is a safe token; an unsafe one is passed over, not repaired. */
function statedSource(query: URLSearchParams, inviteSource: unknown): string | null {
  for (const name of SOURCE_PARAMETERS) {
    const token = validSource(query.get(name));
    if (token !== null) return token;
  }
  return validSource(inviteSource);
}

/**
 * `source`: what the link states (the game's own marks 'notification', 'installed', 'share_daily',
 * 'share_watch', 'share_reply' and 'share_game' arrive this way, and so does a campaign token).
 * A link that states nothing is told by what else is known: a challenge code means it was shared
 * ('share_watch'), then the installed app, then the portal, else 'direct'.
 */
export function parseLaunch(input: LaunchInput): LaunchParams {
  let watchCode = validWatchCode(input.inviteCode);
  let debug = false;
  for (const token of input.hash.replace(/^#/, '').split(/[&,]/)) {
    if (token === 'debug') debug = true;
    else if (token.startsWith('watch-')) watchCode ??= validWatchCode(token.slice('watch-'.length));
  }

  const query = new URLSearchParams(input.search);
  if (query.get('debug') === '1') debug = true;

  let source = statedSource(query, input.inviteSource);
  if (source === null) {
    if (watchCode !== null) source = 'share_watch';
    else if (input.standalone) source = 'installed';
    else if (input.platform === 'crazygames') source = 'crazygames';
    else source = 'direct';
  }

  return { watchCode, fromNotification: source === 'notification', debug, e2e: query.get('e2e') === '1', source };
}
