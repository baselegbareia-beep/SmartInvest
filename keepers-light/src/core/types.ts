import type { DifficultyTier } from '../contracts/events';

/**
 * The data model of a puzzle. A level is plain JSON (see ./codec.ts for the compact form stored
 * in src/data): everything else in src/core is derived from it.
 *
 * Cells are numbered row-major: cell = y * w + x, with x growing east and y growing south.
 */

/** 0 north (up), 1 east, 2 south, 3 west. */
export type Dir = 0 | 1 | 2 | 3;

export const DIR_DX: readonly number[] = [0, 1, 0, -1];
export const DIR_DY: readonly number[] = [-1, 0, 1, 0];

/** '/' runs from the south-west corner to the north-east corner; '\\' from north-west to south-east. */
export type MirrorKind = '/' | '\\';

/** 'h': the bridge runs west-east. 'v': it runs north-south. */
export type BridgeAxis = 'h' | 'v';

export interface LevelGrade {
  tier: DifficultyTier;
  /** 0..100, higher is harder: 100 - round(100 * casualWins / playouts). */
  difficulty: number;
  /** How many of `playouts` seeded runs of the casual walker lit the whole board. */
  casualWins: number;
  playouts: number;
  /** How many of 100 seeded runs of the two-ahead player lit the whole board (difficulty.ts). */
  carefulWins: number;
  /** How many of 100 seeded runs of the corners-first player lit the whole board (difficulty.ts). */
  thumbWins: number;
  /** Distinct solutions found by the exact solver, counted up to its cap. */
  solutions: number;
  /** True when the real number may be higher: the cap was reached or the solver's node budget ran out. */
  solutionsCapped: boolean;
  /** Steps of the reference solution at which exactly one move was legal. */
  forcedSteps: number;
  cells: number;
}

export interface Level {
  /** 'ftue-1', 'pack-4', 'daily-12', 'watch-<code>'. */
  id: string;
  w: number;
  h: number;
  /** Row-major, length w * h. 1 = land (must be covered), 0 = sea. */
  land: number[];
  /** The keeper's tile, where the line starts. Always plain land, never fogged. */
  start: number;
  lanterns: number[];
  mirrors: { cell: number; kind: MirrorKind }[];
  bridges: { cell: number; axis: BridgeAxis }[];
  /** Tiles under fog. May include lanterns, mirrors and bridges, never the start. */
  fog: number[];
  /** One valid line, keeper first, covering every land tile. Used by hints, the ghost finger and tests. */
  solution: number[];
  seed: number;
  grade: LevelGrade;
}

export type Feature = 'plain' | 'lantern' | 'mirror' | 'bridge';

/**
 * What a hint shows. Hints are always free.
 *  - forward: the current line can still be finished; `cells` are the next tiles after the head.
 *  - step_back: it cannot; keep the first `keepLength` tiles of the line (step back to that tile),
 *    and `cells` are the tiles to take from there.
 */
export type Hint =
  | { kind: 'forward'; cells: number[] }
  | { kind: 'step_back'; keepLength: number; cells: number[] };
