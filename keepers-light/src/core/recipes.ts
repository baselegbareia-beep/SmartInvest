import { GAME, type Mechanic } from '../config/game';
import type { DifficultyTier } from '../contracts/events';
import type { WatchKey } from '../contracts/levels';
import { hash32 } from './rng';

/**
 * What to ask the generator for: the daily puzzle of each night and every Night Watch board.
 * Everything here is a pure integer function of the night number or the watch key, so every
 * device asks for exactly the same board.
 */

export interface Recipe {
  w: number;
  h: number;
  /** Land tiles as a percentage of the box, 60..100. */
  coverage: number;
  lanterns: number;
  mirrors: number;
  bridges: number;
  /** Tiles under fog. */
  fog: number;
  /** Acceptable tiers, most wanted first. */
  tiers: DifficultyTier[];
  /** Rejection-sampling limit. */
  attempts: number;
  /**
   * Attempts that pass before each further wanted tier becomes acceptable. Absent: 2, so the
   * tiers after the first shape the mix. Set to `attempts`, the first tier is held out for as long
   * as there are attempts and the others are only what is kept when none of them gave it.
   */
  tierPatience?: number;
  /**
   * The most playouts the casual walker may win (out of PLAYOUTS in difficulty.ts). A board above
   * it is a corridor: the generator passes it over while any attempt produces something else.
   * Absent: no limit.
   */
  maxWins?: number;
  /**
   * The most playouts the two-ahead player may win (out of LOOKAHEAD_PLAYOUTS in difficulty.ts).
   * A board above it is flat: two moves of care walk through it everywhere, so it has no moment of
   * thought, and the generator passes it over while any attempt produces something else. Absent:
   * no limit.
   */
  maxCareful?: number;
  /** The same for the corners-first player: above it, the habit of taking corners first walks through the board. Absent: no limit. */
  maxThumb?: number;
  /**
   * Debut boards: every requested lantern, mirror, bridge and fogged tile must be placed, and each
   * mechanic on the board must matter (the solver finds strictly fewer solutions with it than
   * with it removed) and be met by the reference line (somewhere along it, the mechanic's own rule
   * refuses a free tile beside the head: generator.ts, mechanicMet).
   */
  strict?: boolean;
  /**
   * A fixed silhouette instead of a carved island: one string per row, '~' for sea and any other
   * character for land. `coverage` is ignored. Used by scripts/gen-pack.ts for hand-drawn islands.
   */
  shape?: string[];
}

/**
 * Night Watch boards 0..19 of every run are hand-checked boards of first-nights.json, in the order
 * PACK_ORDER of levelSource.ts: four whole laps of five, so the generated boards from index 20 on
 * start a lap at its first board.
 */
export const WATCH_PACK_BOARDS = 20;

/** Mechanics in the one order used everywhere: watch keys, codes, analytics. */
export const MECHANIC_ORDER: readonly Mechanic[] = ['mirror', 'fog', 'bridge'];

/**
 * The `maxWins` of every daily and Night Watch recipe: nine playouts in ten. Above it, wandering
 * with no plan lights the board nearly every time, so the player has no wrong move to find and
 * nothing to think about. At or below it, even the gentlest board has at least one turning where
 * a careless line comes to grief and has to be taken back.
 */
export const MAX_CASUAL_WINS = 180;

const DAILY_SEED_SALT = 0x4b4c4401;
const DAILY_STYLE_SALT = 0x4b4c4402;
const DAILY_MIX_SALT = 0x4b4c4403;
const WATCH_SEED_SALT = 0x4b4c5701;
const WATCH_STYLE_SALT = 0x4b4c5702;

/** The six orders of three things, for choosing one by hash. */
const ORDERS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/** The three pairs of mechanics, each named by the one it leaves out. */
function pairWithout(left: number): Mechanic[] {
  return MECHANIC_ORDER.filter((_, i) => i !== left);
}

function nightOf(night: number): number {
  return Number.isFinite(night) && night >= 1 ? Math.floor(night) : 1;
}

/** 0 = Monday .. 6 = Sunday. Night 1 is a Monday. */
export function weekdayOf(night: number): number {
  return (nightOf(night) - 1) % 7;
}

/** The given mechanics in MECHANIC_ORDER. */
function inOrder(mechanics: readonly Mechanic[]): Mechanic[] {
  return MECHANIC_ORDER.filter((m) => mechanics.includes(m));
}

/** The mechanics by debut night (GAME.mechanicDebutNight), earliest first; a tie keeps MECHANIC_ORDER. */
function debutOrder(): Mechanic[] {
  const debut = GAME.mechanicDebutNight;
  return MECHANIC_ORDER.slice().sort((a, b) => debut[a] - debut[b] || MECHANIC_ORDER.indexOf(a) - MECHANIC_ORDER.indexOf(b));
}

/**
 * Mechanics on the daily board of a night, in MECHANIC_ORDER (mirror, fog, bridge). That is an
 * encoding order (watch codes, analytics); the teaching order is the debut order.
 *
 * Call the mechanics first, second and third by their debut night (GAME.mechanicDebutNight: fog on
 * night 8, mirrors on 15, bridges on 22, each a Monday). Before the first debut, none. In the first
 * one's week, the first one alone. In the second one's week, Monday to Wednesday the second one
 * alone, Thursday to Sunday the first and the second. In the third one's week, Monday to Wednesday
 * the third one alone, Thursday and Saturday the first with it, Friday and Sunday the second with
 * it. From the week after (night 29) every week deals Monday to Wednesday one mechanic each (all
 * three, in an order chosen by a hash of the week), Thursday to Saturday the three pairs (in a
 * hashed order) and Sunday all three. Every mechanic therefore appears four times a week, and at
 * least twice in ANY seven consecutive nights from night 29: a window that straddles two weeks
 * still holds a whole Sunday or a whole Thursday-to-Saturday run, plus enough of the rest.
 */
export function dailyMechanics(night: number): Mechanic[] {
  const n = nightOf(night);
  const dow = weekdayOf(n);
  const [first, second, third] = debutOrder() as [Mechanic, Mechanic, Mechanic];
  const debut = GAME.mechanicDebutNight;
  if (n < debut[first]) return [];
  if (n < debut[second]) return [first];
  if (n < debut[third]) return dow < 3 ? [second] : inOrder([first, second]);
  if (n < debut[third] + 7) {
    if (dow < 3) return [third];
    return inOrder(dow % 2 === 1 ? [first, third] : [second, third]);
  }
  if (dow === 6) return MECHANIC_ORDER.slice();
  const week = Math.floor((n - 1) / 7);
  const mix = hash32(DAILY_MIX_SALT, week);
  if (dow < 3) return [MECHANIC_ORDER[ORDERS[mix % 6]![dow]!]!];
  return pairWithout(ORDERS[(mix >>> 8) % 6]![dow - 3]!);
}

interface DailyShape {
  w: number;
  h: number;
  /** Coverage is drawn from base .. base + spread - 1 by a hash of the night. */
  coverageBase: number;
  coverageSpread: number;
  tiers: DifficultyTier[];
  /** Recipe.maxCareful of the day; absent: none. */
  maxCareful?: number;
  /** Recipe.maxThumb of the day. */
  maxThumb: number;
}

/**
 * Monday to Sunday. The box grows and the wanted tier rises through the week.
 *
 * The caps give every night a moment of thought: the corners-first habit never walks through a
 * board (no cap lets it win 95 times in 100), and two moves of care get through less often as the
 * week goes on. Measured over nights 1 to 140: Monday's and Wednesday's two-ahead caps sit loose
 * (95, 85) because tighter ones made Monday harder for a casual player and changed nothing on
 * Wednesday, where the corners-first cap is the one that holds; Sunday leaves the two-ahead player
 * free and gives the habit 55, because tighter caps pushed its boards to expert.
 */
const DAILY_SHAPES: readonly DailyShape[] = [
  { w: 4, h: 5, coverageBase: 76, coverageSpread: 16, tiers: ['easy', 'gentle'], maxCareful: 95, maxThumb: 90 },
  { w: 5, h: 5, coverageBase: 72, coverageSpread: 14, tiers: ['easy', 'gentle'], maxCareful: 80, maxThumb: 85 },
  { w: 5, h: 5, coverageBase: 74, coverageSpread: 14, tiers: ['easy', 'medium'], maxCareful: 85, maxThumb: 85 },
  { w: 5, h: 6, coverageBase: 74, coverageSpread: 14, tiers: ['medium', 'easy'], maxCareful: 60, maxThumb: 75 },
  { w: 6, h: 6, coverageBase: 76, coverageSpread: 13, tiers: ['medium'], maxCareful: 50, maxThumb: 70 },
  { w: 6, h: 6, coverageBase: 80, coverageSpread: 13, tiers: ['medium', 'hard'], maxCareful: 45, maxThumb: 60 },
  { w: 6, h: 7, coverageBase: 78, coverageSpread: 13, tiers: ['hard', 'medium', 'expert'], maxThumb: 55 },
];

/** Attempts per night. Most of them end after the walker; the caps make a few more of them needed. */
const DAILY_ATTEMPTS = 64;

/** Land tiles a recipe asks for (the generator rounds the same way). */
export function landTarget(w: number, h: number, coverage: number): number {
  return Math.floor((w * h * coverage + 50) / 100);
}

/** About one lantern per six tiles, between 3 and 7. */
function lanternsFor(land: number): number {
  return Math.min(7, Math.max(3, Math.floor((land + 3) / 6)));
}

/** How much of each mechanic a board of `land` tiles carries; `variety` (any integer) moves the counts by one. */
function mechanicCounts(mechanics: readonly Mechanic[], land: number, variety: number): Pick<Recipe, 'mirrors' | 'bridges' | 'fog'> {
  const large = land >= 26 ? 1 : 0;
  return {
    mirrors: mechanics.includes('mirror') ? 2 + large + (variety % 2) : 0,
    fog: mechanics.includes('fog') ? 3 + large + ((variety >>> 1) % 2) : 0,
    bridges: mechanics.includes('bridge') ? 1 + large + ((variety >>> 2) % 2) : 0,
  };
}

export function dailyRecipe(night: number): Recipe {
  const n = nightOf(night);
  const dow = weekdayOf(n);
  const shape = DAILY_SHAPES[dow]!;
  const style = hash32(DAILY_STYLE_SALT, n);
  const mechanics = dailyMechanics(n);
  const debut = n === GAME.mechanicDebutNight.mirror || n === GAME.mechanicDebutNight.fog || n === GAME.mechanicDebutNight.bridge;
  // A debut night is the newcomer's first board: it is held to Monday's caps whatever its weekday.
  const caps = debut ? DAILY_SHAPES[0]! : shape;
  const coverage = shape.coverageBase + (style % shape.coverageSpread);
  const land = landTarget(shape.w, shape.h, coverage);
  const recipe: Recipe = {
    w: shape.w,
    h: shape.h,
    coverage,
    lanterns: lanternsFor(land),
    ...mechanicCounts(mechanics, land, style >>> 8),
    tiers: shape.tiers.slice(),
    attempts: DAILY_ATTEMPTS,
    maxWins: MAX_CASUAL_WINS,
    ...(caps.maxCareful !== undefined ? { maxCareful: caps.maxCareful } : {}),
    maxThumb: caps.maxThumb,
  };
  if (debut) {
    // A small board built around the newcomer: at least 2 mirrors, 3 fogged tiles or 1 bridge.
    recipe.mirrors = mechanics.includes('mirror') ? 2 : 0;
    recipe.fog = mechanics.includes('fog') ? 3 : 0;
    recipe.bridges = mechanics.includes('bridge') ? 1 : 0;
    recipe.strict = true;
    recipe.attempts = DAILY_ATTEMPTS * 4;
  }
  return recipe;
}

export function dailySeed(night: number): number {
  return hash32(DAILY_SEED_SALT, nightOf(night));
}

/** A board index in range: a whole number from 0 to MAX_WATCH_INDEX. */
function watchIndexOf(index: number): number {
  return Number.isFinite(index) ? Math.min(MAX_WATCH_INDEX, Math.max(0, Math.floor(index))) : 0;
}

/** The key with its fields in range and its mechanics de-duplicated in the order mirror, fog, bridge. */
export function normalizeWatchKey(key: WatchKey): WatchKey {
  return {
    seedBase: key.seedBase >>> 0,
    index: watchIndexOf(key.index),
    mechanics: MECHANIC_ORDER.filter((m) => key.mechanics.includes(m)),
    curve: key.curve === 'linear' ? 'linear' : 'saw',
  };
}

/** The largest board index a watch code can carry (24 bits). */
export const MAX_WATCH_INDEX = 0xffffff;

/** Bit 0 mirror, bit 1 fog, bit 2 bridge. */
export function mechanicsMask(mechanics: readonly Mechanic[]): number {
  let mask = 0;
  MECHANIC_ORDER.forEach((m, bit) => {
    if (mechanics.includes(m)) mask |= 1 << bit;
  });
  return mask;
}

export function mechanicsFromMask(mask: number): Mechanic[] {
  return MECHANIC_ORDER.filter((_, bit) => (mask & (1 << bit)) !== 0);
}

interface WatchSlot {
  tiers: DifficultyTier[];
  /** One size down from the lap's box. */
  smaller: boolean;
  /** At most one mechanic on this board. */
  light: boolean;
  /** Steps up the easy band of the box (EASY_ISLANDS): a fuller island, the same tier. */
  fuller: number;
  /** The one hard board of the lap: `hard` is held out for; `medium` is what is kept when no attempt gave it. */
  peak: boolean;
  /** Recipe.maxCareful and Recipe.maxThumb of the slot; absent on the rest board, which has none. */
  maxCareful?: number;
  maxThumb?: number;
}

/**
 * The saw: three easy boards, one hard, then a breather.
 *
 * The three easy boards are not the same board three times: the first is the lightest (the
 * smallest island of the three, one mechanic at most), the second and third may carry two
 * mechanics and each has a slightly fuller island than the one before. All three want `easy`,
 * and none may be walked through by care or habit nine times in ten (the caps), so that even
 * an easy board is not a plain corridor. The fourth is the peak: it asks for a plan, so the
 * two-ahead player may win it at most two times in five and the corners-first player half the
 * time. The fifth is one size smaller, light, wants `gentle`, and has no caps: it is the rest.
 */
const SAW: readonly WatchSlot[] = [
  { tiers: ['easy', 'gentle'], smaller: false, light: true, fuller: 0, peak: false, maxCareful: 90, maxThumb: 90 },
  { tiers: ['easy', 'gentle'], smaller: false, light: false, fuller: 1, peak: false, maxCareful: 90, maxThumb: 90 },
  { tiers: ['easy', 'gentle'], smaller: false, light: false, fuller: 2, peak: false, maxCareful: 90, maxThumb: 90 },
  { tiers: ['hard', 'medium'], smaller: false, light: false, fuller: 0, peak: true, maxCareful: 40, maxThumb: 50 },
  { tiers: ['gentle', 'easy'], smaller: true, light: true, fuller: 0, peak: false },
];

/** Where a board stands in its lap of five: `at` 1..5, and `peak`, the lap's harder board (4). */
export interface LapSlot {
  at: number;
  peak: number;
}

/**
 * Where the Night Watch board at `index` stands in its lap, for the lap marks. On the saw every
 * board has one, from board 1: the pack's twenty boards are four laps of the same shape
 * (PACK_ORDER in levelSource.ts) and the generated boards carry on from there. The linear curve
 * has laps only while it plays the pack; past it, null. (A friend's island is not part of a run
 * and has no lap: the caller does not ask.)
 */
export function watchLapSlot(index: number, curve: WatchKey['curve']): LapSlot | null {
  const i = watchIndexOf(index);
  if (curve === 'linear' && i >= WATCH_PACK_BOARDS) return null;
  return { at: (i % SAW.length) + 1, peak: SAW.findIndex((slot) => slot.peak) + 1 };
}

/** Boxes from small to large; a lap's box is capped at 6x6 so a board stays 30 to 90 seconds long. */
const WATCH_BOXES: readonly (readonly [number, number])[] = [
  [4, 5],
  [5, 5],
  [5, 6],
  [6, 6],
];

function watchBoxIndex(lap: number): number {
  if (lap < 2) return 1;
  if (lap < 5) return 2;
  return 3;
}

interface CoverageBand {
  /** Coverage is drawn from base + fuller * step .. base + fuller * step + spread - 1 by a hash of the key. */
  base: number;
  spread: number;
  step: number;
}

/**
 * Where the easy boards of the saw (and its breather) take their islands from, per box of
 * WATCH_BOXES. The casual walker lights a board easily only when the island leaves it few ways to
 * go wrong, and a larger box needs a more broken island for that: measured over 300 attempts per
 * point, the share of attempts in the wanted range (60 to 180 wins of 200) falls below one in
 * seven above 80% in a 5x5 box, above 74% in 5x6 and above 70% in 6x6, with or without mechanics.
 * Every band ends at or under those marks. The 4x5 box only ever holds a breather, with one
 * mechanic at most, and stays easy up to 88%.
 */
const EASY_ISLANDS: readonly CoverageBand[] = [
  { base: 76, spread: 13, step: 0 },
  { base: 64, spread: 9, step: 4 },
  { base: 60, spread: 8, step: 3 },
  { base: 60, spread: 7, step: 2 },
];

/**
 * The coverage base of the peak, per box of WATCH_BOXES and per number of mechanics on the board
 * (none, one, two); PEAK_SPREAD points of spread on top. Mechanics make an open island harder for
 * the walker much faster than they make a broken one harder, so in the larger boxes a board with
 * more of them takes a little less land, or most attempts would be `expert`. No band reaches the
 * full box: a peak always has a coast to read. (No lap has its peak in the 4x5 box; its row is
 * there so that the table can be read by box like the others.)
 */
const PEAK_ISLANDS: readonly (readonly [number, number, number])[] = [
  [82, 84, 82],
  [82, 84, 82],
  [82, 80, 76],
  [80, 76, 72],
];
const PEAK_SPREAD = 9;

function sawCoverage(slot: WatchSlot, box: number, mechanics: number, style: number): number {
  if (slot.peak) return PEAK_ISLANDS[box]![mechanics]! + (style % PEAK_SPREAD);
  const band = EASY_ISLANDS[box]!;
  return band.base + slot.fuller * band.step + (style % band.spread);
}

function linearTiers(lap: number, step: number): DifficultyTier[] {
  if (lap < 2) return ['easy', 'gentle'];
  if (lap < 6) return ['medium', 'easy'];
  return step % 2 === 0 ? ['medium', 'easy'] : ['hard', 'medium'];
}

/** Easier boards want a more broken island (more forced steps); a large box needs it more. */
function linearCoverage(aim: DifficultyTier, w: number, h: number, style: number): number {
  const base = (aim === 'hard' ? 80 : aim === 'medium' ? 76 : 70) - (w * h >= 36 ? 4 : 0) + (w * h <= 20 ? 6 : 0);
  return base + (style % 13);
}

const WATCH_ATTEMPTS = 40;
/**
 * The saw looks further than the linear curve, because a board of the wrong tier breaks the
 * rhythm of the lap. The worst cases are a 6x6 box for the easy boards and base rules in a 5x5
 * box for the peak: about one attempt in seven gives the wanted tier there, and at that rate
 * sixty-four attempts miss it about once in twenty thousand boards. The extra attempts are only
 * ever spent on the few boards that need them.
 */
const SAW_ATTEMPTS = 64;

/**
 * The recipe of a generated Night Watch board (index WATCH_PACK_BOARDS and later; earlier indices
 * come from the pack and are treated here as the first generated board).
 */
export function watchRecipe(key: WatchKey): Recipe {
  const k = normalizeWatchKey(key);
  const step = Math.max(0, k.index - WATCH_PACK_BOARDS);
  const lap = Math.floor(step / 5);
  const slot: WatchSlot | null = k.curve === 'saw' ? SAW[step % 5]! : null;
  const box = watchBoxIndex(lap) - (slot?.smaller ? 1 : 0);
  const [w, h] = WATCH_BOXES[box]!;
  const tiers = slot ? slot.tiers.slice() : linearTiers(lap, step);

  const style = hash32(WATCH_STYLE_SALT, k.seedBase, k.index);

  // About one board in four has no mechanic; the others one or two of those the player knows.
  const roll = (style >>> 8) % 8;
  let mechanics: Mechanic[] = [];
  if (k.mechanics.length > 0 && roll >= 2) {
    const wanted = slot?.light || roll < 5 ? 1 : 2;
    const from = (style >>> 12) % k.mechanics.length;
    const rotated = k.mechanics.slice(from).concat(k.mechanics.slice(0, from)).slice(0, wanted);
    mechanics = MECHANIC_ORDER.filter((m) => rotated.includes(m));
  }

  const coverage = slot ? sawCoverage(slot, box, mechanics.length, style) : linearCoverage(tiers[0]!, w, h, style);
  const land = landTarget(w, h, coverage);
  const recipe: Recipe = {
    w,
    h,
    coverage,
    lanterns: Math.min(5, lanternsFor(land)),
    ...mechanicCounts(mechanics, land, style >>> 16),
    tiers,
    attempts: slot ? SAW_ATTEMPTS : WATCH_ATTEMPTS,
    maxWins: MAX_CASUAL_WINS,
  };
  if (slot?.maxCareful !== undefined) recipe.maxCareful = slot.maxCareful;
  if (slot?.maxThumb !== undefined) recipe.maxThumb = slot.maxThumb;
  if (slot?.peak) recipe.tierPatience = recipe.attempts;
  return recipe;
}

export function watchSeed(key: WatchKey): number {
  const k = normalizeWatchKey(key);
  return hash32(WATCH_SEED_SALT, k.seedBase, k.index, mechanicsMask(k.mechanics), k.curve === 'saw' ? 0 : 1);
}
