/**
 * A necessary condition for finishing a line, used to prune searches.
 *
 * Take the graph H made of the head of the line and every uncovered land tile, with an edge
 * between orthogonal neighbours. Whatever mirrors, bridges and fog are on the board, the rest of
 * the line is a path in H that starts at the head and visits every vertex once: the extra rules
 * only ever REMOVE moves. So any property that every such path forces on H may be used to reject
 * a position, and stays valid under every mechanic. One depth-first pass checks three of them:
 *
 *  1. H is connected (every uncovered tile can be reached from the head through uncovered tiles).
 *  2. The head does not separate the uncovered tiles: the line leaves the head once and cannot
 *     come back through it, so the uncovered tiles must form a single region.
 *  3. A tile p that separates a set S of tiles from the head must be crossed before any tile of S
 *     and never again, so the line ENDS inside S. Two such sets must therefore share a tile.
 *     Because both are subtrees of the same depth-first tree they are nested or disjoint, so they
 *     must be nested. The familiar "at most one dead end" rule is the special case where S is a
 *     single tile.
 *
 * Integer-only and allocation-free per call: it runs at every node of the solver and of the
 * generator's path search.
 */
export class ChainCheck {
  private readonly neighbours: Int16Array;
  /** Discovery time per cell in the current pass; 0 = not reached. */
  private readonly disc: Int16Array;
  private readonly low: Int16Array;
  /** 1 once a cell is known to separate one subtree from the head. */
  private readonly separates: Uint8Array;
  private readonly stack: Int16Array;
  private readonly nextDir: Uint8Array;

  /** `neighbours[cell * 4 + dir]` is the land neighbour in that direction or -1 (the layout of Board.neighbours). */
  constructor(size: number, neighbours: Int16Array) {
    this.neighbours = neighbours;
    this.disc = new Int16Array(size);
    this.low = new Int16Array(size);
    this.separates = new Uint8Array(size);
    this.stack = new Int16Array(size + 1);
    this.nextDir = new Uint8Array(size + 1);
  }

  /**
   * False when no line from `head` can cover the `remaining` uncovered tiles, whatever the rules.
   * True means "not ruled out". `covered[cell]` is 1 for every tile already in the line, the head
   * included.
   */
  feasible(covered: Uint8Array, head: number, remaining: number): boolean {
    if (remaining <= 0) return true;
    const { neighbours, disc, low, separates, stack, nextDir } = this;
    disc.fill(0);
    separates.fill(0);

    let time = 1;
    disc[head] = 1;
    low[head] = 1;
    let depth = 0;
    stack[0] = head;
    nextDir[0] = 0;
    let regions = 0;
    /** Discovery time of the root of the outermost separated subtree found so far, or 0. */
    let outermost = 0;

    while (depth >= 0) {
      const cell = stack[depth]!;
      const dir = nextDir[depth]!;
      if (dir < 4) {
        nextDir[depth] = dir + 1;
        const next = neighbours[cell * 4 + dir]!;
        // The head is covered but belongs to H: an edge back to it is what keeps a region attached.
        if (next < 0 || (covered[next] && next !== head)) continue;
        if (disc[next] === 0) {
          if (depth === 0 && ++regions > 1) return false;
          time++;
          disc[next] = time;
          low[next] = time;
          depth++;
          stack[depth] = next;
          nextDir[depth] = 0;
        } else if (depth > 0 && next !== stack[depth - 1]! && disc[next]! < low[cell]!) {
          low[cell] = disc[next]!;
        }
        continue;
      }

      depth--;
      if (depth < 0) break;
      const parent = stack[depth]!;
      if (low[cell]! < low[parent]!) low[parent] = low[cell]!;
      if (depth > 0 && low[cell]! >= disc[parent]!) {
        // `parent` separates the subtree under `cell` from the head: the line must end in it.
        if (separates[parent]) return false;
        separates[parent] = 1;
        // Subtrees found earlier finished earlier, so one that started before this one is disjoint from it.
        if (outermost !== 0 && outermost < disc[cell]!) return false;
        outermost = disc[cell]!;
      }
    }
    return time === remaining + 1;
  }
}

/**
 * The neighbour table of a land mask, in the layout of Board.neighbours, for code that searches a
 * bare island before a Level exists.
 */
export function neighbourTable(w: number, h: number, land: ArrayLike<number>): Int16Array {
  const table = new Int16Array(w * h * 4).fill(-1);
  for (let cell = 0; cell < w * h; cell++) {
    if (!land[cell]) continue;
    const x = cell % w;
    const y = (cell - x) / w;
    if (y > 0 && land[cell - w]) table[cell * 4] = cell - w;
    if (x < w - 1 && land[cell + 1]) table[cell * 4 + 1] = cell + 1;
    if (y < h - 1 && land[cell + w]) table[cell * 4 + 2] = cell + w;
    if (x > 0 && land[cell - 1]) table[cell * 4 + 3] = cell - 1;
  }
  return table;
}
