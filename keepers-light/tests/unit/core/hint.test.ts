import { afterEach, describe, expect, it, vi } from 'vitest';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { computeHint } from '../../../src/core/hint';
import { mulberry32, randInt } from '../../../src/core/rng';
import { LevelRun } from '../../../src/core/run';
import { Line } from '../../../src/core/rules';
import { solveFrom, type SolveOptions, type SolveResult } from '../../../src/core/solver';
import type { Level } from '../../../src/core/types';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';
import { cpuMs } from '../cpuTime';
import { drawn } from './helpers';

const pack: Level[] = (packFile as { boards: PackedLevel[] }).boards.map(unpackLevel);
const dailies: Level[] = (dailiesFile as { nights: PackedLevel[] }).nights.map(unpackLevel);
/** The largest boards there are: the 6x7 Sunday islands. */
const sundays = dailies.filter((_, i) => i % 7 === 6);

/** Can this line still be finished? Plain exhaustive search with no pruning, for small boards. */
function finishable(line: Line): boolean {
  if (line.isComplete()) return true;
  for (const to of line.legalMoves()) {
    line.push(to);
    const yes = finishable(line);
    line.pop();
    if (yes) return true;
  }
  return false;
}

function lineOf(run: LevelRun, length: number): Line {
  const line = new Line(run.board);
  line.replay(run.line.path.slice(0, length));
  return line;
}

/** Walks at random from the keeper for up to `steps` tiles. */
function wander(level: Level, seed: number, steps: number): LevelRun {
  const rng = mulberry32(seed);
  const run = new LevelRun(level);
  for (let i = 0; i < steps; i++) {
    const moves = run.line.legalMoves();
    if (moves.length === 0) break;
    run.step(moves[randInt(rng, moves.length)]!);
  }
  return run;
}

/** Follows hints until the board is lit: forward hints are drawn, step-back hints are obeyed. Returns the number of hints used. */
function followHints(run: LevelRun, steps: number): number {
  let hints = 0;
  while (!run.complete) {
    const hint = computeHint(run, steps);
    expect(hint).not.toBeNull();
    if (++hints > 200) throw new Error('the hints do not lead anywhere');
    if (hint!.kind === 'step_back') run.rewindTo(hint!.keepLength);
    expect(hint!.cells.length).toBeGreaterThan(0);
    for (const cell of hint!.cells) expect(run.step(cell).ok).toBe(true);
  }
  return hints;
}

describe('computeHint on a line that can be finished', () => {
  it('following forward hints from the keeper lights every board', () => {
    const boards = [...pack, ...dailies.filter((_, i) => i % 5 === 0)];
    for (const level of boards) {
      const run = new LevelRun(level);
      const first = computeHint(run, 3);
      expect(first, level.id).toMatchObject({ kind: 'forward' });
      followHints(run, 3);
      expect(run.complete, level.id).toBe(true);
      expect(run.undos, level.id).toBe(0);
    }
  });

  it('gives the next `steps` tiles after the head, fewer only at the end of the line', () => {
    const level = pack[4]!;
    const run = new LevelRun(level);
    for (const steps of [1, 2, 5]) {
      const hint = computeHint(run, steps)!;
      expect(hint.kind).toBe('forward');
      expect(hint.cells).toHaveLength(steps);
      expect(run.line.legalMoves()).toContain(hint.cells[0]);
    }
    expect(computeHint(run, 0)!.cells).toHaveLength(1);
    expect(computeHint(run, 2.9)!.cells).toHaveLength(2);
    expect(computeHint(run, 1000)!.cells).toHaveLength(run.board.landCount - 1);
    for (const cell of level.solution.slice(1, -2)) run.step(cell);
    expect(computeHint(run, 5)!.cells).toEqual(level.solution.slice(-2));
  });

  it('continues the line the player has drawn, not the reference solution', () => {
    // Two ways round the ring; the reference goes east first, the player went south.
    const ring = drawn(['K..', '.~.', '...'], { sol: 'EESSWWN' });
    const run = new LevelRun(ring);
    run.step(3);
    expect(computeHint(run, 2)).toEqual({ kind: 'forward', cells: [6, 7] });
  });

  it('is null once the board is complete', () => {
    const run = new LevelRun(pack[0]!);
    for (const cell of pack[0]!.solution.slice(1)) run.step(cell);
    expect(run.complete).toBe(true);
    expect(computeHint(run, 3)).toBeNull();
  });
});

describe('computeHint on a doomed line', () => {
  it('says to step back to the longest beginning that can still be finished (small boards, against exhaustive search)', () => {
    let doomed = 0;
    for (const level of pack.slice(0, 10)) {
      for (let seed = 1; seed <= 40; seed++) {
        const run = wander(level, seed * 7919 + level.seed, 3 + (seed % 12));
        if (run.complete) continue;
        const hint = computeHint(run, 3)!;
        const length = run.line.length;
        if (finishable(lineOf(run, length))) {
          expect(hint.kind, `${level.id} seed ${seed}`).toBe('forward');
          continue;
        }
        doomed++;
        let keep = length - 1;
        while (!finishable(lineOf(run, keep))) keep--;
        expect(hint, `${level.id} seed ${seed}`).toMatchObject({ kind: 'step_back', keepLength: keep });
        // The tiles shown lead on from there, and the line can then be finished.
        const line = lineOf(run, keep);
        for (const cell of hint.cells) {
          expect(line.check(cell).ok).toBe(true);
          line.push(cell);
        }
        expect(finishable(line)).toBe(true);
      }
    }
    expect(doomed).toBeGreaterThan(100);
  });

  it('does the same on the largest boards, and obeying the hints always ends with the board lit', () => {
    let doomed = 0;
    for (const level of sundays.slice(0, 30)) {
      for (let seed = 1; seed <= 6; seed++) {
        const run = wander(level, seed * 104729 + level.seed, 6 + seed * 5);
        if (run.complete) continue;
        const length = run.line.length;
        const hint = computeHint(run, 3)!;
        const decided = solveFrom(lineOf(run, length), { nodeBudget: 5_000_000 });
        expect(decided.exhausted).toBe(false);
        if (decided.first) {
          expect(hint.kind).toBe('forward');
        } else {
          doomed++;
          expect(hint.kind).toBe('step_back');
          if (hint.kind !== 'step_back') continue;
          expect(hint.keepLength).toBeGreaterThanOrEqual(1);
          expect(hint.keepLength).toBeLessThan(length);
          expect(solveFrom(lineOf(run, hint.keepLength), { nodeBudget: 5_000_000 }).first, `${level.id} seed ${seed}`).not.toBeNull();
          if (hint.keepLength + 1 < length) {
            expect(solveFrom(lineOf(run, hint.keepLength + 1), { nodeBudget: 5_000_000 }).first, `${level.id} seed ${seed}`).toBeNull();
          }
        }
        followHints(run, 3);
        expect(run.complete).toBe(true);
      }
    }
    expect(doomed).toBeGreaterThan(60);
  });

  it('a stuck line gets a step back too', () => {
    // K . .
    // . . .    the line 0 1 4 3 has nowhere to go; only the keeper's tile can be kept
    const level = drawn(['K..', '...'], { sol: 'EESWW' });
    const run = new LevelRun(level);
    for (const cell of [1, 4, 3]) run.step(cell);
    expect(run.stuck).toBe(true);
    expect(computeHint(run, 2)).toEqual({ kind: 'step_back', keepLength: 2, cells: [2, 5] });
  });

  it('when the very first step was the mistake, the hint goes back to the keeper', () => {
    //  . K .    cells 0 1 2    stepping south from the keeper splits the island in two
    //  . . .          3 4 5
    const level = drawn(['.K.', '...'], { sol: 'ESWWN' });
    const run = new LevelRun(level);
    run.step(4);
    expect(computeHint(run, 2)).toEqual({ kind: 'step_back', keepLength: 1, cells: [2, 5] });
  });
});

describe('computeHint leaves the run alone', () => {
  it('never changes the line or the counters', () => {
    for (const level of [pack[8]!, pack[18]!, sundays[3]!, sundays[11]!]) {
      for (let seed = 1; seed <= 12; seed++) {
        const run = wander(level, seed * 31 + level.seed, 4 + seed * 2);
        if (run.complete) continue;
        const before = JSON.stringify(run.snapshot());
        const path = run.line.path.slice();
        const visited = Array.from(run.line.visited);
        const lit = run.line.lit;
        computeHint(run, 3);
        computeHint(run, 1);
        expect(JSON.stringify(run.snapshot())).toBe(before);
        expect(run.line.path).toEqual(path);
        expect(Array.from(run.line.visited)).toEqual(visited);
        expect(run.line.lit).toBe(lit);
        expect(run.hints).toBe(0);
      }
    }
  });
});

describe('computeHint is quick enough to answer a tap', () => {
  it('on the 6x7 boards: a hint for any line, drawn well or badly', () => {
    const times: number[] = [];
    for (const level of sundays) {
      for (let seed = 1; seed <= 8; seed++) {
        const run = wander(level, seed * 613 + level.seed, seed * 5);
        if (run.complete) continue;
        const t0 = cpuMs();
        computeHint(run, 3);
        times.push(cpuMs() - t0);
      }
    }
    times.sort((a, b) => a - b);
    const at = (q: number): number => times[Math.min(times.length - 1, Math.floor(times.length * q))]!;
    console.info(`computeHint CPU time on 6x7 boards (${times.length} lines): median ${at(0.5).toFixed(2)} ms, p95 ${at(0.95).toFixed(2)} ms, slowest ${times[times.length - 1]!.toFixed(2)} ms`);
    expect(times.length).toBeGreaterThan(400);
    expect(at(0.95)).toBeLessThan(50);
    expect(times[times.length - 1]!).toBeLessThan(150);
  });
});

describe('computeHint and its node budget', () => {
  /** The budget of one hint, all its searches together (HINT_NODE_BUDGET in hint.ts). */
  const WHOLE_BUDGET = 60_000;

  /** What the watched solver saw: the node budget each search of a hint was given, and the positions it reported. */
  const searches: { budget: number; nodes: number }[] = [];
  /** Added to the positions every search reports, to use the budget up without a board that hard. */
  let inflation = 0;

  afterEach(() => {
    vi.doUnmock('../../../src/core/solver');
    vi.resetModules();
    inflation = 0;
  });

  /** computeHint on the real solver, watched. */
  async function watchedHint(): Promise<typeof computeHint> {
    vi.resetModules();
    vi.doMock('../../../src/core/solver', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../../src/core/solver')>();
      return {
        ...real,
        solveFrom: (line: Line, options?: SolveOptions): SolveResult => {
          const result = real.solveFrom(line, options);
          searches.push({ budget: options?.nodeBudget ?? Number.NaN, nodes: result.nodes + inflation });
          return { ...result, nodes: result.nodes + inflation };
        },
      };
    });
    return (await import('../../../src/core/hint')).computeHint;
  }

  /** Every search was given exactly what the searches before it left, and none was started on nothing. */
  function expectSharedBudget(label: string): void {
    let left = WHOLE_BUDGET;
    for (const search of searches) {
      expect(left, label).toBeGreaterThan(0);
      expect(search.budget, label).toBe(left);
      left -= search.nodes;
    }
  }

  it('every search of a hint gets what the searches before it left, so a whole hint stays within one budget', async () => {
    const watched = await watchedHint();
    let bisected = 0;
    for (const [i, level] of sundays.slice(0, 24).entries()) {
      for (const steps of [5, 12, 22, 34]) {
        const run = wander(level, 4000 + i * 10 + steps, steps);
        if (run.complete) continue;
        searches.length = 0;
        expect(watched(run, 3), `${level.id} after ${steps} steps`).toEqual(computeHint(run, 3));
        expectSharedBudget(level.id);
        expect(searches.reduce((sum, search) => sum + search.nodes, 0)).toBeLessThanOrEqual(WHOLE_BUDGET);
        if (searches.length >= 3) bisected++;
      }
    }
    // Most wandering lines are doomed, and a doomed line takes a search for every halving.
    expect(bisected).toBeGreaterThan(30);
  });

  it('once the searches have used the budget up, no further search is started and the reference solution answers', async () => {
    const watched = await watchedHint();
    let cutShort = 0;
    let unharmed = 0;
    for (const [i, level] of sundays.slice(0, 24).entries()) {
      const run = wander(level, 7000 + i, 30);
      if (run.complete) continue;
      searches.length = 0;
      inflation = 0;
      const honest = watched(run, 2);
      const needed = searches.length;

      // Now every search reports 25 000 positions more than it visited: the third leaves nothing for a fourth.
      searches.length = 0;
      inflation = 25_000;
      const hint = watched(run, 2);
      expectSharedBudget(level.id);
      if (needed <= 3) {
        unharmed++;
        expect(searches.length, level.id).toBe(needed);
        expect(hint, level.id).toEqual(honest);
        continue;
      }
      cutShort++;
      expect(searches.length, level.id).toBe(3);
      // The hint keeps the part of the line that follows the reference solution: valid, if not the shortest step back.
      const reference = level.solution;
      let shared = 1;
      while (shared < run.line.length && run.line.path[shared] === reference[shared]) shared++;
      expect(shared, level.id).toBeLessThan(run.line.length);
      expect(hint, level.id).toEqual({ kind: 'step_back', keepLength: shared, cells: reference.slice(shared, shared + 2) });
      expect(honest!.kind, level.id).toBe('step_back');
    }
    expect(cutShort).toBeGreaterThan(8);
    expect(cutShort + unharmed).toBeGreaterThan(20);
  });
});

describe('computeHint when the solver runs out of budget', () => {
  afterEach(() => {
    vi.doUnmock('../../../src/core/solver');
    vi.resetModules();
  });

  it('falls back to the reference solution: forward along it, or back to where the line left it', async () => {
    vi.resetModules();
    vi.doMock('../../../src/core/solver', () => ({
      solveFrom: () => ({ solutions: 0, capped: false, exhausted: true, first: null, nodes: 1_000_000 }),
    }));
    const starved = (await import('../../../src/core/hint')).computeHint;
    const level = pack[6]!;
    const reference = level.solution;

    const onIt = new LevelRun(level);
    for (const cell of reference.slice(1, 5)) onIt.step(cell);
    expect(starved(onIt, 3)).toEqual({ kind: 'forward', cells: reference.slice(5, 8) });

    // Follow the reference to the first place where another step is possible, take it, and wander on.
    const offIt = new LevelRun(level);
    let astray: number | undefined;
    while ((astray = offIt.line.legalMoves().find((to) => to !== reference[offIt.line.length])) === undefined) {
      offIt.step(reference[offIt.line.length]!);
    }
    const shared = offIt.line.length;
    offIt.step(astray);
    const onward = offIt.line.legalMoves()[0];
    if (onward !== undefined) offIt.step(onward);
    expect(offIt.line.length).toBeGreaterThan(shared);
    expect(starved(offIt, 2)).toEqual({ kind: 'step_back', keepLength: shared, cells: reference.slice(shared, shared + 2) });

    const atKeeper = new LevelRun(level);
    expect(starved(atKeeper, 2)).toEqual({ kind: 'forward', cells: reference.slice(1, 3) });
  });
});
