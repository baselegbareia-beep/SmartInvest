import { describe, expect, it } from 'vitest';
import { packLevel, unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { generateLevel } from '../../../src/core/generator';
import { dailyRecipe, dailySeed } from '../../../src/core/recipes';

const SAMPLE: PackedLevel = {
  id: 'sample',
  w: 4,
  h: 3,
  rows: ['K.o~', '/=\\.', '~|o.'],
  fog: [7, 3 + 4 * 2],
  sol: 'E',
  seed: 4000000000,
  grade: [2, 77, 46, 200, 12, 1, 9, 63, 41],
};

function broken(change: (packed: Record<string, unknown>) => void): PackedLevel {
  const copy = JSON.parse(JSON.stringify(SAMPLE)) as Record<string, unknown>;
  change(copy);
  return copy as unknown as PackedLevel;
}

describe('codec', () => {
  it('unpacks every kind of tile, the fog, the solution and the grade', () => {
    const level = unpackLevel(SAMPLE);
    expect(level).toEqual({
      id: 'sample',
      w: 4,
      h: 3,
      land: [1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1],
      start: 0,
      lanterns: [2, 10],
      mirrors: [
        { cell: 4, kind: '/' },
        { cell: 6, kind: '\\' },
      ],
      bridges: [
        { cell: 5, axis: 'h' },
        { cell: 9, axis: 'v' },
      ],
      fog: [7, 11],
      solution: [0, 1],
      seed: 4000000000,
      grade: { tier: 'medium', difficulty: 77, casualWins: 46, playouts: 200, carefulWins: 63, thumbWins: 41, solutions: 12, solutionsCapped: true, forcedSteps: 9, cells: 10 },
    });
  });

  it('packs back to the same compact form, key for key', () => {
    expect(JSON.stringify(packLevel(unpackLevel(SAMPLE)))).toBe(JSON.stringify(SAMPLE));
  });

  it('leaves the fog key out when there is no fog', () => {
    const packed = packLevel(unpackLevel(broken((p) => delete p.fog)));
    expect('fog' in packed).toBe(false);
    expect(Object.keys(packed)).toEqual(['id', 'w', 'h', 'rows', 'sol', 'seed', 'grade']);
  });

  it('round-trips generated boards of every mechanic mix exactly', () => {
    for (const night of [1, 3, 8, 12, 15, 19, 22, 28, 35, 42, 49, 77, 140]) {
      const level = generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`);
      const packed = packLevel(level);
      expect(unpackLevel(packed), `night ${night}`).toEqual(level);
      expect(unpackLevel(JSON.parse(JSON.stringify(packed)) as PackedLevel)).toEqual(level);
    }
  });

  it('writes the solution as moves from the keeper', () => {
    const level = unpackLevel({ ...SAMPLE, rows: ['K..', '...'], w: 3, h: 2, fog: undefined, sol: 'EESWW' });
    expect(level.solution).toEqual([0, 1, 2, 5, 4, 3]);
    expect(packLevel(level).sol).toBe('EESWW');
  });

  it('rejects malformed data with an error that names the level and the fault', () => {
    const cases: [string, PackedLevel, RegExp][] = [
      ['not an object', null as unknown as PackedLevel, /not an object/],
      ['no id', broken((p) => delete p.id), /id must be/],
      ['bad width', broken((p) => (p.w = 0)), /'sample'.*w and h/],
      ['fractional height', broken((p) => (p.h = 2.5)), /w and h/],
      ['missing row', broken((p) => (p.rows = ['K.o~', '/=\\.'])), /expected 3 rows/],
      ['short row', broken((p) => (p.rows = ['K.o~', '/=\\', '~|o.'])), /row 1 must be a string of 4/],
      ['unknown tile', broken((p) => (p.rows = ['K.o~', '/=X.', '~|o.'])), /unknown tile 'X' in row 1/],
      ['no keeper', broken((p) => (p.rows = ['..o~', '/=\\.', '~|o.'])), /no keeper/],
      ['two keepers', broken((p) => (p.rows = ['K.o~', '/=\\K', '~|o.'])), /more than one keeper/],
      ['fog on sea', broken((p) => (p.fog = [3])), /fog must lie on land/],
      ['fog off the board', broken((p) => (p.fog = [99])), /fog must lie on land/],
      ['fog on the keeper', broken((p) => (p.fog = [0])), /keeper cannot be under fog/],
      ['fog listed twice', broken((p) => (p.fog = [7, 7])), /fogged twice/],
      ['fog not a list', broken((p) => (p.fog = 'none')), /fog must be a list/],
      ['sol not a string', broken((p) => (p.sol = 5)), /sol must be a string/],
      ['sol with a bad letter', broken((p) => (p.sol = 'EX')), /unknown move 'X'/],
      ['sol into the sea', broken((p) => (p.sol = 'EEE')), /sol leaves the island/],
      ['sol off the board', broken((p) => (p.sol = 'N')), /sol leaves the island/],
      ['negative seed', broken((p) => (p.seed = -1)), /seed must be/],
      ['seed too large', broken((p) => (p.seed = 2 ** 32)), /seed must be/],
      ['short grade', broken((p) => (p.grade = [1, 2, 3])), /grade must be nine/],
      ['grade of the old seven numbers', broken((p) => (p.grade = [2, 77, 46, 200, 12, 1, 9])), /grade must be nine/],
      ['fractional grade', broken((p) => (p.grade = [2, 77.5, 46, 200, 12, 1, 9, 63, 41])), /grade must be nine/],
      ['negative look-ahead wins', broken((p) => (p.grade = [2, 77, 46, 200, 12, 1, 9, -1, 41])), /grade must be nine/],
      ['fractional look-ahead wins', broken((p) => (p.grade = [2, 77, 46, 200, 12, 1, 9, 63, 4.5])), /grade must be nine/],
      ['tier out of range', broken((p) => (p.grade = [5, 77, 46, 200, 12, 1, 9, 63, 41])), /tier out of range/],
      ['capped flag out of range', broken((p) => (p.grade = [2, 77, 46, 200, 12, 2, 9, 63, 41])), /solutionsCapped must be 0 or 1/],
    ];
    for (const [name, packed, message] of cases) expect(() => unpackLevel(packed), name).toThrow(message);
  });
});
