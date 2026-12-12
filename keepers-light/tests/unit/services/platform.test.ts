import { describe, expect, it } from 'vitest';
import type { LaunchParams } from '../../../src/contracts/services';
import { createPlatform, parseLaunch, validWatchCode } from '../../../src/services/platform';
import type { LaunchInput } from '../../../src/services/platform';
import { createArtifactPlatform } from '../../../src/services/platform/artifact';
import { createCrazyGamesPlatform } from '../../../src/services/platform/crazygames';
import type { CrazySdk } from '../../../src/services/platform/crazygames';
import { shareLink } from '../../../src/services/platform/shared';
import { createWebPlatform, watchForUpdates } from '../../../src/services/platform/web';

const launch = (input: Partial<LaunchInput>): LaunchParams & { e2e: boolean } =>
  parseLaunch({ hash: '', search: '', standalone: false, platform: 'web', ...input });

describe('parseLaunch', () => {
  const table: Array<[string, Partial<LaunchInput>, Partial<LaunchParams & { e2e: boolean }>]> = [
    ['a plain visit', {}, { watchCode: null, fromNotification: false, debug: false, source: 'direct', e2e: false }],
    ['a challenge link', { hash: '#watch-AB12-cd34' }, { watchCode: 'AB12-cd34', source: 'share' }],
    ['a challenge link without the hash sign', { hash: 'watch-AB12' }, { watchCode: 'AB12', source: 'share' }],
    ['debug', { hash: '#debug' }, { debug: true, watchCode: null, source: 'direct' }],
    ['challenge and debug joined by &', { hash: '#watch-AB12&debug' }, { watchCode: 'AB12', debug: true, source: 'share' }],
    ['debug and challenge joined by a comma', { hash: '#debug,watch-AB12' }, { watchCode: 'AB12', debug: true, source: 'share' }],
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
    ['a shared game link', { search: '?source=share' }, { source: 'share', fromNotification: false }],
    ['the installed app by its start address', { search: '?source=installed' }, { source: 'installed' }],
    ['the installed app by display mode', { standalone: true }, { source: 'installed' }],
    ['a challenge opened in the installed app', { standalone: true, hash: '#watch-AB12' }, { source: 'share', watchCode: 'AB12' }],
    ['an unknown source', { search: '?source=newsletter' }, { source: 'direct' }],
    ['debug in the query', { search: '?debug=1' }, { debug: true }],
    ['debug switched off in the query', { search: '?debug=0' }, { debug: false }],
    ['the test hook', { search: '?e2e=1' }, { e2e: true, debug: false }],
    ['the query without its question mark', { search: 'e2e=1&debug=1&source=installed' }, { e2e: true, debug: true, source: 'installed' }],
    ['the portal', { platform: 'crazygames' }, { source: 'crazygames' }],
    ['a portal invite', { platform: 'crazygames', inviteCode: 'ROOM-1234' }, { source: 'share', watchCode: 'ROOM-1234' }],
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
});

describe('shareLink', () => {
  it('adds the challenge as a plain fragment', () => {
    expect(shareLink('https://example.org/kl/')).toBe('https://example.org/kl/');
    expect(shareLink('https://example.org/kl/', 'AB12-cd34')).toBe('https://example.org/kl/#watch-AB12-cd34');
    expect(shareLink('https://example.org/kl/index.html#debug', 'AB12')).toBe('https://example.org/kl/index.html#watch-AB12');
    expect(shareLink('https://example.org/kl/#watch-OLD1')).toBe('https://example.org/kl/');
  });

  it('gives no link where the game has no address', () => {
    expect(shareLink('', 'AB12')).toBe('');
    expect(shareLink('')).toBe('');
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
    expect(platform.shareUrl('AB12')).toBe('');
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
    const platform = createArtifactPlatform();
    expect(platform.shareUrl()).toBe('');
    expect(platform.shareUrl('ABCDE-FGHJK-LMNP')).toBe('');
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

describe('the CrazyGames platform', () => {
  const quick = { scriptWaitMs: 60, initTimeoutMs: 60, pollMs: 5 };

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
        inviteLink: (params) => `https://www.crazygames.com/game/keepers-light?watch=${params.watch}`,
        getInviteParam: (name) => (name === 'watch' ? 'ROOM-1234' : null),
        settings: { muteAudio: false },
        addSettingsChangeListener: (listener) => void settingsListeners.push(listener),
        ...overrides,
      },
    };
    return { sdk, calls, settingsListeners };
  }

  it('has no worker, no notifications, no downloads and nothing to install', () => {
    const platform = createCrazyGamesPlatform({ locate: () => undefined, ...quick });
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

  it('replays hooks called before the SDK was ready, in order', async () => {
    const { sdk, calls } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    platform.loadingStart();
    platform.loadingStop();
    platform.gameplayStart();
    // The first hook starts the SDK; nothing else reaches it until its init() has resolved.
    expect([...calls]).toEqual(['init']);
    await platform.init();
    expect(calls).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart']);
  });

  it('waits for a script that arrives late', async () => {
    const { sdk, calls } = fakeSdk();
    let present = false;
    setTimeout(() => (present = true), 20);
    const platform = createCrazyGamesPlatform({ locate: () => (present ? sdk : undefined), ...quick });
    await platform.init();
    platform.happytime();
    expect(calls).toEqual(['init', 'happytime']);
  });

  it('resolves without the SDK when the script never arrives, and the hooks stay silent', async () => {
    const platform = createCrazyGamesPlatform({ locate: () => undefined, ...quick });
    const started = Date.now();
    await expect(platform.init()).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1000);
    expect(() => {
      platform.loadingStart();
      platform.gameplayStart();
      platform.happytime();
    }).not.toThrow();
    expect(platform.launchParams()).toMatchObject({ source: 'crazygames', watchCode: null });
    expect(platform.shareUrl('AB12')).toBe('');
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
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it('works with an SDK that has no game module at all', async () => {
    const platform = createCrazyGamesPlatform({ locate: () => ({ init: () => Promise.resolve() }), ...quick });
    await platform.init();
    expect(() => platform.gameplayStart()).not.toThrow();
    expect(platform.launchParams().watchCode).toBeNull();
  });

  it('uses the portal invite link for a challenge and reads the invite code at launch', async () => {
    const { sdk } = fakeSdk();
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    expect(platform.launchParams().watchCode).toBeNull();
    await platform.init();
    expect(platform.shareUrl('AB12-cd34')).toBe('https://www.crazygames.com/game/keepers-light?watch=AB12-cd34');
    expect(platform.launchParams()).toMatchObject({ watchCode: 'ROOM-1234', source: 'share' });
  });

  it('falls back when the invite calls fail or answer with something else', async () => {
    const { sdk } = fakeSdk({
      inviteLink: () => {
        throw new Error('no invites here');
      },
      getInviteParam: () => ({ not: 'a string' }),
    });
    const platform = createCrazyGamesPlatform({ locate: () => sdk, ...quick });
    await platform.init();
    expect(platform.shareUrl('AB12')).toBe('');
    expect(platform.launchParams()).toMatchObject({ watchCode: null, source: 'crazygames' });

    const { sdk: promising } = fakeSdk({ inviteLink: () => Promise.resolve('https://later.example') });
    const other = createCrazyGamesPlatform({ locate: () => promising, ...quick });
    await other.init();
    expect(other.shareUrl('AB12')).toBe('');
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
