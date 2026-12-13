import { beforeAll, describe, expect, it } from 'vitest';
import type { Mechanic } from '../../../src/config/game';
import type { DifficultyTier } from '../../../src/contracts/events';
import { TIERS } from '../../../src/core/difficulty';
import { MAX_CASUAL_WINS, mechanicsFromMask } from '../../../src/core/recipes';
import { hash32 } from '../../../src/core/rng';
import { mechanicsOf } from '../../../src/core/rules';
import type { Level } from '../../../src/core/types';
import { generateWatchLevel } from '../../../src/core/watchBoard';

/**
 * The shape of a Night Watch lap on the saw curve, as the plan has it: three easy boards, one
 * hard, then a breather (review finding plan-8: the third board used to be medium in four laps of
 * five and the peak hard in two of five).
 *
 * This is the generator's real output, not the recipes: 240 seeded laps for each number of
 * mechanics the player can know (none, one, two, all three), a third of them in each box a lap can
 * have, 4,800 boards in all. Every one of the eight masks is in it: the three single mechanics and
 * the three pairs take turns.
 *
 * That is about forty seconds of generation, so each of the four rows has a test file of its own
 * (lap-*.test.ts) and they run side by side: about ten seconds each.
 */

const LAPS_PER_BOX = 80;

/** Laps by the box of their first four boards: laps 1-2 are 5x5, 3-5 are 5x6, later ones 6x6. */
const BOXES: readonly { box: string; breather: string; laps: readonly number[] }[] = [
  { box: '5x5', breather: '4x5', laps: [0, 1] },
  { box: '5x6', breather: '5x5', laps: [2, 3, 4] },
  { box: '6x6', breather: '5x6', laps: [5, 6, 9, 14, 40, 1000] },
];

/** What the player knows, by how many mechanics; the masks of a row take turns. */
const KNOWN: readonly { name: string; masks: readonly number[] }[] = [
  { name: 'base rules', masks: [0] },
  { name: 'one mechanic', masks: [1, 2, 4] },
  { name: 'two mechanics', masks: [3, 5, 6] },
  { name: 'all three', masks: [7] },
];

const LAP_SALT = 0x4c415001;

interface Lap {
  box: number;
  mask: number;
  boards: Level[];
}

function lapsOf(known: number): Lap[] {
  const laps: Lap[] = [];
  const masks = KNOWN[known]!.masks;
  BOXES.forEach(({ laps: numbers }, box) => {
    for (let i = 0; i < LAPS_PER_BOX; i++) {
      const mask = masks[i % masks.length]!;
      const lap = numbers[i % numbers.length]!;
      const seedBase = hash32(LAP_SALT, known, box, i);
      const mechanics: Mechanic[] = mechanicsFromMask(mask);
      laps.push({ box, mask, boards: [0, 1, 2, 3, 4].map((pos) => generateWatchLevel({ seedBase, index: 17 + lap * 5 + pos, mechanics, curve: 'saw' })) });
    }
  });
  return laps;
}

const tierAt = (lap: Lap, pos: number): DifficultyTier => lap.boards[pos]!.grade.tier;
const above = (tier: DifficultyTier, limit: DifficultyTier): boolean => TIERS.indexOf(tier) > TIERS.indexOf(limit);

/** Declares the tests of one row of KNOWN. */
export function describeLap(row: number): void {
  const { name, masks } = KNOWN[row]!;
  describe(`a Night Watch lap on the saw, player knows ${name}`, () => {
    let laps: Lap[] = [];

    beforeAll(() => {
      const t0 = performance.now();
      laps = lapsOf(row);
      const tally = [0, 1, 2, 3, 4].map((pos) => TIERS.map((tier) => laps.filter((lap) => tierAt(lap, pos) === tier).length).join('/'));
      console.info(`saw, ${name}: ${laps.length} laps in ${Math.round(performance.now() - t0)} ms; gentle/easy/medium/hard/expert per board of the lap: ${tally.join(' | ')}`);
    }, 120_000);

    it('is 240 laps, a third in each box, every mask of the row in every box', () => {
      expect(laps).toHaveLength(3 * LAPS_PER_BOX);
      BOXES.forEach(({ box, breather }, b) => {
        const here = laps.filter((lap) => lap.box === b);
        expect(here).toHaveLength(LAPS_PER_BOX);
        expect(new Set(here.map((lap) => lap.mask))).toEqual(new Set(masks));
        for (const lap of here) expect(lap.boards.map((board) => `${board.w}x${board.h}`)).toEqual([box, box, box, box, breather]);
      });
    });

    it('boards one to three are never above easy', () => {
      for (const pos of [0, 1, 2]) {
        const over = laps.filter((lap) => above(tierAt(lap, pos), 'easy')).map((lap) => `${lap.boards[pos]!.id}: ${tierAt(lap, pos)}`);
        expect(over, `board ${pos + 1} of the lap`).toEqual([]);
      }
    });

    it('boards one to three are easy far more often than gentle: a rest is what the fifth board is for', () => {
      for (const pos of [0, 1, 2]) {
        expect(laps.filter((lap) => tierAt(lap, pos) === 'easy').length, `board ${pos + 1} of the lap`).toBeGreaterThanOrEqual((laps.length * 3) / 4);
      }
    });

    it('board four is hard in at least 85% of laps in every box, never expert and never below medium', () => {
      const peaks = laps.map((lap) => tierAt(lap, 3));
      expect(peaks.filter((tier) => tier !== 'hard' && tier !== 'medium')).toEqual([]);
      BOXES.forEach(({ box }, b) => {
        const hard = laps.filter((lap) => lap.box === b && tierAt(lap, 3) === 'hard').length;
        expect(hard * 100, `${box}: ${hard} of ${LAPS_PER_BOX} peaks are hard`).toBeGreaterThanOrEqual(85 * LAPS_PER_BOX);
      });
    });

    it('board five, the breather, is never above easy and carries one mechanic at most, like board one', () => {
      expect(laps.filter((lap) => above(tierAt(lap, 4), 'easy')).map((lap) => lap.boards[4]!.id)).toEqual([]);
      for (const lap of laps) {
        expect(mechanicsOf(lap.boards[0]!).length, lap.boards[0]!.id).toBeLessThanOrEqual(1);
        expect(mechanicsOf(lap.boards[4]!).length, lap.boards[4]!.id).toBeLessThanOrEqual(1);
      }
    });

    it('the peak is the hardest board of its lap, and no board is a corridor or a blank box', () => {
      for (const lap of laps) {
        const wins = lap.boards.map((board) => board.grade.casualWins);
        expect(Math.min(...wins), lap.boards[3]!.id).toBe(wins[3]);
        expect(Math.max(...wins), lap.boards[0]!.id).toBeLessThanOrEqual(MAX_CASUAL_WINS);
        for (const board of lap.boards) expect(board.w * board.h - board.grade.cells, board.id).toBeGreaterThanOrEqual(2);
      }
    });

    it('uses only mechanics the player knows', () => {
      for (const lap of laps) {
        const known = mechanicsFromMask(lap.mask);
        for (const board of lap.boards) expect(mechanicsOf(board).every((mechanic) => known.includes(mechanic)), board.id).toBe(true);
      }
    });
  });
}
