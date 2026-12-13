import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mechanic } from '../../../src/config/game';
import type { WatchKey } from '../../../src/contracts/levels';
import { packLevel } from '../../../src/core/codec';
import { gradeLevel, PLAYOUTS, tierOf, TIERS } from '../../../src/core/difficulty';
import { generateCandidate, generateLevel, generateLevelSteps, mechanicMatters, withoutMechanic } from '../../../src/core/generator';
import { dailyRecipe, dailySeed, landTarget, MAX_CASUAL_WINS, mechanicsFromMask, watchRecipe, watchSeed, type Recipe } from '../../../src/core/recipes';
import { axisOf, isSolution, mechanicsOf, mirrorFor } from '../../../src/core/rules';
import { solve } from '../../../src/core/solver';
import type { Dir, Level } from '../../../src/core/types';
import { generateWatchLevel } from '../../../src/core/watchBoard';
import { cpuMs } from '../cpuTime';
import { fingerprint } from './helpers';

interface Made {
  label: string;
  recipe: Recipe;
  level: Level;
  /** CPU time the generation took, in milliseconds (cpuMs). */
  ms: number;
}

function timed(label: string, recipe: Recipe, seed: number): Made {
  const t0 = cpuMs();
  const level = generateLevel(recipe, seed, label);
  return { label, recipe, level, ms: cpuMs() - t0 };
}

/** Night Watch indexes that cover both 5x5 laps, a 5x6 lap and a 6x6 lap, every position of the saw. */
const WATCH_INDEXES = [17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 42, 43, 44, 45, 46];

const made: Made[] = [];

/**
 * Making the 530 boards takes some seconds of work, and on a busy machine several times that of
 * waiting. Vitest's own limit for a hook (10 s) is a wall-clock budget nobody chose; it skipped
 * every test of this file under load. The time budget the generator answers to is the test below,
 * which measures the work.
 */
const MAKING_LIMIT_MS = 120_000;

beforeAll(() => {
  for (let night = 1; night <= 140; night++) made.push(timed(`daily-${night}`, dailyRecipe(night), dailySeed(night)));
  for (let night = 401; night <= 470; night++) made.push(timed(`daily-${night}`, dailyRecipe(night), dailySeed(night)));
  for (let mask = 0; mask < 8; mask++) {
    for (const curve of ['saw', 'linear'] as const) {
      for (const index of WATCH_INDEXES) {
        const key: WatchKey = { seedBase: 0x51ed0000 + mask * 977 + (curve === 'saw' ? 0 : 131), index, mechanics: mechanicsFromMask(mask), curve };
        made.push(timed(`watch-${mask}-${curve}-${index}`, watchRecipe(key), watchSeed(key)));
      }
    }
  }
}, MAKING_LIMIT_MS);

function dirOf(w: number, from: number, to: number): Dir {
  const d = to - from;
  return d === -w ? 0 : d === 1 ? 1 : d === w ? 2 : 3;
}

function glowReaches(w: number, lantern: number, cell: number): boolean {
  return Math.abs((lantern % w) - (cell % w)) <= 1 && Math.abs(Math.floor(lantern / w) - Math.floor(cell / w)) <= 1;
}

function sortedUnique(cells: readonly number[]): boolean {
  return cells.every((cell, i) => i === 0 || cells[i - 1]! < cell);
}

/** Everything a generated board must satisfy, as a list of what is wrong with it. */
function faultsOf({ recipe, level }: Made): string[] {
  const faults: string[] = [];
  const { w, h, land, solution } = level;
  const size = w * h;
  const landCount = land.reduce((sum, tile) => sum + tile, 0);

  if (w !== recipe.w || h !== recipe.h) faults.push('wrong box');
  if (land.length !== size || land.some((tile) => tile !== 0 && tile !== 1)) faults.push('land is not a 0/1 grid of the box');
  if (landCount !== landTarget(w, h, recipe.coverage)) faults.push(`land count ${landCount}, recipe wants ${landTarget(w, h, recipe.coverage)}`);
  if (landCount > 42) faults.push('more than 42 tiles');
  for (let y = 0; y < h; y++) if (!land.slice(y * w, y * w + w).includes(1)) faults.push(`row ${y} is empty`);
  for (let x = 0; x < w; x++) if (!land.some((tile, c) => tile === 1 && c % w === x)) faults.push(`column ${x} is empty`);

  // One island: every land tile can be reached from the keeper.
  const seen = new Set<number>([level.start]);
  const queue = [level.start];
  for (let at = 0; at < queue.length; at++) {
    const c = queue[at]!;
    const around = [c >= w ? c - w : -1, c % w < w - 1 ? c + 1 : -1, c + w < size ? c + w : -1, c % w > 0 ? c - 1 : -1];
    for (const n of around) {
      if (n >= 0 && land[n] === 1 && !seen.has(n)) {
        seen.add(n);
        queue.push(n);
      }
    }
  }
  if (seen.size !== landCount) faults.push('the island is in pieces');

  // The reference solution, and a line found by the solver without looking at it.
  if (solution[0] !== level.start) faults.push('the solution does not start at the keeper');
  if (!isSolution(level, solution)) faults.push('the stored solution is not a solution');
  const proof = solve({ ...level, solution: [level.start] }, { maxSolutions: 1 });
  if (proof.first === null || !isSolution(level, proof.first)) faults.push('the solver finds no line');

  // Decorations.
  const mirrorCells = level.mirrors.map((m) => m.cell);
  const bridgeCells = level.bridges.map((b) => b.cell);
  const decorated = [...level.lanterns, ...mirrorCells, ...bridgeCells];
  if (decorated.includes(level.start)) faults.push('the keeper is decorated');
  if (new Set(decorated).size !== decorated.length) faults.push('a tile holds two of lantern, mirror, bridge');
  if (decorated.some((cell) => land[cell] !== 1) || level.fog.some((cell) => land[cell] !== 1)) faults.push('a decoration is in the sea');
  if (level.fog.includes(level.start)) faults.push('the keeper is under fog');
  if (![level.lanterns, mirrorCells, bridgeCells, level.fog].every(sortedUnique)) faults.push('a decoration list is not sorted and unique');

  const indexOf = new Map(solution.map((cell, i) => [cell, i]));
  for (const mirror of level.mirrors) {
    const i = indexOf.get(mirror.cell)!;
    if (i === solution.length - 1) faults.push('a mirror on the last tile');
    else if (mirrorFor(dirOf(w, solution[i - 1]!, solution[i]!), dirOf(w, solution[i]!, solution[i + 1]!)) !== mirror.kind) faults.push('a mirror that does not match the turn of the reference path');
  }
  for (const bridge of level.bridges) {
    const i = indexOf.get(bridge.cell)!;
    const inDir = dirOf(w, solution[i - 1]!, solution[i]!);
    if (i === solution.length - 1 || inDir !== dirOf(w, solution[i]!, solution[i + 1]!)) faults.push('a bridge where the reference path does not run straight');
    else if (axisOf(inDir) !== bridge.axis) faults.push('a bridge across the reference path');
  }
  for (const cell of level.fog) {
    const reached = indexOf.get(cell)!;
    if (!level.lanterns.some((lantern) => indexOf.get(lantern)! < reached && glowReaches(w, lantern, cell))) faults.push('fog that no earlier lantern lifts');
  }
  const lanternSteps = level.lanterns.map((cell) => indexOf.get(cell)!);
  if (Math.max(...lanternSteps) < solution.length - Math.max(1, Math.floor(solution.length / 8))) faults.push('the last lantern comes early');

  // What the recipe asked for.
  const counts: [string, number, number][] = [
    ['lanterns', level.lanterns.length, recipe.lanterns],
    ['mirrors', level.mirrors.length, recipe.mirrors],
    ['bridges', level.bridges.length, recipe.bridges],
    ['fogged tiles', level.fog.length, recipe.fog],
  ];
  for (const [name, has, wants] of counts) {
    if (has > wants) faults.push(`more ${name} than asked for`);
    if (wants > 0 && has === 0) faults.push(`no ${name} though the recipe asks for some`);
  }
  if (level.lanterns.length < Math.min(2, recipe.lanterns)) faults.push('fewer than two lanterns');

  // The grade.
  const grade = level.grade;
  if (grade.cells !== landCount || grade.playouts !== 200) faults.push('grade cells or playouts are wrong');
  if (grade.solutions < 1) faults.push('graded with no solution');
  if (grade.tier !== tierOf(grade.casualWins, grade.playouts)) faults.push('tier does not follow from the playouts');
  if (level.seed !== level.seed >>> 0) faults.push('seed is not an unsigned 32-bit integer');
  return faults;
}

describe('generated boards', () => {
  it('there are at least 500 of them, covering every mechanic mix', () => {
    expect(made.length).toBeGreaterThanOrEqual(500);
    const mixes = new Set(made.map(({ level }) => mechanicsOf(level).join('+')));
    expect(mixes).toEqual(new Set(['', 'mirror', 'fog', 'bridge', 'mirror+fog', 'mirror+bridge', 'fog+bridge', 'mirror+fog+bridge']));
    const boxes = new Set(made.map(({ level }) => `${level.w}x${level.h}`));
    expect(boxes).toEqual(new Set(['4x5', '5x5', '5x6', '6x6', '6x7']));
  });

  it('every board is solved by the independent solver and keeps every invariant', () => {
    const broken = made.map((board) => ({ label: board.label, faults: faultsOf(board) })).filter((entry) => entry.faults.length > 0);
    expect(broken).toEqual([]);
  });

  it('every stored grade is what grading the board again gives', () => {
    for (const { level, label } of made) expect(gradeLevel(level), label).toEqual(level.grade);
  });

  it('carry only the mechanics their recipe asks for', () => {
    for (const { level, recipe, label } of made) {
      const asked: Mechanic[] = [];
      if (recipe.mirrors > 0) asked.push('mirror');
      if (recipe.fog > 0) asked.push('fog');
      if (recipe.bridges > 0) asked.push('bridge');
      expect(mechanicsOf(level), label).toEqual(asked);
    }
  });

  it('at least 90% land in a tier their recipe wants, and almost all get every decoration asked for', () => {
    const inTier = made.filter(({ level, recipe }) => recipe.tiers.includes(level.grade.tier)).length;
    const exact = made.filter(
      ({ level, recipe }) =>
        level.lanterns.length === recipe.lanterns && level.mirrors.length === recipe.mirrors && level.bridges.length === recipe.bridges && level.fog.length === recipe.fog,
    ).length;
    const first = made.filter(({ level, recipe }) => recipe.tiers[0] === level.grade.tier).length;
    console.info(`generated boards: ${made.length}; in a wanted tier ${inTier}; in the most wanted tier ${first}; every decoration placed ${exact}`);
    expect(inTier / made.length).toBeGreaterThanOrEqual(0.9);
    expect(exact / made.length).toBeGreaterThanOrEqual(0.9);
  });

  it('none is a corridor: every recipe carries the cap, and the walker lights no board more than nine times in ten', () => {
    for (const { recipe, label } of made) expect(recipe.maxWins, label).toBe(MAX_CASUAL_WINS);
    const corridors = made.filter(({ level }) => level.grade.casualWins > MAX_CASUAL_WINS).map(({ label, level }) => `${label}: ${level.grade.casualWins}`);
    expect(corridors).toEqual([]);
  });

  it('strict recipes (the debut nights) get exactly what they ask for, and the new mechanic matters', () => {
    const debuts: [number, Mechanic][] = [
      [8, 'mirror'],
      [15, 'fog'],
      [22, 'bridge'],
    ];
    for (const [night, mechanic] of debuts) {
      const { level, recipe } = made.find((board) => board.label === `daily-${night}`)!;
      expect(recipe.strict).toBe(true);
      expect([level.mirrors.length, level.fog.length, level.bridges.length]).toEqual([recipe.mirrors, recipe.fog, recipe.bridges]);
      expect(level.lanterns.length).toBe(recipe.lanterns);
      expect(mechanicsOf(level)).toEqual([mechanic]);
      expect(mechanicMatters(level, mechanic)).toBe(true);
      expect(['gentle', 'easy']).toContain(level.grade.tier);
    }
  });

  /**
   * The product budget for 6x6 recipes is 60 ms at the median and 400 ms at the 95th percentile.
   * Generation now takes about a sixth of that, so a generator three times slower would still
   * pass those numbers. The test holds it to about twice the CPU time it takes today (about 9 ms
   * and 55 ms here): a real slowdown fails it while the product budget is still far off.
   */
  it('stay inside the time budget: 6x6 recipes under 20 ms of CPU time at the median and 120 ms at the 95th percentile', () => {
    const times = made
      .filter(({ recipe }) => recipe.w === 6 && recipe.h === 6)
      .map(({ ms }) => ms)
      .sort((a, b) => a - b);
    const all = made.map(({ ms }) => ms).sort((a, b) => a - b);
    const at = (list: number[], q: number): number => list[Math.min(list.length - 1, Math.floor(list.length * q))]!;
    console.info(
      `generateLevel CPU time, 6x6 recipes (${times.length}): median ${at(times, 0.5).toFixed(1)} ms, p95 ${at(times, 0.95).toFixed(1)} ms, slowest ${times[times.length - 1]!.toFixed(1)} ms; ` +
        `all ${all.length} boards: median ${at(all, 0.5).toFixed(1)} ms, p95 ${at(all, 0.95).toFixed(1)} ms, slowest ${all[all.length - 1]!.toFixed(1)} ms`,
    );
    expect(times.length).toBeGreaterThanOrEqual(80);
    expect(at(times, 0.5)).toBeLessThan(20);
    expect(at(times, 0.95)).toBeLessThan(120);
  });
});

describe('determinism', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the same recipe and seed give the same board twice', () => {
    for (const { label, recipe, level } of made.filter((_, i) => i % 9 === 0)) {
      expect(generateLevel(recipe, level.seed, label), label).toEqual(level);
    }
  });

  it('never asks Math.random or the clock', () => {
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random was called');
    });
    vi.spyOn(Date, 'now').mockImplementation(() => {
      throw new Error('Date.now was called');
    });
    const { recipe, level, label } = made.find((board) => board.label === 'daily-63')!;
    expect(generateLevel(recipe, level.seed, label)).toEqual(level);
  });

  it('does not depend on what was generated before', () => {
    const picks = ['daily-7', 'daily-98', 'watch-7-saw-46', 'daily-21'].map((label) => made.find((board) => board.label === label)!);
    for (const { label, recipe, level } of [...picks].reverse()) expect(generateLevel(recipe, level.seed, label), label).toEqual(level);
  });

  it('a fresh instance of the modules gives the same boards', async () => {
    vi.resetModules();
    const fresh = await import('../../../src/core/generator');
    const freshRecipes = await import('../../../src/core/recipes');
    expect(fresh.generateLevel).not.toBe(generateLevel);
    for (const night of [3, 14, 28, 49, 133, 412]) {
      const expected = made.find((board) => board.label === `daily-${night}`)!.level;
      expect(fresh.generateLevel(freshRecipes.dailyRecipe(night), freshRecipes.dailySeed(night), `daily-${night}`), `night ${night}`).toEqual(expected);
    }
  });

  /**
   * The pins. A daily puzzle is the same board for every player, and a shared Night Watch code must
   * open the board it was made from, so the output for an existing seed may never drift. If one of
   * these fails, the generator, the grading or a recipe changed its output: either undo that, or
   * bump GAME.generatorVersion, regenerate src/data/dailies.json and pin the new values.
   */
  it('is pinned: daily nights', () => {
    expect(JSON.stringify(packLevel(generateLevel(dailyRecipe(1), dailySeed(1), 'daily-1')))).toBe(
      '{"id":"daily-1","w":4,"h":5,"rows":[".o.~","....","....","o.o.","~~~K"],"sol":"NNNWNWWSESESWWN","seed":3809687646,"grade":[1,47,105,200,21,0,9]}',
    );
    for (const [night, pin] of Object.entries(PINNED_DAILIES)) {
      const n = Number(night);
      const level = generateLevel(dailyRecipe(n), dailySeed(n), `daily-${n}`);
      expect(fingerprint(JSON.stringify(packLevel(level))), `night ${n}`).toBe(pin);
    }
  });

  it('is pinned: Night Watch keys', () => {
    for (const [key, pin] of PINNED_WATCH) {
      expect(fingerprint(JSON.stringify(packLevel(generateWatchLevel(key)))), JSON.stringify(key)).toBe(pin);
    }
  });
});

const PINNED_DAILIES: Record<number, number> = {
  1: 586922843,
  2: 3276333731,
  5: 2184983474,
  8: 3221548627,
  15: 4073673257,
  22: 2477310191,
  35: 4080309346,
  77: 1620807303,
  140: 108154808,
  386: 1236393923,
  399: 3769046877,
  400: 2410206980,
  401: 1342535762,
  1000: 998709231,
  36525: 2190312910,
};

const PINNED_WATCH: [WatchKey, number][] = [
  [{ seedBase: 1, index: 17, mechanics: [], curve: 'saw' }, 2436430728],
  [{ seedBase: 0xcafef00d, index: 19, mechanics: ['mirror', 'fog', 'bridge'], curve: 'saw' }, 634437924],
  [{ seedBase: 20261207, index: 20, mechanics: [], curve: 'saw' }, 930518239],
  [{ seedBase: 20261207, index: 35, mechanics: ['fog'], curve: 'saw' }, 1263623499],
  [{ seedBase: 0xcafef00d, index: 41, mechanics: ['mirror', 'bridge'], curve: 'saw' }, 451338402],
  [{ seedBase: 0xcafef00d, index: 45, mechanics: ['mirror', 'fog', 'bridge'], curve: 'saw' }, 1021582426],
  [{ seedBase: 20261207, index: 30, mechanics: ['fog'], curve: 'linear' }, 3652392645],
  [{ seedBase: 0xffffffff, index: 1000, mechanics: ['mirror', 'fog', 'bridge'], curve: 'linear' }, 2023046933],
  [{ seedBase: 7, index: 123456, mechanics: ['bridge'], curve: 'saw' }, 2102812687],
];

describe('when a recipe cannot be met', () => {
  const base: Recipe = { w: 5, h: 5, coverage: 80, lanterns: 4, mirrors: 0, bridges: 0, fog: 0, tiers: ['easy'], attempts: 30 };

  it('with no attempts at all, the answer is still a solvable board: the whole box, lanterns only', () => {
    const level = generateLevel({ ...base, mirrors: 2, fog: 3, bridges: 1, attempts: 0 }, 99, 'fallback');
    expect(level.land).toEqual(new Array(25).fill(1));
    expect(level.start).toBe(0);
    expect([level.mirrors, level.bridges, level.fog]).toEqual([[], [], []]);
    expect(level.lanterns).toHaveLength(4);
    expect(level.lanterns).not.toContain(0);
    expect(isSolution(level, level.solution)).toBe(true);
    expect(solve(level).first).not.toBeNull();
    expect(level.grade).toEqual(gradeLevel(level));
    expect(level.id).toBe('fallback');
    expect(generateLevel({ ...base, attempts: 0 }, 99, 'fallback')).toEqual(level);
  });

  it('an island no line can cover falls back the same way', () => {
    const cross = ['~.~', '...', '~.~'];
    expect(generateCandidate({ ...base, w: 3, h: 3, shape: cross, lanterns: 1 }, 5, 0, 'x')).toBeNull();
    const level = generateLevel({ ...base, w: 3, h: 3, shape: cross, lanterns: 1 }, 5, 'x');
    expect(level.land).toEqual(new Array(9).fill(1));
    expect(isSolution(level, level.solution)).toBe(true);
  });

  it('a mechanic with no place on the island leaves the board without it rather than failing', () => {
    // A one-tile-wide strip never turns, so a mirror cannot be placed anywhere.
    const strip: Recipe = { ...base, w: 5, h: 1, coverage: 100, lanterns: 2, mirrors: 2, attempts: 6 };
    const level = generateLevel(strip, 3, 'strip');
    expect(level.mirrors).toEqual([]);
    expect(level.land).toEqual([1, 1, 1, 1, 1]);
    expect(isSolution(level, level.solution)).toBe(true);
    expect(solve(level).solutions).toBe(1);
  });

  it('a tier out of reach gives the nearest board instead', () => {
    const level = generateLevel({ ...base, w: 3, h: 3, coverage: 100, lanterns: 2, tiers: ['expert'], attempts: 12 }, 8, 'small');
    expect(isSolution(level, level.solution)).toBe(true);
    expect(level.grade.tier).not.toBe('expert');
  });

  it('rejects a shape that does not fit the box', () => {
    expect(() => generateLevel({ ...base, w: 4, h: 4, shape: ['....', '....'] }, 1, 'bad')).toThrow(/shape/);
  });
});

/** One attempt of a recipe, with everything generateLevel ranks boards by. */
interface Judged {
  level: Level;
  /** 1 when a strict recipe's requirements are not met. */
  broken: number;
  /** 1 when the walker wins more often than the recipe's maxWins. */
  corridor: number;
  /** Steps from the board's tier to the nearest wanted tier. */
  miss: number;
  /** Position of the tier among the wanted tiers; their number when it is not one of them. */
  rank: number;
  /** Mechanics on the board that mechanicMatters does not show to matter. */
  idle: number;
}

/** One attempt of a recipe, judged from the public pieces alone; null when the attempt yields no board. */
function judgedAttempt(recipe: Recipe, seed: number, attempt: number, id: string): Judged | null {
  const level = generateCandidate(recipe, seed, attempt, id);
  if (!level) return null;
  const tier = TIERS.indexOf(level.grade.tier);
  const miss = Math.min(...recipe.tiers.map((want) => Math.abs(TIERS.indexOf(want) - tier)));
  const idle = mechanicsOf(level).filter((mechanic) => !mechanicMatters(level, mechanic)).length;
  const exact =
    level.lanterns.length === recipe.lanterns && level.mirrors.length === recipe.mirrors && level.bridges.length === recipe.bridges && level.fog.length === recipe.fog;
  return {
    level,
    broken: recipe.strict && (!exact || idle > 0) ? 1 : 0,
    corridor: recipe.maxWins !== undefined && level.grade.casualWins > recipe.maxWins ? 1 : 0,
    miss,
    rank: miss === 0 ? recipe.tiers.indexOf(level.grade.tier) : recipe.tiers.length,
    idle,
  };
}

/** Every attempt of a recipe that yields a board, in attempt order. */
function judgedAttempts(recipe: Recipe, seed: number, id: string): Judged[] {
  const judged: Judged[] = [];
  for (let attempt = 0; attempt < recipe.attempts; attempt++) {
    const next = judgedAttempt(recipe, seed, attempt, id);
    if (next) judged.push(next);
  }
  return judged;
}

/** The documented order when attempts run out: strict recipe met, not a corridor, tier distance, tier preference, idle mechanics, earlier attempt. */
function bestOf(judged: readonly Judged[]): Judged {
  const key = (j: Judged): number[] => [j.broken, j.corridor, j.miss, j.rank, j.idle];
  return judged.reduce((best, next) => {
    const a = key(next);
    const b = key(best);
    const at = a.findIndex((value, i) => value !== b[i]);
    return at >= 0 && a[at]! < b[at]! ? next : best;
  });
}

/**
 * generateLevel written again from its documentation and the public pieces alone: every attempt is
 * graded in full (generateCandidate runs all 200 playouts and counts the solutions), the best is
 * kept in the documented order, and it is returned once its tier is allowed.
 */
function aimedByTheBook(recipe: Recipe, seed: number, id: string): Level | null {
  const perTier = recipe.tierPatience ?? 2;
  const key = (j: Judged): number[] => [j.broken, j.corridor, j.miss, j.rank, j.idle];
  let best: Judged | null = null;
  for (let attempt = 0; attempt < recipe.attempts; attempt++) {
    const next = judgedAttempt(recipe, seed, attempt, id);
    if (next !== null && (best === null || bestOf([best, next]) === next)) best = next;
    if (best !== null && key(best).slice(0, 3).every((value) => value === 0)) {
      const allowed = 1 + Math.floor((attempt + 1) / perTier);
      if (best.rank < allowed && (best.idle === 0 || attempt + 1 >= Math.ceil(recipe.attempts / 2))) return best.level;
    }
  }
  return best === null ? null : best.level;
}

describe('holding a tier out (Recipe.tierPatience) and the walker cut short', () => {
  /** An open 5x5 island, base rules: about one attempt in seven is hard, most are medium. */
  const quick: Recipe = { w: 5, h: 5, coverage: 86, lanterns: 4, mirrors: 0, bridges: 0, fog: 0, tiers: ['hard', 'medium'], attempts: 48, maxWins: MAX_CASUAL_WINS };
  const held: Recipe = { ...quick, tierPatience: quick.attempts };
  const SEEDS = Array.from({ length: 60 }, (_, i) => 500 + i);

  it('without it the second tier is taken after two attempts, so a peak is medium more often than hard', () => {
    const tiers = SEEDS.map((seed) => generateLevel(quick, seed, 'quick').grade.tier);
    expect(tiers.every((tier) => tier === 'hard' || tier === 'medium')).toBe(true);
    expect(tiers.filter((tier) => tier === 'hard').length).toBeLessThan(SEEDS.length / 2);
  });

  it('with it set to the attempts, the first tier is what comes back whenever any attempt gives it', () => {
    let hard = 0;
    let wentPastAMedium = 0;
    for (const seed of SEEDS) {
      // The attempts up to and including the first hard board; all of them when there is none.
      const judged: Judged[] = [];
      let firstHard: Judged | null = null;
      for (let attempt = 0; attempt < held.attempts && firstHard === null; attempt++) {
        const next = judgedAttempt(held, seed, attempt, 'held');
        if (next === null) continue;
        judged.push(next);
        if (next.miss === 0 && next.rank === 0) firstHard = next;
      }
      const level = generateLevel(held, seed, 'held');
      if (firstHard) {
        expect(level, `seed ${seed}`).toEqual(firstHard.level);
        hard++;
        if (judged.some((j) => j.rank === 1)) wentPastAMedium++;
      } else {
        expect(level, `seed ${seed}`).toEqual(bestOf(judged).level);
        expect(level.grade.tier, `seed ${seed}`).toBe('medium');
      }
    }
    expect(hard).toBeGreaterThanOrEqual(SEEDS.length - 1);
    expect(wentPastAMedium).toBeGreaterThan(SEEDS.length / 3);
  });

  it('when the attempts run out before the first tier turns up, the second is kept, never a tier nobody asked for', () => {
    // Four attempts are rarely enough for a hard board here.
    const short: Recipe = { ...held, attempts: 4, tierPatience: 4 };
    let medium = 0;
    for (const seed of SEEDS) {
      const judged = judgedAttempts(short, seed, 'short');
      const level = generateLevel(short, seed, 'short');
      expect(level, `seed ${seed}`).toEqual((judged.find((j) => j.miss === 0 && j.rank === 0) ?? bestOf(judged)).level);
      if (judged.some((j) => j.miss === 0)) expect(['hard', 'medium'], `seed ${seed}`).toContain(level.grade.tier);
      if (level.grade.tier === 'medium') medium++;
    }
    expect(medium).toBeGreaterThan(SEEDS.length / 4);
  });

  it('cutting the walker short saves work: a third of the pieces of a peak, a tenth of an easy board in a large box', () => {
    const piecesOf = (recipe: Recipe): number => {
      let pieces = 0;
      for (const seed of SEEDS) {
        const steps = generateLevelSteps(recipe, seed, 'pieces');
        do pieces++;
        while (!steps.next().done);
      }
      return pieces;
    };
    // Measured for these sixty seeds: 8,770 pieces; 13,249 when every attempt runs all 200 playouts.
    // The saving is the walker stopping one win past the hard tier.
    expect(piecesOf(held)).toBeLessThan(10_000);
    // Measured: 10,684 pieces; 11,751 when the walker only stops for too many wins. Most rejects of
    // an easy recipe win too seldom, and that is certain only once 141 playouts are lost.
    const snug: Recipe = { w: 6, h: 6, coverage: 70, lanterns: 4, mirrors: 0, bridges: 0, fog: 0, tiers: ['easy', 'gentle'], attempts: 64, maxWins: MAX_CASUAL_WINS };
    expect(piecesOf(snug)).toBeLessThan(11_200);
  });

  it('cutting the walker short changes no board: every kind of recipe gives what grading every attempt in full gives', () => {
    const cases: [string, Recipe, number][] = [];
    for (const night of [1, 4, 7, 8, 15, 22, 33, 34, 35, 61, 97, 412]) cases.push([`daily-${night}`, dailyRecipe(night), dailySeed(night)]);
    for (let i = 0; i < 40; i++) {
      const key: WatchKey = { seedBase: 0xa11ce000 + i * 7919, index: 17 + ((i * 7) % 50), mechanics: mechanicsFromMask(i % 8), curve: i % 4 === 3 ? 'linear' : 'saw' };
      cases.push([`watch-${i}`, watchRecipe(key), watchSeed(key)]);
    }
    for (const seed of SEEDS.slice(0, 12)) cases.push([`held-${seed}`, held, seed]);
    for (const [label, recipe, seed] of cases) expect(generateLevel(recipe, seed, label), label).toEqual(aimedByTheBook(recipe, seed, label));
  });
});

describe('the cap on the walker (Recipe.maxWins)', () => {
  /**
   * A small, mostly forced island: 11 tiles in a 4x4 box, base rules. About half of its attempts
   * are corridors the walker lights 200 times out of 200. Only 'gentle' is wanted, so a board in
   * the wanted tier is accepted the moment it turns up and the outcome can be stated exactly.
   */
  const open: Recipe = { w: 4, h: 4, coverage: 70, lanterns: 2, mirrors: 0, bridges: 0, fog: 0, tiers: ['gentle'], attempts: 4 };
  const snug: Recipe = { ...open, maxWins: MAX_CASUAL_WINS };
  const SEEDS = Array.from({ length: 80 }, (_, i) => i + 1);

  it('is nine playouts in ten', () => {
    expect(MAX_CASUAL_WINS * 10).toBe(PLAYOUTS * 9);
  });

  it('without the cap the recipe hands out corridors: a third of its boards or more', () => {
    const corridors = SEEDS.filter((seed) => generateLevel(open, seed, 'open').grade.casualWins > MAX_CASUAL_WINS);
    expect(corridors.length).toBeGreaterThanOrEqual(SEEDS.length / 3);
    // Absent means no limit at all: a corridor in the most wanted tier is taken at once, as before.
    for (const seed of corridors) {
      const firstGentle = judgedAttempts(open, seed, 'open').find((j) => j.miss === 0)!;
      expect(generateLevel(open, seed, 'open'), `seed ${seed}`).toEqual(firstGentle.level);
      expect(firstGentle.level.grade.casualWins, `seed ${seed}`).toBeGreaterThan(MAX_CASUAL_WINS);
    }
  });

  it('with the cap a corridor is returned only when every attempt produced one', () => {
    let passedOver = 0;
    let preferredToWantedTier = 0;
    for (const seed of SEEDS) {
      const judged = judgedAttempts(snug, seed, 'snug');
      const level = generateLevel(snug, seed, 'snug');
      const playable = judged.filter((j) => j.corridor === 0);
      expect(level.grade.casualWins > MAX_CASUAL_WINS, `seed ${seed}`).toBe(playable.length === 0);
      // Exactly which board: the first one under the cap in the wanted tier, else the best of all attempts.
      const expected = playable.find((j) => j.miss === 0) ?? bestOf(judged);
      expect(level, `seed ${seed}`).toEqual(expected.level);

      if (playable.length > 0 && judged[0]!.corridor === 1) passedOver++;
      // A corridor is 'gentle', the wanted tier; a board under the cap in an unwanted tier still goes before it.
      if (playable.length > 0 && expected.miss > 0 && judged.some((j) => j.corridor === 1)) preferredToWantedTier++;
    }
    expect(passedOver).toBeGreaterThanOrEqual(20);
    expect(preferredToWantedTier).toBeGreaterThanOrEqual(10);
  });

  it('is inclusive: a board the walker wins exactly maxWins times is not a corridor, one win more and it is', () => {
    const first = generateLevel(open, 3, 'edge');
    const wins = first.grade.casualWins;
    expect(first).toEqual(judgedAttempts(open, 3, 'edge')[0]!.level);
    expect(generateLevel({ ...open, maxWins: wins }, 3, 'edge')).toEqual(first);
    const stricter = generateLevel({ ...open, maxWins: wins - 1 }, 3, 'edge');
    expect(stricter.grade.casualWins).toBeLessThan(wins);
  });

  it('as a last resort, when every attempt is a corridor, the earliest one is kept and is still a sound board', () => {
    const cornered = SEEDS.filter((seed) => judgedAttempts(snug, seed, 'snug').every((j) => j.corridor === 1));
    expect(cornered.length).toBeGreaterThanOrEqual(2);
    for (const seed of cornered) {
      const level = generateLevel(snug, seed, 'snug');
      expect(level, `seed ${seed}`).toEqual(judgedAttempts(snug, seed, 'snug')[0]!.level);
      expect(level.grade.casualWins, `seed ${seed}`).toBeGreaterThan(MAX_CASUAL_WINS);
      expect(isSolution(level, level.solution), `seed ${seed}`).toBe(true);
      expect(solve({ ...level, solution: [level.start] }, { maxSolutions: 1 }).first, `seed ${seed}`).not.toBeNull();
    }

    // A one-tile-wide strip is the purest corridor: no attempt can be anything else.
    const strip = generateLevel({ ...snug, w: 6, h: 1, coverage: 100, attempts: 5 }, 4, 'strip');
    expect(strip.land).toEqual([1, 1, 1, 1, 1, 1]);
    expect(strip.grade.casualWins).toBe(PLAYOUTS);
    expect(isSolution(strip, strip.solution)).toBe(true);
  });

  it('a strict recipe comes first: a corridor that meets it is kept over boards under the cap that do not', () => {
    // 11 tiles and one bridge that must matter. Most attempts are corridors or carry an idle bridge.
    const strict: Recipe = { ...snug, bridges: 1, tiers: ['gentle', 'easy'], attempts: 6, strict: true };
    let corridorKept = 0;
    let corridorRefused = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const judged = judgedAttempts(strict, seed, 'strict');
      const level = generateLevel(strict, seed, 'strict');
      const sound = judged.filter((j) => j.broken === 0 && j.corridor === 0);
      if (sound.length > 0) {
        // Something meets the recipe under the cap: whichever stage accepts it, the answer is one of those boards.
        expect(sound.map((j) => j.level), `seed ${seed}`).toContainEqual(level);
        if (judged.some((j) => j.broken === 0 && j.corridor === 1)) corridorRefused++;
        continue;
      }
      // Nothing can be accepted early, so all attempts run and the documented order decides.
      const expected = bestOf(judged);
      expect(level, `seed ${seed}`).toEqual(expected.level);
      if (expected.broken === 0 && expected.corridor === 1 && judged.some((j) => j.corridor === 0)) corridorKept++;
    }
    expect(corridorKept).toBeGreaterThanOrEqual(2);
    expect(corridorRefused).toBeGreaterThanOrEqual(2);
  });

  it('is deterministic with the cap: the same recipe and seed give the same board twice', () => {
    for (const seed of SEEDS.filter((s) => s % 8 === 0)) expect(generateLevel(snug, seed, 'snug')).toEqual(generateLevel(snug, seed, 'snug'));
  });
});

describe('recipes with a fixed silhouette', () => {
  it('keep the silhouette and decorate it', () => {
    const shape = ['.....', '..~..', '..~..', '.....', '~....'];
    const recipe: Recipe = { w: 5, h: 5, coverage: 100, lanterns: 3, mirrors: 0, bridges: 0, fog: 0, tiers: ['easy', 'medium'], attempts: 20, shape };
    const level = generateLevel(recipe, 11, 'pond');
    expect(packLevel(level).rows.map((row) => row.replace(/[^~]/g, '.'))).toEqual(shape);
    expect(level.lanterns).toHaveLength(3);
    expect(isSolution(level, level.solution)).toBe(true);
    const candidate = generateCandidate(recipe, 11, 0, 'pond');
    expect(candidate).not.toBeNull();
    expect(candidate!.land).toEqual(level.land);
  });
});

describe('whether a mechanic matters', () => {
  it('withoutMechanic takes off one mechanic and nothing else, without touching the board', () => {
    const { level } = made.find((board) => mechanicsOf(board.level).length === 3)!;
    const copy = structuredClone(level);
    const noFog = withoutMechanic(level, 'fog');
    expect(noFog.fog).toEqual([]);
    expect(noFog.mirrors).toEqual(level.mirrors);
    expect(noFog.bridges).toEqual(level.bridges);
    expect(withoutMechanic(level, 'mirror').mirrors).toEqual([]);
    expect(withoutMechanic(level, 'bridge').bridges).toEqual([]);
    expect(level).toEqual(copy);
  });

  it('agrees with the definition: strictly fewer solutions with the mechanic than without it', () => {
    let compared = 0;
    let mattering = 0;
    for (const { level, label } of made.filter(({ level }) => level.grade.cells <= 26 && mechanicsOf(level).length > 0)) {
      const withIt = solve(level, { maxSolutions: 100_000, nodeBudget: 2_000_000 });
      for (const mechanic of mechanicsOf(level)) {
        const withoutIt = solve(withoutMechanic(level, mechanic), { maxSolutions: 100_000, nodeBudget: 2_000_000 });
        if (withIt.capped || withIt.exhausted || withoutIt.capped || withoutIt.exhausted) continue;
        expect(withoutIt.solutions, label).toBeGreaterThanOrEqual(withIt.solutions);
        const matters = mechanicMatters(level, mechanic);
        // mechanicMatters looks at the first 500 solutions of the bare board: a "yes" is always right, a "no" is right whenever it saw them all.
        if (matters || (withoutIt.solutions <= 500 && withoutIt.nodes <= 40_000)) {
          expect(matters, `${label} ${mechanic}`).toBe(withoutIt.solutions > withIt.solutions);
          compared++;
          if (matters) mattering++;
        }
      }
    }
    expect(compared).toBeGreaterThan(100);
    expect(mattering).toBeGreaterThan(compared / 2);
  });
});
