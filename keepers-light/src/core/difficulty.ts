import type { DifficultyTier } from '../contracts/events';
import { hash32, mulberry32, randInt } from './rng';
import { Board, Line } from './rules';
import { solveSteps } from './solver';
import { finish, type Steps } from './steps';
import type { Dir, Level, LevelGrade } from './types';

/**
 * How hard a board is, measured by letting three simulated players play it many times. Each one
 * starts on the keeper's tile and repeats until the board is lit or lost; all three take their
 * legal moves from Line.check, in the order north, east, south, west, and none of them knows where
 * a mirror or a bridge will send the line later than it looks.
 *
 * THE CASUAL WALKER (casualWins, out of PLAYOUTS). It gives the tier.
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
 * behind), looks exactly one step ahead, and otherwise wanders. The share of playouts it wins is
 * the share of the board that "plays itself".
 *
 * THE TWO-AHEAD PLAYER (carefulWins, out of LOOKAHEAD_PLAYOUTS). A careful player: of the legal
 * moves it keeps those after which the line can still go LOOK_AHEAD more moves without stranding
 * (rule 2 after every one of them), or finish on the way, and takes one of those at random. A board
 * it nearly always lights asks for no plan: two moves of care are enough everywhere.
 *
 * THE CORNERS-FIRST PLAYER (thumbWins, out of LOOKAHEAD_PLAYOUTS). The rule of thumb of these
 * puzzles: of the two-ahead player's moves it takes one into the tile with the fewest uncovered
 * land neighbours (corners and edges first), at random among ties. A board it nearly always lights
 * can be done by habit.
 *
 * The generator aims at boards where a careless line fails somewhere and the habit fails somewhere
 * (the caps of recipes.ts), so that every board has a moment of thought. All of it is integer
 * arithmetic on seeded generators, so a board gets the same grade on every device.
 */

export const TIERS: readonly DifficultyTier[] = ['gentle', 'easy', 'medium', 'hard', 'expert'];

export const PLAYOUTS = 200;
/** Playouts of the two-ahead and the corners-first player: their wins are out of 100. */
export const LOOKAHEAD_PLAYOUTS = 100;
export const SOLUTION_CAP = 500;
/** Positions the solver may visit while counting solutions for a grade. */
export const SOLUTION_COUNT_NODE_BUDGET = 40_000;

const PLAYOUT_SALT = 0x6b4c5741;
/** The corners-first player's own sequence. (The two-ahead player draws from PLAYOUT_SALT with its look-ahead mixed in.) */
const THUMB_SALT = 0x5741524e;
/** Moves past a candidate that the two-ahead and corners-first players look. */
const LOOK_AHEAD = 2;
/** Playouts between two pauses when the walker is run in pieces: under a tenth of a millisecond on a desktop. */
const PLAYOUTS_PER_PIECE = 8;
/** The same for the players who look ahead: a playout of theirs can cost several of the walker's (most of all the first ones on a board, before the memo knows its positions). */
const LOOKAHEAD_PLAYOUTS_PER_PIECE = 2;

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

/**
 * Rules 2(b) and 2(c) of the walker, on the position after the move, in one walk over the dark
 * tiles that can be reached from the head. Either rule broken strands the line, so the walk stops
 * at the second dead end without finishing the count. `seen` and `stack` are scratch memory of
 * board size.
 */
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
  let deadEnds = 0;
  while (top > 0) {
    const cell = stack[--top]!;
    let open = 0;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[cell * 4 + d]!;
      if (n < 0) continue;
      if (n === head) {
        open++;
        continue;
      }
      if (covered[n]) continue;
      open++;
      if (seen[n]) continue;
      seen[n] = 1;
      reached++;
      stack[top++] = n;
    }
    if (open < 2 && cell !== head && ++deadEnds > 1) return true;
  }
  return reached !== board.landCount - line.length;
}

function hasLegalMove(line: Line): boolean {
  for (let dir = 0; dir < 4; dir++) {
    if (line.legalTarget(dir as Dir) >= 0) return true;
  }
  return false;
}

/** Rule 2 of the walker: the position after a move strands the line. A complete line strands nothing. */
function strands(line: Line, seen: Uint8Array, stack: Int16Array): boolean {
  return (!line.isComplete() && !hasLegalMove(line)) || strandsTiles(line, seen, stack);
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
        const stranded = strands(line, seen, stack);
        line.pop();
        if (!stranded) safe[count++] = to;
      }
      if (count === 0) break;
      line.push(safe[randInt(rng, count)]!);
    }
  }
  return wins;
}

/**
 * A line and what is known about the positions it can reach, for the players who look ahead.
 *
 * Whether a position survives a look of some depth depends only on the position: the head, the way
 * a mirror or bridge under the head makes it leave, and the covered tiles (they decide every legal
 * move, the fog included, and every stranding). That is the memo's key, so the memo only saves work:
 * it never changes an answer, and the counts are those of a player without one.
 */
class LookAhead {
  readonly line: Line;
  private readonly seen: Uint8Array;
  private readonly stack: Int16Array;
  /**
   * Position key -> what is known about it: v >= 0, it survives every look of depth v or less;
   * v < 0, it fails every look of depth -v - 1 or more (-1: the position strands the line).
   */
  private readonly memo = new Map<string, number>();

  constructor(level: Omit<Level, 'grade'>) {
    const board = new Board(asLevel(level));
    this.line = new Line(board);
    this.seen = new Uint8Array(board.size);
    this.stack = new Int16Array(board.size);
  }

  /** Can the line, as it stands, make `depth` more moves without stranding after any of them, or finish on the way? */
  survives(depth: number): boolean {
    const line = this.line;
    if (line.isComplete()) return true;
    const key = this.key();
    const known = this.memo.get(key);
    // Surviving a look of some depth means surviving every shallower one; failing one means failing every deeper one.
    if (known !== undefined) {
      if (known >= depth) return true;
      if (known < 0 && -known - 1 <= depth) return false;
    } else if (strands(line, this.seen, this.stack)) {
      this.memo.set(key, -1);
      return false;
    }
    // Known or not, the position does not strand the line: a stranding one is stored as -1 on its first visit.
    if (depth === 0) {
      if (known === undefined) this.memo.set(key, 0);
      return true;
    }
    let survives = false;
    for (let dir = 0; dir < 4 && !survives; dir++) {
      const to = line.legalTarget(dir as Dir);
      if (to < 0) continue;
      line.push(to);
      survives = this.survives(depth - 1);
      line.pop();
    }
    this.memo.set(key, survives ? depth : -depth - 1);
    return survives;
  }

  /** The position as a string: the head, the exit forced on it (4 when none), then the covered tiles sixteen to a character. */
  private key(): string {
    const line = this.line;
    const exit = line.requiredExit();
    let key = String.fromCharCode(line.head, exit === null ? 4 : exit);
    const covered = line.visited;
    let chunk = 0;
    let bits = 0;
    for (let cell = 0; cell < covered.length; cell++) {
      chunk |= covered[cell]! << bits;
      if (++bits === 16) {
        key += String.fromCharCode(chunk);
        chunk = 0;
        bits = 0;
      }
    }
    return bits > 0 ? key + String.fromCharCode(chunk) : key;
  }
}

/** How many of `playouts` seeded runs of the two-ahead player light the whole board. */
export function carefulWins(level: Omit<Level, 'grade'>, playouts: number = LOOKAHEAD_PLAYOUTS): number {
  return finish(carefulWinsSteps(level, playouts));
}

/** carefulWins(), a piece at a time: a pause after every LOOKAHEAD_PLAYOUTS_PER_PIECE playouts. `least` and `most` as for casualWinsSteps. */
export function carefulWinsSteps(level: Omit<Level, 'grade'>, playouts: number = LOOKAHEAD_PLAYOUTS, least: number = 0, most: number = playouts): Steps<number> {
  return lookAheadWinsSteps(level, false, playouts, least, most);
}

/** How many of `playouts` seeded runs of the corners-first player light the whole board. */
export function thumbWins(level: Omit<Level, 'grade'>, playouts: number = LOOKAHEAD_PLAYOUTS): number {
  return finish(thumbWinsSteps(level, playouts));
}

/** thumbWins(), a piece at a time: a pause after every LOOKAHEAD_PLAYOUTS_PER_PIECE playouts. `least` and `most` as for casualWinsSteps. */
export function thumbWinsSteps(level: Omit<Level, 'grade'>, playouts: number = LOOKAHEAD_PLAYOUTS, least: number = 0, most: number = playouts): Steps<number> {
  return lookAheadWinsSteps(level, true, playouts, least, most);
}

/** The two-ahead player, or with `cornersFirst` the corners-first player. */
function* lookAheadWinsSteps(level: Omit<Level, 'grade'>, cornersFirst: boolean, playouts: number, least: number, most: number): Steps<number> {
  const ahead = new LookAhead(level);
  const line = ahead.line;
  const neighbours = line.board.neighbours;
  const rng = mulberry32(hash32(level.seed, cornersFirst ? THUMB_SALT : PLAYOUT_SALT, LOOK_AHEAD));
  const kept: number[] = [0, 0, 0, 0];
  let wins = 0;

  for (let playout = 0; playout < playouts; playout++) {
    if (wins > most || wins + (playouts - playout) < least) return wins;
    if (playout > 0 && playout % LOOKAHEAD_PLAYOUTS_PER_PIECE === 0) yield;
    while (line.pop() !== null) {
      /* back to the keeper for the next playout */
    }
    for (;;) {
      if (line.isComplete()) {
        wins++;
        break;
      }
      let count = 0;
      // The corners-first player keeps only the moves into the tiles with the fewest uncovered neighbours (4 at most).
      let fewest = 5;
      for (let dir = 0; dir < 4; dir++) {
        const to = line.legalTarget(dir as Dir);
        if (to < 0) continue;
        line.push(to);
        const survives = ahead.survives(LOOK_AHEAD);
        let free = 0;
        if (survives && cornersFirst) {
          for (let d = 0; d < 4; d++) {
            const n = neighbours[to * 4 + d]!;
            if (n >= 0 && !line.visited[n]) free++;
          }
        }
        line.pop();
        if (!survives || free > fewest) continue;
        if (free < fewest) {
          fewest = free;
          count = 0;
        }
        kept[count++] = to;
      }
      if (count === 0) break;
      line.push(kept[randInt(rng, count)]!);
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

/** What the three simulated players won: casual out of PLAYOUTS, careful and thumb out of LOOKAHEAD_PLAYOUTS. */
export interface PlayerWins {
  casual: number;
  careful: number;
  thumb: number;
}

/**
 * The full grade of a board. `solutions` counts distinct complete lines up to SOLUTION_CAP;
 * `solutionsCapped` is true when the real number may be higher, either because the cap was reached
 * or because the solver's node budget ran out first.
 */
export function gradeLevel(level: Omit<Level, 'grade'>): LevelGrade {
  return finish(gradeLevelSteps(level));
}

/** gradeLevel(), a piece at a time: the three players, then the solver. */
export function* gradeLevelSteps(level: Omit<Level, 'grade'>): Steps<LevelGrade> {
  const casual = yield* casualWinsSteps(level);
  const careful = yield* carefulWinsSteps(level);
  const thumb = yield* thumbWinsSteps(level);
  return yield* gradeFromWinsSteps(level, { casual, careful, thumb });
}

/** The grade of a board whose playouts have already been run (the generator runs them first, to aim). */
export function gradeFromWins(level: Omit<Level, 'grade'>, wins: PlayerWins): LevelGrade {
  return finish(gradeFromWinsSteps(level, wins));
}

/** gradeFromWins(), a piece at a time (see steps.ts): the pauses are those of counting the solutions. */
export function* gradeFromWinsSteps(level: Omit<Level, 'grade'>, wins: PlayerWins): Steps<LevelGrade> {
  const counted = yield* solveSteps(asLevel(level), { maxSolutions: SOLUTION_CAP, nodeBudget: SOLUTION_COUNT_NODE_BUDGET });
  let cells = 0;
  for (const tile of level.land) if (tile) cells++;
  return {
    tier: tierOf(wins.casual, PLAYOUTS),
    difficulty: difficultyOf(wins.casual, PLAYOUTS),
    casualWins: wins.casual,
    playouts: PLAYOUTS,
    carefulWins: wins.careful,
    thumbWins: wins.thumb,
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
  carefulWins: 0,
  thumbWins: 0,
  solutions: 0,
  solutionsCapped: false,
  forcedSteps: 0,
  cells: 0,
};

/** Board and the solver take a Level; while a board is still being graded it carries an empty grade. */
export function asLevel(level: Omit<Level, 'grade'>): Level {
  return { ...level, grade: UNGRADED };
}
