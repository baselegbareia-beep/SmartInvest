import type { DifficultyTier } from '../contracts/events';
import { hash32, mulberry32, randInt } from './rng';
import { Board, Line } from './rules';
import { solveSteps } from './solver';
import { finish, type Steps } from './steps';
import type { Dir, Level, LevelGrade } from './types';

/**
 * How hard a board is, measured by letting a "casual walker" play it many times.
 *
 * THE CASUAL WALKER. It starts on the keeper's tile and repeats until the board is lit or lost:
 *
 *  1. List the legal moves (Line.check), in the order north, east, south, west.
 *  2. Drop every move that strands the line at once. A move strands the line when, after it,
 *     (a) the board is not complete and the line has no legal move, or
 *     (b) some uncovered tile can no longer be reached from the head through uncovered tiles
 *         (the island of dark tiles has been cut in two), or
 *     (c) two or more uncovered tiles are dead ends: tiles with fewer than two neighbours that
 *         are uncovered or the head. A dead end can only be the last tile of the line, and a
 *         line has one last tile.
 *  3. If no move is left the playout is lost. Otherwise take one of the remaining moves, each with
 *     the same probability.
 *
 * So the walker sees what a casual player sees at a glance (a pocket cut off, two corners left
 * behind), looks exactly one step ahead, and otherwise wanders. It knows nothing about where a
 * mirror or a bridge will send the line later. The share of playouts it wins is the share of the
 * board that "plays itself". All of it is integer arithmetic on a seeded generator, so a board
 * gets the same grade on every device.
 */

export const TIERS: readonly DifficultyTier[] = ['gentle', 'easy', 'medium', 'hard', 'expert'];

export const PLAYOUTS = 200;
export const SOLUTION_CAP = 500;
/** Positions the solver may visit while counting solutions for a grade. */
export const SOLUTION_COUNT_NODE_BUDGET = 40_000;

const PLAYOUT_SALT = 0x6b4c5741;
/** Playouts between two pauses when the walker is run in pieces: under a tenth of a millisecond on a desktop. */
const PLAYOUTS_PER_PIECE = 8;

/** Tier by the share of playouts won: gentle from 60%, easy from 30%, medium from 10%, hard from 3%, else expert. */
export function tierOf(casualWins: number, playouts: number): DifficultyTier {
  if (casualWins * 10 >= 6 * playouts) return 'gentle';
  if (casualWins * 10 >= 3 * playouts) return 'easy';
  if (casualWins * 10 >= playouts) return 'medium';
  if (casualWins * 100 >= 3 * playouts) return 'hard';
  return 'expert';
}

/** 0..100, higher is harder: 100 minus the win percentage, rounded half up, in integers. */
export function difficultyOf(casualWins: number, playouts: number): number {
  return 100 - Math.floor((200 * casualWins + playouts) / (2 * playouts));
}

/** Rules 2(b) and 2(c) of the walker, on the position after the move. `seen` and `stack` are scratch memory of board size. */
function strandsTiles(line: Line, seen: Uint8Array, stack: Int16Array): boolean {
  const board = line.board;
  const neighbours = board.neighbours;
  const covered = line.visited;
  const head = line.head;

  seen.fill(0);
  seen[head] = 1;
  stack[0] = head;
  let top = 1;
  let reached = 0;
  while (top > 0) {
    const cell = stack[--top]!;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[cell * 4 + d]!;
      if (n < 0 || covered[n] || seen[n]) continue;
      seen[n] = 1;
      reached++;
      stack[top++] = n;
    }
  }
  if (reached !== board.landCount - line.length) return true;

  let deadEnds = 0;
  for (let cell = 0; cell < board.size; cell++) {
    // Every uncovered tile was reached above, so `seen` marks exactly the uncovered tiles and the head.
    if (!seen[cell] || cell === head) continue;
    let open = 0;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[cell * 4 + d]!;
      if (n >= 0 && seen[n]) open++;
    }
    if (open < 2 && ++deadEnds > 1) return true;
  }
  return false;
}

function hasLegalMove(line: Line): boolean {
  for (let dir = 0; dir < 4; dir++) {
    if (line.legalTarget(dir as Dir) >= 0) return true;
  }
  return false;
}

/** How many of `playouts` seeded runs of the casual walker light the whole board. */
export function casualWins(level: Omit<Level, 'grade'>, playouts: number = PLAYOUTS): number {
  return finish(casualWinsSteps(level, playouts));
}

/**
 * casualWins(), a piece at a time (see steps.ts): a pause after every PLAYOUTS_PER_PIECE playouts.
 *
 * `least` and `most` are for a caller that only needs the count when it lands inside a window (the
 * generator, which runs the walker on every attempt and throws most attempts away). The walker
 * stops as soon as the count can no longer end inside the window, and what it returns then is
 * outside the window on the side where the full count would have been. A count inside the window
 * is always the full, exact count.
 */
export function* casualWinsSteps(level: Omit<Level, 'grade'>, playouts: number = PLAYOUTS, least: number = 0, most: number = playouts): Steps<number> {
  const board = new Board(asLevel(level));
  const line = new Line(board);
  const rng = mulberry32(hash32(level.seed, PLAYOUT_SALT));
  const safe: number[] = [0, 0, 0, 0];
  const seen = new Uint8Array(board.size);
  const stack = new Int16Array(board.size);
  let wins = 0;

  for (let playout = 0; playout < playouts; playout++) {
    // Wins only go up, and by at most one a playout: past `most`, or too far below `least`, the window is out of reach.
    if (wins > most || wins + (playouts - playout) < least) return wins;
    if (playout > 0 && playout % PLAYOUTS_PER_PIECE === 0) yield;
    while (line.pop() !== null) {
      /* back to the keeper for the next playout */
    }
    for (;;) {
      if (line.isComplete()) {
        wins++;
        break;
      }
      let count = 0;
      for (let dir = 0; dir < 4; dir++) {
        const to = line.legalTarget(dir as Dir);
        if (to < 0) continue;
        line.push(to);
        const strands = (!line.isComplete() && !hasLegalMove(line)) || strandsTiles(line, seen, stack);
        line.pop();
        if (!strands) safe[count++] = to;
      }
      if (count === 0) break;
      line.push(safe[randInt(rng, count)]!);
    }
  }
  return wins;
}

/** Steps of `path` at which exactly one move was legal. */
export function countForcedSteps(level: Omit<Level, 'grade'>, path: readonly number[]): number {
  const line = new Line(new Board(asLevel(level)));
  let forced = 0;
  for (let i = 1; i < path.length; i++) {
    if (!line.check(path[i]!).ok) break;
    if (line.legalMoves().length === 1) forced++;
    line.push(path[i]!);
  }
  return forced;
}

/**
 * The full grade of a board. `solutions` counts distinct complete lines up to SOLUTION_CAP;
 * `solutionsCapped` is true when the real number may be higher, either because the cap was reached
 * or because the solver's node budget ran out first.
 */
export function gradeLevel(level: Omit<Level, 'grade'>): LevelGrade {
  return gradeFromWins(level, casualWins(level, PLAYOUTS));
}

/** The grade of a board whose playouts have already been run (the generator runs them first, to aim). */
export function gradeFromWins(level: Omit<Level, 'grade'>, wins: number): LevelGrade {
  return finish(gradeFromWinsSteps(level, wins));
}

/** gradeFromWins(), a piece at a time (see steps.ts): the pauses are those of counting the solutions. */
export function* gradeFromWinsSteps(level: Omit<Level, 'grade'>, wins: number): Steps<LevelGrade> {
  const counted = yield* solveSteps(asLevel(level), { maxSolutions: SOLUTION_CAP, nodeBudget: SOLUTION_COUNT_NODE_BUDGET });
  let cells = 0;
  for (const tile of level.land) if (tile) cells++;
  return {
    tier: tierOf(wins, PLAYOUTS),
    difficulty: difficultyOf(wins, PLAYOUTS),
    casualWins: wins,
    playouts: PLAYOUTS,
    solutions: counted.solutions,
    solutionsCapped: counted.capped || counted.exhausted,
    forcedSteps: countForcedSteps(level, level.solution),
    cells,
  };
}

const UNGRADED: LevelGrade = {
  tier: 'gentle',
  difficulty: 0,
  casualWins: 0,
  playouts: 0,
  solutions: 0,
  solutionsCapped: false,
  forcedSteps: 0,
  cells: 0,
};

/** Board and the solver take a Level; while a board is still being graded it carries an empty grade. */
export function asLevel(level: Omit<Level, 'grade'>): Level {
  return { ...level, grade: UNGRADED };
}
