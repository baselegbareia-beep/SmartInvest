import type { Platform, ShareLink } from '../../contracts/services';
import { CRAZYGAMES_TAG_FAILED, CRAZYGAMES_TAG_ID } from './crazygamesTag';
import { validSource, validWatchCode } from './launch';
import { NO_CAPABILITIES, SHARE_MARK, ownShareLink, plainPlatform, probe, readLaunch } from './shared';

/**
 * The CrazyGames portal. Its SDK (v3) is a script tag that the Vite config adds to the page in
 * this build only, marked `async`: the game never waits for it. Nothing here trusts it: the SDK
 * may be missing (blocked, offline), slow, or changed, so every member is looked up at the moment
 * of use and every call is wrapped. Without the SDK the game simply plays as it does anywhere
 * else; an SDK that arrives late is attached when it arrives and told where the game is by then.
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

/** The SDK's script tag as the adapter needs it (an HTMLScriptElement fits). */
export interface SdkScriptTag {
  addEventListener(type: 'load' | 'error', listener: () => void): void;
  hasAttribute(name: string): boolean;
}

export interface CrazyGamesOptions {
  /** Where to find the SDK. Default: window.CrazyGames.SDK. */
  locate?: () => CrazySdk | undefined;
  /** The SDK's script tag, or null when the page has none. Default: the tag the build adds. */
  scriptTag?: () => SdkScriptTag | null;
  /** How long init() waits for the SDK's script to run. */
  scriptWaitMs?: number;
  /** How long init() waits for the SDK's own init() after that. */
  initTimeoutMs?: number;
}

type Hook = 'loadingStart' | 'loadingStop' | 'gameplayStart' | 'gameplayStop' | 'happytime';

// Nothing the player sees waits for init(): these limits only bound how long the app holds back
// what needs the portal's answer (a challenge handed over by an invite link). A script that
// failed is known at once; only a host that neither answers nor refuses costs the full wait.
const DEFAULT_SCRIPT_WAIT_MS = 4000;
const DEFAULT_INIT_TIMEOUT_MS = 4000;

function locateOnWindow(): CrazySdk | undefined {
  return probe(() => (window as unknown as { CrazyGames?: { SDK?: CrazySdk } }).CrazyGames?.SDK, undefined);
}

function tagOnPage(): SdkScriptTag | null {
  return typeof document === 'undefined' ? null : document.getElementById(CRAZYGAMES_TAG_ID);
}

/** `work` (which never rejects), or nothing once `ms` have passed. The work itself goes on. */
function within(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function createCrazyGamesPlatform(options: CrazyGamesOptions = {}): Platform {
  const locate = options.locate ?? locateOnWindow;
  const scriptTag = options.scriptTag ?? tagOnPage;
  const scriptWaitMs = options.scriptWaitMs ?? DEFAULT_SCRIPT_WAIT_MS;
  const initTimeoutMs = options.initTimeoutMs ?? DEFAULT_INIT_TIMEOUT_MS;

  /** The SDK's game module, once the SDK's init() has succeeded. Null before that. */
  let game: CrazyGame | null = null;
  let started: Promise<void> | null = null;
  // Where the game is, for an SDK that attaches after the calls were made. The portal is told
  // the state, not the history: a board started and left before it arrived is not replayed.
  let loading: 'idle' | 'started' | 'stopped' = 'idle';
  let playing = false;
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

  function setMuted(value: unknown): void {
    if (typeof value !== 'boolean' || value === muted) return;
    muted = value;
    for (const listener of muteListeners) probe(() => listener(value), undefined);
  }

  /** Runs the SDK's init() and takes its game module. Never rejects; may finish after init(). */
  async function attach(sdk: CrazySdk): Promise<void> {
    try {
      if (typeof sdk.init === 'function') await sdk.init();
      if (game || !sdk.game) return;
      game = sdk.game;
      if (loading !== 'idle') callHook('loadingStart');
      if (loading === 'stopped') callHook('loadingStop');
      if (playing) callHook('gameplayStart');
      setMuted(probe(() => game?.settings?.muteAudio, undefined));
      probe(() => game?.addSettingsChangeListener?.((settings) => setMuted(settings?.muteAudio)), undefined);
    } catch {
      /* the SDK refused to start: the game plays without it */
    }
  }

  /**
   * The SDK once its script has run, or undefined once the script is known to have failed (or the
   * page has no tag). Stays pending while the script is neither: a slow host settles it late.
   */
  function scriptOutcome(): Promise<CrazySdk | undefined> {
    const present = probe(locate, undefined);
    if (present) return Promise.resolve(present);
    const tag = probe(scriptTag, null);
    if (!tag || probe(() => tag.hasAttribute(CRAZYGAMES_TAG_FAILED), false)) return Promise.resolve(undefined);
    return new Promise((resolve) => {
      probe(() => {
        tag.addEventListener('load', () => resolve(probe(locate, undefined)));
        tag.addEventListener('error', () => resolve(undefined));
      }, undefined);
    });
  }

  async function start(): Promise<void> {
    let ran = false;
    const script = scriptOutcome().then((sdk) => {
      ran = true;
      return sdk;
    });
    // Attaching is tied to the script, not to init(): it happens whenever the SDK arrives.
    const attached = script.then((sdk) => (sdk ? attach(sdk) : undefined));
    await within(script, scriptWaitMs);
    if (ran) await within(attached, initTimeoutMs);
  }

  function begin(): Promise<void> {
    started ??= start();
    return started;
  }

  function hook(name: Hook): void {
    // Looking for the SDK starts with the first call, if the app has not called init() yet.
    void begin();
    callHook(name);
  }

  const inviteParam = (name: string): unknown => probe(() => game?.getInviteParam?.(name), null);

  return {
    ...plainPlatform('crazygames', NO_CAPABILITIES),

    init: begin,
    /** What the portal's invite link handed over is known only after init() has resolved. */
    launchParams: () => readLaunch('crazygames', { code: validWatchCode(inviteParam('watch')), source: validSource(inviteParam('source')) }),

    loadingStart(): void {
      loading = 'started';
      hook('loadingStart');
    },
    loadingStop(): void {
      loading = 'stopped';
      hook('loadingStop');
    },
    gameplayStart(): void {
      playing = true;
      hook('gameplayStart');
    },
    gameplayStop(): void {
      playing = false;
      hook('gameplayStop');
    },
    happytime: () => hook('happytime'),

    /**
     * The game runs in the portal's frame, whose own address opens for nobody: a friend needs the
     * portal's page. So the link is the portal's invite link, carrying the mark and the challenge
     * code as its parameters; without the SDK it is the public address when the build names one,
     * and no link at all otherwise. Only the first of these is the portal's link: the public
     * address is the game's own, here as anywhere.
     */
    shareUrl(kind, watchCode): ShareLink {
      const params: Record<string, string> = { source: SHARE_MARK[kind] };
      if (watchCode) params.watch = watchCode;
      const link = probe(() => game?.inviteLink?.(params), undefined);
      if (typeof link === 'string' && link !== '') return { url: link, portal: true };
      return ownShareLink(import.meta.env.VITE_PUBLIC_URL || '', kind, watchCode);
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
