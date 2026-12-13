import { Board, Line } from '../../../src/core/rules';
import type { Level } from '../../../src/core/types';

/**
 * Every way a small board can be walked, counted exactly, for the tests of the first-night boards.
 *
 * Review finding playtest-1 (results/review-playtest.md): on the second first-night board the line
 * a newcomer's eye draws (to the lantern beside the keeper, on to the other lantern) could not be
 * finished, and a walker who takes any legal step with the same chance finished 31 times in 100.
 * These are the measurements the board was replaced by, kept as functions so that the tests hold
 * the stored boards to them. Legality comes from the rules alone (Line.legalMoves, push, pop).
 */

export interface Walks {
  /** Complete lines. */
  solutions: number;
  /** Walks that end with no move left: lit, or stuck. */
  ends: number;
  /** Chance that a walker who takes every legal step with the same probability covers the island. */
  randomSuccess: number;
  /** The tiles the keeper can step to, and those of them that begin a solution. */
  firstSteps: number[];
  finishableFirstSteps: number[];
  /** True when the tiles (keeper first) are the beginning of at least one solution. */
  canBeFinished(path: readonly number[]): boolean;
}

/** Walks the whole tree of lines from the keeper. For boards of first-night size only: the tree of a 4x4 box has a few hundred leaves. */
export function walksOf(level: Level): Walks {
  const line = new Line(new Board(level));
  const finishable = new Set<string>();
  let solutions = 0;
  let ends = 0;
  const visit = (): { chance: number; finishes: boolean } => {
    if (line.isComplete()) {
      solutions++;
      ends++;
      finishable.add(line.path.join(','));
      return { chance: 1, finishes: true };
    }
    const moves = line.legalMoves();
    if (moves.length === 0) {
      ends++;
      return { chance: 0, finishes: false };
    }
    let sum = 0;
    let finishes = false;
    for (const to of moves) {
      line.push(to);
      const below = visit();
      line.pop();
      sum += below.chance;
      finishes = finishes || below.finishes;
    }
    if (finishes) finishable.add(line.path.join(','));
    return { chance: sum / moves.length, finishes };
  };
  const whole = visit();
  const firstSteps = line.legalMoves();
  return {
    solutions,
    ends,
    randomSuccess: whole.chance,
    firstSteps,
    finishableFirstSteps: firstSteps.filter((to) => finishable.has(`${level.start},${to}`)),
    canBeFinished: (path) => finishable.has(path.join(',')),
  };
}

/** Every shortest way from `from` to `to` over land outside `used`, as the tiles after `from`. Empty when `to` cannot be reached. */
export function shortestWays(level: Level, from: number, to: number, used: ReadonlySet<number>): number[][] {
  const board = new Board(level);
  const sides = (cell: number): number[] => [0, 1, 2, 3].map((dir) => board.neighbours[cell * 4 + dir]!).filter((n) => n >= 0 && !used.has(n));
  const steps = new Map<number, number>([[to, 0]]);
  const queue = [to];
  for (let at = 0; at < queue.length; at++) {
    const cell = queue[at]!;
    // `from` is on the line already; it is where the way starts, not a tile to avoid.
    for (const n of [...sides(cell), ...(board.dirBetween(cell, from) !== -1 ? [from] : [])]) {
      if (steps.has(n)) continue;
      steps.set(n, steps.get(cell)! + 1);
      queue.push(n);
    }
  }
  const ways: number[][] = [];
  const walk = (cell: number, way: number[]): void => {
    if (cell === to) {
      ways.push(way.slice());
      return;
    }
    for (const n of sides(cell)) {
      if (steps.get(n) !== steps.get(cell)! - 1) continue;
      way.push(n);
      walk(n, way);
      way.pop();
    }
  };
  if (steps.has(from)) walk(from, []);
  return ways;
}

export interface EyeLines {
  /** Each line once, keeper first. */
  lines: number[][];
  /** Steps from the keeper to each lantern over land, in the order of level.lanterns. */
  distance: number[];
}

/**
 * The lines a newcomer's eye draws on a board with two lanterns: from the keeper by a shortest
 * way to a lantern, and from there by a shortest way, over tiles the line has not used, to the
 * other; in both orders of the lanterns and over every such way. A first leg that already passes
 * the other lantern is a line of the eye as it stands, and so is one after which the other lantern
 * cannot be reached (which is then a line that cannot be finished).
 */
export function eyeLines(level: Level): EyeLines {
  const [a, b] = level.lanterns as [number, number];
  const lines = new Map<string, number[]>();
  const distance: number[] = [];
  for (const [first, second] of [
    [a, b],
    [b, a],
  ]) {
    const legs = shortestWays(level, level.start, first!, new Set());
    distance.push(legs[0]?.length ?? -1);
    for (const leg of legs) {
      const line = [level.start, ...leg];
      const onward = leg.includes(second!) ? [] : shortestWays(level, first!, second!, new Set(line));
      for (const whole of onward.length > 0 ? onward.map((rest) => [...line, ...rest]) : [line]) lines.set(whole.join(','), whole);
    }
  }
  return { lines: Array.from(lines.values()), distance };
}
