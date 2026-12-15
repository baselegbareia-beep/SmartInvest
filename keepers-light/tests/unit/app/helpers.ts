import { countSession, createApp } from '../../../src/app/controller';
import type { App, BrowserPort, Timers, UnseenBefore } from '../../../src/app/ports';
import type { AppState, Intent, Sheet, SheetAction } from '../../../src/app/state';
import { GAME, MS_PER_DAY, type Mechanic } from '../../../src/config/game';
import { DEFAULT_TUNABLES, type Tunables } from '../../../src/config/tunables';
import type { EventName, EventProps, ShareType } from '../../../src/contracts/events';
import type { LevelSource, WatchKey } from '../../../src/contracts/levels';
import type { SaveData } from '../../../src/contracts/save';
import type {
  Analytics,
  Clock,
  Haptics,
  KeyValueStore,
  LaunchParams,
  Platform,
  PlatformCapabilities,
  PlatformId,
  ReminderCapability,
  Reminders,
  ReminderState,
  Services,
  Sfx,
} from '../../../src/contracts/services';
import { LevelRun } from '../../../src/core/run';
import type { Hint, Level } from '../../../src/core/types';
import type { BoardOptions, Celebration, GameView, GameViewEvents, IslandModel } from '../../../src/game/contract';
import { nightStartMs } from '../../../src/meta/calendar';
import { createSaveStore, type SaveStore } from '../../../src/meta/save';
import { createAnalyticsCore } from '../../../src/services/analytics/core';
import { erasedMarkSet, sdkKeyPrefixes, type SdkStorage } from '../../../src/services/analytics/erase';

/**
 * Everything the controller needs, faked, so that whole sessions can be scripted in plain Node:
 * a canvas whose input is "played" by hand, boards small enough to read, a clock and timers that
 * only move when a test says so, and services that record what they were asked to do.
 */

// --- Boards ---------------------------------------------------------------------------------------

const GRADE: Level['grade'] = {
  tier: 'easy',
  difficulty: 10,
  casualWins: 90,
  playouts: 100,
  carefulWins: 100,
  thumbWins: 100,
  solutions: 2,
  solutionsCapped: false,
  forcedSteps: 1,
  cells: 0,
};

function board(id: string, w: number, h: number, parts: Partial<Level> & Pick<Level, 'start' | 'solution'>): Level {
  return {
    id,
    w,
    h,
    land: new Array<number>(w * h).fill(1),
    lanterns: [],
    mirrors: [],
    bridges: [],
    fog: [],
    seed: 7,
    ...parts,
    grade: { ...GRADE, cells: w * h },
  };
}

/** Three tiles in a row: 0 1 2. It cannot go wrong. */
export function rowBoard(id: string): Level {
  return board(id, 3, 1, { start: 0, lanterns: [2], solution: [0, 1, 2] });
}

/**
 * Two rows of three, the keeper top middle:
 *   0 K 2
 *   3 4 5
 * Solved by K 0 3 4 5 2. The line K 4 3 0 is stuck with two tiles dark.
 */
export function pondBoard(id: string): Level {
  return board(id, 3, 2, { start: 1, lanterns: [0, 5], solution: [1, 0, 3, 4, 5, 2] });
}

export const POND_STUCK = [4, 3, 0];

/** A mirror on the corner turns the line south: 0 1 / 2 3, mirror on 1. */
export function mirrorBoard(id: string): Level {
  return board(id, 2, 2, { start: 0, lanterns: [2], mirrors: [{ cell: 1, kind: '\\' }], solution: [0, 1, 3, 2] });
}

/** Fog on the last tile lifts when the lantern before it is lit. */
export function fogBoard(id: string): Level {
  return board(id, 3, 1, { start: 0, lanterns: [1], fog: [2], solution: [0, 1, 2] });
}

/** A bridge in the middle, crossed end to end. */
export function bridgeBoard(id: string): Level {
  return board(id, 3, 1, { start: 0, lanterns: [2], bridges: [{ cell: 1, axis: 'h' }], solution: [0, 1, 2] });
}

/** A mirror and fog on one board: 0 1 2 / 3 4 5, lantern on 1, mirror on 2, fog on 5. */
export function mirrorFogBoard(id: string): Level {
  return board(id, 3, 2, {
    start: 0,
    lanterns: [1],
    mirrors: [{ cell: 2, kind: '\\' }],
    fog: [5],
    solution: [0, 1, 2, 5, 4, 3],
  });
}

/**
 * All three on one board, the keeper top left:
 *   K B 2 M
 *   4 F L 7
 * Over the bridge (1), on to the mirror (3) that turns the line down, back along the lower row:
 * the lantern (6) lifts the fog on 5.
 */
export function threeBoard(id: string): Level {
  return board(id, 4, 2, {
    start: 0,
    lanterns: [6],
    bridges: [{ cell: 1, axis: 'h' }],
    mirrors: [{ cell: 3, kind: '\\' }],
    fog: [5],
    solution: [0, 1, 2, 3, 7, 6, 5, 4],
  });
}

/**
 * The daily board of a night nobody set: the night a mechanic first appeared carries that mechanic
 * on a small board, as the stored nights do (pinned in tests/unit/core/data.test.ts); every other
 * night is a pond board.
 */
const DEBUT_BOARDS: [Mechanic, (id: string) => Level][] = [
  ['mirror', mirrorBoard],
  ['fog', fogBoard],
  ['bridge', bridgeBoard],
];

function plainDaily(night: number): Level {
  const debut = DEBUT_BOARDS.find(([mechanic]) => GAME.mechanicDebutNight[mechanic] === night);
  return debut ? debut[1](`daily-${night}`) : pondBoard(`daily-${night}`);
}

const CURVES = { s: 'saw', l: 'linear' } as const;
const MECHANIC_LETTERS: Record<string, Mechanic> = { m: 'mirror', f: 'fog', b: 'bridge' };

export interface FakeLevels extends LevelSource {
  /** Daily boards by night; any other night is a pond board, or the small board of the mechanic that first appeared then. */
  dailies: Record<number, Level>;
  /** The Night Watch board of a key; default a pond board. */
  watchBoard: (key: WatchKey, id: string) => Level;
  /** When true, watch() waits until deliver() is called. */
  hold: boolean;
  deliver(): void;
  /** While above nought, watch() rejects (and counts it down): a board that could not be made. */
  failures: number;
  prefetched: WatchKey[];
  requested: WatchKey[];
  disposed: boolean;
}

export function fakeLevels(): FakeLevels {
  const waiting: Array<() => void> = [];
  const code = (key: WatchKey): string =>
    `${key.seedBase.toString(36)}-${key.index}-${key.mechanics.map((m) => m[0]).join('') || 'x'}-${key.curve === 'saw' ? 's' : 'l'}`;
  const levels: FakeLevels = {
    dailies: {},
    watchBoard: (_key, id) => pondBoard(id),
    hold: false,
    failures: 0,
    prefetched: [],
    requested: [],
    disposed: false,
    deliver() {
      for (const resolve of waiting.splice(0)) resolve();
    },
    ftue: (n) => (n === 3 ? pondBoard('ftue-3') : rowBoard(`ftue-${n}`)),
    daily: (night) => levels.dailies[night] ?? plainDaily(night),
    watch(key) {
      levels.requested.push(key);
      if (levels.failures > 0) {
        levels.failures -= 1;
        return Promise.reject(new Error('The worker could not make the board'));
      }
      const made = levels.watchBoard(key, `watch-${code(key)}`);
      if (!levels.hold) return Promise.resolve(made);
      return new Promise((resolve) => waiting.push(() => resolve(made)));
    },
    prefetchWatch(key) {
      levels.prefetched.push(key);
    },
    watchCode: code,
    parseWatchCode(text) {
      const parts = text.split('-');
      if (parts.length !== 4) return null;
      const [seed, index, mechanics, curve] = parts as [string, string, string, string];
      const seedBase = parseInt(seed, 36);
      if (!Number.isFinite(seedBase) || !/^\d+$/.test(index) || !(curve in CURVES)) return null;
      return {
        seedBase,
        index: Number(index),
        mechanics: mechanics === 'x' ? [] : mechanics.split('').map((letter) => MECHANIC_LETTERS[letter]!),
        curve: CURVES[curve as keyof typeof CURVES],
      };
    },
    dispose() {
      levels.disposed = true;
    },
  };
  return levels;
}

// --- The canvas -------------------------------------------------------------------------------------

type Handlers = { [K in keyof GameViewEvents]: Set<(payload: GameViewEvents[K]) => void> };

/**
 * A GameView that draws nothing. A test plays on it with step(), play() and celebrate(); like the
 * real board it applies each step to the shared run and reports first_move, step, stuck and
 * complete, and it refuses input while input is off, the board is hidden or the run is finished.
 * The events it does not work out for itself (stranded, house_lit) a test sends with strand() and
 * houseLit().
 */
export class FakeView implements GameView {
  readonly calls: string[] = [];
  readonly boards: BoardOptions[] = [];
  readonly hints: Hint[] = [];
  readonly islands: IslandModel[] = [];
  shown: 'board' | 'island' | 'none' = 'board';
  inputEnabled = true;
  destroyed = false;
  private moved = false;
  private wasStuck = false;
  private readonly handlers: Handlers = {
    ready: new Set(),
    first_move: new Set(),
    step: new Set(),
    undo: new Set(),
    refused: new Set(),
    stuck: new Set(),
    complete: new Set(),
    celebrated: new Set(),
    house: new Set(),
    stranded: new Set(),
    house_lit: new Set(),
  };

  on<K extends keyof GameViewEvents>(event: K, handler: (payload: GameViewEvents[K]) => void): () => void {
    this.handlers[event].add(handler);
    return () => {
      this.handlers[event].delete(handler);
    };
  }

  emit<K extends keyof GameViewEvents>(event: K, payload: GameViewEvents[K]): void {
    for (const handler of Array.from(this.handlers[event])) handler(payload);
  }

  show(scene: 'board' | 'island' | 'none'): void {
    this.calls.push(`show:${scene}`);
    this.shown = scene;
  }

  loadBoard(options: BoardOptions): void {
    this.calls.push(`load:${options.run.level.id}:${options.entrance}`);
    this.boards.push(options);
    this.moved = false;
    this.wasStuck = options.run.stuck;
  }

  undo(source: 'button' | 'key'): boolean {
    this.calls.push(`undo:${source}`);
    const run = this.run;
    if (!this.playable || !run.undo(source)) return false;
    this.emit('undo', { length: run.line.length, removed: 1, source });
    this.noteStuck();
    return true;
  }

  restart(): boolean {
    this.calls.push('restart');
    const run = this.run;
    if (!this.playable) return false;
    const removed = run.restart();
    if (removed.length === 0) return false;
    this.emit('undo', { length: run.line.length, removed: removed.length, source: 'restart' });
    this.noteStuck();
    return true;
  }

  showHint(hint: Hint): void {
    this.calls.push(`hint:${hint.kind}`);
    this.hints.push(hint);
  }

  setLook(look: BoardOptions['look']): void {
    this.calls.push(`look:${look.glass}:${look.highContrast}:${look.reduceMotion}`);
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
  }

  setIsland(model: IslandModel): void {
    this.calls.push('island');
    this.islands.push(model);
  }

  cellCenter(cell: number): { x: number; y: number } | null {
    return this.shown === 'board' && this.boards.length > 0 ? { x: cell * 10, y: 5 } : null;
  }

  fps(): number {
    return 60;
  }

  destroy(): void {
    this.destroyed = true;
  }

  // --- What a test does with it ---------------------------------------------------------------------

  /** The board last loaded. */
  get board(): BoardOptions {
    const last = this.boards[this.boards.length - 1];
    if (!last) throw new Error('No board has been loaded');
    return last;
  }

  get run(): LevelRun {
    return this.board.run;
  }

  get island(): IslandModel {
    const last = this.islands[this.islands.length - 1];
    if (!last) throw new Error('No island model has been set');
    return last;
  }

  /** Would the real board take a drag now? */
  get playable(): boolean {
    return this.boards.length > 0 && this.shown === 'board' && this.inputEnabled && !this.board.review && !this.run.complete;
  }

  /** One step of the player's finger. Throws when the board would not take input, so a test cannot play through a sheet. */
  step(cell: number): void {
    if (!this.playable) throw new Error(`The board does not take input (shown ${this.shown}, input ${this.inputEnabled})`);
    const run = this.run;
    const outcome = run.step(cell);
    if (!outcome.ok) {
      const reason = outcome.verdict.reason;
      if (reason) this.emit('refused', { reason, cell, must: outcome.verdict.must });
      return;
    }
    if (!this.moved) {
      this.moved = true;
      this.emit('first_move', undefined);
    }
    this.emit('step', { cell, length: run.line.length, lanternOrdinal: outcome.effects.lanternOrdinal, rareLit: false });
    this.noteStuck();
    if (outcome.effects.complete) this.emit('complete', undefined);
  }

  play(cells: readonly number[]): void {
    for (const cell of cells) this.step(cell);
  }

  /** Draw the whole reference solution from the keeper. */
  playSolution(): void {
    this.play(this.run.level.solution.slice(1));
  }

  /** The win beat is over. */
  celebrate(): void {
    this.emit('celebrated', undefined);
  }

  /** Play the solution and let the celebration finish. */
  light(): void {
    this.playSolution();
    this.celebrate();
  }

  /** The board reports `count` tiles cut off by the line (0: none are left), as the real board does when the count changes. */
  strand(count: number): void {
    this.emit('stranded', { count });
  }

  /** The island scene reports the window of `house` fully lit. */
  houseLit(house: number): void {
    this.emit('house_lit', { house });
  }

  /** The board ids of every loadBoard call, in order. */
  loaded(): string[] {
    return this.boards.map((options) => options.run.level.id);
  }

  /** The celebration of every loadBoard call, in order. */
  celebrations(): Celebration[] {
    return this.boards.map((options) => options.celebration);
  }

  private noteStuck(): void {
    const stuck = this.run.stuck;
    if (stuck === this.wasStuck) return;
    this.wasStuck = stuck;
    this.emit('stuck', { stuck });
  }
}

// --- Time -------------------------------------------------------------------------------------------

interface Job {
  id: number;
  at: number;
  run: () => void;
  every: number | null;
}

/** Timers that fire only when advance() is called. */
export class ManualTimers implements Timers {
  private seq = 0;
  private jobs: Job[] = [];

  /** `time`: the page time at the start (how long the page had been open), ms. */
  constructor(private time = 0) {}

  now = (): number => this.time;

  after = (run: () => void, ms: number): (() => void) => this.add(run, ms, null);

  every = (run: () => void, ms: number): (() => void) => this.add(run, ms, ms);

  /** Move time forward, running whatever falls due on the way, in order. */
  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      const next = this.jobs.filter((job) => job.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.time = Math.max(this.time, next.at);
      if (next.every === null) this.jobs = this.jobs.filter((job) => job !== next);
      else next.at += next.every;
      next.run();
    }
    this.time = end;
  }

  /**
   * The page was held back for `ms` (a frozen tab, a debugger): time moves on and no timer runs
   * meanwhile. Whatever fell due runs once, late, on the next advance(), as in a browser.
   */
  freeze(ms: number): void {
    this.time += ms;
    for (const job of this.jobs) job.at = Math.max(job.at, this.time);
  }

  get pending(): number {
    return this.jobs.length;
  }

  private add(run: () => void, ms: number, every: number | null): () => void {
    const job: Job = { id: ++this.seq, at: this.time + ms, run, every };
    this.jobs.push(job);
    return () => {
      this.jobs = this.jobs.filter((other) => other !== job);
    };
  }
}

export interface FakeClock extends Clock {
  /** Move the wall clock without running any timer: the device slept, or the page was in the background. */
  jump(ms: number): void;
}

// --- Services ---------------------------------------------------------------------------------------

export interface Recorded<K extends EventName = EventName> {
  name: K;
  props: EventProps[K];
}

export interface FakeAnalytics extends Analytics {
  events: Recorded[];
  enabled: boolean[];
  contexts: Array<Record<string, string | number | boolean>>;
  flushes: number;
  sinkNames: string[];
  /** The statistics services built into this copy (Analytics.remoteSinks). Default: none. */
  remote: string[];
  /** Every setSession call, in order. */
  sessions: number[];
  /** How often forget() was called. */
  forgotten: number;
  /**
   * Everything the analytics were asked to do, in the order it was asked: an event's name
   * ('settings_change analytics=off' for a changed setting), 'setEnabled:true', 'setSession:2',
   * 'forget', 'flush' ('flush:noLocalLog' when the stored log was to be left alone). For tests
   * about what happens before what.
   */
  log: string[];
  names(): EventName[];
  /** Properties of every event with this name, oldest first. */
  of<K extends EventName>(name: K): Array<EventProps[K]>;
  /** Properties of the newest event with this name. Throws when there is none. */
  last<K extends EventName>(name: K): EventProps[K];
  count(name: EventName): number;
}

/**
 * The browser's storage as a statistics SDK finds it: the entries of the game's own store, by
 * name. A test puts an SDK's entry there with `store.values.set('GA::...', ...)`.
 */
function sdkStorageOf(store: KeyValueStore): SdkStorage | null {
  const values = (store as Partial<ReturnType<typeof memoryStore>>).values;
  if (!(values instanceof Map)) return null;
  return {
    get length(): number {
      return values.size;
    },
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => void values.delete(key),
  };
}

/** The GameAnalytics game key of the build the worlds play: its entries are `GA::made-up-key::...`. */
export const SDK_GAME_KEY = 'made-up-key';

function fakeAnalytics(clock: Clock, session: number, store: KeyValueStore): FakeAnalytics {
  /**
   * The real facade, without a sink, on the world's storage: what a test finds stored (the event
   * log, the mark an erase leaves, an SDK's entries) is what the game itself would have stored.
   * What a test reads from this fake is its own record, which starts empty in every world.
   */
  const real = createAnalyticsCore({
    store,
    clock,
    session,
    sinks: [],
    privacySignal: false,
    sdkStorage: () => sdkStorageOf(store),
    sdkKeyPrefixes: sdkKeyPrefixes(SDK_GAME_KEY),
  });
  /** The session number each event was stamped with, and where the local log begins since the last forget(). */
  const stamps: number[] = [];
  let logFrom = 0;
  const analytics: FakeAnalytics = {
    events: [],
    enabled: [],
    contexts: [],
    flushes: 0,
    sinkNames: ['local'],
    remote: [],
    sessions: [],
    forgotten: 0,
    log: [],
    track(name, props) {
      analytics.events.push({ name, props });
      stamps.push(session);
      const setting = name === 'settings_change' ? (props as EventProps['settings_change']) : null;
      analytics.log.push(setting ? `${name} ${setting.key}=${setting.value}` : name);
      real.track(name, props);
    },
    setEnabled(on) {
      analytics.enabled.push(on);
      analytics.log.push(`setEnabled:${on}`);
    },
    setContext(context) {
      analytics.contexts.push(context);
    },
    setSession(next) {
      session = next;
      analytics.sessions.push(next);
      analytics.log.push(`setSession:${next}`);
      real.setSession(next);
    },
    flush(options) {
      analytics.flushes += 1;
      analytics.log.push(options?.localLog === false ? 'flush:noLocalLog' : 'flush');
      real.flush(options);
    },
    recent: () => analytics.events.slice(logFrom).map((event, index) => ({ ...event, at: clock.now(), session: stamps[logFrom + index] ?? session })),
    sinks: () => analytics.sinkNames.slice(),
    remoteSinks: () => analytics.remote.slice(),
    forget() {
      analytics.forgotten += 1;
      logFrom = analytics.events.length;
      analytics.log.push('forget');
      real.forget();
    },
    names: () => analytics.events.map((event) => event.name),
    of: <K extends EventName>(name: K) =>
      analytics.events.filter((event) => event.name === name).map((event) => event.props as EventProps[K]),
    last<K extends EventName>(name: K) {
      const all = analytics.of(name);
      const newest = all[all.length - 1];
      if (newest === undefined) throw new Error(`No ${name} event was tracked`);
      return newest;
    },
    count: (name) => analytics.events.filter((event) => event.name === name).length,
  };
  return analytics;
}

export interface FakePlatform extends Platform {
  calls: string[];
  launch: LaunchParams;
  capabilities: PlatformCapabilities;
  installable: boolean;
  installAnswer: boolean;
  /** Resolve init(): the portal's SDK is ready. */
  finishInit(): void;
  mute(muted: boolean): void;
  offerInstall(): void;
  /** A new version is waiting. Returns how often `apply` has been called. */
  offerUpdate(): { applied: number };
  /**
   * Every shareUrl call: the kind of share, and the challenge code when one was given. The game
   * asks whenever it composes what it offers, so this holds many more entries than shares made.
   */
  shared: Array<{ kind: ShareType; code: string | undefined }>;
  /** False: no friend could open a link from here (a sandboxed preview, a portal without its SDK). shareUrl answers with no link. */
  links: boolean;
  /**
   * True: the portal's SDK hands out invite links, so every link is the portal's own
   * (`https://portal.test/...`, the mark and the code as parameters) and says so. False: the link
   * is an address of the game itself (`https://kl.test/...`), also on a portal, where it stands
   * for the public address a portal build falls back to.
   */
  invites: boolean;
}

/** The mark each kind of share puts on its link, as src/services/platform/shared.ts does. */
const SHARE_MARKS: Record<ShareType, string> = {
  daily_result: 'share_daily',
  watch_challenge: 'share_watch',
  challenge_reply: 'share_reply',
  game_link: 'share_game',
};

/**
 * A promise that settled long ago, as init() has on the web and in the artifact build by the time
 * the canvas reports `ready` (many frames later). Its callbacks run at once, so a test that fires
 * `ready` in the same breath as start() sees what a real page sees: the platform was ready first.
 */
function settledLongAgo(): Promise<void> {
  const settled: Promise<void> = {
    then<A = void, B = never>(done?: ((value: void) => A | PromiseLike<A>) | null): Promise<A | B> {
      return Promise.resolve(done ? done() : (undefined as A));
    },
    catch: () => settled,
    finally(done?: (() => void) | null) {
      done?.();
      return settled;
    },
    [Symbol.toStringTag]: 'Promise',
  };
  return settled;
}

function fakePlatform(id: PlatformId, launch: LaunchParams, init: 'settled' | 'soon' | 'deferred'): FakePlatform {
  let resolveInit: () => void = () => undefined;
  const initDone =
    init === 'deferred'
      ? new Promise<void>((resolve) => {
          resolveInit = resolve;
        })
      : init === 'soon'
        ? Promise.resolve()
        : settledLongAgo();
  let onMute: (muted: boolean) => void = () => undefined;
  let onInstall: () => void = () => undefined;
  let onUpdate: (apply: () => void) => void = () => undefined;
  const platform: FakePlatform = {
    id,
    calls: [],
    launch,
    capabilities: { serviceWorker: true, notifications: true, fileDownload: true, externalLinks: true, webShare: false },
    installable: false,
    installAnswer: true,
    shared: [],
    links: true,
    invites: false,
    init: () => initDone,
    finishInit: () => resolveInit(),
    launchParams: () => ({ ...platform.launch }),
    loadingStart: () => void platform.calls.push('loadingStart'),
    loadingStop: () => void platform.calls.push('loadingStop'),
    gameplayStart: () => void platform.calls.push('gameplayStart'),
    gameplayStop: () => void platform.calls.push('gameplayStop'),
    happytime: () => void platform.calls.push('happytime'),
    shareUrl(kind, code) {
      platform.shared.push({ kind, code });
      if (!platform.links) return { url: '', portal: false };
      if (platform.invites) {
        const invite = `https://portal.test/game?source=${SHARE_MARKS[kind]}`;
        return { url: code ? `${invite}&watch=${code}` : invite, portal: true };
      }
      const marked = `https://kl.test/?source=${SHARE_MARKS[kind]}`;
      return { url: code ? `${marked}#watch-${code}` : marked, portal: false };
    },
    onMuteChange(listener) {
      onMute = listener;
    },
    mute: (muted) => onMute(muted),
    canInstall: () => platform.installable,
    promptInstall: () => Promise.resolve(platform.installAnswer),
    onInstallAvailable(listener) {
      onInstall = listener;
    },
    offerInstall() {
      platform.installable = true;
      onInstall();
    },
    onUpdateReady(listener) {
      onUpdate = listener;
    },
    offerUpdate() {
      const record = { applied: 0 };
      onUpdate(() => {
        record.applied += 1;
      });
      return record;
    },
  };
  return platform;
}

export interface FakeReminders extends Reminders {
  means: ReminderCapability;
  allowed: 'granted' | 'denied' | 'default' | 'unsupported';
  answer: 'enabled' | 'denied' | 'unsupported';
  enabledWith: Array<{ hour: number; minute: number }>;
  disabled: number;
  synced: ReminderState[];
  files: Array<{ hour: number; minute: number }>;
  /** onChange subscriptions that have not been stopped. */
  listening(): number;
  /** The browser's permission changed (set `means` and `allowed` first): tells every subscriber, as the service does. */
  change(): void;
}

function fakeReminders(): FakeReminders {
  const listeners = new Set<() => void>();
  const reminders: FakeReminders = {
    means: 'best_effort',
    allowed: 'default',
    answer: 'enabled',
    enabledWith: [],
    disabled: 0,
    synced: [],
    files: [],
    capability: () => reminders.means,
    permission: () => reminders.allowed,
    enable(hour, minute) {
      reminders.enabledWith.push({ hour, minute });
      if (reminders.answer === 'enabled' && reminders.means !== 'calendar') reminders.allowed = 'granted';
      return Promise.resolve(reminders.answer);
    },
    disable() {
      reminders.disabled += 1;
      return Promise.resolve();
    },
    calendarFile(hour, minute) {
      if (reminders.means !== 'calendar') return null;
      reminders.files.push({ hour, minute });
      return new Blob(['BEGIN:VCALENDAR'], { type: 'text/calendar' });
    },
    sync(state) {
      reminders.synced.push({ ...state });
    },
    onChange(listener) {
      const subscription = (): void => listener();
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },
    listening: () => listeners.size,
    change() {
      for (const listener of Array.from(listeners)) listener();
    },
  };
  return reminders;
}

export interface FakeSfx extends Sfx {
  ui: Sfx['ui'];
  sounds: string[];
  /** The bells of a win, in order: `star:1`.. for the star bells (H15), `house` for tonight's house (H16). */
  bells: string[];
  configured: Array<{ sound: boolean; ambience: boolean; muted: boolean }>;
  unlocked: number;
}

function fakeSfx(): FakeSfx {
  const quiet = (): void => undefined;
  const sfx: FakeSfx = {
    sounds: [],
    bells: [],
    configured: [],
    unlocked: 0,
    unlock: () => void (sfx.unlocked += 1),
    configure: (options) => void sfx.configured.push({ ...options }),
    step: quiet,
    lantern: quiet,
    rareLantern: quiet,
    mirror: quiet,
    bridge: quiet,
    fogLift: quiet,
    fogReturn: quiet,
    echo: quiet,
    chord: quiet,
    star: (index) => void sfx.bells.push(`star:${index}`),
    house: () => void sfx.bells.push('house'),
    undo: quiet,
    bump: quiet,
    stranded: quiet,
    win: quiet,
    ui: (kind) => void sfx.sounds.push(kind),
  };
  return sfx;
}

export interface FakeHaptics extends Haptics {
  configured: boolean[];
}

function fakeHaptics(): FakeHaptics {
  const quiet = (): void => undefined;
  const haptics: FakeHaptics = {
    configured: [],
    configure: (options) => void haptics.configured.push(options.enabled),
    unlock: quiet,
    step: quiet,
    lantern: quiet,
    bump: quiet,
    stranded: quiet,
    undo: quiet,
    win: quiet,
  };
  return haptics;
}

/** The licence notices as the fake port serves them: a few lines in the shape of public/licenses.txt. */
export const LICENCES_TEXT = "Keeper's Light: licence notices\n\nPhaser 4.2.1\nMIT License\n\nFraunces, Figtree\nSIL Open Font License 1.1\n";

export interface FakePort extends BrowserPort {
  shareAnswer: 'shared' | 'cancelled' | 'failed';
  /** BrowserPort.canShare: false in a frame that may not open the share sheet. */
  canShareAnswer: boolean;
  copyAnswer: boolean;
  downloadAnswer: boolean;
  /** The files next to the game, by path. A path that is not here reads as null. */
  files: Record<string, string>;
  /** Every readText call. */
  readPaths: string[];
  /** True: share, copy and readText do not answer until release() is called (a slow browser). */
  hold: boolean;
  /** Let everything that was held back answer, with the answers as they are set now. */
  release(): void;
  reducedMotion: boolean;
  cached: boolean;
  installed: boolean;
  sharedTexts: string[];
  copiedTexts: string[];
  downloads: string[];
  linkCleared: number;
  sourceCleared: number;
  reloads: number;
}

function fakePort(platform: FakePlatform): FakePort {
  const held: Array<() => void> = [];
  /** `answer` is read when the promise settles, as a browser decides at that moment. */
  const answered = <T>(answer: () => T): Promise<T> =>
    port.hold ? new Promise((resolve) => held.push(() => resolve(answer()))) : Promise.resolve(answer());
  const port: FakePort = {
    shareAnswer: 'shared',
    canShareAnswer: true,
    copyAnswer: true,
    downloadAnswer: true,
    files: { 'licenses.txt': LICENCES_TEXT },
    readPaths: [],
    hold: false,
    release() {
      for (const answer of held.splice(0)) answer();
    },
    reducedMotion: false,
    cached: false,
    installed: false,
    sharedTexts: [],
    copiedTexts: [],
    downloads: [],
    linkCleared: 0,
    sourceCleared: 0,
    reloads: 0,
    share(text) {
      port.sharedTexts.push(text);
      return answered(() => port.shareAnswer);
    },
    canShare: () => port.canShareAnswer,
    copy(text) {
      port.copiedTexts.push(text);
      return answered(() => port.copyAnswer);
    },
    readText(path) {
      port.readPaths.push(path);
      return answered(() => port.files[path] ?? null);
    },
    download(_file, filename) {
      port.downloads.push(filename);
      return port.downloadAnswer;
    },
    clearChallengeLink() {
      port.linkCleared += 1;
      // As in a browser: once the fragment is gone, the launch details no longer carry the code.
      if (platform.id !== 'crazygames') platform.launch = { ...platform.launch, watchCode: null };
    },
    clearLaunchSource() {
      port.sourceCleared += 1;
      // As in a browser: with the source gone from the address, the next read says what the
      // address alone tells. A portal's invite parameters are not in the address and stay.
      if (platform.id === 'crazygames') return;
      const source = platform.launch.watchCode !== null ? 'share_watch' : port.installed ? 'installed' : 'direct';
      platform.launch = { ...platform.launch, source, fromNotification: false };
    },
    reload() {
      // The fake does not reload: a test that wants the new page asks the world for it.
      port.reloads += 1;
    },
    prefersReducedMotion: () => port.reducedMotion,
    servedByWorker: () => port.cached,
    runsInstalled: () => port.installed,
  };
  return port;
}

export function memoryStore(persistent = true): KeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    persistent,
    values,
    get: (key) => values.get(key) ?? null,
    set(key, value) {
      values.set(key, value);
      return true;
    },
    remove(key) {
      values.delete(key);
    },
  };
}

// --- The world --------------------------------------------------------------------------------------

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function tunablesWith(overrides: DeepPartial<Tunables>): Tunables {
  const merged = JSON.parse(JSON.stringify(DEFAULT_TUNABLES)) as Record<string, unknown>;
  for (const [group, value] of Object.entries(overrides)) {
    merged[group] = value !== null && typeof value === 'object' ? { ...(merged[group] as object), ...value } : value;
  }
  return merged as unknown as Tunables;
}

/** Noon UTC on a night: far from both ends of it. */
export function noonOf(night: number): number {
  return nightStartMs(night) + MS_PER_DAY / 2;
}

/** The night most tests take place on. */
export const TONIGHT = 40;

export interface WorldOptions {
  tunables?: DeepPartial<Tunables>;
  variants?: Record<string, string>;
  launch?: Partial<LaunchParams>;
  platformId?: PlatformId;
  /** Wall-clock time at the start. Default: noon on night TONIGHT. */
  nowMs?: number;
  dayOffset?: number;
  /** Change the save before the game starts (an existing player). */
  seed?: (save: SaveData, nowMs: number) => void;
  /** Change the fakes before the game starts. */
  prepare?: (world: Fakes) => void;
  store?: KeyValueStore;
  /** False: the test fires the canvas's `ready` itself. */
  viewReady?: boolean;
  /** True: platform.init() resolves only when finishInit() is called (a portal whose SDK is slow). */
  deferInit?: boolean;
  /** True: platform.init() resolves in a microtask, so after a `ready` fired in the same breath as start(). */
  initSoon?: boolean;
  /** RemoteConfig.fetchesFile. Default false. */
  fetchesFile?: boolean;
  /**
   * True: the page is in the background when the game is loaded (a link opened in a new tab). The
   * controller is told so before start(), as src/main.ts tells it. A reload or a twin of such a
   * world starts in front unless it asks again.
   */
  startHidden?: boolean;
  /**
   * Page time (Timers.now) when the controller is made: how long the page's files took to arrive
   * and run. Default 0. The wall clock still starts at `nowMs`.
   */
  pageMs?: number;
  /** What the page's own script saw before the controller was made (AppDeps.unseen). Default: never hidden. */
  unseen?: UnseenBefore;
  /** The hint in place of the fake one below (fakeHint), for a mark that keeps more than the keeper. */
  computeHint?: (run: LevelRun) => Hint | null;
}

/** The fake hint: the rest of the reference solution when the line follows it, else "step back to the keeper". */
function fakeHint(run: LevelRun): Hint | null {
  if (run.complete) return null;
  const solution = run.level.solution;
  const onTrack = run.line.path.every((cell, index) => solution[index] === cell);
  return onTrack
    ? { kind: 'forward', cells: solution.slice(run.line.length, run.line.length + 3) }
    : { kind: 'step_back', keepLength: 1, cells: solution.slice(1, 4) };
}

export interface Fakes {
  store: KeyValueStore;
  clock: FakeClock;
  timers: ManualTimers;
  analytics: FakeAnalytics;
  platform: FakePlatform;
  reminders: FakeReminders;
  sfx: FakeSfx;
  haptics: FakeHaptics;
  port: FakePort;
  levels: FakeLevels;
  view: FakeView;
  saves: SaveStore;
  tunables: Tunables;
}

export interface World extends Fakes {
  app: App;
  options: WorldOptions;
  save: SaveData;
  state(): AppState;
  /** The open sheet, of the kind the test expects. */
  sheet<K extends Sheet['kind']>(kind: K): Extract<Sheet, { kind: K }>;
  dispatch(intent: Intent): void;
  answer(action: SheetAction, value?: string): void;
  press(id: Extract<Intent, { type: 'control' }>['id']): void;
  /** Timers and the wall clock move together, as while the page is open. */
  advance(ms: number): void;
  /** Let promises settle. */
  settle(): Promise<void>;
  /**
   * Hide the page, destroy everything, and start again on the same stored data and, as a real
   * reload does, on the address as it is now (what the port cleared from it stays cleared).
   */
  reload(overrides?: WorldOptions): World;
  /**
   * A second copy of the game on the same storage (another tab, the installed app), opened on a
   * plain address. This copy stays as it is; each copy has its own timers.
   */
  twin(overrides?: WorldOptions): World;
  /** Every state the store published, in order. */
  states: AppState[];
}

/** A player who has finished the first night. */
export function veteran(save: SaveData): void {
  save.ftue.done = true;
  save.ftue.boardsDone = 4;
}

/** A veteran with `count` dailies lit on the nights just before tonight, and a streak of as many. */
export function withDailies(count: number): (save: SaveData) => void {
  return (save) => {
    veteran(save);
    for (let i = count; i >= 1; i--) {
      const night = TONIGHT - i;
      save.daily.results[String(night)] = {
        night,
        stars: i === 1 ? 2 : 3,
        attempts: i === 1 ? 3 : 1,
        undos: 0,
        hints: 0,
        timeMs: 9000,
        lanterns: 2,
        cells: 6,
        completedAt: nightStartMs(night) + 5000,
      };
    }
    save.chapter.pages = count;
    save.chapter.houses = count;
    save.chapter.read = [0];
    save.streak = { current: count, best: count, lastNight: TONIGHT - 1, freezes: 2, broken: null };
  };
}

export function createWorld(options: WorldOptions = {}): World {
  const store = options.store ?? memoryStore();
  const pageMs = options.pageMs ?? 0;
  const timers = new ManualTimers(pageMs);
  const startMs = options.nowMs ?? noonOf(TONIGHT);
  let offset = options.dayOffset ?? 0;
  let skew = 0;
  const clock: FakeClock = {
    now: () => startMs + timers.now() - pageMs + skew + offset * MS_PER_DAY,
    setDayOffset(days) {
      offset = days;
    },
    dayOffset: () => offset,
    jump(ms) {
      skew += ms;
    },
  };

  let nextRandom = 0.1234;
  const random = (): number => {
    nextRandom = (nextRandom * 9301 + 0.49297) % 1;
    return nextRandom;
  };
  const saves = createSaveStore(store, clock.now, random, (run, ms) => void timers.after(run, ms));
  if (options.seed) saves.update((save) => options.seed?.(save, clock.now()));
  const session = countSession(saves, clock.now());

  const tunables = tunablesWith(options.tunables ?? {});
  const variants = options.variants ?? {};
  const launch: LaunchParams = { watchCode: null, fromNotification: false, debug: false, e2e: false, source: 'direct', ...options.launch };
  const platform = fakePlatform(options.platformId ?? 'web', launch, options.deferInit ? 'deferred' : options.initSoon ? 'soon' : 'settled');
  // As src/main.ts does: asked before the statistics are created, which take the mark away.
  const erased = erasedMarkSet(store);
  const analytics = fakeAnalytics(clock, session.session, store);
  const reminders = fakeReminders();
  const sfx = fakeSfx();
  const haptics = fakeHaptics();
  const port = fakePort(platform);
  const levels = fakeLevels();
  const view = new FakeView();
  const fakes: Fakes = { store, clock, timers, analytics, platform, reminders, sfx, haptics, port, levels, view, saves, tunables };
  options.prepare?.(fakes);

  const services: Services = {
    clock,
    store,
    analytics,
    config: { tunables, variants, fetchesFile: options.fetchesFile ?? false, refresh: () => Promise.resolve() },
    platform,
    reminders,
    sfx,
    haptics,
  };
  const app = createApp({
    services,
    saves,
    levels,
    computeHint: options.computeHint ?? fakeHint,
    port,
    timers,
    session,
    assignments: variants,
    erased,
    unseen: options.unseen ?? { ms: 0, since: null },
  });

  const states: AppState[] = [];
  app.subscribe((state) => states.push(state));
  if (options.startHidden) app.pageHidden();
  app.start(view);
  if (options.viewReady !== false) view.emit('ready', undefined);

  const world: World = {
    ...fakes,
    app,
    options,
    save: saves.data,
    states,
    state: () => app.getState(),
    sheet(kind) {
      const sheet = app.getState().sheet;
      if (!sheet || sheet.kind !== kind) throw new Error(`Expected the ${kind} sheet, found ${sheet ? sheet.kind : 'none'}`);
      return sheet as Extract<Sheet, { kind: typeof kind }>;
    },
    dispatch: (intent) => app.dispatch(intent),
    answer: (action, value) => app.dispatch({ type: 'sheet', action, value }),
    press: (id) => app.dispatch({ type: 'control', id }),
    advance: (ms) => timers.advance(ms),
    settle: async () => {
      for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve));
    },
    reload(overrides = {}) {
      app.pageHidden();
      app.destroy();
      return createWorld({
        ...options,
        seed: undefined,
        prepare: undefined,
        startHidden: undefined,
        pageMs: undefined,
        unseen: undefined,
        launch: { ...platform.launch },
        ...overrides,
        store,
        nowMs: clock.now() - offset * MS_PER_DAY,
        dayOffset: offset,
      });
    },
    twin(overrides = {}) {
      return createWorld({
        ...options,
        seed: undefined,
        prepare: undefined,
        startHidden: undefined,
        pageMs: undefined,
        unseen: undefined,
        launch: undefined,
        ...overrides,
        store,
        nowMs: clock.now() - offset * MS_PER_DAY,
        dayOffset: offset,
      });
    },
  };
  return world;
}

/** Play the four first-night boards and stop at the first night's end: its words and two buttons on the lit board. */
export function playFirstNight(world: World): void {
  for (let boardNumber = 1; boardNumber <= 4; boardNumber++) world.view.light();
}

/**
 * Light tonight's board and stop at the done sheet. A lit house first shows on the island
 * (H16): the player taps through it, as one may at once, so no time passes.
 */
export function lightTonight(world: World): void {
  world.view.light();
  skipInterlude(world);
}

/** A tap during the island interlude, if there is one: the done sheet opens at once. */
export function skipInterlude(world: World): void {
  if (world.state().interlude !== null) world.dispatch({ type: 'interlude_skip' });
}
