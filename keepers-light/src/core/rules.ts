import type { BridgeAxis, Dir, Feature, Level, MirrorKind } from './types';
import { DIR_DX, DIR_DY } from './types';

/**
 * THE RULES OF KEEPER'S LIGHT. This file is the single source of truth: the board scene, the
 * solver, the generator, the hint system and the tests all ask these classes what is legal.
 *
 *  1. The island is the set of land tiles. The line starts on the keeper's tile and moves one tile
 *     at a time, north, east, south or west.
 *  2. Every land tile must be covered exactly once. The line may end anywhere.
 *  3. Lanterns light when the line passes over them.
 *  4. MIRROR. The line is light, so a mirror turns it. On a '/' mirror a line travelling east
 *     leaves north, north leaves east, west leaves south, south leaves west. On a '\' mirror east
 *     leaves south, south leaves east, west leaves north, north leaves west. A line can never go
 *     straight through a mirror. It may end on one.
 *  5. BRIDGE. A bridge is crossed end to end: it can be entered only along its axis and must be
 *     left straight ahead. It may be the last tile.
 *  6. FOG. A fogged tile cannot be entered. A lit lantern clears the fog on the eight tiles around
 *     it; if the line is undone past that lantern, the fog comes back.
 *
 * Everything here is integer arithmetic on small arrays: deterministic on every device and cheap
 * enough to run thousands of times a second inside the generator.
 */

/** What sits on a tile, as stored in Board.code. */
export const Code = {
  Plain: 0,
  Lantern: 1,
  MirrorSlash: 2,
  MirrorBackslash: 3,
  BridgeH: 4,
  BridgeV: 5,
} as const;

/** Exit direction for a '/' mirror, indexed by the direction of travel on entry. */
const SLASH_EXIT: readonly Dir[] = [1, 0, 3, 2];
/** Exit direction for a '\' mirror, indexed by the direction of travel on entry. */
const BACKSLASH_EXIT: readonly Dir[] = [3, 2, 1, 0];

export function mirrorExit(kind: MirrorKind, travelling: Dir): Dir {
  return (kind === '/' ? SLASH_EXIT : BACKSLASH_EXIT)[travelling]!;
}

/** The mirror kind that turns a line travelling `inDir` so that it leaves travelling `outDir`, or null if that is not a turn. */
export function mirrorFor(inDir: Dir, outDir: Dir): MirrorKind | null {
  if (SLASH_EXIT[inDir] === outDir) return '/';
  if (BACKSLASH_EXIT[inDir] === outDir) return '\\';
  return null;
}

export function axisOf(dir: Dir): BridgeAxis {
  return dir === 1 || dir === 3 ? 'h' : 'v';
}

export type Refusal =
  /** Not next to the head of the line. */
  | 'far'
  /** Sea, or off the board. */
  | 'sea'
  /** Already part of the line. */
  | 'visited'
  /** The head is on a mirror and this is not the way the mirror turns the line. */
  | 'mirror'
  /** The head is on a bridge and this is not straight ahead. */
  | 'bridge_exit'
  /** The target is a bridge and the line is not travelling along its axis. */
  | 'bridge_side'
  /** The target is under fog. */
  | 'fog';

export interface Verdict {
  ok: boolean;
  reason: Refusal | null;
  /** For 'mirror' and 'bridge_exit': the only direction the head may leave by. */
  must: Dir | null;
}

const OK: Verdict = { ok: true, reason: null, must: null };

/** Immutable facts about a level, precomputed once. */
export class Board {
  readonly level: Level;
  readonly w: number;
  readonly h: number;
  readonly size: number;
  readonly land: Uint8Array;
  readonly landCount: number;
  readonly start: number;
  /** Code per cell. */
  readonly code: Uint8Array;
  /** 1 where the level places fog. */
  readonly fog: Uint8Array;
  /** Cell -> index into level.lanterns, or -1. */
  readonly lanternIndex: Int16Array;
  /** For each lantern (by index): the land tiles its glow reaches, itself included. */
  readonly glow: number[][];
  /** neighbours[cell * 4 + dir] = neighbouring LAND cell in that direction, or -1. */
  readonly neighbours: Int16Array;

  constructor(level: Level) {
    const { w, h } = level;
    this.level = level;
    this.w = w;
    this.h = h;
    this.size = w * h;
    this.land = Uint8Array.from(level.land);
    this.start = level.start;
    this.code = new Uint8Array(this.size);
    this.fog = new Uint8Array(this.size);
    this.lanternIndex = new Int16Array(this.size).fill(-1);
    this.neighbours = new Int16Array(this.size * 4).fill(-1);

    let landCount = 0;
    for (let c = 0; c < this.size; c++) {
      if (!this.land[c]) continue;
      landCount++;
      const x = c % w;
      const y = (c - x) / w;
      for (let d = 0; d < 4; d++) {
        const nx = x + DIR_DX[d]!;
        const ny = y + DIR_DY[d]!;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (this.land[n]) this.neighbours[c * 4 + d] = n;
      }
    }
    this.landCount = landCount;

    level.lanterns.forEach((cell, i) => {
      this.code[cell] = Code.Lantern;
      this.lanternIndex[cell] = i;
    });
    for (const m of level.mirrors) this.code[m.cell] = m.kind === '/' ? Code.MirrorSlash : Code.MirrorBackslash;
    for (const b of level.bridges) this.code[b.cell] = b.axis === 'h' ? Code.BridgeH : Code.BridgeV;
    for (const cell of level.fog) this.fog[cell] = 1;

    this.glow = level.lanterns.map((cell) => {
      const cx = cell % w;
      const cy = (cell - cx) / w;
      const reach: number[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const c = y * w + x;
          if (this.land[c]) reach.push(c);
        }
      }
      return reach;
    });
  }

  x(cell: number): number {
    return cell % this.w;
  }

  y(cell: number): number {
    return (cell - (cell % this.w)) / this.w;
  }

  neighbour(cell: number, dir: Dir): number {
    return this.neighbours[cell * 4 + dir]!;
  }

  /** Direction from `from` to an orthogonally adjacent cell `to`, or -1 if they are not adjacent. */
  dirBetween(from: number, to: number): Dir | -1 {
    const d = to - from;
    if (d === -this.w) return 0;
    if (d === this.w) return 2;
    if (d === 1 && from % this.w !== this.w - 1) return 1;
    if (d === -1 && from % this.w !== 0) return 3;
    return -1;
  }

  feature(cell: number): Feature {
    const code = this.code[cell]!;
    if (code === Code.Lantern) return 'lantern';
    if (code === Code.MirrorSlash || code === Code.MirrorBackslash) return 'mirror';
    if (code === Code.BridgeH || code === Code.BridgeV) return 'bridge';
    return 'plain';
  }

  isMirror(cell: number): boolean {
    const code = this.code[cell]!;
    return code === Code.MirrorSlash || code === Code.MirrorBackslash;
  }

  isBridge(cell: number): boolean {
    const code = this.code[cell]!;
    return code === Code.BridgeH || code === Code.BridgeV;
  }

  mirrorKind(cell: number): MirrorKind | null {
    const code = this.code[cell]!;
    return code === Code.MirrorSlash ? '/' : code === Code.MirrorBackslash ? '\\' : null;
  }

  bridgeAxis(cell: number): BridgeAxis | null {
    const code = this.code[cell]!;
    return code === Code.BridgeH ? 'h' : code === Code.BridgeV ? 'v' : null;
  }
}

/** What changed when the line grew by one tile. */
export interface StepEffects {
  cell: number;
  dir: Dir;
  feature: Feature;
  /** 1-based count of lanterns lit by the line once this step is applied, when the step lit one. */
  lanternOrdinal: number | null;
  /** Fogged tiles this step cleared (empty unless a lantern was lit next to fog). */
  fogLifted: number[];
  complete: boolean;
}

/** What changed when the line shrank by one tile. */
export interface PopEffects {
  cell: number;
  lanternUnlit: boolean;
  /** Fogged tiles that are covered again. */
  fogReturned: number[];
}

/** The line being drawn: mutable play state on top of a Board. */
export class Line {
  readonly board: Board;
  /** Covered cells in order, keeper first. Never empty. */
  readonly path: number[];
  /** dirs[i] = direction of the move that reached path[i]; dirs[0] is unused. */
  private readonly dirs: Dir[];
  readonly visited: Uint8Array;
  /** How many LIT lanterns reach each cell. A fogged cell is open while this is above zero. */
  private readonly lightCount: Uint8Array;
  private litLanterns = 0;

  constructor(board: Board) {
    this.board = board;
    this.path = [board.start];
    this.dirs = [0];
    this.visited = new Uint8Array(board.size);
    this.lightCount = new Uint8Array(board.size);
    this.visited[board.start] = 1;
  }

  get length(): number {
    return this.path.length;
  }

  get head(): number {
    return this.path[this.path.length - 1]!;
  }

  /** The cell before the head, or -1 when the line is just the keeper. */
  get previous(): number {
    return this.path.length > 1 ? this.path[this.path.length - 2]! : -1;
  }

  get lit(): number {
    return this.litLanterns;
  }

  /** Direction the line was travelling when it reached the head, or null on the keeper's tile. */
  get heading(): Dir | null {
    return this.path.length > 1 ? this.dirs[this.dirs.length - 1]! : null;
  }

  isComplete(): boolean {
    return this.path.length === this.board.landCount;
  }

  isLit(lanternCell: number): boolean {
    return this.visited[lanternCell] === 1 && this.board.lanternIndex[lanternCell]! >= 0;
  }

  /** True while fog covers this tile right now. */
  isFogged(cell: number): boolean {
    return this.board.fog[cell] === 1 && this.lightCount[cell] === 0;
  }

  /** The only direction the head may leave by (mirror or bridge under the head), or null if free. */
  requiredExit(): Dir | null {
    const heading = this.heading;
    if (heading === null) return null;
    const kind = this.board.mirrorKind(this.head);
    if (kind) return mirrorExit(kind, heading);
    if (this.board.isBridge(this.head)) return heading;
    return null;
  }

  /** May the line step from the head onto `to`? */
  check(to: number): Verdict {
    const board = this.board;
    const head = this.head;
    if (to < 0 || to >= board.size) return { ok: false, reason: 'sea', must: null };
    const dir = board.dirBetween(head, to);
    if (dir === -1) return { ok: false, reason: 'far', must: null };
    if (!board.land[to]) return { ok: false, reason: 'sea', must: null };
    if (this.visited[to]) return { ok: false, reason: 'visited', must: null };

    const must = this.requiredExit();
    if (must !== null && must !== dir) {
      return { ok: false, reason: board.isMirror(head) ? 'mirror' : 'bridge_exit', must };
    }
    const axis = board.bridgeAxis(to);
    if (axis && axis !== axisOf(dir)) return { ok: false, reason: 'bridge_side', must: null };
    if (this.isFogged(to)) return { ok: false, reason: 'fog', must: null };
    return OK;
  }

  /** Same test as check(), by direction. Returns the target cell, or -1 if the move is not legal. */
  legalTarget(dir: Dir): number {
    const to = this.board.neighbour(this.head, dir);
    if (to < 0) return -1;
    return this.check(to).ok ? to : -1;
  }

  /** Every tile the line may step onto now. */
  legalMoves(): number[] {
    const moves: number[] = [];
    for (let d = 0; d < 4; d++) {
      const to = this.legalTarget(d as Dir);
      if (to >= 0) moves.push(to);
    }
    return moves;
  }

  /** No legal move and the island is not fully lit: the player has to step back. */
  isStuck(): boolean {
    return !this.isComplete() && this.legalMoves().length === 0;
  }

  /**
   * Tiles the line can no longer reach: uncovered land that covered tiles and sea have cut off
   * from the head. If there are any, the island cannot be finished from here whatever the
   * mirrors, bridges and fog allow (they only ever remove moves). The board uses this to show a
   * doomed line at once instead of many steps later. It is a certain "no", never a "yes": an empty
   * result does not promise that the line can still be finished.
   */
  stranded(): number[] {
    const board = this.board;
    if (this.isComplete()) return [];
    const reached = new Uint8Array(board.size);
    const stack: number[] = [this.head];
    reached[this.head] = 1;
    while (stack.length) {
      const cell = stack.pop()!;
      for (let d = 0; d < 4; d++) {
        const next = board.neighbours[cell * 4 + d]!;
        if (next < 0 || reached[next] || this.visited[next]) continue;
        reached[next] = 1;
        stack.push(next);
      }
    }
    const cut: number[] = [];
    for (let cell = 0; cell < board.size; cell++) {
      if (board.land[cell] && !this.visited[cell] && !reached[cell]) cut.push(cell);
    }
    return cut;
  }

  /** Extend the line onto `to`. The move must be legal (call check() first); throws otherwise. */
  push(to: number): StepEffects {
    const verdict = this.check(to);
    if (!verdict.ok) throw new Error(`Illegal step onto ${to}: ${verdict.reason}`);
    const board = this.board;
    const dir = board.dirBetween(this.head, to) as Dir;
    this.path.push(to);
    this.dirs.push(dir);
    this.visited[to] = 1;

    let lanternOrdinal: number | null = null;
    const fogLifted: number[] = [];
    const lantern = board.lanternIndex[to]!;
    if (lantern >= 0) {
      this.litLanterns++;
      lanternOrdinal = this.litLanterns;
      for (const c of board.glow[lantern]!) {
        if (this.lightCount[c] === 0 && board.fog[c] === 1) fogLifted.push(c);
        this.lightCount[c] = this.lightCount[c]! + 1;
      }
    }
    return { cell: to, dir, feature: board.feature(to), lanternOrdinal, fogLifted, complete: this.isComplete() };
  }

  /** Take the last tile off the line. Returns null when only the keeper's tile is left. */
  pop(): PopEffects | null {
    if (this.path.length <= 1) return null;
    const board = this.board;
    const cell = this.path.pop()!;
    this.dirs.pop();
    this.visited[cell] = 0;

    const fogReturned: number[] = [];
    const lantern = board.lanternIndex[cell]!;
    if (lantern >= 0) {
      this.litLanterns--;
      for (const c of board.glow[lantern]!) {
        this.lightCount[c] = this.lightCount[c]! - 1;
        if (this.lightCount[c] === 0 && board.fog[c] === 1) fogReturned.push(c);
      }
    }
    return { cell, lanternUnlit: lantern >= 0, fogReturned };
  }

  /** Replay a saved path onto a fresh line. Stops at the first illegal step and returns how many tiles were applied. */
  replay(path: readonly number[]): number {
    if (path.length === 0 || path[0] !== this.board.start) return 1;
    for (let i = 1; i < path.length; i++) {
      if (!this.check(path[i]!).ok) return this.path.length;
      this.push(path[i]!);
    }
    return this.path.length;
  }
}

/** Is `path` a complete, legal line for this level? Used by tests and to validate stored data. */
export function isSolution(level: Level, path: readonly number[]): boolean {
  const board = new Board(level);
  if (path.length !== board.landCount) return false;
  const line = new Line(board);
  return line.replay(path) === board.landCount && line.isComplete();
}

/** Mechanics present on a level, in a fixed order. */
export function mechanicsOf(level: Level): Array<'mirror' | 'fog' | 'bridge'> {
  const out: Array<'mirror' | 'fog' | 'bridge'> = [];
  if (level.mirrors.length) out.push('mirror');
  if (level.fog.length) out.push('fog');
  if (level.bridges.length) out.push('bridge');
  return out;
}
