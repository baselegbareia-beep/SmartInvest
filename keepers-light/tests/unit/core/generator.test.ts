import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mechanic } from '../../../src/config/game';
import type { WatchKey } from '../../../src/contracts/levels';
import { packLevel } from '../../../src/core/codec';
import { gradeLevel, tierOf } from '../../../src/core/difficulty';
import { generateCandidate, generateLevel, mechanicMatters, withoutMechanic } from '../../../src/core/generator';
import { dailyRecipe, dailySeed, landTarget, mechanicsFromMask, watchRecipe, watchSeed, type Recipe } from '../../../src/core/recipes';
import { axisOf, isSolution, mechanicsOf, mirrorFor } from '../../../src/core/rules';
import { solve } from '../../../src/core/solver';
import type { Dir, Level } from '../../../src/core/types';
import { generateWatchLevel } from '../../../src/core/watchBoard';
import { fingerprint } from './helpers';

interface Made {
  label: string;
  recipe: Recipe;
  level: Level;
  ms: number;
}

function timed(label: string, recipe: Recipe, seed: number): Made {
  const t0 = performance.now();
  const level = generateLevel(recipe, seed, label);
  return { label, recipe, level, ms: performance.now() - t0 };
}

/** Night Watch indexes that cover both 5x5 laps, a 5x6 lap and a 6x6 lap, every position of the saw. */
const WATCH_INDEXES = [17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 42, 43, 44, 45, 46];

const made: Made[] = [];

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
});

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

  it('stay inside the time budget: 6x6 recipes under 60 ms at the median and 400 ms at the 95th percentile', () => {
    const times = made
      .filter(({ recipe }) => recipe.w === 6 && recipe.h === 6)
      .map(({ ms }) => ms)
      .sort((a, b) => a - b);
    const all = made.map(({ ms }) => ms).sort((a, b) => a - b);
    const at = (list: number[], q: number): number => list[Math.min(list.length - 1, Math.floor(list.length * q))]!;
    console.info(
      `generateLevel, 6x6 recipes (${times.length}): median ${at(times, 0.5).toFixed(1)} ms, p95 ${at(times, 0.95).toFixed(1)} ms, slowest ${times[times.length - 1]!.toFixed(1)} ms; ` +
        `all ${all.length} boards: median ${at(all, 0.5).toFixed(1)} ms, p95 ${at(all, 0.95).toFixed(1)} ms, slowest ${all[all.length - 1]!.toFixed(1)} ms`,
    );
    expect(times.length).toBeGreaterThanOrEqual(80);
    expect(at(times, 0.5)).toBeLessThan(60);
    expect(at(times, 0.95)).toBeLessThan(400);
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
  5: 2184983474,
  8: 3221548627,
  15: 4073673257,
  22: 2477310191,
  35: 4080309346,
  77: 1620807303,
  140: 108154808,
  399: 3769046877,
  400: 2410206980,
  401: 1342535762,
  1000: 998709231,
  36525: 2190312910,
};

const PINNED_WATCH: [WatchKey, number][] = [
  [{ seedBase: 1, index: 17, mechanics: [], curve: 'saw' }, 161784152],
  [{ seedBase: 0xcafef00d, index: 41, mechanics: ['mirror', 'bridge'], curve: 'saw' }, 233875088],
  [{ seedBase: 0xcafef00d, index: 45, mechanics: ['mirror', 'fog', 'bridge'], curve: 'saw' }, 64011813],
  [{ seedBase: 20261207, index: 30, mechanics: ['fog'], curve: 'linear' }, 3652392645],
  [{ seedBase: 0xffffffff, index: 1000, mechanics: ['mirror', 'fog', 'bridge'], curve: 'linear' }, 2023046933],
  [{ seedBase: 7, index: 123456, mechanics: ['bridge'], curve: 'saw' }, 416052067],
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
