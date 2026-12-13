import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ShareType } from '../../../src/contracts/events';
import type { LaunchParams, ShareLink } from '../../../src/contracts/services';
import { SHARE_MARK, createPlatform, parseLaunch, shareLink, validSource, validWatchCode } from '../../../src/services/platform';
import type { LaunchInput } from '../../../src/services/platform';
import { createArtifactPlatform } from '../../../src/services/platform/artifact';
import { createCrazyGamesPlatform } from '../../../src/services/platform/crazygames';
import type { CrazySdk, SdkScriptTag } from '../../../src/services/platform/crazygames';
import { CRAZYGAMES_SDK_URL, CRAZYGAMES_TAG_FAILED, CRAZYGAMES_TAG_ID, crazyGamesTagAttributes } from '../../../src/services/platform/crazygamesTag';
import { createWebPlatform, watchForUpdates } from '../../../src/services/platform/web';

const launch = (input: Partial<LaunchInput>): LaunchParams => parseLaunch({ hash: '', search: '', standalone: false, platform: 'web', ...input });

const KINDS: ShareType[] = ['daily_result', 'watch_challenge', 'challenge_reply', 'game_link'];

/** What a platform answers for an address of the game itself; `own('')` where it has no link at all. Never the portal's. */
const own = (url: string): ShareLink => ({ url, portal: false });
/** What a platform answers for a link the portal's SDK made. */
const invite = (url: string): ShareLink => ({ url, portal: true });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('parseLaunch', () => {
  const table: Array<[string, Partial<LaunchInput>, Partial<LaunchParams>]> = [
    ['a plain visit', {}, { watchCode: null, fromNotification: false, debug: false, source: 'direct', e2e: false }],
    ['a challenge link that states no source', { hash: '#watch-AB12-cd34' }, { watchCode: 'AB12-cd34', source: 'share_watch' }],
    ['a challenge link without the hash sign', { hash: 'watch-AB12' }, { watchCode: 'AB12', source: 'share_watch' }],
    ['debug', { hash: '#debug' }, { debug: true, watchCode: null, source: 'direct' }],
    ['challenge and debug joined by &', { hash: '#watch-AB12&debug' }, { watchCode: 'AB12', debug: true, source: 'share_watch' }],
    ['debug and challenge joined by a comma', { hash: '#debug,watch-AB12' }, { watchCode: 'AB12', debug: true, source: 'share_watch' }],
    ['the shortest code', { hash: '#watch-abcd' }, { watchCode: 'abcd' }],
    ['the longest code', { hash: `#watch-${'a'.repeat(24)}` }, { watchCode: 'a'.repeat(24) }],
    ['a code that is too short', { hash: '#watch-abc' }, { watchCode: null, source: 'direct' }],
    ['a code that is too long', { hash: `#watch-${'a'.repeat(25)}` }, { watchCode: null, source: 'direct' }],
    ['a code with a forbidden character', { hash: '#watch-ab_cd' }, { watchCode: null }],
    ['a code with markup', { hash: '#watch-<script>' }, { watchCode: null }],
    ['an encoded code', { hash: '#watch-ab%20cd' }, { watchCode: null }],
    ['an empty code', { hash: '#watch-' }, { watchCode: null }],
    ['another fragment', { hash: '#journal' }, { watchCode: null, debug: false, source: 'direct' }],
    ['a word that only contains debug', { hash: '#debugger' }, { debug: false }],
    ['the first of two codes', { hash: '#watch-AAAA&watch-BBBB' }, { watchCode: 'AAAA' }],
    ['a bad code followed by a good one', { hash: '#watch-x&watch-GOOD' }, { watchCode: 'GOOD' }],
    ['opened from a reminder', { search: '?source=notification' }, { source: 'notification', fromNotification: true }],
    ['a reminder wins over a challenge', { search: '?source=notification', hash: '#watch-AB12' }, { source: 'notification', fromNotification: true, watchCode: 'AB12' }],
    ['a reminder wins over standalone', { search: '?source=notification', standalone: true }, { source: 'notification', fromNotification: true }],
    ['the mark of a shared daily result', { search: '?source=share_daily' }, { source: 'share_daily', fromNotification: false }],
    ['the mark of a shared challenge', { search: '?source=share_watch', hash: '#watch-AB12' }, { source: 'share_watch', watchCode: 'AB12' }],
    ['the mark of a challenge reply', { search: '?source=share_reply' }, { source: 'share_reply' }],
    ['the mark of a shared game link', { search: '?source=share_game' }, { source: 'share_game' }],
    ['a mark wins over what the challenge code implies', { search: '?source=share_reply', hash: '#watch-AB12' }, { source: 'share_reply', watchCode: 'AB12' }],
    ['a link shared by an earlier version', { search: '?source=share' }, { source: 'share' }],
    ['a campaign token', { search: '?source=newsletter' }, { source: 'newsletter', fromNotification: false }],
    ['a campaign token with digits, _ and -', { search: '?source=spring_2026-a' }, { source: 'spring_2026-a' }],
    ['a token in capitals is lower-cased', { search: '?source=NewsLetter' }, { source: 'newsletter' }],
    ['a reminder in capitals still counts as a reminder', { search: '?source=Notification' }, { source: 'notification', fromNotification: true }],
    ['the longest token', { search: `?source=${'a'.repeat(24)}` }, { source: 'a'.repeat(24) }],
    ['an over-long token', { search: `?source=${'a'.repeat(25)}` }, { source: 'direct' }],
    ['a source with a space', { search: '?source=my%20blog' }, { source: 'direct' }],
    ['a source with markup', { search: '?source=%3Cscript%3E' }, { source: 'direct' }],
    ['a source that is an address', { search: '?source=https://example.org/a' }, { source: 'direct' }],
    ['a source with a dot', { search: '?source=example.org' }, { source: 'direct' }],
    ['an empty source', { search: '?source=' }, { source: 'direct' }],
    ['utm_source', { search: '?utm_source=mastodon&utm_medium=social' }, { source: 'mastodon' }],
    ['ref', { search: '?ref=producthunt' }, { source: 'producthunt' }],
    ['source before utm_source before ref', { search: '?ref=c&utm_source=b&source=a' }, { source: 'a' }],
    ['utm_source before ref', { search: '?ref=c&utm_source=b' }, { source: 'b' }],
    ['an unsafe source is passed over for a safe utm_source', { search: '?source=a%20b&utm_source=forum' }, { source: 'forum' }],
    ['an unsafe utm_source is passed over for a safe ref', { search: '?utm_source=%3Cb%3E&ref=friend' }, { source: 'friend' }],
    ['unsafe values everywhere', { search: '?source=a%20b&utm_source=c%2Fd&ref=e.f' }, { source: 'direct' }],
    ['an unsafe source on a challenge link', { search: '?source=a%20b', hash: '#watch-AB12' }, { source: 'share_watch', watchCode: 'AB12' }],
    ['a campaign token in the installed app', { search: '?utm_source=forum', standalone: true }, { source: 'forum' }],
    ['the installed app by its start address', { search: '?source=installed' }, { source: 'installed' }],
    ['the installed app by display mode', { standalone: true }, { source: 'installed' }],
    ['a challenge opened in the installed app', { standalone: true, hash: '#watch-AB12' }, { source: 'share_watch', watchCode: 'AB12' }],
    ['debug in the query', { search: '?debug=1' }, { debug: true }],
    ['debug switched off in the query', { search: '?debug=0' }, { debug: false }],
    ['the test hook', { search: '?e2e=1' }, { e2e: true, debug: false }],
    ['the query without its question mark', { search: 'e2e=1&debug=1&source=installed' }, { e2e: true, debug: true, source: 'installed' }],
    ['the portal', { platform: 'crazygames' }, { source: 'crazygames' }],
    ['a portal invite', { platform: 'crazygames', inviteCode: 'ROOM-1234' }, { source: 'share_watch', watchCode: 'ROOM-1234' }],
    ['a portal invite that carries a mark', { platform: 'crazygames', inviteCode: 'ROOM-1234', inviteSource: 'share_reply' }, { source: 'share_reply', watchCode: 'ROOM-1234' }],
    ['a portal invite with a mark and no code', { platform: 'crazygames', inviteSource: 'Share_Daily' }, { source: 'share_daily', watchCode: null }],
    ['the page address wins over the portal invite', { platform: 'crazygames', inviteSource: 'share_game', search: '?source=notification' }, { source: 'notification' }],
    ['an unsafe mark from the portal', { platform: 'crazygames', inviteSource: 'not a token' }, { source: 'crazygames' }],
    ['a portal invite wins over the fragment', { platform: 'crazygames', inviteCode: 'ROOM-1234', hash: '#watch-OTHER' }, { watchCode: 'ROOM-1234' }],
    ['a malformed portal invite', { platform: 'crazygames', inviteCode: 'no good!' }, { source: 'crazygames', watchCode: null }],
    ['the preview frame', { platform: 'artifact' }, { source: 'direct' }],
  ];

  it.each(table)('%s', (_name, input, expected) => {
    expect(launch(input)).toMatchObject(expected);
  });

  it('accepts only codes of letters, digits and hyphens, 4 to 24 long', () => {
    expect(validWatchCode('Ab-9')).toBe('Ab-9');
    for (const bad of ['abc', 'a'.repeat(25), 'ab cd', 'ab.cd', 'äbcd', '', null, undefined, 1234, {}]) expect(validWatchCode(bad)).toBeNull();
  });

  it('accepts as a source only a token of lower-case letters, digits, _ and -, 1 to 24 long', () => {
    expect(validSource('share_daily')).toBe('share_daily');
    expect(validSource('A-1')).toBe('a-1');
    for (const bad of ['', 'a'.repeat(25), 'a b', 'a.b', 'a/b', 'ä', '<b>', 'a\nb', null, undefined, 12, {}]) expect(validSource(bad)).toBeNull();
  });

  it('never passes free text through, whatever the link says', () => {
    const hostile = ['<img src=x onerror=alert(1)>', 'https://evil.example/?q=1', 'x'.repeat(500), 'a b c', 'name@example.org', '../../etc', 'a&b', "a'b"];
    for (const value of hostile) {
      for (const name of ['source', 'utm_source', 'ref']) {
        const { source } = launch({ search: `?${name}=${encodeURIComponent(value)}` });
        expect(source, `${name}=${value}`).toBe('direct');
      }
    }
  });
});

describe('shareLink', () => {
  it('marks the link with the kind of share it travels in', () => {
    expect(SHARE_MARK).toEqual({ daily_result: 'share_daily', watch_challenge: 'share_watch', challenge_reply: 'share_reply', game_link: 'share_game' });
    expect(shareLink('https://example.org/kl/', 'daily_result')).toBe('https://example.org/kl/?source=share_daily');
    expect(shareLink('https://example.org/kl/', 'watch_challenge')).toBe('https://example.org/kl/?source=share_watch');
    expect(shareLink('https://example.org/kl/', 'challenge_reply')).toBe('https://example.org/kl/?source=share_reply');
    expect(shareLink('https://example.org/kl/', 'game_link')).toBe('https://example.org/kl/?source=share_game');
  });

  it('keeps the challenge in a plain fragment, after the mark', () => {
    expect(shareLink('https://example.org/kl/', 'watch_challenge', 'AB12-cd34')).toBe('https://example.org/kl/?source=share_watch#watch-AB12-cd34');
    expect(shareLink('https://example.org/kl/index.html#debug', 'challenge_reply', 'AB12')).toBe('https://example.org/kl/index.html?source=share_reply#watch-AB12');
    expect(shareLink('https://example.org/kl/#watch-OLD1', 'game_link')).toBe('https://example.org/kl/?source=share_game');
  });

  it('keeps the base address\'s own query and replaces a source it already states', () => {
    expect(shareLink('https://example.org/play?lang=en', 'game_link')).toBe('https://example.org/play?lang=en&source=share_game');
    expect(shareLink('https://example.org/play?source=installed&lang=en#x', 'daily_result', 'AB12')).toBe('https://example.org/play?source=share_daily&lang=en#watch-AB12');
  });

  it('gives no link where the game has no address', () => {
    for (const kind of KINDS) {
      expect(shareLink('', kind, 'AB12')).toBe('');
      expect(shareLink('', kind)).toBe('');
      expect(shareLink('#watch-AB12', kind)).toBe('');
    }
  });

  it('makes links that parseLaunch reads back as their own mark', () => {
    for (const kind of KINDS) {
      const link = new URL(shareLink('https://example.org/kl/', kind, 'AB12-cd34'));
      expect(launch({ search: link.search, hash: link.hash })).toMatchObject({ source: SHARE_MARK[kind], watchCode: 'AB12-cd34' });
    }
  });
});

describe('platforms where the browser offers nothing (plain Node)', () => {
  it('builds the web platform by default, with nothing to install and no worker', async () => {
    const platform = createPlatform();
    expect(platform.id).toBe('web');
    expect(platform.capabilities).toEqual({ serviceWorker: false, notifications: false, fileDownload: false, externalLinks: true, webShare: false });
    await expect(platform.init()).resolves.toBeUndefined();
    expect(platform.launchParams()).toMatchObject({ watchCode: null, debug: false, fromNotification: false, source: 'direct' });
    expect(platform.canInstall()).toBe(false);
    await expect(platform.promptInstall()).resolves.toBe(false);
    // Plain Node has no page address and this build names no public one: no link.
    expect(platform.shareUrl('watch_challenge', 'AB12')).toEqual(own(''));
    expect(platform.shareUrl('game_link')).toEqual(own(''));
    expect(() => {
      platform.loadingStart();
      platform.loadingStop();
      platform.gameplayStart();
      platform.gameplayStop();
      platform.happytime();
      platform.onMuteChange(() => undefined);
      platform.onInstallAvailable(() => undefined);
      platform.onUpdateReady(() => undefined);
    }).not.toThrow();
  });

  it('builds the preview platform with every optional feature off', async () => {
    const platform = createArtifactPlatform();
    expect(platform.id).toBe('artifact');
    expect(platform.capabilities).toEqual({ serviceWorker: false, notifications: false, fileDownload: false, externalLinks: false, webShare: false });
    await expect(platform.init()).resolves.toBeUndefined();
    expect(platform.canInstall()).toBe(false);
  });

  it('shares no link from the preview frame, whose own address opens for nobody else', () => {
    vi.stubGlobal('location', { protocol: 'https:', origin: 'https://frame.example', pathname: '/preview/', hash: '', search: '' });
    const platform = createArtifactPlatform();
    for (const kind of KINDS) expect(platform.shareUrl(kind)).toEqual(own(''));
    expect(platform.shareUrl('watch_challenge', 'ABCDE-FGHJK-LMNP')).toEqual(own(''));
  });

  it('shares the public address from the preview frame when the build names one', () => {
    vi.stubEnv('VITE_PUBLIC_URL', 'https://example.org/kl/');
    const platform = createArtifactPlatform();
    expect(platform.shareUrl('daily_result')).toEqual(own('https://example.org/kl/?source=share_daily'));
    expect(platform.shareUrl('watch_challenge', 'AB12')).toEqual(own('https://example.org/kl/?source=share_watch#watch-AB12'));
  });

  it('shares the page\'s own address on the web, marked by kind, without its query or fragment', () => {
    vi.stubGlobal('location', { protocol: 'https:', origin: 'https://play.example', pathname: '/kl/', hash: '#watch-OLD1', search: '?source=notification&e2e=1' });
    const platform = createWebPlatform();
    expect(platform.shareUrl('daily_result')).toEqual(own('https://play.example/kl/?source=share_daily'));
    expect(platform.shareUrl('challenge_reply')).toEqual(own('https://play.example/kl/?source=share_reply'));
    expect(platform.shareUrl('game_link')).toEqual(own('https://play.example/kl/?source=share_game'));
    expect(platform.shareUrl('watch_challenge', 'AB12')).toEqual(own('https://play.example/kl/?source=share_watch#watch-AB12'));
    expect(platform.launchParams()).toMatchObject({ source: 'notification', fromNotification: true, watchCode: 'OLD1', e2e: true });
  });

  it('prefers the public address the build names', () => {
    vi.stubGlobal('location', { protocol: 'https:', origin: 'https://staging.example', pathname: '/', hash: '', search: '' });
    vi.stubEnv('VITE_PUBLIC_URL', 'https://example.org/kl/');
    expect(createWebPlatform().shareUrl('game_link')).toEqual(own('https://example.org/kl/?source=share_game'));
  });

  it('has no link to share from a page that is not on the web', () => {
    vi.stubGlobal('location', { protocol: 'file:', origin: 'null', pathname: '/home/kl/index.html', hash: '', search: '' });
    expect(createWebPlatform().shareUrl('game_link')).toEqual(own(''));
  });

  it('does not differ between two web platforms made in one process', () => {
    expect(createWebPlatform().capabilities).toEqual(createWebPlatform().capabilities);
  });
});

describe('watchForUpdates', () => {
  type Listener = () => void;
  function fakeWorker(state: string): { state: string; listeners: Listener[]; addEventListener(type: string, listener: Listener): void; become(next: string): void } {
    return {
      state,
      listeners: [],
      addEventListener(_type, listener) {
        this.listeners.push(listener);
      },
      become(next) {
        this.state = next;
        for (const listener of this.listeners) listener();
      },
    };
  }
  function fakeRegistration(): { waiting: unknown; installing: ReturnType<typeof fakeWorker> | null; found: Listener[]; addEventListener(type: string, listener: Listener): void } {
    return {
      waiting: null,
      installing: null,
      found: [],
      addEventListener(_type, listener) {
        this.found.push(listener);
      },
    };
  }
  const watch = (registration: ReturnType<typeof fakeRegistration>, controller: unknown, onWaiting: () => void): void =>
    watchForUpdates(registration as unknown as ServiceWorkerRegistration, { controller } as unknown as ServiceWorkerContainer, onWaiting);

  it('reports a worker that was already waiting when the page opened', () => {
    const registration = fakeRegistration();
    registration.waiting = {};
    let reports = 0;
    watch(registration, {}, () => reports++);
    expect(reports).toBe(1);
  });

  it('does not call the first install an update', () => {
    const registration = fakeRegistration();
    const worker = fakeWorker('installing');
    registration.installing = worker;
    let reports = 0;
    watch(registration, null, () => reports++);
    registration.waiting = worker;
    worker.become('installed');
    expect(reports).toBe(0);
  });

  it('reports a new worker found later, once it has installed', () => {
    const registration = fakeRegistration();
    let reports = 0;
    watch(registration, {}, () => reports++);
    expect(reports).toBe(0);

    const worker = fakeWorker('installing');
    registration.installing = worker;
    for (const listener of registration.found) listener();
    expect(reports).toBe(0);
    registration.waiting = worker;
    worker.become('installed');
    expect(reports).toBe(1);
    worker.become('activating');
    expect(reports).toBe(1);
  });
});

describe('the CrazyGames SDK tag', () => {
  it('is async, so the page never waits for the portal\'s host', () => {
    const attributes = crazyGamesTagAttributes();
    expect(attributes).toMatchObject({ id: CRAZYGAMES_TAG_ID, src: CRAZYGAMES_SDK_URL, async: true });
    expect(CRAZYGAMES_SDK_URL).toBe('https://sdk.crazygames.com/crazygames-sdk-v3.js');
  });

  it('records a failed load on itself, where the adapter looks for it', async () => {
    const attributes: Record<string, string> = {};
    const element = {
      setAttribute: (name: string, value: string) => void (attributes[name] = value),
      hasAttribute: (name: string) => name in attributes,
      addEventListener: () => undefined,
    };
    // The handler as the browser would run it: `this` is the script element.
    new Function(String(crazyGamesTagAttributes().onerror)).call(element);
    expect(attributes).toEqual({ [CRAZYGAMES_TAG_FAILED]: '' });

    const platform = createCrazyGamesPlatform({ locate: () => undefined, scriptTag: () => element, scriptWaitMs: 5_000, initTimeoutMs: 5_000 });
    const started = Date.now();
    await platform.init();
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('the CrazyGames platform', () => {
  const quick = { scriptWaitMs: 60, initTimeoutMs: 60 };
  const noTag = { scriptTag: () => null };
  const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  function fakeSdk(overrides: Partial<NonNullable<CrazySdk['game']>> = {}): { sdk: CrazySdk; calls: string[]; settingsListeners: Array<(settings: { muteAudio?: unknown }) => void> } {
    const calls: string[] = [];
    const settingsListeners: Array<(settings: { muteAudio?: unknown }) => void> = [];
    const sdk: CrazySdk = {
      init: () => {
        calls.push('init');
        return Promise.resolve();
      },
      game: {
        loadingStart: () => void calls.push('loadingStart'),
        loadingStop: () => void calls.push('loadingStop'),
        gameplayStart: () => void calls.push('gameplayStart'),
        gameplayStop: () => void calls.push('gameplayStop'),
        happytime: () => void calls.push('happytime'),
        inviteLink: (params) => `https://www.crazygames.com/game/keepers-light?${new URLSearchParams(params).toString()}`,
        getInviteParam: (name) => (name === 'watch' ? 'ROOM-1234' : null),
        settings: { muteAudio: false },
        addSettingsChangeListener: (listener) => void settingsListeners.push(listener),
        ...overrides,
      },
    };
    return { sdk, calls, settingsListeners };
  }

  /** The SDK's script tag: it has neither loaded nor failed until the test says so. */
  function fakeTag(): { tag: SdkScriptTag; fire(type: 'load' | 'error'): void } {
    const listeners: Record<'load' | 'error', Array<() => void>> = { load: [], error: [] };
    return {
      tag: { addEventListener: (type, listener) => void listeners[type].push(listener), hasAttribute: () => false },
      fire: (type) => listeners[type].forEach((listener) => listener()),
    };
  }

  /** A script that is still on its way: `arrive()` is the moment it has run. */
  function slowScript(): { sdk: CrazySdk; calls: string[]; options: { locate: () => CrazySdk | undefined; scriptTag: () => SdkScriptTag }; arrive(): void; fail(): void } {
    const { sdk, calls } = fakeSdk({ settings: { muteAudio: true } });
    const { tag, fire } = fakeTag();
    let present = false;
    return {
      sdk,
      calls,
      options: { locate: () => (present ? sdk : undefined), scriptTag: () => tag },
      arrive(): void {
        present = true;
        fire('load');
      },
      fail: () => fire('error'),
    };
  }

  it('has no worker, no notifications, no downloads and nothing to install', () => {
    const platform = createCrazyGamesPlatform({ locate: () => undefined, ...noTag, ...quick });
    expect(platform.id).toBe('crazygames');
    expect(platform.capabilities).toEqual({ serviceWorker: false, notifications: false, fileDownload: false, externalLinks: false, webShare: false });
    expect(platform.canInstall()).toBe(false);
  });

  it('initialises the SDK once and forwards the lifecycle hooks', async () => {
    const { sdk, calls } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await Promise.all([platform.init(), platform.init()]);
    platform.loadingStart();
    platform.loadingStop();
    platform.gameplayStart();
    platform.happytime();
    platform.gameplayStop();
    expect(calls).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart', 'happytime', 'gameplayStop']);
  });

  it('tells an SDK that was not ready yet where the game is by then', async () => {
    const { sdk, calls } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    platform.loadingStart();
    platform.loadingStop();
    platform.gameplayStart();
    // The first hook starts looking for the SDK; no hook reaches it until its init() has resolved.
    expect([...calls]).toEqual([]);
    await platform.init();
    expect(calls).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart']);
  });

  it('tells it the state, not the history', async () => {
    const { sdk, calls } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    platform.loadingStart();
    platform.gameplayStart();
    platform.happytime();
    platform.gameplayStop();
    await platform.init();
    // Still loading, not playing: the board that came and went and its happy moment are not replayed.
    expect(calls).toEqual(['init', 'loadingStart']);
    platform.loadingStop();
    expect(calls).toEqual(['init', 'loadingStart', 'loadingStop']);
  });

  it('waits for the script\'s own load event, not for a guess at when it has run', async () => {
    const script = slowScript();
    const platform = createCrazyGamesPlatform({ ...script.options, scriptWaitMs: 5_000, initTimeoutMs: 5_000 });
    const started = Date.now();
    setTimeout(script.arrive, 20);
    await platform.init();
    expect(Date.now() - started).toBeLessThan(1_000);
    platform.happytime();
    expect(script.calls).toEqual(['init', 'happytime']);
  });

  it('resolves at once when the script fails, and the hooks stay silent', async () => {
    const script = slowScript();
    const platform = createCrazyGamesPlatform({ ...script.options, scriptWaitMs: 5_000, initTimeoutMs: 5_000 });
    const started = Date.now();
    setTimeout(script.fail, 10);
    await expect(platform.init()).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1_000);
    platform.gameplayStart();
    expect(script.calls).toEqual([]);
  });

  it('resolves at once on a page without the tag', async () => {
    const platform = createCrazyGamesPlatform({ locate: () => undefined, ...noTag, scriptWaitMs: 5_000, initTimeoutMs: 5_000 });
    const started = Date.now();
    await expect(platform.init()).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(500);
    expect(() => {
      platform.loadingStart();
      platform.gameplayStart();
      platform.happytime();
    }).not.toThrow();
    expect(platform.launchParams()).toMatchObject({ source: 'crazygames', watchCode: null });
    for (const kind of KINDS) expect(platform.shareUrl(kind, 'AB12')).toEqual(own(''));
  });

  it('stops waiting for a script that neither loads nor fails, within its time limit', async () => {
    const script = slowScript();
    const platform = createCrazyGamesPlatform({ ...script.options, ...quick });
    const started = Date.now();
    await expect(platform.init()).resolves.toBeUndefined();
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(50);
    expect(waited).toBeLessThan(1_000);
    expect(script.calls).toEqual([]);
  });

  it('attaches an SDK that arrives after init() has stopped waiting', async () => {
    const script = slowScript();
    const platform = createCrazyGamesPlatform({ ...script.options, ...quick });
    const heard: boolean[] = [];
    platform.onMuteChange((muted) => heard.push(muted));
    platform.loadingStart();
    await platform.init();
    platform.loadingStop();
    platform.gameplayStart();
    expect(script.calls).toEqual([]);

    script.arrive();
    await pause(10);
    expect(script.calls).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart']);
    expect(heard).toEqual([true]);
    platform.happytime();
    platform.gameplayStop();
    expect(script.calls).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart', 'happytime', 'gameplayStop']);
    expect(platform.shareUrl('game_link')).toEqual(invite('https://www.crazygames.com/game/keepers-light?source=share_game'));
  });

  it('attaches an SDK whose own init() finishes after the time limit', async () => {
    const { sdk, calls } = fakeSdk();
    let settled = false;
    sdk.init = () => pause(120).then(() => void (settled = true));
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    platform.gameplayStart();
    await platform.init();
    // init() stopped at its own limit (60 ms), before the SDK's init (120 ms) settled. Asked by
    // order and not by the clock: a busy machine runs both timers late, never out of order.
    expect(settled).toBe(false);
    expect(calls).toEqual([]);
    await pause(150);
    expect(calls).toEqual(['gameplayStart']);
  });

  it('resolves when the SDK init rejects, throws or never settles', async () => {
    const variants: Array<CrazySdk['init']> = [
      () => Promise.reject(new Error('sdk error')),
      () => {
        throw new Error('sdk broke');
      },
      () => new Promise(() => undefined),
    ];
    for (const init of variants) {
      const { sdk, calls } = fakeSdk();
      sdk.init = init;
      const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
      platform.loadingStart();
      await expect(platform.init()).resolves.toBeUndefined();
      platform.gameplayStart();
      expect(calls).toEqual([]);
    }
  });

  it('resolves when looking for the SDK or its tag throws', async () => {
    const throwing = (): never => {
      throw new Error('no window here');
    };
    await expect(createCrazyGamesPlatform({ locate: throwing, scriptTag: throwing, ...quick }).init()).resolves.toBeUndefined();
    const deaf: SdkScriptTag = { addEventListener: throwing, hasAttribute: throwing };
    await expect(createCrazyGamesPlatform({ locate: () => undefined, scriptTag: () => deaf, ...quick }).init()).resolves.toBeUndefined();
  });

  it('survives hooks that throw, reject or are missing', async () => {
    const { sdk } = fakeSdk({
      loadingStart: () => {
        throw new Error('changed api');
      },
      gameplayStart: () => Promise.reject(new Error('not allowed')),
      happytime: undefined,
    });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await platform.init();
    expect(() => {
      platform.loadingStart();
      platform.gameplayStart();
      platform.happytime();
    }).not.toThrow();
    // Let the rejected promise settle: an unhandled rejection would fail the run.
    await pause(5);
  });

  it('works with an SDK that has no game module at all', async () => {
    const platform = createCrazyGamesPlatform({ locate: () => ({ init: () => Promise.resolve() }), ...quick });
    await platform.init();
    expect(() => platform.gameplayStart()).not.toThrow();
    expect(platform.launchParams().watchCode).toBeNull();
  });

  it('shares the portal\'s invite link, carrying the mark and the challenge as its parameters, and says it is the portal\'s', async () => {
    const { sdk } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await platform.init();
    expect(platform.shareUrl('watch_challenge', 'AB12-cd34')).toEqual(invite('https://www.crazygames.com/game/keepers-light?source=share_watch&watch=AB12-cd34'));
    expect(platform.shareUrl('challenge_reply', 'AB12-cd34')).toEqual(invite('https://www.crazygames.com/game/keepers-light?source=share_reply&watch=AB12-cd34'));
    expect(platform.shareUrl('daily_result')).toEqual(invite('https://www.crazygames.com/game/keepers-light?source=share_daily'));
    expect(platform.shareUrl('game_link')).toEqual(invite('https://www.crazygames.com/game/keepers-light?source=share_game'));
  });

  it('reads the challenge and the mark of an invite at launch, once the SDK is there', async () => {
    const { sdk } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    expect(platform.launchParams()).toMatchObject({ watchCode: null, source: 'crazygames' });
    await platform.init();
    // An invite made before links carried a mark: the code alone says it was shared.
    expect(platform.launchParams()).toMatchObject({ watchCode: 'ROOM-1234', source: 'share_watch' });

    const { sdk: marked } = fakeSdk({ getInviteParam: (name) => ({ watch: 'ROOM-1234', source: 'share_reply' })[name] ?? null });
    const other = createCrazyGamesPlatform({ locate: () => marked, ...quick });
    await other.init();
    expect(other.launchParams()).toMatchObject({ watchCode: 'ROOM-1234', source: 'share_reply' });

    const { sdk: daily } = fakeSdk({ getInviteParam: (name) => (name === 'source' ? 'share_daily' : null) });
    const third = createCrazyGamesPlatform({ locate: () => daily, ...quick });
    await third.init();
    expect(third.launchParams()).toMatchObject({ watchCode: null, source: 'share_daily' });
  });

  it('never shares the game frame\'s own address', async () => {
    vi.stubGlobal('location', { protocol: 'https:', origin: 'https://games.crazygames.example', pathname: '/keepers-light/index.html', hash: '', search: '' });
    const { sdk } = fakeSdk({
      inviteLink: () => {
        throw new Error('no invites here');
      },
      getInviteParam: () => ({ not: 'a string' }),
    });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await platform.init();
    for (const kind of KINDS) {
      expect(platform.shareUrl(kind)).toEqual(own(''));
      expect(platform.shareUrl(kind, 'AB12')).toEqual(own(''));
    }
    expect(platform.launchParams()).toMatchObject({ watchCode: null, source: 'crazygames' });

    const { sdk: promising } = fakeSdk({ inviteLink: () => Promise.resolve('https://later.example') });
    const other = createCrazyGamesPlatform({ locate: () => promising, ...quick });
    await other.init();
    expect(other.shareUrl('watch_challenge', 'AB12')).toEqual(own(''));

    const { sdk: empty } = fakeSdk({ inviteLink: () => '' });
    const third = createCrazyGamesPlatform({ locate: () => empty, ...quick });
    await third.init();
    expect(third.shareUrl('game_link')).toEqual(own(''));
  });

  it('falls back to the public address the build names when the portal gives no link: the game\'s own link, not the portal\'s', async () => {
    vi.stubEnv('VITE_PUBLIC_URL', 'https://example.org/kl/');
    const { sdk } = fakeSdk({ inviteLink: undefined });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await platform.init();
    expect(platform.shareUrl('watch_challenge', 'AB12')).toEqual(own('https://example.org/kl/?source=share_watch#watch-AB12'));
    expect(platform.shareUrl('daily_result')).toEqual(own('https://example.org/kl/?source=share_daily'));

    const without = createCrazyGamesPlatform({ locate: () => undefined, ...noTag, ...quick });
    expect(without.shareUrl('game_link')).toEqual(own('https://example.org/kl/?source=share_game'));
  });

  it('reports the portal mute setting at start and on every change', async () => {
    const { sdk, settingsListeners } = fakeSdk({ settings: { muteAudio: true } });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    const heard: boolean[] = [];
    platform.onMuteChange((muted) => heard.push(muted));
    await platform.init();
    expect(heard).toEqual([true]);

    settingsListeners[0]?.({ muteAudio: true });
    settingsListeners[0]?.({ muteAudio: false });
    settingsListeners[0]?.({ muteAudio: 'yes' });
    settingsListeners[0]?.({});
    expect(heard).toEqual([true, false]);

    const late: boolean[] = [];
    platform.onMuteChange((muted) => late.push(muted));
    expect(late).toEqual([false]);
  });

  it('keeps going when a mute listener throws', async () => {
    const { sdk } = fakeSdk({ settings: { muteAudio: true } });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    const heard: boolean[] = [];
    platform.onMuteChange(() => {
      throw new Error('listener failed');
    });
    platform.onMuteChange((muted) => heard.push(muted));
    await expect(platform.init()).resolves.toBeUndefined();
    expect(heard).toEqual([true]);
  });
});
