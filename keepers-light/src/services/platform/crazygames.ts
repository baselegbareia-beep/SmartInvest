import type { Platform } from '../../contracts/services';
import { validWatchCode } from './launch';
import { NO_CAPABILITIES, plainPlatform, probe, publicAddress, readLaunch, shareLink } from './shared';

/**
 * The CrazyGames portal. Its SDK (v3) is a script tag that the Vite config adds to the page in
 * this build only. Nothing here trusts it: the SDK may be missing (blocked, offline), slow, or
 * changed, so every member is looked up at the moment of use and every call is wrapped. Without
 * the SDK the game simply plays as it does anywhere else.
 */

/** The parts of the SDK the game uses. Every member is optional because none is guaranteed. */
export interface CrazyGame {
  loadingStart?(): unknown;
  loadingStop?(): unknown;
  gameplayStart?(): unknown;
  gameplayStop?(): unknown;
  happytime?(): unknown;
  inviteLink?(params: Record<string, string>): unknown;
  getInviteParam?(name: string): unknown;
  settings?: { muteAudio?: unknown };
  addSettingsChangeListener?(listener: (settings: { muteAudio?: unknown }) => void): unknown;
}

export interface CrazySdk {
  init?(): unknown;
  game?: CrazyGame;
}

export interface CrazyGamesOptions {
  /** Where to find the SDK. Default: window.CrazyGames.SDK. */
  locate?: () => CrazySdk | undefined;
  /** How long to wait for the SDK object to appear. */
  scriptWaitMs?: number;
  /** How long to wait for the SDK's own init(). */
  initTimeoutMs?: number;
  pollMs?: number;
}

type Hook = 'loadingStart' | 'loadingStop' | 'gameplayStart' | 'gameplayStop' | 'happytime';

// The SDK is a plain script in the head, so it has normally run before the game starts. A short
// grace period covers a host that adds it another way; a blocked script costs the game one second.
const DEFAULT_SCRIPT_WAIT_MS = 1000;
const DEFAULT_INIT_TIMEOUT_MS = 4000;
const DEFAULT_POLL_MS = 50;

function locateOnWindow(): CrazySdk | undefined {
  return probe(() => (window as unknown as { CrazyGames?: { SDK?: CrazySdk } }).CrazyGames?.SDK, undefined);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createCrazyGamesPlatform(options: CrazyGamesOptions = {}): Platform {
  const locate = options.locate ?? locateOnWindow;
  const scriptWaitMs = options.scriptWaitMs ?? DEFAULT_SCRIPT_WAIT_MS;
  const initTimeoutMs = options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;

  /** The SDK's game module, once init() has succeeded. Null before that and for ever if it failed. */
  let game: CrazyGame | null = null;
  let started: Promise<void> | null = null;
  let settled = false;
  /** Lifecycle calls made before the SDK was ready, replayed in order once it is. */
  let early: Hook[] = [];
  let muted: boolean | null = null;
  const muteListeners: Array<(muted: boolean) => void> = [];

  function callHook(name: Hook): void {
    try {
      const method = game?.[name];
      if (typeof method !== 'function') return;
      const result = method.call(game) as { catch?: unknown } | null | undefined;
      // Some SDK calls answer with a promise; its rejection is not the game's problem either.
      if (typeof result?.catch === 'function') (result as Promise<unknown>).catch(() => undefined);
    } catch {
      /* the portal's SDK failed: play on */
    }
  }

  function hook(name: Hook): void {
    if (game) {
      callHook(name);
    } else if (!settled) {
      early.push(name);
      // Waiting for the SDK starts here if the app has not called init() yet, so `early` only
      // ever holds the calls of the first few seconds.
      started ??= start();
    }
  }

  function setMuted(value: unknown): void {
    if (typeof value !== 'boolean' || value === muted) return;
    muted = value;
    for (const listener of muteListeners) probe(() => listener(value), undefined);
  }

  async function start(): Promise<void> {
    try {
      const deadline = Date.now() + scriptWaitMs;
      let sdk = locate();
      while (!sdk && Date.now() < deadline) {
        await sleep(pollMs);
        sdk = locate();
      }
      if (!sdk) return;
      if (typeof sdk.init === 'function') {
        const outcome = await Promise.race([Promise.resolve(sdk.init()).then(() => 'ready' as const), sleep(initTimeoutMs).then(() => 'late' as const)]);
        if (outcome === 'late') return;
      }
      game = sdk.game ?? null;
      if (!game) return;
      for (const name of early) callHook(name);
      setMuted(probe(() => game?.settings?.muteAudio, undefined));
      probe(() => game?.addSettingsChangeListener?.((settings) => setMuted(settings?.muteAudio)), undefined);
    } catch {
      game = null;
    } finally {
      settled = true;
      early = [];
    }
  }

  function inviteCode(): string | null {
    return validWatchCode(probe(() => game?.getInviteParam?.('watch'), null));
  }

  return {
    ...plainPlatform('crazygames', NO_CAPABILITIES),

    init(): Promise<void> {
      started ??= start();
      return started;
    },
    /** The portal's invite code is known only after init() has resolved. */
    launchParams: () => readLaunch('crazygames', inviteCode()),

    loadingStart: () => hook('loadingStart'),
    loadingStop: () => hook('loadingStop'),
    gameplayStart: () => hook('gameplayStart'),
    gameplayStop: () => hook('gameplayStop'),
    happytime: () => hook('happytime'),

    shareUrl(watchCode): string {
      if (watchCode) {
        const link = probe(() => game?.inviteLink?.({ watch: watchCode }), undefined);
        if (typeof link === 'string' && link !== '') return link;
      }
      return shareLink(publicAddress(), watchCode);
    },
    onMuteChange(listener): void {
      muteListeners.push(listener);
      if (muted !== null) {
        const current = muted;
        probe(() => listener(current), undefined);
      }
    },
  };
}
