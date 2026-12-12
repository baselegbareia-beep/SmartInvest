import type { ComputeHint } from '../contracts/levels';
import type { LevelRun } from './run';
import { Line } from './rules';
import { solveFrom, type SolveResult } from './solver';
import type { Hint } from './types';

/**
 * Hints. If the line as drawn can still be finished, show the next tiles of one way to finish it.
 * If it cannot, find the longest beginning of the line that can, and show where to step back to.
 *
 * All solving happens on a private copy of the line, so the run is never touched. The whole hint
 * shares one node budget; measured on 6x7 boards the solver decides a line in a few hundred
 * positions (7 000 at worst in testing), so the budget is a safety net. If it does run out, the
 * hint falls back to the reference solution: keep the part of the line that follows it.
 */

/** Positions the solver may visit for one hint, all searches together (about 40 ms here at worst). */
const HINT_NODE_BUDGET = 60_000;

function copyOf(run: LevelRun, length: number): Line {
  const line = new Line(run.board);
  line.replay(run.line.path.slice(0, length));
  return line;
}

/** The hint from the reference solution alone: always valid, not always the shortest step back. */
function fromReference(run: LevelRun, steps: number): Hint {
  const path = run.line.path;
  const solution = run.level.solution;
  let shared = 1;
  while (shared < path.length && shared < solution.length && path[shared] === solution[shared]) shared++;
  const cells = solution.slice(shared, shared + steps);
  return shared === path.length ? { kind: 'forward', cells } : { kind: 'step_back', keepLength: shared, cells };
}

export const computeHint: ComputeHint = (run, steps) => {
  if (run.complete) return null;
  const count = Math.max(1, Math.floor(steps));
  const length = run.line.length;
  let budget = HINT_NODE_BUDGET;

  /** Solves from the first `keep` tiles of the line. Null when the shared budget ran out before an answer. */
  const tryFrom = (keep: number): SolveResult | null => {
    if (budget <= 0) return null;
    const result = solveFrom(copyOf(run, keep), { nodeBudget: budget });
    budget -= result.nodes;
    return result.exhausted ? null : result;
  };

  const ahead = tryFrom(length);
  if (ahead === null) return fromReference(run, count);
  if (ahead.first) return { kind: 'forward', cells: ahead.first.slice(length, length + count) };

  // A line that can be finished can be finished from every shorter beginning of itself, so the
  // longest finishable beginning is found by bisection. `finish` is a full line through `keep`.
  let keep = 1;
  let finish: number[] | null = null;
  let tooLong = length;
  while (tooLong - keep > 1) {
    const middle = keep + Math.floor((tooLong - keep) / 2);
    const result = tryFrom(middle);
    if (result === null) return fromReference(run, count);
    if (result.first) {
      keep = middle;
      finish = result.first;
    } else {
      tooLong = middle;
    }
  }
  if (finish === null) {
    const result = tryFrom(1);
    if (result === null || result.first === null) return fromReference(run, count);
    finish = result.first;
  }
  return { kind: 'step_back', keepLength: keep, cells: finish.slice(keep, keep + count) };
};
