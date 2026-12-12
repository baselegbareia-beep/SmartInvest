import { ChainCheck } from './chain';
import { Board, Line } from './rules';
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

export function solve(level: Level, options?: SolveOptions): SolveResult {
  return solveFrom(new Line(new Board(level)), options);
}

/** Continue an existing line. The line is left exactly as it was. `first` includes the existing tiles. */
export function solveFrom(line: Line, options: SolveOptions = {}): SolveResult {
  const maxSolutions = Math.max(1, options.maxSolutions ?? 1);
  const nodeBudget = options.nodeBudget ?? DEFAULT_NODE_BUDGET;
  const onSolution = options.onSolution;
  const board = line.board;
  const neighbours = board.neighbours;
  const covered = line.visited;
  const chain = new ChainCheck(board.size, neighbours);
  /** Candidate moves of each depth, four slots per depth, so the search allocates nothing per node. */
  const moves = new Int16Array((board.landCount + 1) * 4);
  const onward = new Uint8Array((board.landCount + 1) * 4);

  let solutions = 0;
  let nodes = 0;
  let exhausted = false;
  let first: number[] | null = null;

  /** Returns true when the whole search should stop. */
  const visit = (): boolean => {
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
    if (!chain.feasible(covered, line.head, board.landCount - line.length)) return false;

    const base = line.length * 4;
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

    for (let i = 0; i < count; i++) {
      line.push(moves[base + i]!);
      const stop = visit();
      line.pop();
      if (stop) return true;
    }
    return false;
  };

  if (coloursAllowALine(line)) visit();
  return { solutions, capped: solutions >= maxSolutions, exhausted, first, nodes };
}
