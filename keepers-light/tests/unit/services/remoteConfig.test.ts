import { describe, expect, it, vi } from 'vitest';
import { EXPERIMENTS } from '../../../src/config/experiments';
import type { Experiment } from '../../../src/config/experiments';
import { GAME } from '../../../src/config/game';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import { TUNABLE_RULES, applyOverrides, assignVariant, createRemoteConfig, hashString, parseRemoteFile, validOverrides } from '../../../src/services/remoteConfig';
import { createMemoryStore } from '../../../src/services/storage';

/** Every leaf of an object as a dotted path. */
function leafPaths(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    child !== null && typeof child === 'object' ? leafPaths(child as object, `${prefix}${key}.`) : [`${prefix}${key}`],
  );
}

function valueAt(source: object, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown>)[key], source);
}

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: () => Promise.resolve(body) } as unknown as Response;
}

const juice: Experiment = {
  key: 'juice',
  description: 'test',
  enabled: true,
  variants: [
    { name: 'full', weight: 50, set: { juice: 'full' } },
    { name: 'minimal', weight: 50, set: { juice: 'minimal' } },
  ],
};

function storeWith(file: unknown): ReturnType<typeof createMemoryStore> {
  const store = createMemoryStore();
  store.set(GAME.storage.remoteConfig, typeof file === 'string' ? file : JSON.stringify(file));
  return store;
}

describe('the table of tunable rules', () => {
  it('has exactly one rule for every tunable', () => {
    expect(Object.keys(TUNABLE_RULES).sort()).toEqual(leafPaths(DEFAULT_TUNABLES).sort());
  });

  it('accepts every default value', () => {
    const defaults = Object.fromEntries(leafPaths(DEFAULT_TUNABLES).map((path) => [path, valueAt(DEFAULT_TUNABLES, path)]));
    expect(validOverrides(defaults)).toEqual(defaults);
  });

  it('accepts everything the shipped experiments set', () => {
    for (const experiment of EXPERIMENTS) {
      for (const variant of experiment.variants) {
        expect(validOverrides(variant.set), `${experiment.key}/${variant.name}`).toEqual(variant.set);
      }
    }
  });
});

describe('applyOverrides', () => {
  const accepted: Array<[string, unknown]> = [
    ['ftue.enabled', false],
    ['ftue.idleHintMs', 0],
    ['ftue.idleHintMs', 8000],
    ['juice', 'minimal'],
    ['watch.curve', 'linear'],
    ['watch.access', 'afterDaily'],
    ['watch.rareLanternChance', 0],
    ['watch.rareLanternChance', 1],
    ['watch.rareLanternChance', 0.25],
    ['watch.rareLanternMinSolved', 0],
    ['daily.reward', 'lantern'],
    ['share.wording', 'b'],
    ['streak.mode', 'none'],
    ['streak.maxFreezes', 0],
    ['streak.freezeEveryNights', 1],
    ['streak.repairMaxMissedNights', 14],
    ['wellbeing.breakReminderMinutes', 0],
    ['wellbeing.surveyIntervalDays', 60],
    ['wellbeing.surveyMinDailies', 3],
    ['reminders.minDailiesBeforePrompt', 5],
    ['reminders.promptCooldownDays', 30],
    ['hint.steps', 5],
  ];

  const ignored: Array<[string, unknown, string]> = [
    ['watch.speed', 3, 'unknown path'],
    ['watch', { curve: 'linear' }, 'a branch, not a leaf'],
    ['__proto__', { polluted: true }, 'not a tunable'],
    ['constructor', 'x', 'not a tunable'],
    ['toString', 'x', 'not a tunable'],
    ['ftue.enabled', 'false', 'string for a boolean'],
    ['ftue.enabled', 0, 'number for a boolean'],
    ['ftue.idleHintMs', '5000', 'string for a number'],
    ['ftue.idleHintMs', -1, 'negative duration'],
    ['ftue.idleHintMs', 2.5, 'fraction of a millisecond'],
    ['ftue.idleHintMs', 600_000, 'beyond the bound'],
    ['juice', 'maximal', 'unknown word'],
    ['juice', true, 'boolean for a word'],
    ['watch.curve', 'SAW', 'wrong case'],
    ['watch.access', 'never', 'unknown word'],
    ['watch.rareLanternChance', 1.01, 'chance above 1'],
    ['watch.rareLanternChance', -0.1, 'chance below 0'],
    ['watch.rareLanternChance', Number.NaN, 'not a number'],
    ['watch.rareLanternChance', Number.POSITIVE_INFINITY, 'not finite'],
    ['watch.rareLanternMinSolved', -3, 'negative count'],
    ['watch.rareLanternMinSolved', 1.5, 'fractional count'],
    ['streak.maxFreezes', -1, 'negative count'],
    ['streak.freezeEveryNights', 0, 'a freeze every zero nights'],
    ['hint.steps', 0, 'a hint that shows nothing'],
    ['hint.steps', null, 'null'],
    ['share.wording', 'c', 'unknown word'],
  ];

  it.each(accepted)('accepts %s = %j', (path, value) => {
    const result = applyOverrides(DEFAULT_TUNABLES, { [path]: value });
    expect(valueAt(result, path)).toBe(value);
  });

  it.each(ignored)('ignores %s = %j (%s)', (path, value) => {
    const overrides = Object.fromEntries([[path, value]]);
    expect(applyOverrides(DEFAULT_TUNABLES, overrides)).toEqual(DEFAULT_TUNABLES);
  });

  it('applies the good entries of a mixed map and ignores the rest', () => {
    const result = applyOverrides(DEFAULT_TUNABLES, { 'watch.curve': 'linear', 'watch.rareLanternChance': 7, nonsense: 1, 'hint.steps': 4 });
    expect(result.watch).toEqual({ ...DEFAULT_TUNABLES.watch, curve: 'linear' });
    expect(result.hint.steps).toBe(4);
  });

  it('ignores overrides that are not a map', () => {
    for (const overrides of [null, undefined, 'watch.curve=linear', 3, ['watch.curve', 'linear'], true]) {
      expect(applyOverrides(DEFAULT_TUNABLES, overrides)).toEqual(DEFAULT_TUNABLES);
    }
  });

  it('returns a new, deeply frozen object and leaves the base alone', () => {
    const before = JSON.stringify(DEFAULT_TUNABLES);
    const result = applyOverrides(DEFAULT_TUNABLES, { juice: 'minimal' });
    expect(result).not.toBe(DEFAULT_TUNABLES);
    expect(result.watch).not.toBe(DEFAULT_TUNABLES.watch);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.watch)).toBe(true);
    expect(Object.isFrozen(result.streak)).toBe(true);
    expect(() => {
      (result as { juice: string }).juice = 'full';
    }).toThrow(TypeError);
    expect(JSON.stringify(DEFAULT_TUNABLES)).toBe(before);
    expect(Object.isFrozen(DEFAULT_TUNABLES)).toBe(false);
  });
});

describe('assignVariant', () => {
  it('is stable for a player and an experiment', () => {
    for (const id of ['a', 'player-42', '2b0e6a1c-7f0e-4c53-9d07-c3e7b1a5f001']) {
      expect(assignVariant(id, juice)).toBe(assignVariant(id, juice));
    }
    expect(hashString('player-1:juice')).toBe(hashString('player-1:juice'));
    expect(hashString('player-1:juice')).not.toBe(hashString('player-1:streak'));
    expect(Number.isInteger(hashString('x'))).toBe(true);
    expect(hashString('x')).toBeGreaterThanOrEqual(0);
    expect(hashString('x')).toBeLessThan(2 ** 32);
  });

  it('pins the hash, so a change of the function cannot move players between arms unnoticed', () => {
    expect(hashString('')).toBe(0xab3e7c0b);
    expect(hashString('player-1:juice')).toBe(0x87f31832);
    expect(['player-1', 'player-2', 'player-3', 'player-4', 'player-5', 'player-6'].map((id) => assignVariant(id, juice))).toEqual([
      'minimal',
      'minimal',
      'minimal',
      'full',
      'minimal',
      'minimal',
    ]);
  });

  function shares(experiment: Experiment, players = 10_000): Record<string, number> {
    const counts: Record<string, number> = {};
    for (let i = 0; i < players; i++) {
      const name = assignVariant(`player-${i}`, experiment);
      counts[name] = (counts[name] ?? 0) + 1;
    }
    return Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, count / players]));
  }

  it('splits 10,000 players 50/50 within two points', () => {
    const split = shares(juice);
    expect(split.full).toBeGreaterThan(0.48);
    expect(split.full).toBeLessThan(0.52);
    expect(split.full! + split.minimal!).toBeCloseTo(1, 10);
  });

  it('follows uneven weights that need not sum to 100', () => {
    const uneven: Experiment = {
      key: 'three',
      description: 'test',
      enabled: true,
      variants: [
        { name: 'a', weight: 1, set: {} },
        { name: 'b', weight: 2, set: {} },
        { name: 'c', weight: 7, set: {} },
      ],
    };
    const split = shares(uneven);
    expect(split.a).toBeGreaterThan(0.08);
    expect(split.a).toBeLessThan(0.12);
    expect(split.b).toBeGreaterThan(0.18);
    expect(split.b).toBeLessThan(0.22);
    expect(split.c).toBeGreaterThan(0.68);
    expect(split.c).toBeLessThan(0.72);
  });

  it('buckets independently per experiment', () => {
    const other: Experiment = { ...juice, key: 'other' };
    let same = 0;
    for (let i = 0; i < 10_000; i++) if (assignVariant(`player-${i}`, juice) === assignVariant(`player-${i}`, other)) same++;
    expect(same).toBeGreaterThan(4_700);
    expect(same).toBeLessThan(5_300);
  });

  it('never picks a variant of weight zero and falls back to the control without usable weights', () => {
    const closed: Experiment = { ...juice, variants: [{ ...juice.variants[0]!, weight: 0 }, juice.variants[1]!] };
    expect(shares(closed, 2_000)).toEqual({ minimal: 1 });
    const broken: Experiment = { ...juice, variants: juice.variants.map((variant) => ({ ...variant, weight: Number.NaN })) };
    expect(assignVariant('anyone', broken)).toBe('full');
    expect(assignVariant('anyone', { ...juice, variants: [] })).toBe('');
  });
});

describe('parseRemoteFile', () => {
  it('keeps what this build understands and drops the rest', () => {
    const file = parseRemoteFile(
      {
        tunables: { 'watch.curve': 'linear', 'watch.rareLanternChance': 9, unknown: true },
        experiments: {
          juice: { enabled: true, weights: { full: 10, minimal: 90, imaginary: 5 } },
          streak: { enabled: 'yes', weights: { freeze: -1, none: 'many' } },
          not_an_experiment: { enabled: true },
          watch_curve: 'on',
        },
        extra: 1,
      },
      EXPERIMENTS,
    );
    expect(file).toEqual({ tunables: { 'watch.curve': 'linear' }, experiments: { juice: { enabled: true, weights: { full: 10, minimal: 90 } } } });
  });

  it('accepts an empty file', () => {
    expect(parseRemoteFile({})).toEqual({ tunables: {}, experiments: {} });
  });

  it('rejects a file of the wrong shape', () => {
    for (const raw of [null, undefined, 'text', 4, [], [{ tunables: {} }], { tunables: [] }, { tunables: 'x' }, { experiments: 3 }, { experiments: [] }]) {
      expect(parseRemoteFile(raw), JSON.stringify(raw)).toBeNull();
    }
  });
});

describe('createRemoteConfig', () => {
  it('gives the defaults, frozen, with no experiments running as shipped', () => {
    const config = createRemoteConfig({ store: createMemoryStore(), playerId: 'p', sticky: {}, url: '' });
    expect(config.tunables).toEqual(DEFAULT_TUNABLES);
    expect(Object.isFrozen(config.tunables)).toBe(true);
    expect(Object.isFrozen(config.tunables.watch)).toBe(true);
    // Every experiment ships disabled: nobody is in any, nothing to expose, nothing to save.
    expect(EXPERIMENTS.every((experiment) => !experiment.enabled)).toBe(true);
    expect(config.variants).toEqual({});
    expect(config.assignments).toEqual({});
  });

  it('applies the cached remote file over the defaults', () => {
    const store = storeWith({ tunables: { 'watch.curve': 'linear', 'hint.steps': 5, 'juice': 'loud' } });
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: '' });
    expect(config.tunables.watch.curve).toBe('linear');
    expect(config.tunables.hint.steps).toBe(5);
    expect(config.tunables.juice).toBe('full');
  });

  it('ignores a malformed cached file', () => {
    for (const stored of ['{not json', '[]', '"text"', '{"tunables":7}', 'null']) {
      const config = createRemoteConfig({ store: storeWith(stored), playerId: 'p', sticky: {}, url: '', experiments: [juice] });
      expect(config.tunables.watch).toEqual(DEFAULT_TUNABLES.watch);
      expect(config.variants).toEqual({ juice: assignVariant('p', juice) });
    }
  });

  it('assigns an enabled experiment by hash and applies the variant over the remote file', () => {
    const minimalPlayer = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'].find((id) => assignVariant(id, juice) === 'minimal')!;
    const store = storeWith({ tunables: { juice: 'full', 'hint.steps': 4 } });
    const config = createRemoteConfig({ store, playerId: minimalPlayer, sticky: {}, url: '', experiments: [juice] });
    expect(config.variants).toEqual({ juice: 'minimal' });
    expect(config.assignments).toEqual({ juice: 'minimal' });
    expect(config.tunables.juice).toBe('minimal');
    expect(config.tunables.hint.steps).toBe(4);
    expect(Object.isFrozen(config.variants)).toBe(true);
  });

  it('keeps a sticky assignment even when the hash would choose otherwise', () => {
    const fullPlayer = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'].find((id) => assignVariant(id, juice) === 'full')!;
    const config = createRemoteConfig({ store: createMemoryStore(), playerId: fullPlayer, sticky: { juice: 'minimal' }, url: '', experiments: [juice] });
    expect(config.variants).toEqual({ juice: 'minimal' });
    expect(config.tunables.juice).toBe('minimal');
    expect(config.assignments).toEqual({ juice: 'minimal' });
  });

  it('replaces a sticky assignment that is no longer a variant, and drops unknown experiments from the save', () => {
    const config = createRemoteConfig({
      store: createMemoryStore(),
      playerId: 'p',
      sticky: { juice: 'retired-arm', long_gone: 'x' },
      url: '',
      experiments: [juice],
    });
    expect(config.variants).toEqual({ juice: assignVariant('p', juice) });
    expect(config.assignments).toEqual({ juice: assignVariant('p', juice) });
  });

  it('gives the control and no exposure for a disabled experiment, whatever the save says', () => {
    const disabled: Experiment = { ...juice, enabled: false };
    const store = storeWith({ tunables: { juice: 'minimal' } });
    const config = createRemoteConfig({ store, playerId: 'p', sticky: { juice: 'full' }, url: '', experiments: [disabled] });
    expect(config.variants).toEqual({});
    // The disabled experiment sets nothing: the remote file's value stands.
    expect(config.tunables.juice).toBe('minimal');
    // The earlier assignment stays in the save for the day the experiment is switched on again.
    expect(config.assignments).toEqual({ juice: 'full' });

    const fresh = createRemoteConfig({ store: createMemoryStore(), playerId: 'p', sticky: {}, url: '', experiments: [disabled] });
    expect(fresh.variants).toEqual({});
    expect(fresh.assignments).toEqual({});
    expect(fresh.tunables.juice).toBe(disabled.variants[0]!.set.juice);
  });

  it('lets the remote file enable a shipped experiment', () => {
    const store = storeWith({ experiments: { streak: { enabled: true } } });
    const config = createRemoteConfig({ store, playerId: 'someone', sticky: {}, url: '' });
    expect(Object.keys(config.variants)).toEqual(['streak']);
    expect(['freeze', 'none']).toContain(config.variants.streak);
    expect(config.tunables.streak.mode).toBe(config.variants.streak);
    expect(config.assignments).toEqual(config.variants);
  });

  it('lets the remote file disable an experiment that is enabled in code', () => {
    const store = storeWith({ experiments: { juice: { enabled: false } } });
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: '', experiments: [juice] });
    expect(config.variants).toEqual({});
  });

  it('lets the remote file re-weight an experiment', () => {
    const store = storeWith({ experiments: { juice: { weights: { full: 0, minimal: 100 } } } });
    for (let i = 0; i < 200; i++) {
      const config = createRemoteConfig({ store, playerId: `player-${i}`, sticky: {}, url: '', experiments: [juice] });
      expect(config.variants.juice).toBe('minimal');
    }
    const lopsided = storeWith({ experiments: { juice: { weights: { full: 90, minimal: 10 } } } });
    let full = 0;
    for (let i = 0; i < 4_000; i++) {
      if (createRemoteConfig({ store: lopsided, playerId: `player-${i}`, sticky: {}, url: '', experiments: [juice] }).variants.juice === 'full') full++;
    }
    expect(full / 4_000).toBeGreaterThan(0.87);
    expect(full / 4_000).toBeLessThan(0.93);
  });

  it('moves players out of an arm whose weight was set to zero', () => {
    const store = storeWith({ experiments: { juice: { weights: { full: 0 } } } });
    const config = createRemoteConfig({ store, playerId: 'p', sticky: { juice: 'full' }, url: '', experiments: [juice] });
    expect(config.variants).toEqual({ juice: 'minimal' });
    expect(config.assignments).toEqual({ juice: 'minimal' });
  });

  it('keeps the code weights when the remote weights leave nobody anywhere', () => {
    const store = storeWith({ experiments: { juice: { weights: { full: 0, minimal: 0 } } } });
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: '', experiments: [juice] });
    expect(config.variants).toEqual({ juice: assignVariant('p', juice) });
  });
});

describe('refresh', () => {
  const remote = { tunables: { 'watch.curve': 'linear', bogus: 1 }, experiments: { juice: { enabled: true, weights: { full: 0, minimal: 100 } } } };

  it('resolves at once and fetches nothing when no address is configured', async () => {
    const fetchFn = vi.fn();
    const config = createRemoteConfig({ store: createMemoryStore(), playerId: 'p', sticky: {}, url: '', fetchFn });
    await expect(config.refresh()).resolves.toBeUndefined();
    expect(fetchFn).not.toHaveBeenCalled();
    // The default comes from VITE_REMOTE_CONFIG_URL, which the tests do not set.
    const byDefault = createRemoteConfig({ store: createMemoryStore(), playerId: 'p', sticky: {}, fetchFn });
    await byDefault.refresh();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('stores the validated file for the next session and never changes this one', async () => {
    const store = createMemoryStore();
    const fetchFn = vi.fn(() => Promise.resolve(jsonResponse(remote)));
    const disabledJuice: Experiment = { ...juice, enabled: false };
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: 'https://config.example/kl.json', fetchFn, experiments: [disabledJuice] });
    const tunablesBefore = config.tunables;
    const snapshot = JSON.stringify([config.tunables, config.variants, config.assignments]);

    await config.refresh();

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://config.example/kl.json');
    expect(init.cache).toBe('no-store');
    expect(init.credentials).toBe('omit');
    expect(config.tunables).toBe(tunablesBefore);
    expect(JSON.stringify([config.tunables, config.variants, config.assignments])).toBe(snapshot);
    expect(JSON.parse(store.get(GAME.storage.remoteConfig) ?? '')).toEqual({
      tunables: { 'watch.curve': 'linear' },
      experiments: { juice: { enabled: true, weights: { full: 0, minimal: 100 } } },
    });

    const nextSession = createRemoteConfig({ store, playerId: 'p', sticky: config.assignments, url: '', experiments: [disabledJuice] });
    expect(nextSession.tunables.watch.curve).toBe('linear');
    expect(nextSession.variants).toEqual({ juice: 'minimal' });
    expect(nextSession.tunables.juice).toBe('minimal');
  });

  it('fetches once per session, also when called twice at the same time', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(jsonResponse(remote)));
    const config = createRemoteConfig({ store: createMemoryStore(), playerId: 'p', sticky: {}, url: 'https://config.example/kl.json', fetchFn });
    await Promise.all([config.refresh(), config.refresh()]);
    await config.refresh();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('keeps the cached file when the new one is malformed, missing or unreachable', async () => {
    const good = JSON.stringify({ tunables: { 'hint.steps': 4 }, experiments: {} });
    const failures: Array<() => Promise<Response>> = [
      () => Promise.resolve(jsonResponse(['not', 'an', 'object'])),
      () => Promise.resolve(jsonResponse({ tunables: 'nope' })),
      () => Promise.resolve(jsonResponse({ tunables: { 'hint.steps': 9 } }, false)),
      () => Promise.resolve({ ok: true, json: () => Promise.reject(new SyntaxError('bad json')) } as unknown as Response),
      () => Promise.reject(new TypeError('network')),
      () => {
        throw new Error('fetch blocked');
      },
    ];
    for (const fetchFn of failures) {
      const store = storeWith(good);
      const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: 'https://config.example/kl.json', fetchFn });
      await expect(config.refresh()).resolves.toBeUndefined();
      expect(store.get(GAME.storage.remoteConfig)).toBe(good);
    }
  });

  it('tries again later in the session after a failure', async () => {
    const store = createMemoryStore();
    const fetchFn = vi.fn<() => Promise<Response>>().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(jsonResponse({ tunables: { 'hint.steps': 2 } }));
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: 'https://config.example/kl.json', fetchFn });
    await config.refresh();
    expect(store.get(GAME.storage.remoteConfig)).toBeNull();
    await config.refresh();
    expect(JSON.parse(store.get(GAME.storage.remoteConfig) ?? '')).toEqual({ tunables: { 'hint.steps': 2 }, experiments: {} });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('gives up on a request that never answers, and aborts it', async () => {
    let signal: AbortSignal | null | undefined;
    const fetchFn = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => undefined);
    });
    const store = createMemoryStore();
    const config = createRemoteConfig({ store, playerId: 'p', sticky: {}, url: 'https://config.example/kl.json', fetchFn, timeoutMs: 20 });
    await expect(config.refresh()).resolves.toBeUndefined();
    expect(signal?.aborted).toBe(true);
    expect(store.get(GAME.storage.remoteConfig)).toBeNull();
  });
});
