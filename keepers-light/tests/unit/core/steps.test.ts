import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WatchKey } from '../../../src/contracts/levels';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import type { DailiesFile } from '../../../src/core/dailiesFile';
import { carefulWins, carefulWinsSteps, casualWins, casualWinsSteps, gradeFromWins, gradeFromWinsSteps, gradeLevel, LOOKAHEAD_PLAYOUTS, PLAYOUTS, thumbWins, thumbWinsSteps } from '../../../src/core/difficulty';
import { generateLevel, generateLevelSteps } from '../../../src/core/generator';
import { dailyRecipe, dailySeed, mechanicsFromMask, type Recipe } from '../../../src/core/recipes';
import { solve, solveSteps, type SolveOptions, type SolveResult } from '../../../src/core/solver';
import { finish, type Steps } from '../../../src/core/steps';
import type { Level } from '../../../src/core/types';
import { generateWatchLevel, watchLevelSteps } from '../../../src/core/watchBoard';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';
import { drawn } from './helpers';

/**
 * The generator, the grading and the solver work a piece at a time (src/core/steps.ts) so that
 * the main thread can make a board without holding a frame up. These tests hold them to the one
 * promise that makes that safe: where the work pauses changes nothing about the result.
 */

const pack: Level[] = (packFile as { boards: PackedLevel[] }).boards.map(unpackLevel);
const dailies: Level[] = (dailiesFile as DailiesFile).nights.slice(0, 60).map(unpackLevel);

const OPEN = drawn(['K....', '.....', '.....', '.....', '.....']);
const BOARDS: Level[] = [
  ...pack,
  ...dailies.filter((_, i) => i % 2 === 0),
  OPEN,
  // No line at all: a cross, and a full 7x7 board that the chequerboard colours rule out before any search.
  drawn(['~.~', 'K..', '~.~']),
  drawn(['.K.....', '.......', '.......', '.......', '.......', '.......', '.......']),
  drawn(['K']),
];

/** Runs the pieces one `next()` at a time and counts them. */
function inPieces<T>(steps: Steps<T>): { value: T; pieces: number } {
  let pieces = 1;
  for (;;) {
    const step = steps.next();
    if (step.done) return { value: step.value, pieces };
    pieces++;
  }
}

/** Runs several pieces of work in turn, one piece each, until all are done. */
function inTurn<T>(works: Steps<T>[]): T[] {
  const results = new Array<T | undefined>(works.length).fill(undefined);
  const done = new Array<boolean>(works.length).fill(false);
  let open = works.length;
  while (open > 0) {
    works.forEach((work, i) => {
      if (done[i]) return;
      const step = work.next();
      if (step.done) {
        results[i] = step.value;
        done[i] = true;
        open--;
      }
    });
  }
  return results as T[];
}

const watchKey = (i: number): WatchKey => ({ seedBase: 0x7e57ab1e + i * 7919, index: 20 + ((i * 5) % 40), mechanics: mechanicsFromMask(i % 8), curve: i % 3 === 0 ? 'linear' : 'saw' });

describe('finish', () => {
  it('runs every piece and returns the result', () => {
    const log: number[] = [];
    function* work(): Steps<string> {
      for (let piece = 0; piece < 4; piece++) {
        log.push(piece);
        yield;
      }
      return 'done';
    }
    expect(finish(work())).toBe('done');
    expect(log).toEqual([0, 1, 2, 3]);
    expect(
      finish(
        (function* (): Steps<number> {
          return 7;
        })(),
      ),
    ).toBe(7);
  });

  it('lets an error of the work through', () => {
    function* work(): Steps<number> {
      yield;
      throw new Error('broken');
    }
    expect(() => finish(work())).toThrow('broken');
  });
});

describe('the solver in pieces', () => {
  const OPTIONS: SolveOptions[] = [{}, { maxSolutions: 3 }, { maxSolutions: 500, nodeBudget: 40_000 }, { maxSolutions: 1_000_000, nodeBudget: 300 }];

  it('gives exactly the result of solve(), positions visited included, and pauses after every `nodesPerPiece` positions', () => {
    let paused = 0;
    for (const level of BOARDS) {
      for (const options of OPTIONS) {
        const whole = solve(level, options);
        for (const nodesPerPiece of [1, 3, 64]) {
          const { value, pieces } = inPieces(solveSteps(level, options, nodesPerPiece));
          expect(value, `${level.id} ${JSON.stringify(options)} ${nodesPerPiece}`).toEqual(whole);
          expect(pieces, `${level.id} ${JSON.stringify(options)} ${nodesPerPiece}`).toBe(Math.max(1, Math.ceil(whole.nodes / nodesPerPiece)));
          if (pieces > 1) paused++;
        }
      }
    }
    expect(paused).toBeGreaterThan(300);
  });

  it('pauses every 512 positions unless told otherwise, and never less than one position a piece', () => {
    const options = { maxSolutions: 1_000_000, nodeBudget: 1_000_000 };
    const whole = solve(OPEN, options);
    expect(whole.nodes).toBeGreaterThan(5000);
    expect(inPieces(solveSteps(OPEN, options))).toEqual({ value: whole, pieces: Math.ceil(whole.nodes / 512) });
    const small = solve(pack[2]!, { maxSolutions: 50 });
    expect(inPieces(solveSteps(pack[2]!, { maxSolutions: 50 }, 0))).toEqual({ value: small, pieces: small.nodes });
    expect(inPieces(solveSteps(pack[2]!, { maxSolutions: 50 }, -5))).toEqual({ value: small, pieces: small.nodes });
  });

  it('hands the same solutions to onSolution in the same order, and stops where it says', () => {
    for (const level of [pack[3]!, pack[9]!, dailies[4]!, dailies[20]!]) {
      const whole: string[] = [];
      solve(level, { maxSolutions: 200, onSolution: (path) => void whole.push(path.join(',')) });
      const pieces: string[] = [];
      finish(solveSteps(level, { maxSolutions: 200, onSolution: (path) => void pieces.push(path.join(',')) }, 2));
      expect(pieces).toEqual(whole);
      expect(whole.length).toBeGreaterThan(0);

      const stopAt = Math.min(2, whole.length);
      let calls = 0;
      const stopped = finish(solveSteps(level, { maxSolutions: 200, onSolution: () => ++calls === stopAt }, 2));
      let again = 0;
      expect(stopped).toEqual(solve(level, { maxSolutions: 200, onSolution: () => ++again === stopAt }));
      expect(stopped.solutions).toBe(stopAt);
    }
  });

  it('keeps its state to itself: searches run in turn, a piece each, give the results they give alone', () => {
    const options = { maxSolutions: 500, nodeBudget: 40_000 };
    const levels = [dailies[6]!, dailies[6]!, pack[12]!, dailies[13]!, OPEN];
    const alone: SolveResult[] = levels.map((level) => solve(level, options));
    expect(inTurn(levels.map((level, i) => solveSteps(level, options, 1 + i)))).toEqual(alone);
  });
});

describe('the players and the grade in pieces', () => {
  it('the walker wins the same number of playouts, and pauses after every eight of them', () => {
    for (const level of [...pack, ...dailies.slice(0, 12)]) {
      expect(inPieces(casualWinsSteps(level)), level.id).toEqual({ value: casualWins(level), pieces: PLAYOUTS / 8 });
    }
    const level = dailies[9]!;
    expect(inPieces(casualWinsSteps(level, 8))).toEqual({ value: casualWins(level, 8), pieces: 1 });
    expect(inPieces(casualWinsSteps(level, 9))).toEqual({ value: casualWins(level, 9), pieces: 2 });
    expect(inPieces(casualWinsSteps(level, 0))).toEqual({ value: 0, pieces: 1 });
  });

  it('the two-ahead and the corners-first players win the same number of playouts, and pause after every two of them', () => {
    for (const level of [...pack, ...dailies.slice(0, 12)]) {
      expect(inPieces(carefulWinsSteps(level)), level.id).toEqual({ value: carefulWins(level), pieces: LOOKAHEAD_PLAYOUTS / 2 });
      expect(inPieces(thumbWinsSteps(level)), level.id).toEqual({ value: thumbWins(level), pieces: LOOKAHEAD_PLAYOUTS / 2 });
    }
    const level = dailies[9]!;
    expect(inPieces(carefulWinsSteps(level, 2))).toEqual({ value: carefulWins(level, 2), pieces: 1 });
    expect(inPieces(thumbWinsSteps(level, 3))).toEqual({ value: thumbWins(level, 3), pieces: 2 });
    expect(inPieces(carefulWinsSteps(level, 0))).toEqual({ value: 0, pieces: 1 });
  });

  it('the grade is the same grade', () => {
    for (const level of [...pack, ...dailies.slice(0, 30)]) {
      const wins = { casual: casualWins(level), careful: carefulWins(level), thumb: thumbWins(level) };
      const { value } = inPieces(gradeFromWinsSteps(level, wins));
      expect(value, level.id).toEqual(gradeFromWins(level, wins));
      expect(value, level.id).toEqual(gradeLevel(level));
      expect(value, level.id).toEqual(level.grade);
    }
    // A board whose solutions take many positions to count: the grade pauses on the way.
    const wins = { casual: 50, careful: 40, thumb: 30 };
    const open = inPieces(gradeFromWinsSteps(OPEN, wins));
    expect(open.pieces).toBeGreaterThan(10);
    expect(open.value).toEqual(gradeFromWins(OPEN, wins));
  });
});

describe('generation in pieces', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const NIGHTS = [1, 2, 5, 8, 15, 22, 35, 77, 140, 386, 399, 400, 401, 1000];

  it('makes the board generateLevel makes, for daily nights', () => {
    const counts: number[] = [];
    for (const night of NIGHTS) {
      const whole = generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`);
      const { value, pieces } = inPieces(generateLevelSteps(dailyRecipe(night), dailySeed(night), `daily-${night}`));
      expect(value, `night ${night}`).toEqual(whole);
      expect(pieces, `night ${night}`).toBeGreaterThan(20);
      counts.push(pieces);
    }
    console.info(`generation in pieces: ${Math.min(...counts)} to ${Math.max(...counts)} pieces a daily board`);
  });

  it('makes the board generateWatchLevel makes, for Night Watch keys however they are written', () => {
    for (let i = 0; i < 40; i++) {
      const key = watchKey(i);
      expect(inPieces(watchLevelSteps(key)).value, JSON.stringify(key)).toEqual(generateWatchLevel(key));
    }
    const untidy: WatchKey = { seedBase: -5, index: 23.7, mechanics: ['bridge', 'mirror', 'bridge'], curve: 'saw' };
    const tidy: WatchKey = { seedBase: 0xfffffffb, index: 23, mechanics: ['mirror', 'bridge'], curve: 'saw' };
    expect(finish(watchLevelSteps(untidy))).toEqual(generateWatchLevel(tidy));
  });

  it('makes the same fallback board when a recipe cannot be met', () => {
    const base: Recipe = { w: 5, h: 5, coverage: 80, lanterns: 4, mirrors: 0, bridges: 0, fog: 0, tiers: ['easy'], attempts: 30 };
    const recipes: Recipe[] = [
      { ...base, mirrors: 2, fog: 3, bridges: 1, attempts: 0 },
      { ...base, w: 3, h: 3, shape: ['~.~', '...', '~.~'], lanterns: 1 },
      { ...base, w: 5, h: 1, coverage: 100, lanterns: 2, mirrors: 2, attempts: 6 },
      { ...base, w: 3, h: 3, coverage: 100, lanterns: 2, tiers: ['expert'], attempts: 12 },
    ];
    recipes.forEach((recipe, i) => {
      expect(inPieces(generateLevelSteps(recipe, 40 + i, 'odd')).value, `recipe ${i}`).toEqual(generateLevel(recipe, 40 + i, 'odd'));
    });
    expect(() => finish(generateLevelSteps({ ...base, w: 4, h: 4, shape: ['....', '....'] }, 1, 'bad'))).toThrow(/shape/);
  });

  it('keeps the state of a board to itself: three boards built in turn, a piece each, are the boards built alone', () => {
    for (let round = 0; round < 8; round++) {
      const keys = [watchKey(round * 3), watchKey(round * 3 + 1), watchKey(round * 3 + 2)];
      expect(inTurn(keys.map((key) => watchLevelSteps(key)))).toEqual(keys.map((key) => generateWatchLevel(key)));
    }
    const nights = [8, 15, 8, 400];
    expect(inTurn(nights.map((night) => generateLevelSteps(dailyRecipe(night), dailySeed(night), `daily-${night}`)))).toEqual(
      nights.map((night) => generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`)),
    );
  });

  it('a build given up part of the way leaves nothing behind', () => {
    const key = watchKey(11);
    const whole = generateWatchLevel(key);
    const total = inPieces(watchLevelSteps(key)).pieces;
    for (const stopAfter of [1, 2, Math.floor(total / 2), total - 1]) {
      const abandoned = watchLevelSteps(key);
      for (let piece = 0; piece < stopAfter; piece++) expect(abandoned.next().done).toBe(false);
      expect(generateWatchLevel(key)).toEqual(whole);
      // And the build that was set aside can still be finished, to the same board.
      expect(finish(abandoned)).toEqual(whole);
    }
  });

  it('never asks a clock or Math.random, between pieces or inside them', () => {
    const whole = generateLevel(dailyRecipe(63), dailySeed(63), 'daily-63');
    for (const [object, method] of [
      [Math, 'random'],
      [Date, 'now'],
      [performance, 'now'],
    ] as const) {
      vi.spyOn(object as { now: () => number }, method as 'now').mockImplementation(() => {
        throw new Error(`${method} was called`);
      });
    }
    expect(inPieces(generateLevelSteps(dailyRecipe(63), dailySeed(63), 'daily-63')).value).toEqual(whole);
    expect(finish(watchLevelSteps(watchKey(4)))).toEqual(generateWatchLevel(watchKey(4)));
  });
});
