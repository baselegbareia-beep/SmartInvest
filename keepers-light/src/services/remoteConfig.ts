import { EXPERIMENTS } from '../config/experiments';
import type { Experiment } from '../config/experiments';
import { GAME } from '../config/game';
import { DEFAULT_TUNABLES } from '../config/tunables';
import type { Tunables } from '../config/tunables';
import type { KeyValueStore, RemoteConfig } from '../contracts/services';
import { hasOwn } from './hasOwn';

/**
 * Tunables and experiments for one session.
 *
 * Effective tunables = the defaults, then the remote file cached by an EARLIER session, then the
 * player's experiment variants. They are computed once, when this service is created, and frozen:
 * `refresh()` only stores the newest remote file for the next session, so nothing changes under a
 * player mid-play.
 */

// --- Which overrides are acceptable ---------------------------------------------------------

type Rule =
  | { kind: 'boolean' }
  | { kind: 'oneOf'; values: readonly string[] }
  /** A finite number in [min, max]; `integer` for counts and durations in whole units. */
  | { kind: 'number'; min: number; max: number; integer: boolean };

const flag: Rule = { kind: 'boolean' };
const oneOf = (...values: string[]): Rule => ({ kind: 'oneOf', values });
const count = (min: number, max: number): Rule => ({ kind: 'number', min, max, integer: true });
const fraction = (min: number, max: number): Rule => ({ kind: 'number', min, max, integer: false });

/**
 * Every tunable that may be overridden, by dotted path. A path that is not here, a value of the
 * wrong type, an unknown word or a number outside its bounds is ignored: the default stays, the
 * value is never pulled to the nearest bound. A unit test keeps this table in step with
 * DEFAULT_TUNABLES.
 *
 * The bounds are where the player-first rules of CLAUDE.md are enforced against the remote file
 * (and against an experiment arm, which passes the same check). The file may tune inside them;
 * it cannot switch a promise off.
 */
export const TUNABLE_RULES: Readonly<Record<string, Rule>> = {
  'ftue.enabled': flag,
  // The ghost finger of the first boards is help: it may come sooner or later, not never.
  'ftue.idleHintMs': count(0, 20_000),
  juice: oneOf('full', 'minimal'),
  'watch.curve': oneOf('saw', 'linear'),
  'watch.access': oneOf('always', 'afterDaily'),
  // The lamp glass the game shows as "to find" must stay findable: no fake scarcity. So the
  // chance has a floor (one board in twenty) and the wait before the first one has a ceiling.
  'watch.rareLanternChance': fraction(0.05, 1),
  'watch.rareLanternMinSolved': count(0, 30),
  'daily.reward': oneOf('journal', 'lantern'),
  'share.wording': oneOf('a', 'b'),
  'streak.mode': oneOf('freeze', 'none'),
  // "Streak freezes are free and automatic": at least one can be held, and one is earned back
  // at least every thirty nights ("every 0 nights" would also have no meaning).
  'streak.maxFreezes': count(1, 10),
  'streak.freezeEveryNights': count(1, 30),
  // "A broken streak can be mended by playing": never zero nights.
  'streak.repairMaxMissedNights': count(1, 365),
  // "Play-time statistics are visible ... a one-question wellbeing check once a month": the
  // break note cannot be switched off or made a nag, the check stays about monthly and cannot
  // be put off behind a count of dailies nobody reaches.
  'wellbeing.breakReminderMinutes': count(10, 240),
  'wellbeing.surveyIntervalDays': count(28, 35),
  'wellbeing.surveyMinDailies': count(1, 30),
  // "Reminders are ... offered once after three daily puzzles": later is allowed, earlier is not.
  'reminders.minDailiesBeforePrompt': count(3, 365),
  // "Hints are always free": a hint always shows at least one step.
  'hint.steps': count(1, 20),
};

function accepts(rule: Rule, value: unknown): boolean {
  switch (rule.kind) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'oneOf':
      return typeof value === 'string' && rule.values.includes(value);
    case 'number':
      return (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        value >= rule.min &&
        value <= rule.max &&
        (!rule.integer || Number.isInteger(value))
      );
  }
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The acceptable entries of a `{ 'dotted.path': value }` map; everything else is dropped. */
export function validOverrides(overrides: unknown): Record<string, string | number | boolean> {
  const valid: Record<string, string | number | boolean> = {};
  if (!isRecord(overrides)) return valid;
  for (const [path, value] of Object.entries(overrides)) {
    const rule = hasOwn(TUNABLE_RULES, path) ? TUNABLE_RULES[path] : undefined;
    if (rule && accepts(rule, value)) valid[path] = value as string | number | boolean;
  }
  return valid;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** `base` with the acceptable overrides applied: a new, deeply frozen object. `base` is untouched. */
export function applyOverrides(base: Tunables, overrides: unknown): Tunables {
  const next = JSON.parse(JSON.stringify(base)) as Json;
  for (const [path, value] of Object.entries(validOverrides(overrides))) {
    const keys = path.split('.');
    let target = next;
    for (const key of keys.slice(0, -1)) target = target[key] as Json;
    target[keys[keys.length - 1]!] = value;
  }
  return deepFreeze(next as unknown as Tunables);
}

// --- Experiments ----------------------------------------------------------------------------

/** FNV-1a over UTF-16 code units, then a murmur-style finaliser so close ids land far apart. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function usableWeight(weight: number): number {
  return Number.isFinite(weight) && weight > 0 ? weight : 0;
}

/**
 * The player's variant: a stable hash of `playerId:key` picks a point on the line of weights.
 * The same player always gets the same variant of the same experiment while weights are unchanged.
 * With no usable weight at all the control (first variant) is returned.
 */
export function assignVariant(playerId: string, experiment: Experiment): string {
  const control = experiment.variants[0]?.name ?? '';
  const total = experiment.variants.reduce((sum, variant) => sum + usableWeight(variant.weight), 0);
  if (total <= 0) return control;
  // 2^32 equal steps along the total weight.
  const point = (hashString(`${playerId}:${experiment.key}`) / 0x1_0000_0000) * total;
  let upTo = 0;
  for (const variant of experiment.variants) {
    upTo += usableWeight(variant.weight);
    if (point < upTo) return variant.name;
  }
  return control;
}

// --- The remote file ------------------------------------------------------------------------

export interface RemoteExperiment {
  enabled?: boolean;
  weights?: Record<string, number>;
}

/** The remote file after validation: only what this build understands. */
export interface RemoteFile {
  tunables: Record<string, string | number | boolean>;
  experiments: Record<string, RemoteExperiment>;
}

/**
 * Validates the remote JSON against this build's tunables and experiments. Returns null when the
 * file as a whole is malformed (not an object, or a section of the wrong shape); unknown paths,
 * experiments, variants and bad values inside a well-formed file are dropped one by one.
 */
export function parseRemoteFile(raw: unknown, experiments: readonly Experiment[] = EXPERIMENTS): RemoteFile | null {
  if (!isRecord(raw)) return null;
  if (raw.tunables !== undefined && !isRecord(raw.tunables)) return null;
  if (raw.experiments !== undefined && !isRecord(raw.experiments)) return null;

  const file: RemoteFile = { tunables: validOverrides(raw.tunables), experiments: {} };
  const remoteExperiments = raw.experiments ?? {};
  for (const experiment of experiments) {
    const entry = hasOwn(remoteExperiments, experiment.key) ? remoteExperiments[experiment.key] : undefined;
    if (!isRecord(entry)) continue;
    const parsed: RemoteExperiment = {};
    if (typeof entry.enabled === 'boolean') parsed.enabled = entry.enabled;
    if (isRecord(entry.weights)) {
      const weights: Record<string, number> = {};
      for (const variant of experiment.variants) {
        const weight = hasOwn(entry.weights, variant.name) ? entry.weights[variant.name] : undefined;
        if (typeof weight === 'number' && Number.isFinite(weight) && weight >= 0) weights[variant.name] = weight;
      }
      if (Object.keys(weights).length > 0) parsed.weights = weights;
    }
    if (parsed.enabled !== undefined || parsed.weights !== undefined) file.experiments[experiment.key] = parsed;
  }
  return file;
}

function readCachedFile(store: KeyValueStore, experiments: readonly Experiment[]): RemoteFile | null {
  try {
    const stored = store.get(GAME.storage.remoteConfig);
    return stored === null ? null : parseRemoteFile(JSON.parse(stored), experiments);
  } catch {
    return null;
  }
}

/** The experiment as this session runs it: the code's definition, switched or re-weighted remotely. */
function withRemote(experiment: Experiment, remote: RemoteExperiment | undefined): Experiment {
  if (!remote) return experiment;
  const reweighted = experiment.variants.map((variant) => ({ ...variant, weight: remote.weights?.[variant.name] ?? variant.weight }));
  // Weights that leave nobody anywhere are a mistake in the file: keep the code's weights.
  const usable = reweighted.some((variant) => usableWeight(variant.weight) > 0);
  return { ...experiment, enabled: remote.enabled ?? experiment.enabled, variants: usable ? reweighted : experiment.variants };
}

// --- The service ----------------------------------------------------------------------------

export interface RemoteConfigDeps {
  store: KeyValueStore;
  playerId: string;
  /** SaveData.ab: assignments made in earlier sessions. */
  sticky: Readonly<Record<string, string>>;
  /** Default: VITE_REMOTE_CONFIG_URL. Empty or unset: nothing is ever fetched. */
  url?: string;
  fetchFn?: typeof fetch;
  /** Default: the experiments in src/config/experiments.ts. */
  experiments?: readonly Experiment[];
  /** Give up on the fetch after this long. */
  timeoutMs?: number;
}

export type RemoteConfigService = RemoteConfig & {
  /** The full assignment map to store back into SaveData.ab. */
  readonly assignments: Record<string, string>;
};

const DEFAULT_TIMEOUT_MS = 5000;

export function createRemoteConfig(deps: RemoteConfigDeps): RemoteConfigService {
  const { store, playerId } = deps;
  const experiments = deps.experiments ?? EXPERIMENTS;
  const url = deps.url ?? import.meta.env.VITE_REMOTE_CONFIG_URL ?? '';
  const cached = readCachedFile(store, experiments);

  let tunables = applyOverrides(DEFAULT_TUNABLES, cached?.tunables);
  const variants: Record<string, string> = {};
  const assignments: Record<string, string> = {};

  for (const definition of experiments) {
    const experiment = withRemote(definition, cached?.experiments[definition.key]);
    const remembered = hasOwn(deps.sticky, experiment.key) ? deps.sticky[experiment.key] : undefined;
    const rememberedVariant = experiment.variants.find((variant) => variant.name === remembered);

    if (!experiment.enabled) {
      // Control for everyone and no exposure. An earlier assignment is kept in the save, so the
      // player returns to the same arm if the experiment is switched on again.
      if (rememberedVariant) assignments[experiment.key] = rememberedVariant.name;
      continue;
    }
    // An arm whose weight was set to zero has been closed: its players are assigned afresh.
    const kept = rememberedVariant && usableWeight(rememberedVariant.weight) > 0 ? rememberedVariant.name : null;
    const name = kept ?? assignVariant(playerId, experiment);
    const variant = experiment.variants.find((candidate) => candidate.name === name);
    if (!variant) continue;
    variants[experiment.key] = name;
    assignments[experiment.key] = name;
    tunables = applyOverrides(tunables, variant.set);
  }

  let inFlight: Promise<void> | null = null;
  let fetched = false;

  async function fetchAndStore(): Promise<void> {
    const fetchFn = deps.fetchFn ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    if (!fetchFn) return;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The race settles on time even where the request itself cannot be aborted.
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        controller?.abort();
        resolve(null);
      }, deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    });
    const download = (async (): Promise<unknown> => {
      const response = await fetchFn(url, { cache: 'no-store', credentials: 'omit', signal: controller?.signal });
      return response.ok ? ((await response.json()) as unknown) : null;
    })();
    try {
      const file = parseRemoteFile(await Promise.race([download, timeout]), experiments);
      if (!file) return;
      store.set(GAME.storage.remoteConfig, JSON.stringify(file));
      fetched = true;
    } finally {
      clearTimeout(timer);
      // A download that loses the race may still fail later; that failure is nobody's concern.
      download.catch(() => undefined);
    }
  }

  return {
    tunables,
    variants: Object.freeze(variants),
    assignments,
    // An address is built in exactly when the build variable was set for this target (the
    // sandboxed preview blanks it at build time), and `refresh` fetches exactly then.
    fetchesFile: url !== '',
    refresh(): Promise<void> {
      // Once a session is enough: the file only takes effect in the next one.
      if (url === '' || fetched) return Promise.resolve();
      inFlight ??= fetchAndStore()
        .catch(() => {
          /* offline, blocked, timed out or not JSON: the cached file stays as it is */
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    },
  };
}
