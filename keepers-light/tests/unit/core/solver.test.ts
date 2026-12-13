import { describe, expect, it } from 'vitest';
import { ChainCheck } from '../../../src/core/chain';
import { generateCandidate } from '../../../src/core/generator';
import type { Recipe } from '../../../src/core/recipes';
import { mulberry32, randInt, type Rng } from '../../../src/core/rng';
import { Board, isSolution, Line } from '../../../src/core/rules';
import { solve, solveFrom } from '../../../src/core/solver';
import type { Level } from '../../../src/core/types';
import { drawn } from './helpers';

/** Every complete line from the current position, by plain enumeration: no pruning, no ordering. */
function bruteCount(line: Line): number {
  if (line.isComplete()) return 1;
  let count = 0;
  for (const to of line.legalMoves()) {
    line.push(to);
    count += bruteCount(line);
    line.pop();
  }
  return count;
}

interface Mix {
  mirrors: boolean;
  bridges: boolean;
  fog: boolean;
}

/**
 * A random board that owes nothing to the generator: random land, a random keeper, and
 * decorations dropped anywhere, so most boards have few solutions and many have none.
 */
function randomBoard(rng: Rng, w: number, h: number, seaPercent: number, mix: Mix): Level {
  const tiles: string[] = [];
  for (let c = 0; c < w * h; c++) tiles.push(randInt(rng, 100) < seaPercent ? '~' : '.');
  const land = tiles.map((t, c) => (t === '.' ? c : -1)).filter((c) => c >= 0);
  const start = land.length > 0 ? land[randInt(rng, land.length)]! : 0;
  tiles[start] = 'K';
  const fog: number[] = [];
  for (const c of land) {
    if (c === start) continue;
    const roll = randInt(rng, 100);
    if (roll < 14) tiles[c] = 'o';
    else if (mix.mirrors && roll < 26) tiles[c] = randInt(rng, 2) === 0 ? '/' : '\\';
    else if (mix.bridges && roll < 36) tiles[c] = randInt(rng, 2) === 0 ? '=' : '|';
    if (mix.fog && randInt(rng, 100) < 15) fog.push(c);
  }
  const rows: string[] = [];
  for (let y = 0; y < h; y++) rows.push(tiles.slice(y * w, (y + 1) * w).join(''));
  return drawn(rows, { fog });
}

const MIXES: Mix[] = [
  { mirrors: false, bridges: false, fog: false },
  { mirrors: true, bridges: false, fog: false },
  { mirrors: false, bridges: true, fog: false },
  { mirrors: false, bridges: false, fog: true },
  { mirrors: true, bridges: true, fog: true },
];

const UNLIMITED = { maxSolutions: 1_000_000_000, nodeBudget: 1_000_000_000 };

describe('solver against plain enumeration', () => {
  it('counts exactly the same solutions on 400 small random boards, with and without each mechanic', () => {
    const rng = mulberry32(20261212);
    let solvable = 0;
    let total = 0;
    for (let i = 0; i < 400; i++) {
      const w = 3 + randInt(rng, 2);
      const h = 3 + randInt(rng, 2);
      const level = randomBoard(rng, w, h, [0, 8, 16][i % 3]!, MIXES[i % MIXES.length]!);
      const expected = bruteCount(new Line(new Board(level)));
      const result = solve(level, UNLIMITED);
      expect(result.solutions, JSON.stringify(level)).toBe(expected);
      expect(result.exhausted).toBe(false);
      expect(result.capped).toBe(false);
      if (expected > 0) {
        solvable++;
        expect(isSolution(level, result.first!)).toBe(true);
      } else {
        expect(result.first).toBeNull();
      }
      total += expected;
    }
    // The sample must exercise both outcomes to mean anything.
    expect(solvable).toBeGreaterThan(80);
    expect(solvable).toBeLessThan(380);
    expect(total).toBeGreaterThan(1000);
  });

  it('counts the same on generated 5x4 and 5x5 islands, from the keeper and from a keeper moved elsewhere', () => {
    const rng = mulberry32(77);
    let solutions = 0;
    let unsolvable = 0;
    for (let i = 0; i < 40; i++) {
      const mix = MIXES[i % MIXES.length]!;
      const recipe: Recipe = {
        w: 5,
        h: i % 2 === 0 ? 4 : 5,
        coverage: 70 + randInt(rng, 16),
        lanterns: 3,
        mirrors: mix.mirrors ? 2 : 0,
        bridges: mix.bridges ? 2 : 0,
        fog: mix.fog ? 3 : 0,
        tiers: [],
        attempts: 1,
      };
      const made = generateCandidate(recipe, 1000 + i, 0, 'generated');
      if (!made) continue;
      const plain = made.land.map((isLand, c) => (isLand && !made.fog.includes(c) ? c : -1)).filter((c) => c >= 0);
      const moved: Level = { ...made, start: plain[randInt(rng, plain.length)]! };
      for (const level of [made, moved]) {
        const expected = bruteCount(new Line(new Board(level)));
        expect(solve(level, UNLIMITED).solutions, JSON.stringify(level)).toBe(expected);
        solutions += expected;
        if (expected === 0) unsolvable++;
      }
    }
    expect(solutions).toBeGreaterThan(200);
    expect(unsolvable).toBeGreaterThan(5);
  });

  it('continues a partial line with the same count and leaves the line exactly as it was', () => {
    const rng = mulberry32(5150);
    for (let i = 0; i < 150; i++) {
      const level = randomBoard(rng, 4, 4, 8, MIXES[i % MIXES.length]!);
      const line = new Line(new Board(level));
      const steps = randInt(rng, 6);
      for (let s = 0; s < steps; s++) {
        const moves = line.legalMoves();
        if (moves.length === 0) break;
        line.push(moves[randInt(rng, moves.length)]!);
      }
      const before = { path: line.path.slice(), lit: line.lit, fogged: level.fog.map((c) => line.isFogged(c)), heading: line.heading };
      const expected = bruteCount(line);
      const result = solveFrom(line, UNLIMITED);
      expect(result.solutions).toBe(expected);
      expect({ path: line.path, lit: line.lit, fogged: level.fog.map((c) => line.isFogged(c)), heading: line.heading }).toEqual(before);
      if (result.first) {
        expect(result.first.slice(0, before.path.length)).toEqual(before.path);
        expect(isSolution(level, result.first)).toBe(true);
      }
    }
  });
});

describe('a search that stops early', () => {
  /** Everything about a line that a search could leave changed. */
  const stateOf = (level: Level, line: Line): unknown => ({
    path: line.path.slice(),
    lit: line.lit,
    fogged: level.fog.map((c) => line.isFogged(c)),
    heading: line.heading,
    head: line.head,
    moves: line.legalMoves(),
    visited: Array.from(line.visited),
  });

  it('leaves the line exactly as it was: at the first solution, at maxSolutions, when onSolution says stop, and when the node budget runs out', () => {
    const rng = mulberry32(6021);
    const stoppedBy = { first: 0, cap: 0, callback: 0, budget: 0 };
    for (let i = 0; i < 200; i++) {
      const level = randomBoard(rng, 4, 4, 6, MIXES[i % MIXES.length]!);
      const line = new Line(new Board(level));
      const steps = randInt(rng, 5);
      for (let s = 0; s < steps; s++) {
        const moves = line.legalMoves();
        if (moves.length === 0) break;
        line.push(moves[randInt(rng, moves.length)]!);
      }
      const before = stateOf(level, line);
      const total = bruteCount(line);
      expect(stateOf(level, line)).toEqual(before);

      const first = solveFrom(line, { maxSolutions: 1 });
      expect(stateOf(level, line), `board ${i}, first solution`).toEqual(before);
      expect(first.solutions).toBe(Math.min(1, total));
      if (first.capped) stoppedBy.first++;

      const byDefault = solveFrom(line);
      expect(stateOf(level, line), `board ${i}, default options`).toEqual(before);
      expect(byDefault).toEqual(first);

      const capped = solveFrom(line, { ...UNLIMITED, maxSolutions: 2 });
      expect(stateOf(level, line), `board ${i}, two solutions`).toEqual(before);
      expect(capped.solutions).toBe(Math.min(2, total));
      if (capped.capped) stoppedBy.cap++;

      let calls = 0;
      const told = solveFrom(line, { ...UNLIMITED, onSolution: () => ++calls === 1 });
      expect(stateOf(level, line), `board ${i}, onSolution`).toEqual(before);
      expect(told.solutions).toBe(Math.min(1, total));
      if (calls === 1) stoppedBy.callback++;

      const starved = solveFrom(line, { ...UNLIMITED, nodeBudget: 4 });
      expect(stateOf(level, line), `board ${i}, node budget`).toEqual(before);
      if (starved.exhausted) stoppedBy.budget++;

      // The line is still good for a whole search afterwards.
      expect(solveFrom(line, UNLIMITED).solutions).toBe(total);
    }
    // Each way of stopping early really happened, many times over (the boards are seeded: 37, 29, 37 and 86 of 200).
    expect(stoppedBy.first).toBeGreaterThan(30);
    expect(stoppedBy.cap).toBeGreaterThan(20);
    expect(stoppedBy.callback).toBeGreaterThan(30);
    expect(stoppedBy.budget).toBeGreaterThan(60);
  });

  it('leaves a line deep in a large board as it was, the search having stopped many tiles further on', () => {
    const level = drawn(['K.....', '......', '..o...', '......', '...o..', '......']);
    const line = new Line(new Board(level));
    for (const to of [1, 2, 3, 9, 8]) line.push(to);
    const before = stateOf(level, line);
    const result = solveFrom(line, { maxSolutions: 1 });
    expect(result.first).not.toBeNull();
    expect(result.first!.length).toBe(36);
    expect(stateOf(level, line)).toEqual(before);
  });
});

describe('ChainCheck', () => {
  it('never rejects a position from which the bare island can still be covered', () => {
    const rng = mulberry32(99);
    let rejected = 0;
    let accepted = 0;
    for (let i = 0; i < 300; i++) {
      const level = randomBoard(rng, 4, 3 + randInt(rng, 2), [0, 10, 20][i % 3]!, MIXES[0]!);
      const board = new Board(level);
      const line = new Line(board);
      const chain = new ChainCheck(board.size, board.neighbours);
      for (;;) {
        const feasible = chain.feasible(line.visited, line.head, board.landCount - line.length);
        if (feasible) accepted++;
        else {
          rejected++;
          expect(bruteCount(line), JSON.stringify({ level, path: line.path })).toBe(0);
        }
        const moves = line.legalMoves();
        if (moves.length === 0) break;
        line.push(moves[randInt(rng, moves.length)]!);
      }
    }
    expect(rejected).toBeGreaterThan(200);
    expect(accepted).toBeGreaterThan(200);
  });

  it('sees a cut-off pocket, two dead ends, and a tile with three ways out that all dead-end', () => {
    const feasibleAfter = (rows: string[], path: number[]): boolean => {
      const board = new Board(drawn(rows));
      const line = new Line(board);
      for (const cell of path.slice(1)) line.push(cell);
      return new ChainCheck(board.size, board.neighbours).feasible(line.visited, line.head, board.landCount - line.length);
    };
    // The line walks down the middle column and cuts the board in two.
    expect(feasibleAfter(['.K.', '...', '...'], [1, 4, 7])).toBe(false);
    // Stepping into the centre splits what is left into a west pocket and an east pocket.
    expect(feasibleAfter(['K..', '...', '.~.'], [0, 1, 4])).toBe(false);
    // A cross seen from the end of one arm: the centre has three more arms and the line can follow only one.
    expect(feasibleAfter(['~.~', 'K..', '~.~'], [3])).toBe(false);
    // An open board from a corner is not ruled out.
    expect(feasibleAfter(['K..', '...', '...'], [0])).toBe(true);
    // Nothing left to cover is always fine.
    expect(feasibleAfter(['K.'], [0, 1])).toBe(true);
  });
});

describe('solver options and results', () => {
  const open = drawn(['K...', '....', '....', '....']);

  it('stops at maxSolutions and says so', () => {
    const result = solve(open, { maxSolutions: 5 });
    expect(result.solutions).toBe(5);
    expect(result.capped).toBe(true);
    expect(result.exhausted).toBe(false);
  });

  it('defaults to the first solution only', () => {
    const result = solve(open);
    expect(result.solutions).toBe(1);
    expect(result.capped).toBe(true);
    expect(isSolution(open, result.first!)).toBe(true);
  });

  it('reports exhaustion when the node budget runs out, with a lower bound', () => {
    const all = solve(open, UNLIMITED);
    const short = solve(open, { maxSolutions: 1_000_000, nodeBudget: 50 });
    expect(short.exhausted).toBe(true);
    expect(short.capped).toBe(false);
    expect(short.solutions).toBeLessThan(all.solutions);
    expect(short.nodes).toBeLessThanOrEqual(51);
  });

  it('hands every solution to onSolution and stops when it returns true', () => {
    const seen: string[] = [];
    const all = solve(open, { ...UNLIMITED, onSolution: (path) => void seen.push(path.join(',')) });
    expect(seen.length).toBe(all.solutions);
    expect(new Set(seen).size).toBe(all.solutions);
    let calls = 0;
    const stopped = solve(open, { ...UNLIMITED, onSolution: () => ++calls === 3 });
    expect(stopped.solutions).toBe(3);
    expect(stopped.capped).toBe(false);
  });

  it('never reads level.solution', () => {
    const level: Level = { ...drawn(['K..', '...', '...']), solution: [] };
    Object.defineProperty(level, 'solution', {
      get() {
        throw new Error('the solver looked at the reference solution');
      },
    });
    expect(solve(level).solutions).toBe(1);
  });

  it('finds the same first solution after following it for a few steps', () => {
    const level = drawn(['.....', '..K..', '.....', '...~.', '.....']);
    const first = solve(level).first!;
    for (const keep of [2, 5, 9, 14]) {
      const line = new Line(new Board(level));
      for (const cell of first.slice(1, keep)) line.push(cell);
      expect(solveFrom(line).first).toEqual(first);
    }
  });

  it('answers without searching when the chequerboard colours rule every line out', () => {
    // A full 7x7 board has one more tile of the corner colour, so no line can start next to a corner.
    const rows = ['.K.....', '.......', '.......', '.......', '.......', '.......', '.......'];
    const result = solve(drawn(rows), UNLIMITED);
    expect(result).toMatchObject({ solutions: 0, exhausted: false, first: null, nodes: 0 });
    // From the corner itself a line exists.
    const corner = solve(drawn(['K......', ...rows.slice(1)]));
    expect(corner.solutions).toBe(1);
  });
});
