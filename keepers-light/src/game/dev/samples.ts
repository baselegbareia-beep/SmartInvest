import { isSolution } from '../../core/rules';
import type { Level, LevelGrade } from '../../core/types';

/**
 * Hand-written boards for the board harness. They are not part of the game: the real boards come
 * from the generator and the hand-checked pack. Each one exists to put something particular on
 * screen, and each is checked with the rules when the harness starts.
 *
 * Cells are row-major. In the drawings: K keeper, # land, . sea.
 */

/** The harness does not grade anything; the rules and the view never read these numbers. */
const NO_GRADE: LevelGrade = {
  tier: 'gentle',
  difficulty: 0,
  casualWins: 0,
  playouts: 0,
  carefulWins: 0,
  thumbWins: 0,
  solutions: 1,
  solutionsCapped: false,
  forcedSteps: 0,
  cells: 0,
};

function level(id: string, rows: string[], parts: Pick<Level, 'lanterns' | 'mirrors' | 'bridges' | 'fog' | 'solution'>): Level {
  const land: number[] = [];
  let start = -1;
  rows.forEach((row, y) => {
    Array.from(row).forEach((mark, x) => {
      land.push(mark === '.' ? 0 : 1);
      if (mark === 'K') start = y * row.length + x;
    });
  });
  return { id, w: rows[0].length, h: rows.length, land, start, seed: 0, grade: NO_GRADE, ...parts };
}

export const SAMPLES = {
  /** The very first board: nine tiles, the keeper in the middle, one lantern on the last tile. */
  first: level('sample-first', ['###', '#K#', '###'], {
    lanterns: [6],
    mirrors: [],
    bridges: [],
    fog: [],
    solution: [4, 3, 0, 1, 2, 5, 8, 7, 6],
  }),

  /** A 5 x 5 island with sea at the corners and three lanterns. */
  island: level('sample-island', ['.###.', '#####', '#K###', '####.', '.##..'], {
    lanterns: [2, 14, 21],
    mirrors: [],
    bridges: [],
    fog: [],
    solution: [11, 12, 7, 6, 1, 2, 3, 8, 9, 14, 13, 18, 17, 22, 21, 16, 15, 10, 5],
  }),

  /**
   * Both mirror kinds. The first step east lands on a '/' mirror, which sends the line north:
   * trying east or south from there is refused.
   */
  mirrors: level('sample-mirrors', ['####', '####', 'K###', '####', '####'], {
    lanterns: [1, 17],
    mirrors: [
      { cell: 9, kind: '/' },
      { cell: 3, kind: '\\' },
      { cell: 16, kind: '\\' },
    ],
    bridges: [],
    fog: [],
    solution: [8, 9, 5, 4, 0, 1, 2, 3, 7, 11, 15, 19, 18, 17, 16, 12, 13, 14, 10, 6],
  }),

  /**
   * Both bridge axes. After 12, 13, 8, 7 the bridge on 6 runs north-south and cannot be entered
   * from the east; the bridge on 18 is crossed westward and cannot be left to the south.
   */
  bridges: level('sample-bridges', ['#####', '#####', '##K##', '#####', '#####'], {
    lanterns: [4, 16, 24],
    mirrors: [],
    bridges: [
      { cell: 18, axis: 'h' },
      { cell: 22, axis: 'h' },
      { cell: 6, axis: 'v' },
      { cell: 10, axis: 'v' },
    ],
    fog: [],
    solution: [12, 13, 8, 7, 2, 3, 4, 9, 14, 19, 18, 17, 16, 11, 6, 1, 0, 5, 10, 15, 20, 21, 22, 23, 24],
  }),

  /** Fog that four lanterns clear in turn. The tile west of the keeper is fogged until the last of them is lit. */
  fog: level('sample-fog', ['#####', '#####', '#K###', '#####', '.###.'], {
    lanterns: [17, 14, 3, 6],
    mirrors: [],
    bridges: [],
    fog: [22, 23, 8, 9, 2, 7, 0, 5, 10],
    solution: [11, 12, 17, 16, 21, 22, 23, 18, 19, 14, 13, 8, 9, 4, 3, 2, 7, 6, 1, 0, 5, 10, 15],
  }),

  /** Four lanterns; the harness marks the one on 16 as carrying rare glass. */
  rare: level('sample-rare', ['.####', '#####', '###K#', '#####', '####.'], {
    lanterns: [4, 6, 16, 19],
    mirrors: [],
    bridges: [],
    fog: [],
    solution: [13, 14, 9, 4, 3, 8, 7, 2, 1, 6, 5, 10, 11, 12, 17, 16, 15, 20, 21, 22, 23, 18, 19],
  }),

  /** The largest board the game makes (6 x 7), with everything on it, a fogged mirror included. */
  big: level('sample-big', ['.####.', '######', '######', '###K##', '######', '######', '.####.'], {
    lanterns: [13, 28, 4, 40, 30],
    mirrors: [
      { cell: 25, kind: '\\' },
      { cell: 35, kind: '/' },
      { cell: 6, kind: '/' },
    ],
    bridges: [
      { cell: 27, axis: 'h' },
      { cell: 23, axis: 'v' },
      { cell: 12, axis: 'v' },
    ],
    fog: [22, 29, 35, 34, 10, 11, 24],
    solution: [
      21, 20, 14, 13, 19, 25, 26, 27, 28, 22, 16, 15, 9, 3, 4, 10, 11, 17, 23, 29, 35, 34, 40, 39, 33, 32, 38, 37, 31, 30, 24, 18, 12, 6, 7, 8,
      2, 1,
    ],
  }),

  /**
   * A full 6 x 7 board for cutting tiles off. Drag east from the keeper along its row (24 to 29)
   * and step south (35): the four rows above, 24 tiles, can no longer be reached. Among them are
   * lanterns, mirrors, bridges and fog, to see that all of them stay readable on a cut-off tile.
   */
  cut: level('sample-cut', ['######', '######', '######', '######', 'K#####', '######', '######'], {
    lanterns: [39, 21, 14, 3, 33],
    mirrors: [
      { cell: 12, kind: '/' },
      { cell: 17, kind: '/' },
      { cell: 6, kind: '\\' },
    ],
    bridges: [
      { cell: 20, axis: 'h' },
      { cell: 15, axis: 'h' },
      { cell: 9, axis: 'h' },
      { cell: 2, axis: 'h' },
    ],
    fog: [15, 16, 7, 8],
    solution: [
      24, 30, 36, 37, 38, 39, 40, 41, 35, 34, 33, 32, 31, 25, 26, 27, 28, 29, 23, 22, 21, 20, 19, 18, 12, 13, 14, 15, 16, 17, 11, 10, 9, 8, 7, 6, 0,
      1, 2, 3, 4, 5,
    ],
  }),

  /**
   * Every kind of tile, clear and under fog, on one board: a lantern (21), a mirror (19) and a
   * bridge (22) in the clear; a lantern (16), the rare lantern (12), a mirror (10), a bridge (7) and
   * two plain tiles (15, 11) under fog. The first step east lights the lantern on 21 and lifts the
   * fog from 15 and 16; the lantern on 16 lifts it from 10, 11 and 12, the one on 12 from 7.
   */
  fogged: level('sample-fogged', ['#####', '#####', '#####', '#####', 'K####'], {
    lanterns: [21, 16, 12, 3],
    mirrors: [
      { cell: 19, kind: '\\' },
      { cell: 10, kind: '/' },
    ],
    bridges: [
      { cell: 22, axis: 'h' },
      { cell: 7, axis: 'h' },
    ],
    fog: [16, 12, 10, 7, 15, 11],
    solution: [20, 21, 22, 23, 24, 19, 18, 17, 16, 15, 10, 11, 12, 13, 14, 9, 8, 7, 6, 5, 0, 1, 2, 3, 4],
  }),
} satisfies Record<string, Level>;

export type SampleName = keyof typeof SAMPLES;

/** The cell of the rare lantern on the 'rare' sample. */
export const RARE_CELL = 16;
/** The cell of the rare lantern on the 'fogged' sample: it stands under fog. */
export const FOGGED_RARE_CELL = 12;

/** Throws if a sample's reference line is not a legal, complete line for its own board. */
export function checkSamples(): void {
  for (const [name, sample] of Object.entries(SAMPLES)) {
    if (sample.start < 0) throw new Error(`Sample "${name}" has no keeper`);
    if (!isSolution(sample, sample.solution)) throw new Error(`Sample "${name}": the reference line does not solve the board`);
  }
}
