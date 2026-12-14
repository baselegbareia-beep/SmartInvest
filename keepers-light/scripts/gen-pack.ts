import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { packLevel, unpackLevel, type PackedLevel } from '../src/core/codec';
import { gradeLevel } from '../src/core/difficulty';
import { generateCandidate } from '../src/core/generator';
import type { Recipe } from '../src/core/recipes';
import { Board, isSolution, Line, mechanicsOf } from '../src/core/rules';
import { solve } from '../src/core/solver';
import type { Level } from '../src/core/types';

/**
 * The workbench for src/data/first-nights.json, the 24 hand-checked boards: the four boards of the
 * first night, the seventeen boards that open Night Watch, and the three peaks of its laps
 * (levelSource.ts plays the Night Watch boards in the order PACK_ORDER).
 *
 * The boards are chosen and adjusted by hand; this script only searches, draws and verifies.
 *
 *   npm run gen:pack -- --check      verify the committed file; exits 1 on any fault
 *   npm run gen:pack -- --list       draw the committed boards with their grades
 *   npm run gen:pack -- --regrade    recompute every stored grade after a hand edit, rewrite the file
 *   npm run gen:pack -- [search]     draw candidates, one per seed, with a line to paste into the file
 *
 * Search options:
 *   --w 5 --h 5              the box (default 4x4)
 *   --coverage 80            land as a percentage of the box (default 85; ignored with --shape)
 *   --shape "..../.~~./...." a hand-drawn silhouette, rows separated by '/', '~' for sea
 *   --lanterns 3             (default 2)
 *   --seeds 1..40            seeds to try (default 1..20)
 *   --wins 60..119           keep only candidates whose casual wins (of 200) fall in this range
 */

const FILE = fileURLToPath(new URL('../src/data/first-nights.json', import.meta.url));
/** The boards of the file, in order. */
const IDS: readonly string[] = [
  ...[1, 2, 3, 4].map((n) => `ftue-${n}`),
  ...Array.from({ length: 17 }, (_, i) => `pack-${i + 4}`),
  ...[1, 2, 3].map((n) => `peak-${n}`),
];
/** A grade that only fills the place: --regrade never reads the stored grade, so a board pasted in by hand may carry any. */
const NO_GRADE = [0, 0, 0, 0, 0, 0, 0, 0, 0];

function option(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 ? process.argv[at + 1] : undefined;
}

function range(text: string | undefined, fallback: [number, number]): [number, number] {
  if (!text) return fallback;
  const [from, to] = text.split('..').map(Number);
  if (!Number.isInteger(from) || (to !== undefined && !Number.isInteger(to))) throw new Error(`Not a range: ${text}`);
  return [from!, to ?? from!];
}

function readPack(): PackedLevel[] {
  return (JSON.parse(readFileSync(FILE, 'utf8')) as { boards: PackedLevel[] }).boards;
}

function writePack(boards: PackedLevel[]): void {
  writeFileSync(FILE, `{\n"boards": [\n${boards.map((board) => JSON.stringify(board)).join(',\n')}\n]\n}\n`);
}

/** The island next to the order in which the reference line visits it (0-9, then a-z). */
function draw(level: Level): string {
  const packed = packLevel(level);
  const order: string[] = new Array<string>(level.w * level.h).fill('~');
  level.solution.forEach((cell, step) => {
    order[cell] = step.toString(36);
  });
  return packed.rows.map((row, y) => `    ${row}    ${order.slice(y * level.w, (y + 1) * level.w).join('')}`).join('\n');
}

function gradeLine(level: Level): string {
  const g = level.grade;
  return `${g.tier}, casual wins ${g.casualWins}/${g.playouts}, two-ahead ${g.carefulWins}/100, corners-first ${g.thumbWins}/100, ${g.solutions}${g.solutionsCapped ? '+' : ''} solutions, ${g.forcedSteps} forced steps, ${g.cells} tiles, ${level.lanterns.length} lanterns`;
}

function search(): void {
  const w = Number(option('w') ?? 4);
  const h = Number(option('h') ?? 4);
  const shape = option('shape')?.split('/');
  const [firstSeed, lastSeed] = range(option('seeds'), [1, 20]);
  const [minWins, maxWins] = range(option('wins'), [0, 200]);
  const recipe: Recipe = {
    w,
    h,
    coverage: Number(option('coverage') ?? 85),
    lanterns: Number(option('lanterns') ?? 2),
    mirrors: 0,
    bridges: 0,
    fog: 0,
    tiers: [],
    attempts: 1,
    ...(shape ? { shape } : {}),
  };
  let shown = 0;
  for (let seed = firstSeed; seed <= lastSeed; seed++) {
    const level = generateCandidate(recipe, seed, 0, 'candidate');
    if (!level || level.grade.casualWins < minWins || level.grade.casualWins > maxWins) continue;
    shown++;
    console.log(`seed ${seed}: ${gradeLine(level)}`);
    console.log(draw(level));
    console.log(`    ${JSON.stringify(packLevel(level))}\n`);
  }
  console.log(`${shown} candidates from seeds ${firstSeed}..${lastSeed}`);
}

function list(): void {
  readPack().forEach((packed, i) => {
    const level = unpackLevel(packed);
    console.log(`${String(i + 1).padStart(2)}  ${level.id}  ${level.w}x${level.h}: ${gradeLine(level)}`);
    console.log(`${draw(level)}\n`);
  });
}

function regrade(): void {
  const boards = readPack().map((packed) => {
    const level = unpackLevel({ ...packed, grade: NO_GRADE });
    return packLevel({ ...level, grade: gradeLevel(level) });
  });
  writePack(boards);
  console.log(`Regraded ${boards.length} boards in ${FILE}`);
}

/** A silhouette in the one of its eight rotations and reflections that sorts first, so equal shapes compare equal. */
function canonicalSilhouette(level: Level): string {
  const { w, h, land } = level;
  const variants: string[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const swap = turn >= 4;
    const flipX = (turn & 1) === 1;
    const flipY = (turn & 2) === 2;
    const rows: string[] = [];
    for (let y = 0; y < (swap ? w : h); y++) {
      let row = '';
      for (let x = 0; x < (swap ? h : w); x++) {
        const sx = flipX ? (swap ? h : w) - 1 - x : x;
        const sy = flipY ? (swap ? w : h) - 1 - y : y;
        row += land[swap ? sx * w + sy : sy * w + sx] ? '#' : '~';
      }
      rows.push(row);
    }
    variants.push(rows.join('/'));
  }
  return variants.sort()[0]!;
}

/** Every walk from the keeper, followed to its end: whether each one covers the island, and the tiles the complete ones end on. */
interface Walks {
  /** True when every walk covers the island, whatever the player does: the board cannot be lost. */
  allFinish: boolean;
  /** The last tiles of the complete walks. */
  ends: Set<number>;
}

/**
 * Walks the whole tree of lines from the keeper (a few hundred on a board of first-night size):
 * counted exactly, where the casual walker's wins would only say that a careful player does not lose.
 */
function everyWalk(level: Level): Walks {
  const line = new Line(new Board(level));
  const walks: Walks = { allFinish: true, ends: new Set() };
  const explore = (): void => {
    if (line.isComplete()) {
      walks.ends.add(line.head);
      return;
    }
    const moves = line.legalMoves();
    if (moves.length === 0) walks.allFinish = false;
    for (const to of moves) {
      line.push(to);
      explore();
      line.pop();
    }
  };
  explore();
  return walks;
}

function check(): void {
  const faults: string[] = [];
  const boards = readPack();
  if (boards.length !== IDS.length) faults.push(`expected ${IDS.length} boards, found ${boards.length}`);

  const silhouettes = new Map<string, string>();
  boards.forEach((packed, i) => {
    const number = i + 1;
    const fault = (what: string): void => {
      faults.push(`board ${number} (${packed.id}): ${what}`);
    };
    let level: Level;
    try {
      level = unpackLevel(packed);
    } catch (error) {
      fault(error instanceof Error ? error.message : String(error));
      return;
    }

    const wantedId = IDS[i];
    if (level.id !== wantedId) fault(`id should be ${wantedId ?? 'absent: there is no such board'}`);
    if (mechanicsOf(level).length > 0) fault('base rules only: no mirrors, bridges or fog');
    if (!isSolution(level, level.solution)) fault('the stored solution is not a legal complete line');
    const solved = solve(level);
    if (!solved.first || !isSolution(level, solved.first)) fault('the solver finds no solution');
    if (JSON.stringify(gradeLevel(level)) !== JSON.stringify(level.grade)) fault('stored grade differs from the recomputed grade (run --regrade)');

    const g = level.grade;
    const lanterns = level.lanterns.length;
    if (number === 1) {
      if (level.w !== 3 || level.h !== 3 || g.cells !== 9) fault('must be the full 3x3 box');
      if (level.start !== 4) fault('the keeper must stand in the centre');
      // The ghost walks the reference line: its first step lights the lantern, long before the win.
      if (lanterns !== 1 || level.solution[1] !== level.lanterns[0]) fault('must have one lantern, on the first step of the reference line');
      const walks = everyWalk(level);
      if (!walks.allFinish) fault('must be impossible to lose: every walk from the keeper has to finish');
      if (walks.ends.has(level.lanterns[0]!)) fault('no walk may end on the lantern: it lights on the way, never as the last tile');
    } else if (number === 2) {
      if (level.w !== 4 || level.h !== 4 || g.cells < 12) fault('must be 12 to 16 tiles in a 4x4 box');
      if (lanterns !== 2) fault('must have 2 lanterns');
      // It is shown with no button and no caption, before Undo has been taught (board 3 teaches it).
      if (!everyWalk(level).allFinish) fault('must be impossible to lose: every walk from the keeper has to finish');
    } else if (number === 3) {
      if (level.w !== 4 || (level.h !== 4 && level.h !== 5)) fault('must sit in a 4x4 or 4x5 box');
      if (lanterns < 2 || lanterns > 3) fault('must have 2 or 3 lanterns');
      if (g.casualWins < 50 || g.casualWins > 110) fault('casual wins must be between 50 and 110');
    } else if (number === 4) {
      // The first real puzzle, played with the daily's controls: it can be lost (one solution is
      // fine), wandering lights it now and then, and neither two moves of care nor the
      // corners-first habit is enough on their own.
      if (level.w * level.h !== 20 || Math.min(level.w, level.h) !== 4) fault('must sit in a 4x5 or 5x4 box');
      if (lanterns !== 3) fault('must have 3 lanterns');
      if (g.casualWins < 50 || g.casualWins > 120) fault('casual wins must be between 50 and 120 of 200');
      if (g.carefulWins > 60) fault('the two-ahead player may win at most 60 of 100');
      if (g.thumbWins > 50) fault('the corners-first player may win at most 50 of 100');
    } else {
      if (level.w < 4 || level.h < 4 || level.w > 5 || level.h > 5) fault('must sit in a 4x4 to 5x5 box');
      if (lanterns < 2 || lanterns > 4) fault('must have 2 to 4 lanterns');
      if (level.id.startsWith('peak-')) {
        // The fourth board of a Night Watch lap: a plan is needed, and there are few ways through.
        if (g.carefulWins > 45) fault('a peak: the two-ahead player may win at most 45 of 100');
        if (g.thumbWins > 30) fault('a peak: the corners-first player may win at most 30 of 100');
        if (g.solutionsCapped || g.solutions > 3) fault('a peak: at most 3 solutions');
      }
    }
    if (number >= 4) {
      const silhouette = canonicalSilhouette(level);
      const twin = silhouettes.get(silhouette);
      if (twin) fault(`same silhouette as ${twin}`);
      silhouettes.set(silhouette, level.id);
    }
  });

  if (faults.length > 0) {
    for (const line of faults) console.error(`FAULT  ${line}`);
    process.exit(1);
  }
  console.log(`${boards.length} boards verified: in order, unpacked, solution legal, solved independently, grades match, the rules of the first night and of the peaks hold, no silhouette twice.`);
}

if (process.argv.includes('--check')) check();
else if (process.argv.includes('--list')) list();
else if (process.argv.includes('--regrade')) regrade();
else search();
