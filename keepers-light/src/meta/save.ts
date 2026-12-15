import { GAME, type Mechanic } from '../config/game';
import { DEFAULT_TUNABLES } from '../config/tunables';
import { DEFAULT_GLASS_ID, GLASSES } from '../content/cosmetics';
import type { DailyResult, RunSnapshot, SaveData, Settings, Stars, StreakState } from '../contracts/save';
import type { KeyValueStore } from '../contracts/services';
import { nightStartMs } from './calendar';
import { newStreak } from './streak';

/**
 * The save file: creating it, reading it back defensively, and writing it without hammering
 * storage. Nothing stored is ever trusted: parseSave rebuilds a SaveData field by field, so a
 * damaged or hand-edited save can cost a field, never the game.
 */

/** The version this build writes. Bump it together with SaveData['v'] and add a migration below. */
export const SAVE_VERSION = 1;

/**
 * Migrations, keyed by the version they upgrade FROM: SAVE_MIGRATIONS[1] will turn the parsed
 * JSON of a v1 save into a v2 object once v2 exists, and so on, one step per version. parseSave
 * runs every step from the stored version up to SAVE_VERSION and then validates the result.
 */
export const SAVE_MIGRATIONS: Record<number, (stored: Record<string, unknown>) => Record<string, unknown>> = {};

/** Every mechanic, in the order they are listed everywhere (WatchKey.mechanics, the journal). */
export const MECHANICS: readonly Mechanic[] = ['mirror', 'fog', 'bridge'];

/** How much history the save keeps. */
export const SAVE_CAPS = {
  /** UTC day numbers in stats.daysPlayed. */
  daysPlayed: 400,
  /** Days in stats.playMsByDay. */
  playMsDays: 14,
  /** Entries in wellbeing.answers. */
  wellbeingAnswers: 24,
} as const;

/** Storage is written at most this often by SaveStore.update. */
export const SAVE_WRITE_INTERVAL_MS = 250;

// Sanity limits for stored values. Anything outside them is damage, not play.
const MAX_NIGHT = 1_000_000;
const MAX_TIMESTAMP = 8.64e15;
const MAX_UTC_DAY = 100_000_000;
const MAX_FREEZES = 99;
const MAX_PATH_CELLS = 1024;
const MAX_CELL = 65_535;
const MAX_LEVEL_ID_LENGTH = 120;
const MAX_AB_ENTRIES = 64;
const MAX_AB_TEXT_LENGTH = 64;
const MAX_REPAIRS_REPORTED = 40;
/** First-night boards; `ftue.boardsDone` counts the lit ones, 0..4. An older save's 3 means board 4 is next. */
const FTUE_BOARDS = 4;

/** SaveData.firstSource of a save that never recorded one. */
const DEFAULT_SOURCE = 'direct';
/** LaunchParams.source: lower-case letters, digits, '_' and '-', at most 24 characters. */
const SOURCE_TOKEN = /^[a-z0-9_-]{1,24}$/;
/** A Night Watch challenge code as it may be written: letters, digits and hyphens. Whether it names a board is for src/core to say. */
const CHALLENGE_CODE = /^[0-9A-Za-z-]{1,40}$/;

const DEFAULT_SETTINGS: Settings = {
  sound: true,
  ambience: true,
  haptics: true,
  contrast: 'normal',
  textSize: 'standard',
  reduceMotion: null,
  analytics: true,
  reminders: { enabled: false, hour: 20, minute: 0 },
};

/** A value in [0, n) from random(), safe against a generator that returns 1 or something that is not a number. */
function randomBelow(random: () => number, n: number): number {
  const value = random();
  if (!Number.isFinite(value)) return 0;
  return Math.min(n - 1, Math.max(0, Math.floor(value * n)));
}

function randomPlayerId(random: () => number): string {
  let id = '';
  for (let i = 0; i < 32; i++) id += randomBelow(random, 16).toString(16);
  return id;
}

/** Two 16-bit draws, so a generator with few random bits still fills all 32. */
function randomUint32(random: () => number): number {
  return ((randomBelow(random, 0x10000) << 16) | randomBelow(random, 0x10000)) >>> 0;
}

/**
 * A brand-new save. `random()` returns a value in [0, 1).
 * The streak starts with the default number of freezes (DEFAULT_TUNABLES, not the remote value:
 * the save is created before remote config and experiments, which need the save's player id).
 */
export function newSave(nowMs: number, random: () => number): SaveData {
  return {
    v: 1,
    playerId: randomPlayerId(random),
    createdAt: nowMs,
    lastSeenAt: nowMs,
    firstSource: DEFAULT_SOURCE,
    ftue: { boardsDone: 0, done: false, skipped: false, strandedTold: false },
    daily: { results: {}, progress: null, lastLine: null },
    streak: newStreak(DEFAULT_TUNABLES.streak),
    chapter: { pages: 0, houses: 0, read: [] },
    discoveries: {},
    watch: { seedBase: randomUint32(random), level: 0, solved: 0, clean: 0, progress: null, challenge: null },
    cosmetics: { owned: [DEFAULT_GLASS_ID], equipped: DEFAULT_GLASS_ID },
    settings: copySettings(DEFAULT_SETTINGS),
    reminders: { promptedAt: null, decision: null, lastNotifiedNight: null },
    stats: {
      playMs: 0,
      sessions: 0,
      levelsCompleted: 0,
      cleanLines: 0,
      undos: 0,
      hints: 0,
      daysPlayed: [],
      playMsByDay: {},
    },
    wellbeing: { lastSurveyAt: null, answers: [] },
    ab: {},
  };
}

function copySettings(settings: Settings): Settings {
  return { ...settings, reminders: { ...settings.reminders } };
}

/** The later of two times, either of which may be missing. */
function later(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.max(a, b);
}

/**
 * The save after "Erase progress". What the player told the game about themselves stays: every
 * setting (so statistics they switched off stay off, and high contrast, large text, reduced motion
 * and sound stay as chosen), the record of the one reminder offer (so it is not made again), the
 * time of the last wellbeing question (so it does not come early) and where the first visit came
 * from. Everything they did in the game is new: player id, creation time, first night, daily
 * puzzles, streak, chapter, discoveries, Night Watch run and any challenge, lamp glass,
 * statistics, wellbeing answers, and the experiment assignments (the caller puts those back).
 *
 * `previous` is this copy's save. `stored` is the save another copy of the game wrote since, when
 * this copy is stale (DESIGN.md section 8, Two copies), or null. The other copy may have made the
 * reminder offer, had it answered, or changed the reminder, and a stale copy never touches the
 * reminder: so the record of the offer (`reminders`) and the reminder's switch and time
 * (`settings.reminders`, which the worker and the wake-up follow) come from `stored`, and the time
 * of the last wellbeing question is the later of the two. The other settings and the first source
 * are as this copy shows them: the erase is this player's wish, made here.
 */
export function erasedSave(previous: SaveData, nowMs: number, random: () => number, stored: SaveData | null = null): SaveData {
  const blank = newSave(nowMs, random);
  const settings = copySettings(previous.settings);
  if (stored !== null) settings.reminders = { ...stored.settings.reminders };
  return {
    ...blank,
    firstSource: previous.firstSource,
    settings,
    reminders: { ...(stored ?? previous).reminders },
    wellbeing: {
      ...blank.wellbeing,
      lastSurveyAt: stored === null ? previous.wellbeing.lastSurveyAt : later(previous.wellbeing.lastSurveyAt, stored.wellbeing.lastSurveyAt),
    },
  };
}

// --- Validation -----------------------------------------------------------------------------------

/** A parser returns the accepted value, or undefined when the stored value is not acceptable. */
type Parser<T> = (value: unknown) => T | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const asBoolean: Parser<boolean> = (value) => (typeof value === 'boolean' ? value : undefined);

function asInt(min: number, max: number): Parser<number> {
  return (value) => (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined);
}

function asAmount(max: number): Parser<number> {
  return (value) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max ? value : undefined);
}

function asOneOf<T extends string>(options: readonly T[]): Parser<T> {
  return (value) => options.find((option) => option === value);
}

function orNull<T>(parse: Parser<T>): Parser<T | null> {
  return (value) => (value === null ? null : parse(value));
}

const asCount = asInt(0, Number.MAX_SAFE_INTEGER);
const asNight = asInt(1, MAX_NIGHT);
const asTimestamp = asAmount(MAX_TIMESTAMP);
const asDuration = asAmount(Number.MAX_SAFE_INTEGER);
const asStars: Parser<Stars> = (value) => (value === 1 || value === 2 || value === 3 ? value : undefined);
const asPlayerId: Parser<string> = (value) => (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : undefined);
const asSource: Parser<string> = (value) => (typeof value === 'string' && SOURCE_TOKEN.test(value) ? value : undefined);

/** A canonical decimal key ('12', never '012' or '1e1') naming an integer in range. */
function keyAsInt(key: string, min: number, max: number): number | undefined {
  const value = Number(key);
  return Number.isInteger(value) && value >= min && value <= max && String(value) === key ? value : undefined;
}

/**
 * Reads the fields of one stored object. A field that does not parse is replaced by its fallback
 * and its path is noted. When the object itself is missing or not an object, that is noted once
 * and every field quietly takes its fallback.
 */
class Fields {
  private readonly source: Record<string, unknown> | null;

  /** `quiet`: the object is known to be absent and that was already noted further up. */
  constructor(
    source: unknown,
    private readonly path: string,
    private readonly repairs: string[],
    quiet = false,
  ) {
    this.source = isRecord(source) ? source : null;
    if (!this.source && !quiet) repairs.push(path);
  }

  /** True when the stored object exists; false means every field is a fallback. */
  get present(): boolean {
    return this.source !== null;
  }

  take<T>(key: string, parse: Parser<T>, fallback: T): T {
    if (!this.source) return fallback;
    const parsed = parse(this.source[key]);
    if (parsed !== undefined) return parsed;
    this.note(key);
    return fallback;
  }

  /**
   * A field that was added to the format after saves of this version were already written: its
   * absence is an older save, not damage, and takes the fallback without a note.
   */
  takeAdded<T>(key: string, parse: Parser<T>, fallback: T): T {
    return this.raw(key) === undefined ? fallback : this.take(key, parse, fallback);
  }

  raw(key: string): unknown {
    return this.source ? this.source[key] : undefined;
  }

  child(key: string): Fields {
    return new Fields(this.raw(key), this.pathOf(key), this.repairs, !this.source);
  }

  note(key: string): void {
    this.repairs.push(this.pathOf(key));
  }

  pathOf(key: string): string {
    return this.path ? `${this.path}.${key}` : key;
  }
}

function isCellPath(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_PATH_CELLS &&
    value.every((cell) => typeof cell === 'number' && Number.isInteger(cell) && cell >= 0 && cell <= MAX_CELL)
  );
}

/** An unfinished line. Dropped whole when its level id or its cells are unusable: half a line is worse than none. */
function parseSnapshot(value: unknown, path: string, repairs: string[]): RunSnapshot | null {
  if (value === null) return null;
  if (!isRecord(value)) {
    repairs.push(path);
    return null;
  }
  const levelId = value.levelId;
  const cells = value.path;
  if (typeof levelId !== 'string' || levelId.length === 0 || levelId.length > MAX_LEVEL_ID_LENGTH || !isCellPath(cells)) {
    repairs.push(path);
    return null;
  }
  const fields = new Fields(value, path, repairs);
  // Written only once a slip has been forgiven, so its absence is not a fault.
  const slips = value.slips === undefined ? 0 : fields.take('slips', asCount, 0);
  return {
    levelId,
    path: cells.slice(),
    undos: fields.take('undos', asCount, 0),
    hints: fields.take('hints', asCount, 0),
    attempts: fields.take('attempts', asInt(1, Number.MAX_SAFE_INTEGER), 1),
    moves: fields.take('moves', asCount, cells.length - 1),
    activeMs: fields.take('activeMs', asDuration, 0),
    ...(slips > 0 ? { slips } : {}),
  };
}

/**
 * A friend's challenge in progress. Absent in saves written before challenges were kept (not a
 * fault); dropped whole when its code is unusable, because a line without its board is nothing.
 */
function parseChallenge(value: unknown, path: string, repairs: string[]): SaveData['watch']['challenge'] {
  if (value === undefined || value === null) return null;
  const code = isRecord(value) ? value.code : undefined;
  if (!isRecord(value) || typeof code !== 'string' || !CHALLENGE_CODE.test(code)) {
    repairs.push(path);
    return null;
  }
  return { code, progress: parseSnapshot(value.progress, `${path}.progress`, repairs) };
}

function parseLastLine(value: unknown, path: string, repairs: string[]): SaveData['daily']['lastLine'] {
  if (value === null) return null;
  const night = isRecord(value) ? asNight(value.night) : undefined;
  const cells = isRecord(value) ? value.path : undefined;
  if (night === undefined || !isCellPath(cells)) {
    repairs.push(path);
    return null;
  }
  return { night, path: cells.slice() };
}

/** Results keyed by night. An entry that is not an object, or sits under a key that is not a night, is dropped. */
function parseResults(value: unknown, path: string, repairs: string[]): Record<string, DailyResult> {
  const results: Record<string, DailyResult> = {};
  if (!isRecord(value)) {
    repairs.push(path);
    return results;
  }
  const nights: number[] = [];
  for (const key of Object.keys(value)) {
    const night = keyAsInt(key, 1, MAX_NIGHT);
    if (night === undefined || !isRecord(value[key])) repairs.push(`${path}.${key}`);
    else nights.push(night);
  }
  nights.sort((a, b) => a - b);
  for (const night of nights) {
    const fields = new Fields(value[String(night)], `${path}.${night}`, repairs);
    results[String(night)] = {
      night: fields.take('night', (stored) => (stored === night ? night : undefined), night),
      stars: fields.take('stars', asStars, 1),
      attempts: fields.take('attempts', asInt(1, Number.MAX_SAFE_INTEGER), 1),
      undos: fields.take('undos', asCount, 0),
      hints: fields.take('hints', asCount, 0),
      timeMs: fields.take('timeMs', asDuration, 0),
      lanterns: fields.take('lanterns', asCount, 0),
      cells: fields.take('cells', asCount, 0),
      completedAt: fields.take('completedAt', asTimestamp, nightStartMs(night)),
    };
  }
  return results;
}

/**
 * Two things the rules guarantee are restored here as well: the best is never below the current
 * count, and a streak is never both running and waiting to be mended.
 */
function parseStreak(fields: Fields, fallback: StreakState): StreakState {
  if (!fields.present) return fallback;
  const current = fields.take('current', asCount, fallback.current);
  let best = fields.take('best', asCount, current);
  if (best < current) {
    best = current;
    fields.note('best');
  }
  let broken: StreakState['broken'] = null;
  if (fields.raw('broken') !== null) {
    const stored = fields.child('broken');
    const previous = stored.take('previous', asInt(1, Number.MAX_SAFE_INTEGER), 0);
    const noticedOnNight = stored.take('noticedOnNight', asNight, 0);
    if (previous > 0 && noticedOnNight > 0) {
      if (current === 0) broken = { previous, noticedOnNight };
      else fields.note('broken');
    }
  }
  return {
    current,
    best,
    lastNight: fields.take('lastNight', orNull(asNight), fallback.lastNight),
    freezes: fields.take('freezes', asInt(0, MAX_FREEZES), fallback.freezes),
    broken,
  };
}

/** The entries of a stored list that parse, in stored order. Anything dropped is noted once for the list. */
function parseList<T>(value: unknown, parse: Parser<T>, path: string, repairs: string[]): T[] {
  if (!Array.isArray(value)) {
    repairs.push(path);
    return [];
  }
  const kept: T[] = [];
  for (const entry of value) {
    const parsed = parse(entry);
    if (parsed !== undefined) kept.push(parsed);
  }
  if (kept.length !== value.length) repairs.push(path);
  return kept;
}

/** Without repeats, first occurrences in order. */
function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function parseRead(value: unknown, path: string, repairs: string[]): number[] {
  const pages = parseList(value, asInt(0, GAME.chapterLength), path, repairs);
  const read = unique(pages);
  if (read.length !== pages.length) repairs.push(path);
  return read;
}

/** Ascending, without repeats, the most recent SAVE_CAPS.daysPlayed only. */
function parseDaysPlayed(value: unknown, path: string, repairs: string[]): number[] {
  const stored = parseList(value, asInt(0, MAX_UTC_DAY), path, repairs);
  const days = unique(stored)
    .sort((a, b) => a - b)
    .slice(-SAVE_CAPS.daysPlayed);
  if (!sameList(days, stored)) repairs.push(path);
  return days;
}

function parsePlayMsByDay(value: unknown, path: string, repairs: string[]): Record<string, number> {
  const byDay: Record<string, number> = {};
  if (!isRecord(value)) {
    repairs.push(path);
    return byDay;
  }
  const days: number[] = [];
  for (const key of Object.keys(value)) {
    const day = keyAsInt(key, 0, MAX_UTC_DAY);
    if (day === undefined || asDuration(value[key]) === undefined) repairs.push(`${path}.${key}`);
    else days.push(day);
  }
  days.sort((a, b) => a - b);
  if (days.length > SAVE_CAPS.playMsDays) repairs.push(path);
  for (const day of days.slice(-SAVE_CAPS.playMsDays)) byDay[String(day)] = value[String(day)] as number;
  return byDay;
}

function parseDiscoveries(value: unknown, path: string, repairs: string[]): Partial<Record<Mechanic, number>> {
  const discoveries: Partial<Record<Mechanic, number>> = {};
  if (!isRecord(value)) {
    repairs.push(path);
    return discoveries;
  }
  for (const mechanic of MECHANICS) {
    if (!(mechanic in value)) continue;
    const at = asTimestamp(value[mechanic]);
    if (at === undefined) repairs.push(`${path}.${mechanic}`);
    else discoveries[mechanic] = at;
  }
  return discoveries;
}

function parseCosmetics(fields: Fields, repairs: string[]): SaveData['cosmetics'] {
  if (!fields.present) return { owned: [DEFAULT_GLASS_ID], equipped: DEFAULT_GLASS_ID };
  const path = fields.pathOf('owned');
  const known: Parser<string> = (id) => (typeof id === 'string' && GLASSES.some((glass) => glass.id === id) ? id : undefined);
  const stored = parseList(fields.raw('owned'), known, path, repairs);
  const owned = unique(stored);
  if (owned.length !== stored.length) repairs.push(path);
  if (!owned.includes(DEFAULT_GLASS_ID)) {
    owned.unshift(DEFAULT_GLASS_ID);
    repairs.push(path);
  }
  const equipped = fields.take('equipped', (id) => (typeof id === 'string' && owned.includes(id) ? id : undefined), DEFAULT_GLASS_ID);
  return { owned, equipped };
}

function parseSettings(fields: Fields): Settings {
  const reminders = fields.child('reminders');
  return {
    sound: fields.take('sound', asBoolean, DEFAULT_SETTINGS.sound),
    ambience: fields.take('ambience', asBoolean, DEFAULT_SETTINGS.ambience),
    haptics: fields.take('haptics', asBoolean, DEFAULT_SETTINGS.haptics),
    contrast: fields.take('contrast', asOneOf(['normal', 'high'] as const), DEFAULT_SETTINGS.contrast),
    textSize: fields.take('textSize', asOneOf(['standard', 'large'] as const), DEFAULT_SETTINGS.textSize),
    reduceMotion: fields.take('reduceMotion', orNull(asBoolean), DEFAULT_SETTINGS.reduceMotion),
    analytics: fields.take('analytics', asBoolean, DEFAULT_SETTINGS.analytics),
    reminders: {
      enabled: reminders.take('enabled', asBoolean, DEFAULT_SETTINGS.reminders.enabled),
      hour: reminders.take('hour', asInt(0, 23), DEFAULT_SETTINGS.reminders.hour),
      minute: reminders.take('minute', asInt(0, 59), DEFAULT_SETTINGS.reminders.minute),
    },
  };
}

function parseAnswers(value: unknown, path: string, repairs: string[]): SaveData['wellbeing']['answers'] {
  const asAnswer = asOneOf(['yes', 'unsure', 'no'] as const);
  const stored = parseList(
    value,
    (entry) => {
      if (!isRecord(entry)) return undefined;
      const at = asTimestamp(entry.at);
      const answer = asAnswer(entry.answer);
      return at === undefined || answer === undefined ? undefined : { at, answer };
    },
    path,
    repairs,
  );
  if (stored.length > SAVE_CAPS.wellbeingAnswers) repairs.push(path);
  return stored.slice(-SAVE_CAPS.wellbeingAnswers);
}

function parseAb(value: unknown, path: string, repairs: string[]): Record<string, string> {
  const ab: Record<string, string> = {};
  if (!isRecord(value)) {
    repairs.push(path);
    return ab;
  }
  const fits = (text: unknown): text is string => typeof text === 'string' && text.length > 0 && text.length <= MAX_AB_TEXT_LENGTH;
  let kept = 0;
  for (const key of Object.keys(value)) {
    const variant = value[key];
    if (kept < MAX_AB_ENTRIES && fits(key) && fits(variant)) {
      ab[key] = variant;
      kept += 1;
    } else {
      repairs.push(`${path}.${key}`);
    }
  }
  return ab;
}

/** Rebuild a SaveData from stored JSON of the current version. Unknown fields are simply not copied. */
function validate(stored: Record<string, unknown>, defaults: SaveData, repairs: string[]): SaveData {
  const root = new Fields(stored, '', repairs);
  const ftue = root.child('ftue');
  const daily = root.child('daily');
  const chapter = root.child('chapter');
  const watch = root.child('watch');
  const reminders = root.child('reminders');
  const stats = root.child('stats');
  const wellbeing = root.child('wellbeing');
  const chapterCount = asInt(0, GAME.chapterLength);

  return {
    v: 1,
    playerId: root.take('playerId', asPlayerId, defaults.playerId),
    createdAt: root.take('createdAt', asTimestamp, defaults.createdAt),
    lastSeenAt: root.take('lastSeenAt', asTimestamp, defaults.lastSeenAt),
    firstSource: root.takeAdded('firstSource', asSource, DEFAULT_SOURCE),
    ftue: {
      boardsDone: ftue.take('boardsDone', asInt(0, FTUE_BOARDS), 0),
      done: ftue.take('done', asBoolean, false),
      skipped: ftue.take('skipped', asBoolean, false),
      strandedTold: ftue.takeAdded('strandedTold', asBoolean, false),
    },
    daily: daily.present
      ? {
          results: parseResults(daily.raw('results'), 'daily.results', repairs),
          progress: parseSnapshot(daily.raw('progress'), 'daily.progress', repairs),
          lastLine: parseLastLine(daily.raw('lastLine'), 'daily.lastLine', repairs),
        }
      : defaults.daily,
    streak: parseStreak(root.child('streak'), defaults.streak),
    chapter: {
      pages: chapter.take('pages', chapterCount, 0),
      houses: chapter.take('houses', chapterCount, 0),
      read: chapter.present ? parseRead(chapter.raw('read'), 'chapter.read', repairs) : [],
    },
    discoveries: parseDiscoveries(root.raw('discoveries'), 'discoveries', repairs),
    watch: {
      seedBase: watch.take('seedBase', asInt(0, 0xffffffff), defaults.watch.seedBase),
      level: watch.take('level', asCount, 0),
      solved: watch.take('solved', asCount, 0),
      clean: watch.take('clean', asCount, 0),
      progress: watch.present ? parseSnapshot(watch.raw('progress'), 'watch.progress', repairs) : null,
      challenge: watch.present ? parseChallenge(watch.raw('challenge'), 'watch.challenge', repairs) : null,
    },
    cosmetics: parseCosmetics(root.child('cosmetics'), repairs),
    settings: parseSettings(root.child('settings')),
    reminders: {
      promptedAt: reminders.take('promptedAt', orNull(asTimestamp), null),
      decision: reminders.take('decision', orNull(asOneOf(['accepted', 'declined'] as const)), null),
      lastNotifiedNight: reminders.take('lastNotifiedNight', orNull(asNight), null),
    },
    stats: {
      playMs: stats.take('playMs', asDuration, 0),
      sessions: stats.take('sessions', asCount, 0),
      levelsCompleted: stats.take('levelsCompleted', asCount, 0),
      cleanLines: stats.take('cleanLines', asCount, 0),
      undos: stats.take('undos', asCount, 0),
      hints: stats.take('hints', asCount, 0),
      daysPlayed: stats.present ? parseDaysPlayed(stats.raw('daysPlayed'), 'stats.daysPlayed', repairs) : [],
      playMsByDay: stats.present ? parsePlayMsByDay(stats.raw('playMsByDay'), 'stats.playMsByDay', repairs) : {},
    },
    wellbeing: {
      lastSurveyAt: wellbeing.take('lastSurveyAt', orNull(asTimestamp), null),
      answers: wellbeing.present ? parseAnswers(wellbeing.raw('answers'), 'wellbeing.answers', repairs) : [],
    },
    ab: parseAb(root.raw('ab'), 'ab', repairs),
  };
}

export interface ParsedSave {
  save: SaveData;
  /** True when nothing usable was stored: this is a brand-new save. */
  fresh: boolean;
  /** True when something stored was unusable and was replaced by a default (see `repairs`). */
  repaired: boolean;
  /** True when the stored save was written by a newer version of the game and was left alone. */
  future: boolean;
  /** Dotted paths of what was repaired, e.g. 'settings.reminders.hour' (the first 40); '$' when the whole text was unreadable. */
  repairs: string[];
}

/**
 * Turn stored text into a save. Never throws.
 *
 *  - null (nothing stored): a fresh save.
 *  - Text that is not a JSON object: a fresh save, `repaired` set.
 *  - `v` greater than SAVE_VERSION: a fresh save with `future` set; the caller keeps the stored
 *    text (createSaveStore copies it to `<key>.future`).
 *  - Otherwise every field is validated on its own: a wrong type or an out-of-range value becomes
 *    that field's default and sets `repaired`; unknown fields are dropped; lists are capped.
 */
export function parseSave(raw: string | null, nowMs: number, random: () => number): ParsedSave {
  const defaults = newSave(nowMs, random);
  if (raw === null) return { save: defaults, fresh: true, repaired: false, future: false, repairs: [] };

  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    stored = undefined;
  }
  if (!isRecord(stored)) return { save: defaults, fresh: true, repaired: true, future: false, repairs: ['$'] };

  const repairs: string[] = [];
  const version = asInt(1, Number.MAX_SAFE_INTEGER)(stored.v);
  if (version === undefined) repairs.push('v');
  else if (version > SAVE_VERSION) return { save: defaults, fresh: true, repaired: false, future: true, repairs: [] };

  let current = stored;
  for (let from = version ?? SAVE_VERSION; from < SAVE_VERSION; from++) current = SAVE_MIGRATIONS[from]!(current);

  const save = validate(current, defaults, repairs);
  return { save, fresh: false, repaired: repairs.length > 0, future: false, repairs: unique(repairs).slice(0, MAX_REPAIRS_REPORTED) };
}

/**
 * The save that `text` holds, or null where it holds none this version can read: nothing, text
 * that is not a save, or a save written by a newer version. A damaged field takes its default, as
 * on load. Only its fields are wanted, so the defaults' player id is drawn from a constant.
 */
function readableSave(text: string | null, nowMs: number): SaveData | null {
  const parsed = parseSave(text, nowMs, () => 0);
  return parsed.fresh ? null : parsed.save;
}

// --- The store ------------------------------------------------------------------------------------

export interface SaveStore {
  /** The live save. The same object for the whole life of the store, also across erase(). */
  readonly data: SaveData;
  /** false: the browser refused storage, or the last write failed; progress lasts for this visit only. */
  readonly persistent: boolean;
  /** What loading found: a first visit, a repaired save, a save from a newer version. */
  readonly loaded: Omit<ParsedSave, 'save'>;
  /**
   * Mutate the save in place; a write is scheduled (at most one every 250 ms). A stale copy is
   * still mutated, so play goes on, but nothing is scheduled: see isStale().
   */
  update(mutate: (save: SaveData) => void): void;
  /** Write now if anything differs from what is stored (page hidden, before reload). A stale copy writes nothing. */
  flush(): void;
  /**
   * "Erase progress", written at once: see erasedSave() for what is kept (settings, the record of
   * the reminder offer, the time of the last wellbeing question, the first source) and what is
   * new (everything else, player id and Night Watch run included). It is the player's explicit
   * wish, so it writes over whatever is stored, and a stale copy is no longer stale afterwards.
   * A stale copy takes the reminder and the record of its offer from the stored save, and the
   * later of the two times of the last wellbeing question; where the stored text cannot be read,
   * everything kept is its own.
   */
  erase(): void;
  /**
   * Has another copy of the game (a second tab, the installed app) saved since this one last read
   * or wrote the save? Reads storage and compares, so the answer is exact at the moment it is
   * asked. A stale copy never writes again: its save in memory is older than the stored one and
   * would undo what the other copy saved. Once true it stays true until erase(). Never true where
   * storage is not persistent (nothing is shared), and neither a cleared storage nor a failed
   * write makes a copy stale.
   */
  isStale(): boolean;
  /**
   * `listener` is called once, the first time this copy finds itself stale, whether isStale() was
   * asked or a write was refused (so it may run inside update's scheduled write or inside
   * flush()). It runs again only if the copy turns stale anew after an erase(). A listener added
   * while the copy is already stale is not called: ask isStale().
   */
  onStale(listener: () => void): void;
}

/**
 * Load the save from `store` under GAME.storage.save and keep it written.
 * `now` is Clock.now, `random` returns a value in [0, 1), `schedule` defaults to setTimeout.
 * A save from a newer version of the game is copied, untouched, to `<key>.future` first.
 *
 * Every copy of the game on a device holds the whole save in memory and writes it whole, so
 * before each write the store reads storage again: a text there that this copy neither read nor
 * wrote means another copy has saved since, and this one stops writing (SaveStore.isStale).
 */
export function createSaveStore(
  store: KeyValueStore,
  now: () => number,
  random: () => number,
  schedule: (run: () => void, ms: number) => void = (run, ms) => {
    setTimeout(run, ms);
  },
): SaveStore {
  const key = GAME.storage.save;
  const futureKey = `${key}.future`;

  const read = (): string | null => {
    try {
      return store.get(key);
    } catch {
      return null;
    }
  };

  const raw = read();
  const { save: data, ...loaded } = parseSave(raw, now(), random);

  /**
   * The text this copy last saw under the key: read at load (also when it was unusable and a new
   * save replaces it) or written since. Anything else found there was put by another copy.
   */
  let known: string | null = raw;
  let writeFailed = false;
  let dirty = false;
  let timerPending = false;
  let stale = false;
  const staleListeners: Array<() => void> = [];

  // KeyValueStore promises not to throw; these guards make sure saving can never interrupt play anyway.
  const put = (name: string, text: string): boolean => {
    try {
      return store.set(name, text);
    } catch {
      return false;
    }
  };

  const drop = (name: string): void => {
    try {
      store.remove(name);
    } catch {
      // A store that cannot remove has nothing of ours worth keeping; play goes on.
    }
  };

  /** Was `stored`, just read under the key, put there by another copy of the game? */
  const putByAnother = (stored: string | null): boolean =>
    // A memory store belongs to this copy alone. A missing or empty value is storage that was
    // cleared, not another copy's save.
    store.persistent && stored !== null && stored !== '' && stored !== known;

  const checkStale = (): boolean => {
    if (stale) return true;
    if (!putByAnother(read())) return false;
    stale = true;
    for (const listener of staleListeners.slice()) listener();
    return true;
  };

  const putSave = (text: string): void => {
    const saved = put(key, text);
    // After a refused write the store may hold the new text in memory or still hold the old one:
    // `known` follows what is really there, so the refusal is not mistaken for another copy.
    if (saved || read() === text) known = text;
    writeFailed = !saved;
  };

  const write = (): void => {
    dirty = false;
    const text = JSON.stringify(data);
    if (text === known && !writeFailed) return;
    if (checkStale()) return;
    putSave(text);
  };

  const scheduleWrite = (): void => {
    if (stale) return;
    dirty = true;
    if (timerPending) return;
    timerPending = true;
    schedule(() => {
      timerPending = false;
      if (dirty) write();
    }, SAVE_WRITE_INTERVAL_MS);
  };

  if (loaded.future && raw !== null) put(futureKey, raw);
  if (loaded.fresh || loaded.repaired) scheduleWrite();

  return {
    data,
    get persistent(): boolean {
      return store.persistent && !writeFailed;
    },
    loaded,
    update(mutate): void {
      try {
        mutate(data);
      } finally {
        scheduleWrite();
      }
    },
    flush(): void {
      write();
    },
    erase(): void {
      // A stale copy's picture is older than storage, where another copy may have made or had
      // answered the reminder offer, or changed the reminder: erasedSave keeps those from there.
      // Asked without telling the listeners: the copy is current again in a moment.
      const storedText = read();
      const stored = stale || putByAnother(storedText) ? readableSave(storedText, now()) : null;
      const next = erasedSave(data, now(), random, stored);
      const live = data as unknown as Record<string, unknown>;
      for (const name of Object.keys(live)) delete live[name];
      Object.assign(data, next);
      drop(futureKey);
      stale = false;
      dirty = false;
      putSave(JSON.stringify(data));
    },
    isStale(): boolean {
      return checkStale();
    },
    onStale(listener): void {
      staleListeners.push(listener);
    },
  };
}
