import { describe, expect, it } from 'vitest';
import { GAME, type Mechanic } from '../../../src/config/game';
import type { WatchKey } from '../../../src/contracts/levels';
import {
  dailyMechanics,
  dailyRecipe,
  dailySeed,
  landTarget,
  MAX_CASUAL_WINS,
  MAX_WATCH_INDEX,
  mechanicsFromMask,
  mechanicsMask,
  normalizeWatchKey,
  WATCH_PACK_BOARDS,
  watchRecipe,
  watchSeed,
  weekdayOf,
} from '../../../src/core/recipes';
import * as coreTypes from '../../../src/core/types';
import { bodyOf, codeOf, countOf, sourceOf } from '../game/source';
import { fingerprint } from './helpers';

const ALL: Mechanic[] = ['mirror', 'fog', 'bridge'];

describe('daily mechanics by calendar', () => {
  it('nights 1-7 use the base rules', () => {
    for (let night = 1; night <= 7; night++) expect(dailyMechanics(night)).toEqual([]);
  });

  it('nights 8-14 have mirrors only', () => {
    for (let night = 8; night <= 14; night++) expect(dailyMechanics(night)).toEqual(['mirror']);
  });

  it('nights 15-21 have fog on every board, plus mirrors from Thursday', () => {
    expect([15, 16, 17].map(dailyMechanics)).toEqual([['fog'], ['fog'], ['fog']]);
    for (let night = 18; night <= 21; night++) expect(dailyMechanics(night)).toEqual(['mirror', 'fog']);
  });

  it('nights 22-28 have bridges on every board, plus one earlier mechanic from Thursday', () => {
    expect([22, 23, 24].map(dailyMechanics)).toEqual([['bridge'], ['bridge'], ['bridge']]);
    for (let night = 25; night <= 28; night++) {
      const mechanics = dailyMechanics(night);
      expect(mechanics).toHaveLength(2);
      expect(mechanics).toContain('bridge');
    }
    expect(new Set([25, 26, 27, 28].map((night) => dailyMechanics(night)[0]))).toEqual(new Set(['mirror', 'fog']));
  });

  it('no mechanic appears before its debut night, and each debuts on a Monday', () => {
    for (const mechanic of ALL) {
      const debut = GAME.mechanicDebutNight[mechanic];
      expect(weekdayOf(debut)).toBe(0);
      for (let night = 1; night < debut; night++) expect(dailyMechanics(night)).not.toContain(mechanic);
      expect(dailyMechanics(debut)).toEqual([mechanic]);
    }
  });

  it('from night 29: one mechanic Monday to Wednesday, two Thursday to Saturday, three on Sunday', () => {
    for (let night = 29; night <= 2000; night++) {
      const dow = weekdayOf(night);
      expect(dailyMechanics(night).length, `night ${night}`).toBe(dow < 3 ? 1 : dow < 6 ? 2 : 3);
    }
  });

  it('from night 29 every mechanic appears at least twice in any seven consecutive nights', () => {
    for (let first = 29; first <= 3000; first++) {
      const counts: Record<Mechanic, number> = { mirror: 0, fog: 0, bridge: 0 };
      for (let night = first; night < first + 7; night++) for (const m of dailyMechanics(night)) counts[m]++;
      for (const mechanic of ALL) expect(counts[mechanic], `${mechanic} in nights ${first}..${first + 6}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('the weekly deal varies from week to week', () => {
    const weeks = new Set<string>();
    for (let week = 4; week < 60; week++) {
      weeks.add([1, 2, 3, 4, 5, 6].map((day) => dailyMechanics(week * 7 + day).join('+')).join(' '));
    }
    expect(weeks.size).toBeGreaterThan(20);
  });

  it('always lists mechanics in the order mirror, fog, bridge', () => {
    for (let night = 1; night <= 500; night++) {
      const mechanics = dailyMechanics(night);
      expect(mechanics).toEqual(ALL.filter((m) => mechanics.includes(m)));
    }
  });

  it('treats nights below 1 and nonsense as night 1', () => {
    expect(dailyMechanics(0)).toEqual([]);
    expect(dailyRecipe(-5)).toEqual(dailyRecipe(1));
    expect(dailySeed(Number.NaN)).toBe(dailySeed(1));
    expect(dailyRecipe(8.7)).toEqual(dailyRecipe(8));
  });
});

describe('daily recipes', () => {
  const boxes = ['4x5', '5x5', '5x5', '5x6', '6x6', '6x6', '6x7'];

  it('grow from Monday to Sunday and never exceed 42 tiles', () => {
    for (let night = 1; night <= 800; night++) {
      const recipe = dailyRecipe(night);
      expect(`${recipe.w}x${recipe.h}`).toBe(boxes[weekdayOf(night)]);
      expect(recipe.coverage).toBeGreaterThanOrEqual(60);
      expect(recipe.coverage).toBeLessThanOrEqual(100);
      expect(landTarget(recipe.w, recipe.h, recipe.coverage)).toBeLessThanOrEqual(42);
      expect(recipe.attempts).toBeGreaterThan(0);
    }
  });

  it('want the tiers of the design, most wanted first', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((night) => dailyRecipe(night).tiers)).toEqual([
      ['gentle', 'easy'],
      ['easy', 'gentle'],
      ['easy', 'medium'],
      ['medium', 'easy'],
      ['medium'],
      ['medium', 'hard'],
      ['hard', 'medium', 'expert'],
    ]);
  });

  it('carry about one lantern per six tiles, between 3 and 7', () => {
    for (let night = 1; night <= 800; night++) {
      const recipe = dailyRecipe(night);
      const land = landTarget(recipe.w, recipe.h, recipe.coverage);
      expect(recipe.lanterns).toBeGreaterThanOrEqual(3);
      expect(recipe.lanterns).toBeLessThanOrEqual(7);
      expect(Math.abs(recipe.lanterns * 6 - land)).toBeLessThanOrEqual(6);
    }
  });

  it('ask for a mechanic exactly when the calendar has it', () => {
    for (let night = 1; night <= 800; night++) {
      const recipe = dailyRecipe(night);
      const mechanics = dailyMechanics(night);
      expect(recipe.mirrors > 0).toBe(mechanics.includes('mirror'));
      expect(recipe.fog > 0).toBe(mechanics.includes('fog'));
      expect(recipe.bridges > 0).toBe(mechanics.includes('bridge'));
    }
  });

  it('make the debut boards small, strict, and built around the newcomer', () => {
    expect(dailyRecipe(8)).toMatchObject({ w: 4, h: 5, mirrors: 2, fog: 0, bridges: 0, strict: true, tiers: ['gentle', 'easy'] });
    expect(dailyRecipe(15)).toMatchObject({ w: 4, h: 5, mirrors: 0, fog: 3, bridges: 0, strict: true });
    expect(dailyRecipe(22)).toMatchObject({ w: 4, h: 5, mirrors: 0, fog: 0, bridges: 1, strict: true });
    expect(dailyRecipe(29).strict).toBeUndefined();
    expect(dailyRecipe(1).strict).toBeUndefined();
  });

  it('never hold a tier out: the second wanted tier of a night becomes acceptable after two attempts, as ever', () => {
    for (let night = 1; night <= 800; night++) expect(dailyRecipe(night).tierPatience, `night ${night}`).toBeUndefined();
  });

  it('cap the casual walker at 180 wins of 200 on every night, debut nights included', () => {
    expect(MAX_CASUAL_WINS).toBe(180);
    for (let night = 1; night <= 800; night++) expect(dailyRecipe(night).maxWins, `night ${night}`).toBe(MAX_CASUAL_WINS);
  });

  it('give every night its own seed', () => {
    const seeds = new Set<number>();
    for (let night = 1; night <= 5000; night++) seeds.add(dailySeed(night));
    expect(seeds.size).toBe(5000);
    expect(dailySeed(1)).toBe(dailySeed(1));
  });
});

describe('Night Watch recipes', () => {
  const key = (index: number, extra: Partial<WatchKey> = {}): WatchKey => ({ seedBase: 123456789, index, mechanics: ALL, curve: 'saw', ...extra });

  it('the pack covers boards 0 to 16', () => {
    expect(WATCH_PACK_BOARDS).toBe(17);
  });

  const boxOf = (r: { w: number; h: number }): string => `${r.w}x${r.h}`;
  /** Lowest and highest coverage a slot asks for in a lap, over many runs. */
  const coverageRange = (lap: number, pos: number, mechanics: Mechanic[], accept: (mechanicsOnBoard: number) => boolean = () => true): [number, number] => {
    let low = 100;
    let high = 0;
    for (let seedBase = 1; seedBase <= 600; seedBase++) {
      const r = watchRecipe(key(17 + lap * 5 + pos, { seedBase, mechanics }));
      if (!accept(Number(r.mirrors > 0) + Number(r.fog > 0) + Number(r.bridges > 0))) continue;
      low = Math.min(low, r.coverage);
      high = Math.max(high, r.coverage);
    }
    return [low, high];
  };

  it('saw: three easy boards, one hard, then a breather one size smaller (plan-8)', () => {
    for (let lap = 0; lap < 12; lap++) {
      const recipes = [0, 1, 2, 3, 4].map((pos) => watchRecipe(key(17 + lap * 5 + pos)));
      expect(recipes.map((r) => r.tiers)).toEqual([
        ['easy', 'gentle'],
        ['easy', 'gentle'],
        ['easy', 'gentle'],
        ['hard', 'medium'],
        ['gentle', 'easy'],
      ]);
      const box = lap < 2 ? '5x5' : lap < 5 ? '5x6' : '6x6';
      const smaller = lap < 2 ? '4x5' : lap < 5 ? '5x5' : '5x6';
      expect(recipes.map(boxOf)).toEqual([box, box, box, box, smaller]);
    }
  });

  it('saw: the peak holds out for hard as long as there are attempts, and no other board of the lap does', () => {
    for (let lap = 0; lap < 12; lap++) {
      for (const mechanics of [[], ['fog'], ALL] as Mechanic[][]) {
        const recipes = [0, 1, 2, 3, 4].map((pos) => watchRecipe(key(17 + lap * 5 + pos, { mechanics })));
        expect(recipes.map((r) => r.attempts)).toEqual([64, 64, 64, 64, 64]);
        expect(recipes.map((r) => r.tierPatience)).toEqual([undefined, undefined, undefined, 64, undefined]);
      }
    }
  });

  it('saw: the three easy boards take a fuller island each, inside the band where the box stays easy', () => {
    const bands: [number, [number, number][]][] = [
      [0, [[64, 72], [68, 76], [72, 80]]],
      [3, [[60, 67], [63, 70], [66, 73]]],
      [7, [[60, 66], [62, 68], [64, 70]]],
    ];
    for (const [lap, expected] of bands) {
      for (const mechanics of [[], ALL] as Mechanic[][]) {
        expect([0, 1, 2].map((pos) => coverageRange(lap, pos, mechanics)), `lap ${lap}`).toEqual(expected);
      }
    }
  });

  it('saw: the breather takes the lightest island of its smaller box', () => {
    expect([0, 3, 7].map((lap) => coverageRange(lap, 4, ALL))).toEqual([[76, 88], [64, 72], [60, 67]]);
  });

  it('saw: the peak takes an open island, a little less land the more mechanics it carries, and never the whole box', () => {
    const bands: [number, [number, number][]][] = [
      [0, [[82, 90], [84, 92], [82, 90]]],
      [3, [[82, 90], [80, 88], [76, 84]]],
      [7, [[80, 88], [76, 84], [72, 80]]],
    ];
    for (const [lap, expected] of bands) {
      expect([0, 1, 2].map((count) => coverageRange(lap, 3, ALL, (onBoard) => onBoard === count)), `lap ${lap}`).toEqual(expected);
      expect(coverageRange(lap, 3, []), `lap ${lap}, base rules`).toEqual(expected[0]);
    }
    for (let index = 20; index < 2000; index += 5) {
      const r = watchRecipe(key(index, { seedBase: index * 31 }));
      expect(r.w * r.h - landTarget(r.w, r.h, r.coverage), `board ${index}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('linear: easy for laps 0-1, medium for laps 2-5, then medium and hard alternating, with no breather', () => {
    const first = (index: number): string => watchRecipe(key(index, { curve: 'linear' })).tiers[0]!;
    for (let index = 17; index < 27; index++) expect(first(index)).toBe('easy');
    for (let index = 27; index < 47; index++) expect(first(index)).toBe('medium');
    expect([47, 48, 49, 50, 51, 52].map(first)).toEqual(['medium', 'hard', 'medium', 'hard', 'medium', 'hard']);
    for (let lap = 0; lap < 10; lap++) {
      const sizes = new Set([0, 1, 2, 3, 4].map((pos) => {
        const r = watchRecipe(key(17 + lap * 5 + pos, { curve: 'linear' }));
        return `${r.w}x${r.h}`;
      }));
      expect(sizes).toEqual(new Set([lap < 2 ? '5x5' : lap < 5 ? '5x6' : '6x6']));
    }
  });

  it('linear: the other arm of the experiment is exactly what it was (pinned recipes, forty attempts, nothing held out)', () => {
    const recipes = [];
    for (let mask = 0; mask < 8; mask++) {
      for (let index = 17; index < 117; index++) {
        recipes.push(watchRecipe({ seedBase: 0x51ed0000 + mask * 977, index, mechanics: mechanicsFromMask(mask), curve: 'linear' }));
      }
    }
    expect(recipes.every((r) => r.attempts === 40 && r.tierPatience === undefined)).toBe(true);
    expect(recipes[0]).toEqual({ w: 5, h: 5, coverage: 72, lanterns: 3, mirrors: 0, fog: 0, bridges: 0, tiers: ['easy', 'gentle'], attempts: 40, maxWins: 180 });
    expect(fingerprint(JSON.stringify(recipes))).toBe(4072317581);
  });

  it('never grow past a 6x6 box', () => {
    for (const index of [17, 100, 1000, 50_000, 1_000_000, MAX_WATCH_INDEX]) {
      const r = watchRecipe(key(index));
      expect(r.w).toBeLessThanOrEqual(6);
      expect(r.h).toBeLessThanOrEqual(6);
    }
  });

  it('use only mechanics from the key: none to two per board, at most one on the first board of a lap and on the breather, about a quarter with none', () => {
    const used = (r: { mirrors: number; fog: number; bridges: number }): Mechanic[] =>
      ALL.filter((m) => (m === 'mirror' ? r.mirrors : m === 'fog' ? r.fog : r.bridges) > 0);
    let none = 0;
    let two = 0;
    const total = 2000;
    for (let i = 0; i < total; i++) {
      const index = 17 + i;
      const mechanics = used(watchRecipe(key(index, { seedBase: 1000 + (i % 7) })));
      expect(mechanics.length).toBeLessThanOrEqual(2);
      const pos = (index - 17) % 5;
      if (pos === 0 || pos === 4) expect(mechanics.length).toBeLessThanOrEqual(1);
      if (mechanics.length === 0) none++;
      if (mechanics.length === 2) two++;
    }
    expect(none / total).toBeGreaterThan(0.2);
    expect(none / total).toBeLessThan(0.3);
    expect(two).toBeGreaterThan(total / 10);

    for (let index = 17; index < 217; index++) {
      expect(used(watchRecipe(key(index, { mechanics: [] })))).toEqual([]);
      expect(used(watchRecipe(key(index, { mechanics: ['fog'] }))).every((m) => m === 'fog')).toBe(true);
      const pair = used(watchRecipe(key(index, { mechanics: ['mirror', 'bridge'] })));
      expect(pair).not.toContain('fog');
    }
  });

  it('use every mechanic of the key over a run', () => {
    const seen = new Set<string>();
    for (let index = 17; index < 117; index++) {
      const r = watchRecipe(key(index));
      if (r.mirrors) seen.add('mirror');
      if (r.fog) seen.add('fog');
      if (r.bridges) seen.add('bridge');
    }
    expect(seen.size).toBe(3);
  });

  it('carry 3 to 5 lanterns', () => {
    for (let index = 17; index < 400; index++) {
      const r = watchRecipe(key(index));
      expect(r.lanterns).toBeGreaterThanOrEqual(3);
      expect(r.lanterns).toBeLessThanOrEqual(5);
    }
  });

  it('cap the casual walker like the dailies do, on both curves and in every slot, the breather included', () => {
    for (const curve of ['saw', 'linear'] as const) {
      for (const index of [0, 17, 18, 19, 20, 21, 46, 400, 1_000_000, MAX_WATCH_INDEX]) {
        expect(watchRecipe(key(index, { curve })).maxWins, `${curve} ${index}`).toBe(MAX_CASUAL_WINS);
      }
    }
  });

  it('seeds depend on every part of the key and on nothing else', () => {
    const base = watchSeed(key(20));
    expect(watchSeed(key(20))).toBe(base);
    expect(watchSeed(key(21))).not.toBe(base);
    expect(watchSeed(key(20, { seedBase: 5 }))).not.toBe(base);
    expect(watchSeed(key(20, { curve: 'linear' }))).not.toBe(base);
    expect(watchSeed(key(20, { mechanics: ['fog'] }))).not.toBe(base);
    expect(watchSeed(key(20, { mechanics: ['bridge', 'fog', 'mirror'] }))).toBe(base);
  });
});

describe('watch key helpers', () => {
  it('normalise keys', () => {
    expect(normalizeWatchKey({ seedBase: -1, index: 3.7, mechanics: ['bridge', 'mirror', 'bridge'], curve: 'saw' })).toEqual({
      seedBase: 0xffffffff,
      index: 3,
      mechanics: ['mirror', 'bridge'],
      curve: 'saw',
    });
    expect(normalizeWatchKey({ seedBase: 1, index: -9, mechanics: [], curve: 'linear' }).index).toBe(0);
    expect(normalizeWatchKey({ seedBase: 1, index: Number.NaN, mechanics: [], curve: 'linear' }).index).toBe(0);
    expect(normalizeWatchKey({ seedBase: 1, index: 1e9, mechanics: [], curve: 'linear' }).index).toBe(MAX_WATCH_INDEX);
    expect(normalizeWatchKey({ seedBase: 1, index: 0, mechanics: [], curve: 'zigzag' as 'saw' }).curve).toBe('saw');
  });

  it('turn mechanics into a mask and back', () => {
    for (let mask = 0; mask < 8; mask++) expect(mechanicsMask(mechanicsFromMask(mask))).toBe(mask);
    expect(mechanicsFromMask(5)).toEqual(['mirror', 'bridge']);
    expect(mechanicsMask(['fog'])).toBe(2);
  });

  it('round the land target half up', () => {
    expect(landTarget(4, 5, 83)).toBe(17);
    expect(landTarget(6, 7, 100)).toBe(42);
    expect(landTarget(5, 5, 78)).toBe(20);
  });
});

/**
 * Review finding quality-6 (results/review-quality.md): `weekdayOf` was exercised by the tests
 * while the generator worked the weekday out again, inline, in two places, and `types.ts` exported
 * two names nothing used. A function only the tests call proves nothing about the boards; these
 * hold the generator to the tested one. They read source text (see ../game/source.ts for why).
 */
describe('one weekday function, and no export nothing uses (quality-6)', () => {
  const recipes = sourceOf('src/core/recipes.ts');

  it('the daily mechanics and the daily recipe ask weekdayOf, and nothing else divides by seven for a weekday', () => {
    const mechanics = codeOf(bodyOf(recipes, /\nexport function dailyMechanics\(night: number\): Mechanic\[\] \{/));
    const recipe = codeOf(bodyOf(recipes, /\nexport function dailyRecipe\(night: number\): Recipe \{/));
    expect(countOf(mechanics, /const dow = weekdayOf\(n\);/g)).toBe(1);
    expect(countOf(recipe, /const dow = weekdayOf\(n\);/g)).toBe(1);
    // The one remainder by seven left in the file is weekdayOf's own.
    expect(countOf(codeOf(recipes), /% 7\b/g)).toBe(1);
    expect(codeOf(bodyOf(recipes, /\nexport function weekdayOf\(night: number\): number \{/))).toMatch(/% 7;/);
  });

  it('src/core/types.ts exports the two direction tables and nothing else at run time', () => {
    expect(Object.keys(coreTypes).sort()).toEqual(['DIR_DX', 'DIR_DY']);
  });
});
