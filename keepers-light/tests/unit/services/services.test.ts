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
    await expect(services.platform.init()).resolves.toBeUndefined();
    await expect(services.config.refresh()).resolves.toBeUndefined();

    services.analytics.track('map_view', { houses_lit: 2 });
    expect(services.analytics.recent()).toEqual([{ name: 'map_view', props: { houses_lit: 2 }, at: expect.any(Number) as number, session: 3 }]);
    // Every event carries the app version and the platform as context.
    expect(quiet).toHaveBeenCalledWith('[analytics] map_view', { houses_lit: 2 }, { app_version: GAME.version, platform: 'web' });

    expect(() => {
      services.sfx.configure({ sound: true, ambience: false, muted: false });
      services.sfx.step(0.5);
      services.sfx.lantern(1);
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
});
