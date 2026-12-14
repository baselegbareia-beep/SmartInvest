import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import { createClock, createMemoryStore, createServices, createStore } from '../../../src/services';

describe('createServices', () => {
  // createSfx (not under test here) listens for the page being hidden as soon as it is created.
  beforeEach(() => {
    vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('assembles every service where the browser offers nothing at all (plain Node)', async () => {
    const quiet = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const store = createStore();
    const clock = createClock(store);
    const { services, assignments } = createServices({ store, clock, playerId: 'anon-1', session: 3, sticky: { juice: 'minimal', gone: 'x' } });

    expect(Object.keys(services).sort()).toEqual(['analytics', 'clock', 'config', 'haptics', 'platform', 'reminders', 'sfx', 'store']);
    expect(services.store).toBe(store);
    expect(services.clock).toBe(clock);
    expect(services.store.persistent).toBe(false);
    expect(services.platform.id).toBe('web');
    expect(services.config.tunables).toEqual(DEFAULT_TUNABLES);
    expect(services.config.variants).toEqual({});
    // The shipped experiments are all disabled: a known earlier assignment is kept, an unknown one dropped.
    expect(assignments).toEqual({ juice: 'minimal' });
    expect(services.reminders.capability()).toBe('none');
    // No key and no settings address in this build: nothing can ever leave the device.
    expect(services.analytics.remoteSinks()).toEqual([]);
    expect(services.config.fetchesFile).toBe(false);
    await expect(services.platform.init()).resolves.toBeUndefined();
    await expect(services.config.refresh()).resolves.toBeUndefined();

    services.analytics.track('map_view', { houses_lit: 2 });
    expect(services.analytics.recent()).toEqual([{ name: 'map_view', props: { houses_lit: 2 }, at: expect.any(Number) as number, session: 3 }]);
    // Every event carries the app version and the platform as context.
    expect(quiet).toHaveBeenCalledWith('[analytics] map_view', { houses_lit: 2 }, { app_version: GAME.version, platform: 'web' });

    expect(() => {
      services.sfx.configure({ sound: true, ambience: false, muted: false });
      services.sfx.step(0.5);
      services.sfx.lantern(1, 1);
      services.sfx.stranded();
      services.haptics.configure({ enabled: true });
      services.haptics.step();
      services.haptics.stranded();
      services.analytics.flush();
    }).not.toThrow();
    quiet.mockRestore();
  });

  it('honours the saved statistics setting from the first event', () => {
    const quiet = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const store = createMemoryStore();
    const { services } = createServices({ store, clock: createClock(store), playerId: 'anon-2', session: 1, sticky: {}, analyticsEnabled: false });
    services.analytics.track('map_view', { houses_lit: 1 });
    expect(services.analytics.sinks()).toEqual(['local', 'console']);
    expect(services.analytics.recent()).toHaveLength(1);
    quiet.mockRestore();
  });

  describe('a build made with keys and a settings address', () => {
    function keyed(analyticsEnabled: boolean): ReturnType<typeof createServices>['services'] {
      // The settings file is fetched by a timer a few seconds in: it must not fire in a test.
      vi.useFakeTimers();
      vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');
      vi.stubEnv('VITE_GA_GAME_KEY', 'game');
      vi.stubEnv('VITE_GA_SECRET_KEY', 'secret');
      vi.stubEnv('VITE_REMOTE_CONFIG_URL', 'https://config.example.test/kl.json');
      const store = createMemoryStore();
      return createServices({ store, clock: createClock(store), playerId: 'anon-3', session: 1, sticky: {}, analyticsEnabled }).services;
    }

    it('says what it can send and fetch, also while statistics are switched off', () => {
      const quiet = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
      const services = keyed(false);
      expect(services.analytics.remoteSinks()).toEqual(['posthog', 'gameanalytics']);
      expect(services.analytics.sinks()).toEqual(['local', 'console']);
      expect(services.config.fetchesFile).toBe(true);
      quiet.mockRestore();
    });

    it('names no remote sink for a browser that sends a privacy signal', () => {
      for (const navigator of [{ globalPrivacyControl: true }, { doNotTrack: '1' }]) {
        vi.stubGlobal('navigator', navigator);
        const services = keyed(true);
        expect(services.analytics.remoteSinks()).toEqual([]);
        expect(services.analytics.sinks()).toEqual(['local', 'console']);
      }
    });
  });
});
