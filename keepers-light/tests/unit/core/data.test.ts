import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAME, type Mechanic } from '../../../src/config/game';
import { packLevel, unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { casualWins, gradeLevel, TIERS } from '../../../src/core/difficulty';
import { generateLevel, withoutMechanic } from '../../../src/core/generator';
import { dailyMechanics, dailyRecipe, dailySeed, MAX_CASUAL_WINS, weekdayOf } from '../../../src/core/recipes';
import { Board, isSolution, Line, mechanicsOf } from '../../../src/core/rules';
import { solve } from '../../../src/core/solver';
import type { Level } from '../../../src/core/types';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';

const NIGHTS = (dailiesFile as { nights: PackedLevel[] }).nights;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

const dailies: Level[] = NIGHTS.map(unpackLevel);
const pack: Level[] = PACK.map(unpackLevel);

/** A board is sound when its stored line is a solution and the solver, not shown that line, finds one too. */
function soundness(level: Level): string | null {
  if (!isSolution(level, level.solution)) return `${level.id}: the stored solution is not a solution`;
  const proof = solve({ ...level, solution: [level.start] }, { maxSolutions: 1 });
  if (proof.first === null || !isSolution(level, proof.first)) return `${level.id}: the solver finds no line`;
  return null;
}

function tiles(level: Level): number {
  return level.land.reduce((sum, tile) => sum + tile, 0);
}

describe('src/data/dailies.json', () => {
  it('belongs to this generator version and this launch date', () => {
    expect(dailiesFile.generatorVersion).toBe(GAME.generatorVersion);
    expect(dailiesFile.epochUtcMs).toBe(GAME.launchEpochUtcMs);
    expect(NIGHTS).toHaveLength(GAME.pregeneratedNights);
  });

  it('is written one board per line, in the canonical packed form', () => {
    const text = readFileSync(new URL('../../../src/data/dailies.json', import.meta.url), 'utf8');
    const lines = text.split('\n');
    expect(lines.slice(0, 4)).toEqual(['{', `"generatorVersion": ${GAME.generatorVersion},`, `"epochUtcMs": ${GAME.launchEpochUtcMs},`, '"nights": [']);
    expect(lines.slice(-3)).toEqual([']', '}', '']);
    const boards = lines.slice(4, -3);
    expect(boards).toHaveLength(NIGHTS.length);
    boards.forEach((line, i) => {
      expect(line).toBe(JSON.stringify(packLevel(dailies[i]!)) + (i < boards.length - 1 ? ',' : ''));
    });
  });

  it('every night unpacks to a sound board named after its night', () => {
    dailies.forEach((level, i) => expect(level.id).toBe(`daily-${i + 1}`));
    expect(dailies.map(soundness).filter((fault) => fault !== null)).toEqual([]);
  });

  it('every night has the box, the size and the mechanics of the calendar', () => {
    dailies.forEach((level, i) => {
      const night = i + 1;
      const recipe = dailyRecipe(night);
      expect([level.w, level.h], level.id).toEqual([recipe.w, recipe.h]);
      expect(tiles(level), level.id).toBeLessThanOrEqual(42);
      expect(mechanicsOf(level), level.id).toEqual(dailyMechanics(night));
      expect(level.lanterns.length, level.id).toBeGreaterThanOrEqual(2);
      expect(level.lanterns.length, level.id).toBeLessThanOrEqual(7);
      expect(level.seed, level.id).toBe(dailySeed(night));
    });
  });

  it('no mirror before night 8, no fog before night 15, no bridge before night 22', () => {
    for (const mechanic of ['mirror', 'fog', 'bridge'] as Mechanic[]) {
      const first = dailies.findIndex((level) => mechanicsOf(level).includes(mechanic)) + 1;
      expect(first).toBe(GAME.mechanicDebutNight[mechanic]);
    }
  });

  it('the debut boards are small, gentle or easy, and built around a newcomer that matters', () => {
    const debuts: [number, Mechanic, (level: Level) => number, number][] = [
      [8, 'mirror', (level) => level.mirrors.length, 2],
      [15, 'fog', (level) => level.fog.length, 3],
      [22, 'bridge', (level) => level.bridges.length, 1],
    ];
    for (const [night, mechanic, count, minimum] of debuts) {
      const level = dailies[night - 1]!;
      expect([level.w, level.h]).toEqual([4, 5]);
      expect(['gentle', 'easy']).toContain(level.grade.tier);
      expect(mechanicsOf(level)).toEqual([mechanic]);
      expect(count(level)).toBeGreaterThanOrEqual(minimum);
      // "Matters" by the definition: strictly fewer solutions with the mechanic than with it taken off.
      const withIt = solve(level, { maxSolutions: 1_000_000, nodeBudget: 5_000_000 });
      const withoutIt = solve(withoutMechanic(level, mechanic), { maxSolutions: 1_000_000, nodeBudget: 5_000_000 });
      expect(withIt.capped || withIt.exhausted || withoutIt.capped || withoutIt.exhausted).toBe(false);
      expect(withIt.solutions).toBeGreaterThanOrEqual(1);
      expect(withIt.solutions).toBeLessThan(withoutIt.solutions);
    }
  });

  it('the week climbs: average difficulty never falls from Monday to Sunday, and nearly every board is in a wanted tier', () => {
    const sums = new Array<number>(7).fill(0);
    const sizes = new Array<number>(7).fill(0);
    const counts = new Array<number>(7).fill(0);
    let wanted = 0;
    dailies.forEach((level, i) => {
      const dow = weekdayOf(i + 1);
      sums[dow] = sums[dow]! + level.grade.difficulty;
      sizes[dow] = sizes[dow]! + tiles(level);
      counts[dow] = counts[dow]! + 1;
      if (dailyRecipe(i + 1).tiers.includes(level.grade.tier)) wanted++;
    });
    const average = sums.map((sum, dow) => sum / counts[dow]!);
    const size = sizes.map((sum, dow) => sum / counts[dow]!);
    console.info(`dailies: average difficulty Mon..Sun ${average.map((a) => a.toFixed(1)).join(' ')}; average tiles ${size.map((a) => a.toFixed(1)).join(' ')}; in a wanted tier ${wanted} of ${dailies.length}`);
    for (let dow = 1; dow < 7; dow++) {
      expect(average[dow]!, `weekday ${dow}`).toBeGreaterThan(average[dow - 1]!);
      expect(size[dow]!, `weekday ${dow}`).toBeGreaterThanOrEqual(size[dow - 1]!);
    }
    expect(wanted / dailies.length).toBeGreaterThanOrEqual(0.9);
  });

  it('no night is a corridor: the casual walker, run again on every board, lights none more than nine times in ten', () => {
    const corridors: string[] = [];
    for (const level of dailies) {
      const wins = casualWins(level);
      expect(wins, level.id).toBe(level.grade.casualWins);
      if (wins > MAX_CASUAL_WINS) corridors.push(`${level.id}: ${wins}`);
    }
    expect(corridors).toEqual([]);
  });

  it('the stored grade of a sample of 40 nights is what grading gives now', () => {
    for (let night = 5; night <= 400; night += 10) {
      const level = dailies[night - 1]!;
      expect(gradeLevel(level), level.id).toEqual(level.grade);
    }
  });

  it('the first 60 nights, and a spread of later ones, equal fresh generation: the runtime generator continues the file', () => {
    const nights = Array.from({ length: 60 }, (_, i) => i + 1);
    for (let night = 67; night <= 400; night += 9) nights.push(night);
    for (const night of nights) {
      const fresh = generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`);
      expect(fresh, `night ${night}`).toEqual(dailies[night - 1]);
      expect(packLevel(fresh), `night ${night}`).toEqual(NIGHTS[night - 1]);
    }
  });
});

/** The land of a board as text, the smallest of its eight rotations and reflections: equal for boards of the same silhouette. */
function silhouette(level: Level): string {
  const { w, h, land } = level;
  const variants: string[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const swap = turn >= 4;
    const flipX = (turn & 1) === 1;
    const flipY = (turn & 2) === 2;
    const rows: string[] = [];
    for (let y = 0; y < (swap ? w : h); y++) {
      let row = '';
      for (let x = 0; x < (swap ? h : w); x++) {
        const sx = swap ? y : x;
        const sy = swap ? x : y;
        const cx = flipX ? w - 1 - sx : sx;
        const cy = flipY ? h - 1 - sy : sy;
        row += land[cy * w + cx] === 1 ? '.' : '~';
      }
      rows.push(row);
    }
    variants.push(rows.join('/'));
  }
  return variants.sort()[0]!;
}

describe('src/data/first-nights.json', () => {
  it('holds exactly 20 sound boards under the base rules, in the canonical packed form', () => {
    expect(pack).toHaveLength(20);
    expect(pack.map((level) => level.id)).toEqual(['ftue-1', 'ftue-2', 'ftue-3', ...Array.from({ length: 17 }, (_, i) => `pack-${i + 4}`)]);
    expect(pack.map(soundness).filter((fault) => fault !== null)).toEqual([]);
    for (const level of pack) expect(mechanicsOf(level), level.id).toEqual([]);
    pack.forEach((level, i) => expect(packLevel(level)).toEqual(PACK[i]));
  });

  it('every stored grade is what grading gives now', () => {
    for (const level of pack) expect(gradeLevel(level), level.id).toEqual(level.grade);
  });

  it('board 1 cannot be lost: the whole 3x3 box, the keeper in the centre, one lantern on a corner reached last', () => {
    const level = pack[0]!;
    expect([level.w, level.h, tiles(level)]).toEqual([3, 3, 9]);
    expect(level.start).toBe(4);
    expect(level.lanterns).toHaveLength(1);
    expect([0, 2, 6, 8]).toContain(level.lanterns[0]);
    expect(level.solution[level.solution.length - 1]).toBe(level.lanterns[0]);
    expect(level.grade.casualWins).toBe(200);

    // Every walk from the centre, whatever the player does, ends with the whole island covered.
    const line = new Line(new Board(level));
    let walks = 0;
    const explore = (): void => {
      if (line.isComplete()) {
        walks++;
        return;
      }
      const moves = line.legalMoves();
      expect(moves.length).toBeGreaterThan(0);
      for (const to of moves) {
        line.push(to);
        explore();
        line.pop();
      }
    };
    explore();
    expect(walks).toBe(8);
  });

  it('board 2 is a forgiving 4x4 island with two lanterns', () => {
    const level = pack[1]!;
    expect([level.w, level.h]).toEqual([4, 4]);
    expect(tiles(level)).toBeGreaterThanOrEqual(12);
    expect(tiles(level)).toBeLessThanOrEqual(16);
    expect(level.lanterns).toHaveLength(2);
    expect(level.grade.casualWins).toBeGreaterThanOrEqual(150);
  });

  it('board 3 has a tempting dead end: a mistake is likely, and the board is still small', () => {
    const level = pack[2]!;
    expect(level.w).toBe(4);
    expect([4, 5]).toContain(level.h);
    expect([2, 3]).toContain(level.lanterns.length);
    expect(level.grade.casualWins).toBeGreaterThanOrEqual(50);
    expect(level.grade.casualWins).toBeLessThanOrEqual(110);
    // The dead end: a lantern on a spit two steps from the keeper. Lighting it first ends the line there;
    // the spit is where the line has to finish.
    const board = new Board(level);
    const landSides = (cell: number): number[] => [0, 1, 2, 3].map((dir) => board.neighbours[cell * 4 + dir]!).filter((n) => n >= 0);
    const spit = level.lanterns.find((cell) => landSides(cell).length === 1);
    expect(spit).toBeDefined();
    const door = landSides(spit!)[0]!;
    const line = new Line(board);
    expect(line.legalMoves()).toContain(door);
    line.push(door);
    line.push(spit!);
    expect(line.isStuck()).toBe(true);
    expect(level.solution[level.solution.length - 1]).toBe(spit);
  });

  it('boards 4 to 20 grow from 4x4 to 5x5 in the saw pattern, with 2 to 4 lanterns each', () => {
    const openers = pack.slice(3);
    for (const level of openers) {
      expect(level.lanterns.length, level.id).toBeGreaterThanOrEqual(2);
      expect(level.lanterns.length, level.id).toBeLessThanOrEqual(4);
    }
    expect([openers[0]!.w, openers[0]!.h]).toEqual([4, 4]);
    for (const level of openers.slice(0, 7)) expect(level.w * level.h, level.id).toBeLessThanOrEqual(20);
    for (const level of openers.slice(7)) expect(level.w * level.h, level.id).toBeGreaterThanOrEqual(20);
    expect(openers.filter((level) => level.w === 5 && level.h === 5).length).toBeGreaterThanOrEqual(8);

    // Two gentle boards to settle in, then three rounds of easy, easy, a little harder, hard, breather.
    const tiers = openers.map((level) => level.grade.tier);
    expect(tiers.slice(0, 2)).toEqual(['gentle', 'gentle']);
    for (let round = 0; round < 3; round++) {
      const [easyA, easyB, harder, hard, breather] = openers.slice(2 + round * 5, 7 + round * 5).map((level) => level.grade);
      expect([easyA!.tier, easyB!.tier], `round ${round}`).toEqual(['easy', 'easy']);
      expect(harder!.tier, `round ${round}`).toBe('medium');
      expect(['medium', 'hard'], `round ${round}`).toContain(hard!.tier);
      expect(hard!.difficulty, `round ${round}`).toBeGreaterThan(harder!.difficulty);
      expect(breather!.tier, `round ${round}`).toBe('gentle');
    }
    // The pack ends on a breather, so the first generated board (an easy one) follows naturally.
    expect(TIERS.indexOf(tiers[tiers.length - 1]!)).toBe(0);
  });

  it('boards 4 to 20 are all different silhouettes, none a plain rectangle', () => {
    const openers = pack.slice(3);
    expect(new Set(openers.map(silhouette)).size).toBe(openers.length);
    for (const level of openers) expect(tiles(level), level.id).toBeLessThan(level.w * level.h);
  });
});
