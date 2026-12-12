import { GAME, type Mechanic } from '../config/game';
import { GLASSES, milestoneGlassesEarned, rareGlassesLeft } from '../content/cosmetics';
import type { DailyResult, SaveData, Stars, StreakState } from '../contracts/save';
import { utcDayNumber } from './calendar';
import { MECHANICS, SAVE_CAPS } from './save';
import { completeDaily, mendStreak, type StreakRules } from './streak';

/**
 * Everything a finished board changes outside the board: results, the journal and the island,
 * lamp glass, the streak, discoveries and play statistics.
 *
 * These functions MUTATE the save they are given; call them inside SaveStore.update so the change
 * is written. They return what happened, so the app can show it and log it without comparing
 * before and after itself.
 */

function copyStreak(streak: StreakState): StreakState {
  return { ...streak, broken: streak.broken ? { ...streak.broken } : null };
}

function countFinishedBoard(save: SaveData, board: { stars: Stars; undos: number; hints: number }): void {
  save.stats.levelsCompleted += 1;
  if (board.stars === 3) save.stats.cleanLines += 1;
  save.stats.undos += board.undos;
  save.stats.hints += board.hints;
}

/** Remember that something was played on the UTC day of `nowMs`. Keeps the list ascending and capped. */
export function markDayPlayed(save: SaveData, nowMs: number): void {
  const days = save.stats.daysPlayed;
  const day = utcDayNumber(nowMs);
  if (days.includes(day)) return;
  days.push(day);
  days.sort((a, b) => a - b);
  if (days.length > SAVE_CAPS.daysPlayed) days.splice(0, days.length - SAVE_CAPS.daysPlayed);
}

// --- The daily puzzle -------------------------------------------------------------------------------

export interface DailyInput {
  night: number;
  stars: Stars;
  attempts: number;
  undos: number;
  hints: number;
  timeMs: number;
  lanterns: number;
  cells: number;
  /** The finished line, keeper first. */
  path: number[];
  nowMs: number;
}

export interface DailyOutcome {
  /** False when this night was already lit: nothing changed. */
  firstTime: boolean;
  /** The stored result of that night (the earlier one when `firstTime` is false). */
  result: DailyResult;
  /** Journal page opened now (1..28), or null when the chapter has no more pages. */
  page: number | null;
  /** House lit now (1..28), or null. */
  house: number | null;
  /** Milestone lamp glass that became owned now (ids). */
  glasses: string[];
  /** True when this night completed the chapter. */
  chapterComplete: boolean;
  /** The streak before this daily, before missed nights were settled. */
  streakBefore: StreakState;
  streakAfter: StreakState;
  /** False when the night was already counted or covered by a freeze (and whenever `firstTime` is false). */
  streakCounted: boolean;
  earnedFreeze: boolean;
  /** Freezes spent on nights missed just before this one (normally 0: the app reconciles when a session starts). */
  freezesUsed: number;
}

/**
 * The daily puzzle of `input.night` was lit.
 *
 * The first time for that night: the result is stored, the finished line is kept for looking
 * back, the unfinished-line snapshot is cleared, the next journal page opens and the next house
 * lights (while the chapter has any left), milestone glass is granted, the streak is counted and
 * the statistics grow. A second call for the same night changes nothing.
 *
 * For a daily finished after its night ended, call this BEFORE reconcileStreak for the new night.
 */
export function recordDaily(save: SaveData, input: DailyInput, rules: StreakRules): DailyOutcome {
  const key = String(input.night);
  const streakBefore = copyStreak(save.streak);

  const earlier = save.daily.results[key];
  if (earlier) {
    return {
      firstTime: false,
      result: earlier,
      page: null,
      house: null,
      glasses: [],
      chapterComplete: false,
      streakBefore,
      streakAfter: copyStreak(save.streak),
      streakCounted: false,
      earnedFreeze: false,
      freezesUsed: 0,
    };
  }

  const result: DailyResult = {
    night: input.night,
    stars: input.stars,
    attempts: input.attempts,
    undos: input.undos,
    hints: input.hints,
    timeMs: input.timeMs,
    lanterns: input.lanterns,
    cells: input.cells,
    completedAt: input.nowMs,
  };
  save.daily.results[key] = result;
  if (!save.daily.lastLine || input.night >= save.daily.lastLine.night) {
    save.daily.lastLine = { night: input.night, path: input.path.slice() };
  }
  save.daily.progress = null;

  const chapter = save.chapter;
  let page: number | null = null;
  let house: number | null = null;
  if (chapter.pages < GAME.chapterLength) {
    chapter.pages += 1;
    page = chapter.pages;
  }
  if (chapter.houses < GAME.chapterLength) {
    chapter.houses += 1;
    house = chapter.houses;
  }

  const glasses = milestoneGlassesEarned(chapter.pages, save.cosmetics.owned).map((glass) => glass.id);
  save.cosmetics.owned.push(...glasses);

  const counted = completeDaily(save.streak, input.night, rules);
  save.streak = counted.streak;

  countFinishedBoard(save, input);
  markDayPlayed(save, input.nowMs);

  return {
    firstTime: true,
    result,
    page,
    house,
    glasses,
    chapterComplete: page === GAME.chapterLength,
    streakBefore,
    streakAfter: copyStreak(save.streak),
    streakCounted: counted.counted,
    earnedFreeze: counted.earnedFreeze,
    freezesUsed: counted.freezesUsed,
  };
}

/** How many daily puzzles this player has lit in all. */
export function dailiesLit(save: SaveData): number {
  return Object.keys(save.daily.results).length;
}

/** The stored result of a night, or null when it was not lit. */
export function dailyResult(save: SaveData, night: number): DailyResult | null {
  return save.daily.results[String(night)] ?? null;
}

/** The most recent night whose daily was lit, or null before the first (ReminderState.lastCompletedNight). */
export function lastLitNight(save: SaveData): number | null {
  let last: number | null = null;
  for (const key of Object.keys(save.daily.results)) {
    const night = Number(key);
    if (last === null || night > last) last = night;
  }
  return last;
}

/**
 * The result behind house `house` (1-based): the player's Nth lit night, in night order.
 * Null when that house is not lit, and for a house whose night is not in the save.
 */
export function resultForHouse(save: SaveData, house: number): DailyResult | null {
  if (!Number.isInteger(house) || house < 1 || house > save.chapter.houses) return null;
  const nights = Object.keys(save.daily.results)
    .map(Number)
    .sort((a, b) => a - b);
  const night = nights[house - 1];
  return night === undefined ? null : dailyResult(save, night);
}

/** Remember that journal page `n` (0 = prologue) was opened. True when it was not read before. */
export function markPageRead(save: SaveData, n: number): boolean {
  if (!Number.isInteger(n) || n < 0 || n > GAME.chapterLength || save.chapter.read.includes(n)) return false;
  save.chapter.read.push(n);
  return true;
}

/** Season bar width, 0..1: `headStart` with nothing lit, 1 when all `total` houses are. */
export function seasonFill(houses: number, total: number, headStart: number): number {
  const share = total > 0 ? Math.min(1, Math.max(0, houses / total)) : 0;
  return headStart + (1 - headStart) * share;
}

// --- Night Watch ------------------------------------------------------------------------------------

/**
 * A Night Watch board or a friend's challenge was lit.
 * The player's own run advances only when `ownRun`. Either way the statistics grow, the glass of
 * a rare lantern becomes owned (not worn), and a broken streak is mended: that is what the
 * "mend it" offer promises, and any lit board keeps the promise.
 */
export function recordWatchSolved(
  save: SaveData,
  input: {
    stars: Stars;
    undos: number;
    hints: number;
    /** Glass carried by this board's rare lantern, or null. */
    rareGlassId: string | null;
    tonight: number;
    /** False for a friend's challenge: it does not advance the player's own run. */
    ownRun: boolean;
  },
): { glassUnlocked: string | null; streakMended: number | null } {
  if (input.ownRun) {
    save.watch.level += 1;
    save.watch.solved += 1;
    if (input.stars === 3) save.watch.clean += 1;
    save.watch.progress = null;
  }
  countFinishedBoard(save, input);

  let glassUnlocked: string | null = null;
  const glass = input.rareGlassId;
  if (glass !== null && GLASSES.some((known) => known.id === glass) && !save.cosmetics.owned.includes(glass)) {
    save.cosmetics.owned.push(glass);
    glassUnlocked = glass;
  }

  const mend = mendStreak(save.streak, input.tonight);
  if (mend.mended !== null) save.streak = mend.streak;

  return { glassUnlocked, streakMended: mend.mended };
}

/** The player skipped the current Night Watch board: on to the next, the unfinished line is dropped. */
export function recordWatchSkipped(save: SaveData): void {
  save.watch.level += 1;
  save.watch.progress = null;
}

/** murmur3's 32-bit finaliser: every input bit reaches every output bit. Integer-only, so it is the same on every engine. */
function mix32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Keeps this hash apart from the level generator's use of the same (seedBase, index) pair. */
const RARE_LANTERN_SALT = 0x4c414d50;

function rareLanternHash(seedBase: number, index: number): number {
  return mix32(mix32((seedBase ^ RARE_LANTERN_SALT) >>> 0) ^ Math.imul(index + 1, 0x9e3779b1));
}

/**
 * The rare lantern of a Night Watch board, or null. Deterministic for (seedBase, index), so a
 * reload shows the same lantern on the same tile.
 *
 * Null unless the player has solved `rareLanternMinSolved` boards, at least one rare glass is
 * still to be found, the board has a lantern, and the board's hash falls under
 * `rareLanternChance`. The glass is the first one left in collection order; it is never one the
 * player owns. `lanterns` are the board's lantern cells.
 */
export function rareLanternFor(
  save: SaveData,
  key: { seedBase: number; index: number },
  lanterns: readonly number[],
  tuning: { rareLanternChance: number; rareLanternMinSolved: number },
): { cell: number; glassId: string } | null {
  if (save.watch.solved < tuning.rareLanternMinSolved || lanterns.length === 0) return null;
  const glass = rareGlassesLeft(save.cosmetics.owned)[0];
  if (!glass) return null;
  const hash = rareLanternHash(key.seedBase, key.index);
  if (hash / 0x100000000 >= tuning.rareLanternChance) return null;
  return { cell: lanterns[hash % lanterns.length]!, glassId: glass.id };
}

// --- Discoveries ------------------------------------------------------------------------------------

/** Note the first meeting with a mechanic. True when it is new to this player. */
export function discover(save: SaveData, mechanic: Mechanic, nowMs: number): boolean {
  if (save.discoveries[mechanic] !== undefined) return false;
  save.discoveries[mechanic] = nowMs;
  return true;
}

/** Those of `mechanics` (the ones on a board) the player has not met, without repeats, in the order mirror, fog, bridge. */
export function undiscovered(save: SaveData, mechanics: readonly Mechanic[]): Mechanic[] {
  return MECHANICS.filter((mechanic) => mechanics.includes(mechanic) && save.discoveries[mechanic] === undefined);
}

/** The mechanics the player has met, in the order mirror, fog, bridge (the order WatchKey.mechanics wants). */
export function discoveredMechanics(save: SaveData): Mechanic[] {
  return MECHANICS.filter((mechanic) => save.discoveries[mechanic] !== undefined);
}

// --- Lamp glass -------------------------------------------------------------------------------------

/** Wear a glass. False (and nothing changes) when it is not owned. */
export function equipGlass(save: SaveData, id: string): boolean {
  if (!save.cosmetics.owned.includes(id)) return false;
  save.cosmetics.equipped = id;
  return true;
}

// --- Sessions and play time -------------------------------------------------------------------------

/**
 * A session starts: count it and stamp `lastSeenAt`.
 * `session` is this session's number (1 for the first). `daysSinceInstall` counts UTC day
 * boundaries crossed since the save was created, so it is 1 from the first new night on.
 */
export function noteSessionStart(save: SaveData, nowMs: number): { session: number; daysSinceInstall: number } {
  save.stats.sessions += 1;
  save.lastSeenAt = nowMs;
  return {
    session: save.stats.sessions,
    daysSinceInstall: Math.max(0, utcDayNumber(nowMs) - utcDayNumber(save.createdAt)),
  };
}

/**
 * Add `ms` of play that ended at `nowMs`: to the total, to that UTC day, and to the days played.
 * Per-day figures are kept for the most recent SAVE_CAPS.playMsDays days only.
 */
export function addPlayTime(save: SaveData, ms: number, nowMs: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return;
  const stats = save.stats;
  stats.playMs += ms;
  const today = String(utcDayNumber(nowMs));
  stats.playMsByDay[today] = (stats.playMsByDay[today] ?? 0) + ms;

  const days = Object.keys(stats.playMsByDay)
    .map(Number)
    .sort((a, b) => a - b);
  for (const day of days.slice(0, Math.max(0, days.length - SAVE_CAPS.playMsDays))) delete stats.playMsByDay[String(day)];

  markDayPlayed(save, nowMs);
}

/** Play time on the UTC day of `nowMs`, in milliseconds. */
export function playTimeToday(save: SaveData, nowMs: number): number {
  return save.stats.playMsByDay[String(utcDayNumber(nowMs))] ?? 0;
}
