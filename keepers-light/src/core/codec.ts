import type { DifficultyTier } from '../contracts/events';
import { TIERS } from './difficulty';
import { Code } from './rules';
import type { BridgeAxis, Level, MirrorKind } from './types';

/**
 * The compact form of a level, as stored in src/data. Rows are readable as a picture of the
 * island, which keeps the data files reviewable by eye and their diffs small.
 *
 * Unpacking gives the canonical Level: lanterns, mirrors, bridges and fog sorted by cell. The
 * generator emits the same order, so unpackLevel(packLevel(level)) is deep-equal to `level`.
 */
export interface PackedLevel {
  id: string;
  w: number;
  h: number;
  /** One string per row. '~' sea, '.' land, 'K' keeper, 'o' lantern, '/' and '\\' mirrors, '=' bridge west-east, '|' bridge north-south. */
  rows: string[];
  /** Cells under fog, if any. */
  fog?: number[];
  /** The reference solution as moves from the keeper: a string of N, E, S, W. */
  sol: string;
  seed: number;
  /** [tier index (0 gentle .. 4 expert), difficulty, casualWins, playouts, solutions, solutionsCapped 0|1, forcedSteps, carefulWins, thumbWins] */
  grade: number[];
}

const MOVES = 'NESW';
const TILE_OF_CODE: Record<number, string> = {
  [Code.Plain]: '.',
  [Code.Lantern]: 'o',
  [Code.MirrorSlash]: '/',
  [Code.MirrorBackslash]: '\\',
  [Code.BridgeH]: '=',
  [Code.BridgeV]: '|',
};

export function packLevel(level: Level): PackedLevel {
  const { w, h } = level;
  const tiles: string[] = level.land.map((isLand) => (isLand ? '.' : '~'));
  for (const cell of level.lanterns) tiles[cell] = TILE_OF_CODE[Code.Lantern]!;
  for (const m of level.mirrors) tiles[m.cell] = TILE_OF_CODE[m.kind === '/' ? Code.MirrorSlash : Code.MirrorBackslash]!;
  for (const b of level.bridges) tiles[b.cell] = TILE_OF_CODE[b.axis === 'h' ? Code.BridgeH : Code.BridgeV]!;
  tiles[level.start] = 'K';

  const rows: string[] = [];
  for (let y = 0; y < h; y++) rows.push(tiles.slice(y * w, (y + 1) * w).join(''));

  let sol = '';
  for (let i = 1; i < level.solution.length; i++) {
    const step = level.solution[i]! - level.solution[i - 1]!;
    sol += step === -w ? 'N' : step === 1 ? 'E' : step === w ? 'S' : 'W';
  }

  const g = level.grade;
  return {
    id: level.id,
    w,
    h,
    rows,
    ...(level.fog.length > 0 ? { fog: level.fog.slice().sort((a, b) => a - b) } : {}),
    sol,
    seed: level.seed,
    grade: [TIERS.indexOf(g.tier), g.difficulty, g.casualWins, g.playouts, g.solutions, g.solutionsCapped ? 1 : 0, g.forcedSteps, g.carefulWins, g.thumbWins],
  };
}

function fail(id: unknown, what: string): never {
  throw new Error(`Malformed level ${typeof id === 'string' ? `'${id}'` : '(no id)'}: ${what}`);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Rebuilds a Level from its packed form. Checks the shape of the data (sizes, characters, one
 * keeper, a solution that stays on the board, a well-formed grade) and throws an Error naming the
 * level and the fault. Whether the solution is LEGAL is a question for rules.isSolution.
 */
export function unpackLevel(packed: PackedLevel): Level {
  const p = packed as Partial<PackedLevel> | null;
  if (typeof p !== 'object' || p === null) fail(undefined, 'not an object');
  const { id, w, h, rows, sol, seed, grade } = p;
  if (typeof id !== 'string' || id.length === 0) fail(id, 'id must be a non-empty string');
  if (!isCount(w) || !isCount(h) || w < 1 || h < 1 || w * h > 4096) fail(id, 'w and h must be positive integers');
  if (!Array.isArray(rows) || rows.length !== h) fail(id, `expected ${h} rows`);

  const size = w * h;
  const land: number[] = new Array<number>(size).fill(0);
  const lanterns: number[] = [];
  const mirrors: { cell: number; kind: MirrorKind }[] = [];
  const bridges: { cell: number; axis: BridgeAxis }[] = [];
  let start = -1;
  for (let y = 0; y < h; y++) {
    const row: unknown = rows[y];
    if (typeof row !== 'string' || row.length !== w) fail(id, `row ${y} must be a string of ${w} characters`);
    for (let x = 0; x < w; x++) {
      const cell = y * w + x;
      const tile = row[x]!;
      if (tile === '~') continue;
      land[cell] = 1;
      if (tile === '.') continue;
      if (tile === 'K') {
        if (start >= 0) fail(id, 'more than one keeper');
        start = cell;
      } else if (tile === 'o') lanterns.push(cell);
      else if (tile === '/' || tile === '\\') mirrors.push({ cell, kind: tile });
      else if (tile === '=') bridges.push({ cell, axis: 'h' });
      else if (tile === '|') bridges.push({ cell, axis: 'v' });
      else fail(id, `unknown tile '${tile}' in row ${y}`);
    }
  }
  if (start < 0) fail(id, 'no keeper');

  const fog: number[] = [];
  if (p.fog !== undefined) {
    if (!Array.isArray(p.fog)) fail(id, 'fog must be a list of cells');
    for (const cell of p.fog as unknown[]) {
      if (!isCount(cell) || cell >= size || !land[cell]) fail(id, 'fog must lie on land');
      if (cell === start) fail(id, 'the keeper cannot be under fog');
      if (fog.includes(cell)) fail(id, 'a cell is fogged twice');
      fog.push(cell);
    }
    fog.sort((a, b) => a - b);
  }

  if (typeof sol !== 'string') fail(id, 'sol must be a string of N, E, S, W');
  const solution: number[] = [start];
  let x = start % w;
  let y = (start - x) / w;
  for (const move of sol) {
    const dir = MOVES.indexOf(move);
    if (dir < 0) fail(id, `unknown move '${move}' in sol`);
    x += dir === 1 ? 1 : dir === 3 ? -1 : 0;
    y += dir === 2 ? 1 : dir === 0 ? -1 : 0;
    if (x < 0 || y < 0 || x >= w || y >= h || !land[y * w + x]) fail(id, 'sol leaves the island');
    solution.push(y * w + x);
  }

  if (!isCount(seed) || seed > 0xffffffff) fail(id, 'seed must be an unsigned 32-bit integer');
  if (!Array.isArray(grade) || grade.length !== 9 || !grade.every(isCount)) fail(id, 'grade must be nine non-negative integers');
  const [tierIndex, difficulty, casualWins, playouts, solutions, capped, forcedSteps, carefulWins, thumbWins] = grade as number[];
  const tier: DifficultyTier | undefined = TIERS[tierIndex!];
  if (tier === undefined) fail(id, 'grade tier out of range');
  if (capped !== 0 && capped !== 1) fail(id, 'grade solutionsCapped must be 0 or 1');

  let cells = 0;
  for (const isLand of land) cells += isLand;
  return {
    id,
    w,
    h,
    land,
    start,
    lanterns,
    mirrors,
    bridges,
    fog,
    solution,
    seed,
    grade: {
      tier,
      difficulty: difficulty!,
      casualWins: casualWins!,
      playouts: playouts!,
      carefulWins: carefulWins!,
      thumbWins: thumbWins!,
      solutions: solutions!,
      solutionsCapped: capped === 1,
      forcedSteps: forcedSteps!,
      cells,
    },
  };
}
