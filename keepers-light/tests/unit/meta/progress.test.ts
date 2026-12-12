import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import { GLASSES } from '../../../src/content/cosmetics';
import type { SaveData, Stars } from '../../../src/contracts/save';
import {
  addPlayTime,
  dailiesLit,
  dailyResult,
  discover,
  discoveredMechanics,
  equipGlass,
  lastLitNight,
  markDayPlayed,
  markPageRead,
  noteSessionStart,
  playTimeToday,
  rareLanternFor,
  recordDaily,
  recordWatchSkipped,
  recordWatchSolved,
  resultForHouse,
  seasonFill,
  undiscovered,
  type DailyInput,
} from '../../../src/meta/progress';
import { newSave, parseSave } from '../../../src/meta/save';
import { reconcileStreak } from '../../../src/meta/streak';
import { DAY, HOUR, MINUTE, seededRandom } from './helpers';

const RULES = DEFAULT_TUNABLES.streak;
const START = GAME.launchEpochUtcMs;
const RARE_IDS = GLASSES.filter((glass) => glass.source.kind === 'rare').map((glass) => glass.id);
const WATCH_TUNING = { rareLanternChance: 0.16, rareLanternMinSolved: 2 };

function fresh(): SaveData {
  return newSave(START, seededRandom(42));
}

function daily(night: number, overrides: Partial<DailyInput> = {}): DailyInput {
  return {
    night,
    stars: 3,
    attempts: 1,
    undos: 0,
    hints: 0,
    timeMs: 40_000,
    lanterns: 3,
    cells: 16,
    path: [0, 1, 2, 3],
    nowMs: START + (night - 1) * DAY + 20 * HOUR,
    ...overrides,
  };
}

function watch(overrides: Partial<Parameters<typeof recordWatchSolved>[1]> = {}): Parameters<typeof recordWatchSolved>[1] {
  return { stars: 3, undos: 0, hints: 0, rareGlassId: null, tonight: 6, ownRun: true, ...overrides };
}

function expectStillValid(save: SaveData): void {
  const parsed = parseSave(JSON.stringify(save), START, seededRandom(1));
  expect(parsed.repairs).toEqual([]);
  expect(parsed.save).toEqual(save);
}

describe('recordDaily', () => {
  it('the first lit daily: result, line, page 1, house 1, streak 1, stats', () => {
    const save = fresh();
    save.daily.progress = { levelId: 'daily-6', path: [0, 1], undos: 1, hints: 0, attempts: 1, moves: 2, activeMs: 900 };
    const input = daily(6, { stars: 2, attempts: 2, undos: 2, hints: 0, timeMs: 51_234, lanterns: 4, cells: 20, path: [5, 6, 7] });
    const outcome = recordDaily(save, input, RULES);

    expect(outcome).toEqual({
      firstTime: true,
      result: { night: 6, stars: 2, attempts: 2, undos: 2, hints: 0, timeMs: 51_234, lanterns: 4, cells: 20, completedAt: input.nowMs },
      page: 1,
      house: 1,
      glasses: [],
      chapterComplete: false,
      streakBefore: { current: 0, best: 0, lastNight: null, freezes: 2, broken: null },
      streakAfter: { current: 1, best: 1, lastNight: 6, freezes: 2, broken: null },
      streakCounted: true,
      earnedFreeze: false,
      freezesUsed: 0,
    });
    expect(save.daily.results).toEqual({ '6': outcome.result });
    expect(save.daily.lastLine).toEqual({ night: 6, path: [5, 6, 7] });
    expect(save.daily.progress).toBeNull();
    expect(save.chapter).toEqual({ pages: 1, houses: 1, read: [] });
    expect(save.streak).toEqual(outcome.streakAfter);
    expect(save.stats).toMatchObject({ levelsCompleted: 1, cleanLines: 0, undos: 2, hints: 0 });
    expect(save.stats.daysPlayed).toEqual([Math.floor(input.nowMs / DAY)]);
    expectStillValid(save);
  });

  it('keeps its own copy of the line', () => {
    const save = fresh();
    const input = daily(1);
    recordDaily(save, input, RULES);
    input.path.push(99);
    expect(save.daily.lastLine!.path).toEqual([0, 1, 2, 3]);
  });

  it('the same night again changes nothing', () => {
    const save = fresh();
    const first = recordDaily(save, daily(6, { stars: 2, undos: 1 }), RULES);
    const before = JSON.stringify(save);
    const again = recordDaily(save, daily(6, { stars: 3, undos: 0, path: [9, 9, 9], nowMs: START + 30 * DAY }), RULES);

    expect(JSON.stringify(save)).toBe(before);
    expect(again).toEqual({
      firstTime: false,
      result: first.result,
      page: null,
      house: null,
      glasses: [],
      chapterComplete: false,
      streakBefore: first.streakAfter,
      streakAfter: first.streakAfter,
      streakCounted: false,
      earnedFreeze: false,
      freezesUsed: 0,
    });
  });

  it.each<[Stars, number]>([
    [3, 1],
    [2, 0],
    [1, 0],
  ])('%i stars adds %i clean line', (stars, clean) => {
    const save = fresh();
    recordDaily(save, daily(1, { stars, undos: 4, hints: 2 }), RULES);
    expect(save.stats).toMatchObject({ levelsCompleted: 1, cleanLines: clean, undos: 4, hints: 2 });
  });

  it('pages and houses follow the count of lit dailies, not the calendar', () => {
    const save = fresh();
    const nights = [3, 4, 9, 10, 40];
    const outcomes = nights.map((night) => recordDaily(save, daily(night), RULES));
    expect(outcomes.map((outcome) => outcome.page)).toEqual([1, 2, 3, 4, 5]);
    expect(outcomes.map((outcome) => outcome.house)).toEqual([1, 2, 3, 4, 5]);
    expect(dailiesLit(save)).toBe(5);
  });

  describe('a whole chapter and beyond', () => {
    const save = fresh();
    const outcomes = Array.from({ length: 35 }, (_, i) => recordDaily(save, daily(i + 1), RULES));

    it('opens pages 1 to 28 and lights houses 1 to 28, one per night', () => {
      const expected = Array.from({ length: 28 }, (_, i) => i + 1);
      expect(outcomes.slice(0, 28).map((outcome) => outcome.page)).toEqual(expected);
      expect(outcomes.slice(0, 28).map((outcome) => outcome.house)).toEqual(expected);
    });

    it('completes the chapter exactly once, on the 28th', () => {
      const completed = outcomes.map((outcome, i) => (outcome.chapterComplete ? i + 1 : 0)).filter((n) => n > 0);
      expect(completed).toEqual([GAME.chapterLength]);
    });

    it('later nights still record results and streak; page and house are null', () => {
      for (const outcome of outcomes.slice(28)) {
        expect(outcome).toMatchObject({ firstTime: true, page: null, house: null, chapterComplete: false, streakCounted: true, glasses: [] });
      }
      expect(save.chapter).toMatchObject({ pages: 28, houses: 28 });
      expect(dailiesLit(save)).toBe(35);
      expect(save.streak).toMatchObject({ current: 35, best: 35, lastNight: 35 });
      expect(save.stats.levelsCompleted).toBe(35);
      expect(save.daily.lastLine!.night).toBe(35);
    });

    it('grants milestone glass at 7 and 12 pages and at no other time', () => {
      const granted = outcomes.map((outcome, i) => [i + 1, outcome.glasses] as const).filter(([, glasses]) => glasses.length > 0);
      expect(granted).toEqual([
        [7, ['harbour']],
        [12, ['blue']],
      ]);
      expect(save.cosmetics).toEqual({ owned: ['amber', 'harbour', 'blue'], equipped: 'amber' });
    });

    it('milestones in the content file are the ones tested here', () => {
      const milestones = GLASSES.filter((glass) => glass.source.kind === 'milestone').map((glass) => [glass.id, glass.source.kind === 'milestone' ? glass.source.pages : 0]);
      expect(milestones).toEqual([
        ['harbour', 7],
        ['blue', 12],
      ]);
    });

    it('leaves a save that still validates', () => {
      expectStillValid(save);
    });
  });

  it('milestones count nights lit in total, so missed nights do not delay them', () => {
    const save = fresh();
    const nights = [1, 2, 10, 30, 31, 60, 100];
    const outcomes = nights.map((night) => recordDaily(save, daily(night), RULES));
    expect(outcomes[6]!.glasses).toEqual(['harbour']);
    expect(save.streak.current).toBe(1);
  });

  it('a milestone glass the player somehow owns already is not granted twice', () => {
    const save = fresh();
    save.cosmetics.owned.push('harbour');
    const outcomes = Array.from({ length: 8 }, (_, i) => recordDaily(save, daily(i + 1), RULES));
    expect(outcomes.flatMap((outcome) => outcome.glasses)).toEqual([]);
    expect(save.cosmetics.owned).toEqual(['amber', 'harbour']);
  });

  describe('streak', () => {
    it('reports the freeze earned on the seventh night in a row', () => {
      const save = fresh();
      save.streak.freezes = 1;
      const outcomes = Array.from({ length: 7 }, (_, i) => recordDaily(save, daily(i + 1), RULES));
      expect(outcomes.map((outcome) => outcome.earnedFreeze)).toEqual([false, false, false, false, false, false, true]);
      expect(outcomes[6]!.streakBefore).toMatchObject({ current: 6, freezes: 1 });
      expect(outcomes[6]!.streakAfter).toMatchObject({ current: 7, freezes: 2 });
    });

    it('settles a missed night with a freeze when the app has not reconciled, and says so', () => {
      const save = fresh();
      recordDaily(save, daily(1), RULES);
      const outcome = recordDaily(save, daily(3), RULES);
      expect(outcome.freezesUsed).toBe(1);
      expect(outcome.streakBefore).toMatchObject({ current: 1, lastNight: 1, freezes: 2 });
      expect(outcome.streakAfter).toEqual({ current: 2, best: 2, lastNight: 3, freezes: 1, broken: null });
    });

    it('a daily lit while the streak is broken starts fresh', () => {
      const save = fresh();
      for (const night of [1, 2, 3, 4, 5]) recordDaily(save, daily(night), RULES);
      save.streak = reconcileStreak(save.streak, 9, RULES).streak;
      expect(save.streak.broken).toEqual({ previous: 5, noticedOnNight: 9 });
      const outcome = recordDaily(save, daily(9), RULES);
      expect(outcome.streakBefore.broken).toEqual({ previous: 5, noticedOnNight: 9 });
      expect(outcome.streakAfter).toEqual({ current: 1, best: 5, lastNight: 9, freezes: 2, broken: null });
    });

    it('a late completion after rollover counts for its own night when recorded before reconciling', () => {
      const save = fresh();
      for (const night of [1, 2, 3, 4, 5]) recordDaily(save, daily(night), RULES);
      // Night 6's line is finished a few minutes into night 7.
      const outcome = recordDaily(save, daily(6, { nowMs: START + 6 * DAY + 3 * MINUTE }), RULES);
      expect(outcome).toMatchObject({ firstTime: true, streakCounted: true, page: 6, house: 6, freezesUsed: 0 });
      expect(outcome.result).toMatchObject({ night: 6, completedAt: START + 6 * DAY + 3 * MINUTE });
      expect(reconcileStreak(save.streak, 7, RULES)).toMatchObject({ freezesUsed: 0, broke: false });
      expect(recordDaily(save, daily(7), RULES).streakAfter).toMatchObject({ current: 7, lastNight: 7 });
    });

    it('a night already covered by a freeze still records its result and page, without counting twice', () => {
      const save = fresh();
      for (const night of [1, 2, 3, 4, 5]) recordDaily(save, daily(night), RULES);
      save.streak = reconcileStreak(save.streak, 7, RULES).streak;
      const outcome = recordDaily(save, daily(6), RULES);
      expect(outcome).toMatchObject({ firstTime: true, streakCounted: false, page: 6, house: 6 });
      expect(outcome.streakAfter).toEqual({ current: 5, best: 5, lastNight: 6, freezes: 1, broken: null });
    });
  });

  it('lastLine stays with the most recent night', () => {
    const save = fresh();
    recordDaily(save, daily(7, { path: [7, 7] }), RULES);
    recordDaily(save, daily(6, { path: [6, 6] }), RULES);
    expect(save.daily.lastLine).toEqual({ night: 7, path: [7, 7] });
    expect(dailiesLit(save)).toBe(2);
  });
});

describe('looking back', () => {
  const save = fresh();
  for (const night of [3, 4, 9, 20]) recordDaily(save, daily(night, { timeMs: night * 1000 }), RULES);

  it('dailyResult finds a lit night and nothing else', () => {
    expect(dailyResult(save, 9)).toMatchObject({ night: 9, timeMs: 9000 });
    expect(dailyResult(save, 5)).toBeNull();
    expect(dailyResult(fresh(), 1)).toBeNull();
  });

  it('lastLitNight is the highest lit night, or null before the first', () => {
    expect(lastLitNight(fresh())).toBeNull();
    expect(lastLitNight(save)).toBe(20);
    const outOfOrder = fresh();
    for (const night of [100, 9, 11]) recordDaily(outOfOrder, daily(night), RULES);
    expect(lastLitNight(outOfOrder)).toBe(100);
  });

  it.each([
    [1, 3],
    [2, 4],
    [3, 9],
    [4, 20],
  ])('house %i belongs to night %i', (house, night) => {
    expect(resultForHouse(save, house)!.night).toBe(night);
  });

  it.each([0, 5, 28, 29, -1, 1.5, Number.NaN])('house %d is not lit', (house) => {
    expect(resultForHouse(save, house)).toBeNull();
  });

  it('nights are ordered by number, not by text', () => {
    const many = fresh();
    for (const night of [2, 10, 9, 100, 11]) recordDaily(many, daily(night), RULES);
    expect([1, 2, 3, 4, 5].map((house) => resultForHouse(many, house)!.night)).toEqual([2, 9, 10, 11, 100]);
  });

  it('markPageRead notes a page once', () => {
    const reader = fresh();
    expect(markPageRead(reader, 0)).toBe(true);
    expect(markPageRead(reader, 3)).toBe(true);
    expect(markPageRead(reader, 3)).toBe(false);
    expect(markPageRead(reader, 28)).toBe(true);
    for (const n of [29, -1, 1.5, Number.NaN]) expect(markPageRead(reader, n)).toBe(false);
    expect(reader.chapter.read).toEqual([0, 3, 28]);
    expectStillValid(reader);
  });
});

describe('seasonFill', () => {
  it.each([
    [0, 28, 0.1, 0.1],
    [14, 28, 0.1, 0.55],
    [28, 28, 0.1, 1],
    [7, 28, 0.1, 0.325],
    [40, 28, 0.1, 1],
    [-3, 28, 0.1, 0.1],
    [5, 0, 0.1, 0.1],
    [14, 28, 0, 0.5],
  ])('%i of %i houses with a head start of %d is %d', (houses, total, headStart, fill) => {
    expect(seasonFill(houses, total, headStart)).toBeCloseTo(fill, 10);
  });

  it('rises with every house from the head start to exactly 1', () => {
    let previous = -1;
    for (let houses = 0; houses <= GAME.chapterLength; houses++) {
      const fill = seasonFill(houses, GAME.chapterLength, GAME.seasonBarHeadStart);
      expect(fill).toBeGreaterThan(previous);
      previous = fill;
    }
    expect(seasonFill(0, GAME.chapterLength, GAME.seasonBarHeadStart)).toBe(0.1);
    expect(previous).toBe(1);
  });
});

describe('Night Watch', () => {
  it('counts boards, clean lines and stats, and clears the unfinished line', () => {
    const save = fresh();
    save.watch.progress = { levelId: 'watch-x', path: [0, 1], undos: 0, hints: 0, attempts: 1, moves: 1, activeMs: 10 };
    expect(recordWatchSolved(save, watch({ stars: 3 }))).toEqual({ glassUnlocked: null, streakMended: null });
    expect(save.watch).toMatchObject({ level: 1, solved: 1, clean: 1, progress: null });

    recordWatchSolved(save, watch({ stars: 2, undos: 2 }));
    recordWatchSolved(save, watch({ stars: 1, undos: 6, hints: 3 }));
    expect(save.watch).toMatchObject({ level: 3, solved: 3, clean: 1 });
    expect(save.stats).toMatchObject({ levelsCompleted: 3, cleanLines: 1, undos: 8, hints: 3 });
    expect(save.streak).toEqual(fresh().streak);
    expect(dailiesLit(save)).toBe(0);
  });

  it("a friend's challenge does not advance the player's own run", () => {
    const save = fresh();
    recordWatchSolved(save, watch());
    const ownLine = { levelId: 'watch-mine', path: [0, 1, 2], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 10 };
    save.watch.progress = ownLine;

    recordWatchSolved(save, watch({ stars: 3, undos: 1, hints: 1, ownRun: false }));
    expect(save.watch).toMatchObject({ level: 1, solved: 1, clean: 1, progress: ownLine });
    expect(save.stats).toMatchObject({ levelsCompleted: 2, cleanLines: 2, undos: 1, hints: 1 });
  });

  it('skipping moves on to the next board without counting it as solved', () => {
    const save = fresh();
    save.watch.progress = { levelId: 'watch-x', path: [0, 1], undos: 0, hints: 0, attempts: 1, moves: 1, activeMs: 10 };
    recordWatchSkipped(save);
    recordWatchSkipped(save);
    expect(save.watch).toMatchObject({ level: 2, solved: 0, clean: 0, progress: null });
    expect(save.stats.levelsCompleted).toBe(0);
  });

  it('a rare glass becomes owned, not worn', () => {
    const save = fresh();
    expect(recordWatchSolved(save, watch({ rareGlassId: 'rose' }))).toEqual({ glassUnlocked: 'rose', streakMended: null });
    expect(save.cosmetics).toEqual({ owned: ['amber', 'rose'], equipped: 'amber' });
  });

  it.each([
    ['already owned', 'rose'],
    ['not a glass at all', 'unicorn'],
  ])('a glass that is %s unlocks nothing', (_name, id) => {
    const save = fresh();
    save.cosmetics.owned.push('rose');
    expect(recordWatchSolved(save, watch({ rareGlassId: id })).glassUnlocked).toBeNull();
    expect(save.cosmetics.owned).toEqual(['amber', 'rose']);
  });

  it("a rare glass on a friend's challenge is kept too", () => {
    const save = fresh();
    expect(recordWatchSolved(save, watch({ rareGlassId: 'moon', ownRun: false })).glassUnlocked).toBe('moon');
    expect(save.cosmetics.owned).toEqual(['amber', 'moon']);
  });

  describe('mending through a watch board', () => {
    function resting(): SaveData {
      const save = fresh();
      for (const night of [1, 2, 3, 4, 5]) recordDaily(save, daily(night), RULES);
      save.streak = reconcileStreak(save.streak, 9, RULES).streak;
      return save;
    }

    it('lighting one board restores the streak, and tonight continues it', () => {
      const save = resting();
      expect(save.streak).toMatchObject({ current: 0, broken: { previous: 5, noticedOnNight: 9 } });
      expect(recordWatchSolved(save, watch({ tonight: 9 }))).toEqual({ glassUnlocked: null, streakMended: 5 });
      expect(save.streak).toEqual({ current: 5, best: 5, lastNight: 8, freezes: 2, broken: null });
      expect(recordDaily(save, daily(9), RULES).streakAfter).toMatchObject({ current: 6, best: 6 });
      expectStillValid(save);
    });

    it('only the first board mends', () => {
      const save = resting();
      recordWatchSolved(save, watch({ tonight: 9 }));
      expect(recordWatchSolved(save, watch({ tonight: 9 })).streakMended).toBeNull();
      expect(save.streak.current).toBe(5);
    });

    it("a friend's challenge mends as well", () => {
      const save = resting();
      expect(recordWatchSolved(save, watch({ tonight: 9, ownRun: false })).streakMended).toBe(5);
    });

    it('it still works nights later', () => {
      const save = resting();
      expect(recordWatchSolved(save, watch({ tonight: 25 })).streakMended).toBe(5);
      expect(save.streak).toMatchObject({ current: 5, lastNight: 24 });
    });

    it('after starting fresh, or after lighting a daily, there is nothing to mend', () => {
      const litDaily = resting();
      recordDaily(litDaily, daily(9), RULES);
      expect(recordWatchSolved(litDaily, watch({ tonight: 9 })).streakMended).toBeNull();
      expect(litDaily.streak.current).toBe(1);
    });

    it('skipping a board mends nothing', () => {
      const save = resting();
      recordWatchSkipped(save);
      expect(save.streak.broken).toEqual({ previous: 5, noticedOnNight: 9 });
    });
  });
});

describe('rareLanternFor', () => {
  const LANTERNS = [4, 9, 13, 21];

  function seasoned(owned: string[] = ['amber']): SaveData {
    const save = fresh();
    save.watch.solved = 10;
    save.cosmetics.owned = owned;
    return save;
  }

  function rareCount(save: SaveData, seedBase: number, boards: number, tuning = WATCH_TUNING): number {
    let count = 0;
    for (let index = 0; index < boards; index++) if (rareLanternFor(save, { seedBase, index }, LANTERNS, tuning)) count++;
    return count;
  }

  it('is deterministic for a seed and an index', () => {
    const save = seasoned();
    for (let index = 0; index < 300; index++) {
      const key = { seedBase: 0xdecafbad, index };
      expect(rareLanternFor(save, key, LANTERNS, WATCH_TUNING)).toEqual(rareLanternFor(save, key, LANTERNS, WATCH_TUNING));
    }
  });

  it('pins a few values, so the pick cannot change by accident', () => {
    const save = seasoned();
    const found: Array<[number, number]> = [];
    for (let index = 0; index < 60; index++) {
      const rare = rareLanternFor(save, { seedBase: 123456789, index }, LANTERNS, WATCH_TUNING);
      if (rare) found.push([index, rare.cell]);
    }
    expect(found).toEqual([[2, 21], [11, 13], [14, 4], [19, 9], [32, 4], [34, 13], [35, 13], [42, 4], [43, 4]]);
  });

  it('appears on about the tuned share of boards', () => {
    const save = seasoned();
    for (const seedBase of [0, 1, 0x7fffffff, 0xffffffff, 987654321]) {
      const share = rareCount(save, seedBase, 4000) / 4000;
      expect(share).toBeGreaterThan(0.13);
      expect(share).toBeLessThan(0.19);
    }
  });

  it('different players meet it on different boards', () => {
    const save = seasoned();
    const boardsOf = (seedBase: number): string =>
      Array.from({ length: 200 }, (_, index) => (rareLanternFor(save, { seedBase, index }, LANTERNS, WATCH_TUNING) ? '1' : '0')).join('');
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(boardsOf)).size).toBe(8);
  });

  it.each([
    [0, 0],
    [1, 2000],
  ])('with chance %d it appears on %i of 2000 boards', (rareLanternChance, count) => {
    expect(rareCount(seasoned(), 77, 2000, { ...WATCH_TUNING, rareLanternChance })).toBe(count);
  });

  it('never before the minimum number of solved boards', () => {
    const always = { rareLanternChance: 1, rareLanternMinSolved: 2 };
    const save = seasoned();
    for (const [solved, expected] of [[0, false], [1, false], [2, true], [3, true]] as const) {
      save.watch.solved = solved;
      expect(rareLanternFor(save, { seedBase: 5, index: 0 }, LANTERNS, always) !== null).toBe(expected);
    }
  });

  it('not on a board without lanterns', () => {
    expect(rareLanternFor(seasoned(), { seedBase: 5, index: 0 }, [], { ...WATCH_TUNING, rareLanternChance: 1 })).toBeNull();
  });

  it('always sits on one of the lanterns, and uses all of them over many boards', () => {
    const save = seasoned();
    const cells = new Map<number, number>();
    for (let index = 0; index < 4000; index++) {
      const rare = rareLanternFor(save, { seedBase: 2024, index }, LANTERNS, WATCH_TUNING);
      if (rare) cells.set(rare.cell, (cells.get(rare.cell) ?? 0) + 1);
    }
    expect([...cells.keys()].sort((a, b) => a - b)).toEqual(LANTERNS);
    for (const count of cells.values()) expect(count).toBeGreaterThan(100);
  });

  it('carries the first rare glass still to be found, in collection order, never an owned one', () => {
    const always = { rareLanternChance: 1, rareLanternMinSolved: 0 };
    const save = seasoned();
    const found: string[] = [];
    for (let index = 0; index < 20; index++) {
      const rare = rareLanternFor(save, { seedBase: 9, index }, LANTERNS, always);
      if (!rare) break;
      expect(save.cosmetics.owned).not.toContain(rare.glassId);
      found.push(rare.glassId);
      expect(recordWatchSolved(save, watch({ rareGlassId: rare.glassId })).glassUnlocked).toBe(rare.glassId);
    }
    expect(found).toEqual(RARE_IDS);
    expect(RARE_IDS).toEqual(['seaglass', 'rose', 'heather', 'ember', 'moon']);
  });

  it('skips glass the player owns', () => {
    const always = { rareLanternChance: 1, rareLanternMinSolved: 0 };
    expect(rareLanternFor(seasoned(['amber', 'seaglass', 'heather']), { seedBase: 9, index: 0 }, LANTERNS, always)!.glassId).toBe('rose');
  });

  it('never appears once every rare glass is owned, and never carries milestone or starting glass', () => {
    const always = { rareLanternChance: 1, rareLanternMinSolved: 0 };
    expect(rareCount(seasoned(['amber', ...RARE_IDS]), 9, 500, always)).toBe(0);
    const save = seasoned();
    for (let index = 0; index < 500; index++) {
      const rare = rareLanternFor(save, { seedBase: 31337, index }, LANTERNS, always)!;
      expect(RARE_IDS).toContain(rare.glassId);
    }
  });
});

describe('discoveries', () => {
  it('a mechanic is new once', () => {
    const save = fresh();
    expect(discover(save, 'fog', 1000)).toBe(true);
    expect(discover(save, 'fog', 2000)).toBe(false);
    expect(save.discoveries).toEqual({ fog: 1000 });
  });

  it('lists what the player has met in the order mirror, fog, bridge, whatever the order of meeting', () => {
    const save = fresh();
    expect(discoveredMechanics(save)).toEqual([]);
    discover(save, 'bridge', 1);
    expect(discoveredMechanics(save)).toEqual(['bridge']);
    discover(save, 'mirror', 2);
    expect(discoveredMechanics(save)).toEqual(['mirror', 'bridge']);
    discover(save, 'fog', 3);
    expect(discoveredMechanics(save)).toEqual(['mirror', 'fog', 'bridge']);
    expectStillValid(save);
  });

  it('a discovery at time 0 still counts', () => {
    const save = fresh();
    discover(save, 'mirror', 0);
    expect(discoveredMechanics(save)).toEqual(['mirror']);
    expect(undiscovered(save, ['mirror'])).toEqual([]);
  });

  it("tells which of a board's mechanics are new to the player", () => {
    const save = fresh();
    expect(undiscovered(save, [])).toEqual([]);
    expect(undiscovered(save, ['bridge', 'mirror', 'bridge'])).toEqual(['mirror', 'bridge']);
    discover(save, 'mirror', 5);
    expect(undiscovered(save, ['mirror', 'fog', 'bridge'])).toEqual(['fog', 'bridge']);
    expect(undiscovered(save, ['mirror'])).toEqual([]);
  });
});

describe('equipGlass', () => {
  it('wears an owned glass and refuses any other', () => {
    const save = fresh();
    save.cosmetics.owned.push('moon');
    expect(equipGlass(save, 'moon')).toBe(true);
    expect(save.cosmetics.equipped).toBe('moon');
    expect(equipGlass(save, 'rose')).toBe(false);
    expect(equipGlass(save, 'unicorn')).toBe(false);
    expect(save.cosmetics.equipped).toBe('moon');
    expect(equipGlass(save, 'amber')).toBe(true);
    expect(save.cosmetics.equipped).toBe('amber');
  });
});

describe('sessions', () => {
  it('counts sessions and stamps the time', () => {
    const save = fresh();
    expect(noteSessionStart(save, START + 5 * MINUTE)).toEqual({ session: 1, daysSinceInstall: 0 });
    expect(noteSessionStart(save, START + 2 * HOUR)).toEqual({ session: 2, daysSinceInstall: 0 });
    expect(save.stats.sessions).toBe(2);
    expect(save.lastSeenAt).toBe(START + 2 * HOUR);
  });

  it.each([
    ['created late in the evening, back just after midnight', 23 * HOUR, 24 * HOUR + MINUTE, 1],
    ['the last millisecond of the first day', HOUR, DAY - 1, 0],
    ['a week later', HOUR, 7 * DAY + HOUR, 7],
    ['the clock moved back before the install', 3 * DAY, DAY, 0],
  ])('days since install: %s', (_name, createdOffset, nowOffset, days) => {
    const save = newSave(START + createdOffset, seededRandom(1));
    expect(noteSessionStart(save, START + nowOffset).daysSinceInstall).toBe(days);
  });
});

describe('play time', () => {
  it('adds up in total and per UTC day', () => {
    const save = fresh();
    const evening = START + 22 * HOUR;
    addPlayTime(save, 60_000, evening);
    addPlayTime(save, 30_000, evening + HOUR);
    addPlayTime(save, 45_000, evening + 3 * HOUR);
    expect(save.stats.playMs).toBe(135_000);
    expect(playTimeToday(save, evening)).toBe(90_000);
    expect(playTimeToday(save, evening + 3 * HOUR)).toBe(45_000);
    expect(playTimeToday(save, evening + 3 * DAY)).toBe(0);
    expect(save.stats.daysPlayed).toEqual([Math.floor(START / DAY), Math.floor(START / DAY) + 1]);
    expectStillValid(save);
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])('ignores %d ms', (ms) => {
    const save = fresh();
    addPlayTime(save, ms, START);
    expect(save.stats).toEqual(fresh().stats);
  });

  it('keeps per-day figures for the last 14 days played, and the total for ever', () => {
    const save = fresh();
    for (let day = 0; day < 40; day++) addPlayTime(save, 1000 + day, START + day * DAY);
    const kept = Object.keys(save.stats.playMsByDay).map(Number);
    expect(kept).toHaveLength(14);
    expect(Math.min(...kept)).toBe(Math.floor(START / DAY) + 26);
    expect(playTimeToday(save, START + 39 * DAY)).toBe(1039);
    expect(playTimeToday(save, START + 25 * DAY)).toBe(0);
    expect(save.stats.playMs).toBe(40 * 1000 + (39 * 40) / 2);
    expect(save.stats.daysPlayed).toHaveLength(40);
    expectStillValid(save);
  });

  it('days played are kept ascending without repeats and capped at 400', () => {
    const save = fresh();
    markDayPlayed(save, 10 * DAY);
    markDayPlayed(save, 8 * DAY + 5);
    markDayPlayed(save, 10 * DAY + 99);
    markDayPlayed(save, 9 * DAY);
    expect(save.stats.daysPlayed).toEqual([8, 9, 10]);
    for (let day = 11; day < 500; day++) markDayPlayed(save, day * DAY);
    expect(save.stats.daysPlayed).toHaveLength(400);
    expect(save.stats.daysPlayed[0]).toBe(100);
    expect(save.stats.daysPlayed[399]).toBe(499);
    expectStillValid(save);
  });
});
