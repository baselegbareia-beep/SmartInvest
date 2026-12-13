import { ChainCheck } from './chain';
import { Board, Line } from './rules';
import type { Steps } from './steps';
import type { Dir, Level } from './types';

/**
 * The exact solver: a depth-first search for complete lines.
 *
 * It is independent of the generator. Legality comes only from Line.check / push / pop in
 * rules.ts, it never reads `level.solution`, and every line it reports was built one legal step at
 * a time. Positions are pruned with ChainCheck, which uses only conditions that hold for every
 * line on the bare island and therefore under every mechanic (see chain.ts), so pruning never
 * loses a solution: tests/unit/core/solver.test.ts compares the counts with a plain enumeration.
 *
 * Moves are tried in a fixed order that depends on the position alone (fewest onward tiles first,
 * then north, east, south, west), so the first solution found from a line is also the first one
 * found after following it for a few steps. Hints rely on that to stay consistent.
 */

export interface SolveOptions {
  /** Stop after this many solutions. Default 1. */
  maxSolutions?: number;
  /** Stop after visiting this many positions. Default 200 000. */
  nodeBudget?: number;
  /** Called with each complete line as it is found. The array is reused: copy it to keep it. Return true to end the search there. */
  onSolution?: (path: readonly number[]) => boolean | void;
}

export interface SolveResult {
  /** Solutions found, up to maxSolutions. */
  solutions: number;
  /** Stopped because maxSolutions was reached. */
  capped: boolean;
  /** Stopped because the node budget ran out: `solutions` is a lower bound. */
  exhausted: boolean;
  /** One complete line (keeper first), or null. */
  first: number[] | null;
  /** Positions visited. */
  nodes: number;
}

export const DEFAULT_NODE_BUDGET = 200_000;

/**
 * The chequerboard test. Every step changes the colour of the tile under the head, so the tiles
 * still to cover must alternate, starting with the colour the head is NOT on: with R tiles left,
 * ceil(R / 2) of them have the other colour and floor(R / 2) the head's own. This holds along
 * every line or along none, so it is checked once, before the search.
 */
function coloursAllowALine(line: Line): boolean {
  const board = line.board;
  const headColour = (board.x(line.head) + board.y(line.head)) % 2;
  let same = 0;
  let other = 0;
  for (let cell = 0; cell < board.size; cell++) {
    if (!board.land[cell] || line.visited[cell]) continue;
    if ((board.x(cell) + board.y(cell)) % 2 === headColour) same++;
    else other++;
  }
  return other === same || other === same + 1;
}

/** Positions a search visits between two pauses when it is run in pieces: about a fifth of a millisecond on a desktop. */
const NODES_PER_PIECE = 512;

/**
 * The search as a machine that can stop between two positions and go on later. It walks the tree
 * with a stack of its own instead of recursion, in exactly the order described above, so running
 * it in one go or a few positions at a time visits the same positions and gives the same answer.
 */
interface Search {
  /** Visits up to `limit` more positions. True once the search is over; the line is then exactly as it was given. */
  run(limit: number): boolean;
  result(): SolveResult;
}

function createSearch(line: Line, options: SolveOptions = {}): Search {
  const maxSolutions = Math.max(1, options.maxSolutions ?? 1);
  const nodeBudget = options.nodeBudget ?? DEFAULT_NODE_BUDGET;
  const onSolution = options.onSolution;
  const board = line.board;
  const neighbours = board.neighbours;
  const covered = line.visited;
  const chain = new ChainCheck(board.size, neighbours);
  /** Candidate moves of each line length, four slots per length, so the search allocates nothing per position. */
  const moves = new Int16Array((board.landCount + 1) * 4);
  const onward = new Uint8Array((board.landCount + 1) * 4);
  /** How many moves the position at each line length has, and how many of them have been tried. */
  const found = new Uint8Array(board.landCount + 1);
  const tried = new Uint8Array(board.landCount + 1);
  /** The length of the line as given: the search never takes a tile off below it. */
  const floor = line.length;

  let solutions = 0;
  let nodes = 0;
  let exhausted = false;
  let first: number[] | null = null;
  /** The position under the head has not been looked at yet. */
  let unseen = true;
  let over = !coloursAllowALine(line);

  /** Looks at the position under the head and lists its moves. Returns true when the whole search should stop. */
  const visit = (): boolean => {
    const length = line.length;
    found[length] = 0;
    tried[length] = 0;
    nodes++;
    if (line.isComplete()) {
      solutions++;
      if (first === null) first = line.path.slice();
      const enough = onSolution ? onSolution(line.path) === true : false;
      return enough || solutions >= maxSolutions;
    }
    if (nodes > nodeBudget) {
      exhausted = true;
      return true;
    }
    if (!chain.feasible(covered, line.head, board.landCount - length)) return false;

    const base = length * 4;
    let count = 0;
    for (let dir = 0; dir < 4; dir++) {
      const to = line.legalTarget(dir as Dir);
      if (to < 0) continue;
      let open = 0;
      for (let d = 0; d < 4; d++) {
        const beyond = neighbours[to * 4 + d]!;
        if (beyond >= 0 && !covered[beyond]) open++;
      }
      // Insertion sort by onward tiles; ties keep the direction order.
      let slot = count;
      while (slot > 0 && onward[base + slot - 1]! > open) {
        moves[base + slot] = moves[base + slot - 1]!;
        onward[base + slot] = onward[base + slot - 1]!;
        slot--;
      }
      moves[base + slot] = to;
      onward[base + slot] = open;
      count++;
    }
    found[length] = count;
    return false;
  };

  const run = (limit: number): boolean => {
    let left = limit;
    while (!over) {
      if (unseen) {
        if (left <= 0) return false;
        left--;
        unseen = false;
        if (visit()) {
          // Stopped early: take every tile the search added off again, so the caller's line is untouched.
          while (line.length > floor) line.pop();
          over = true;
        }
        continue;
      }
      const length = line.length;
      const next = tried[length]!;
      if (next < found[length]!) {
        tried[length] = next + 1;
        line.push(moves[length * 4 + next]!);
        unseen = true;
      } else if (length > floor) {
        line.pop();
      } else {
        over = true;
      }
    }
    return true;
  };

  return { run, result: () => ({ solutions, capped: solutions >= maxSolutions, exhausted, first, nodes }) };
}

export function solve(level: Level, options?: SolveOptions): SolveResult {
  return solveFrom(new Line(new Board(level)), options);
}

/** Continue an existing line. The line is left exactly as it was. `first` includes the existing tiles. */
export function solveFrom(line: Line, options?: SolveOptions): SolveResult {
  const search = createSearch(line, options);
  search.run(Infinity);
  return search.result();
}

/** solve(), a piece at a time (see steps.ts): the same search, paused after every `nodesPerPiece` positions. */
export function* solveSteps(level: Level, options?: SolveOptions, nodesPerPiece: number = NODES_PER_PIECE): Steps<SolveResult> {
  const search = createSearch(new Line(new Board(level)), options);
  while (!search.run(Math.max(1, nodesPerPiece))) yield;
  return search.result();
}
