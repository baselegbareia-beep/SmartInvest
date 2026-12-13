import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import { nightAt, nightStartMs } from '../../../src/meta/calendar';
import { addPlayTime, dailiesLit, dailyResult, lastLitNight, noteSessionStart, rareLanternFor, recordDaily, recordWatchSolved, seasonFill } from '../../../src/meta/progress';
import { createSaveStore, parseSave } from '../../../src/meta/save';
import { dailyShareText } from '../../../src/meta/share';
import { statRows } from '../../../src/meta/stats';
import { reconcileStreak } from '../../../src/meta/streak';
import { DAY, HOUR, manualScheduler, memoryStore, seededRandom } from './helpers';

/**
 * One player's first seven weeks, played through the public API the way the app uses it: a new
 * store for every visit (a reload), a session start, a reconcile, tonight's puzzle, some Night Watch.
 */
describe('seven weeks of play through src/meta', () => {
  const tunables = DEFAULT_TUNABLES;
  const storage = memoryStore();
  const random = seededRandom(1234);
  const start = nightStartMs(1);
  // Nights the player does not open the game: one alone, two together, then four together.
  const away = new Set([9, 15, 16, 30, 31, 32, 33]);
  const log: string[] = [];

  for (let night = 1; night <= 49; night++) {
    if (away.has(night)) continue;
    const now = start + (night - 1) * DAY + 19 * HOUR;
    const timer = manualScheduler();
    const saves = createSaveStore(storage, () => now, random, timer.schedule);
    const save = saves.data;
    expect(saves.loaded.repaired, `night ${night} loads cleanly`).toBe(false);
    expect(nightAt(now)).toBe(night);

    saves.update((data) => {
      noteSessionStart(data, now);
      const settled = reconcileStreak(data.streak, night, tunables.streak);
      data.streak = settled.streak;
      if (settled.freezesUsed) log.push(`night ${night}: ${settled.freezesUsed} freeze used`);
      if (settled.broke) log.push(`night ${night}: streak resting at ${settled.streak.broken?.previous ?? 'nothing'}`);
    });

    if (save.streak.broken) {
      saves.update((data) => {
        const solved = recordWatchSolved(data, { stars: 2, undos: 1, hints: 0, rareGlassId: null, tonight: night, ownRun: true });
        log.push(`night ${night}: mended to ${solved.streakMended}`);
      });
    }

    saves.update((data) => {
      const outcome = recordDaily(
        data,
        { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 45_000, lanterns: 3, cells: 16, path: [0, 1, 2], nowMs: now },
        tunables.streak,
      );
      expect(outcome.firstTime).toBe(true);
      for (const glass of outcome.glasses) log.push(`night ${night}: glass ${glass}`);
      if (outcome.chapterComplete) log.push(`night ${night}: chapter complete`);
      if (outcome.earnedFreeze) log.push(`night ${night}: freeze earned`);
      addPlayTime(data, 4 * 60_000, now);
    });

    saves.update((data) => {
      const key = { seedBase: data.watch.seedBase, index: data.watch.level };
      const rare = rareLanternFor(data, key, [3, 7, 11], tunables.watch);
      const solved = recordWatchSolved(data, { stars: 3, undos: 0, hints: 0, rareGlassId: rare?.glassId ?? null, tonight: night, ownRun: true });
      if (solved.glassUnlocked) log.push(`night ${night}: rare glass ${solved.glassUnlocked}`);
    });

    saves.flush();
  }

  const final = parseSave(storage.values.get('kl.save.v1') ?? null, start + 49 * DAY, random);

  it('the story of the streak is the one the rules promise', () => {
    const streakLog = log.filter((line) => !line.includes('rare glass'));
    // Nights 1-8 lit (8). Night 9 away: a freeze covers it. By night 14 the streak is 13, with one
    // freeze left, so the two nights away after it are one too many: resting at 13, mended by a
    // watch board, and tonight makes 14, which earns a freeze back. Four nights away (30-33) are
    // again more than two freezes: resting at 26, mended. The 28th lit daily falls on night 35.
    expect(streakLog).toEqual([
      'night 7: glass harbour',
      'night 10: 1 freeze used',
      'night 13: glass blue',
      'night 17: streak resting at 13',
      'night 17: mended to 13',
      'night 17: freeze earned',
      'night 34: streak resting at 26',
      'night 34: mended to 26',
      'night 35: chapter complete',
    ]);
  });

  it('ends with everything where it should be', () => {
    const save = final.save;
    expect(final.repairs).toEqual([]);
    expect(dailiesLit(save)).toBe(42);
    expect(save.chapter).toMatchObject({ pages: 28, houses: 28 });
    expect(save.streak).toMatchObject({ current: 42, best: 42, lastNight: 49, broken: null });
    expect(save.stats.sessions).toBe(42);
    expect(save.stats.daysPlayed).toHaveLength(42);
    expect(save.stats.playMs).toBe(42 * 4 * 60_000);
    expect(Object.keys(save.stats.playMsByDay)).toHaveLength(14);
    expect(save.watch.solved).toBe(44);
    expect(save.cosmetics.owned).toEqual(expect.arrayContaining(['amber', 'harbour', 'blue']));
    expect(lastLitNight(save)).toBe(49);
    expect(seasonFill(save.chapter.houses, 28, 0.1)).toBe(1);
  });

  it('found rare glass along the way, each one once', () => {
    const rare = log.filter((line) => line.includes('rare glass')).map((line) => line.split('rare glass ')[1]);
    expect(rare.length).toBeGreaterThan(0);
    expect(new Set(rare).size).toBe(rare.length);
    for (const id of rare) expect(final.save.cosmetics.owned).toContain(id);
  });

  it('the stats screen and the share text read it back', () => {
    const rows = statRows(final.save, start + 48 * DAY + 20 * HOUR, true);
    expect(rows.find((row) => row.label === 'Nights lit')!.value).toBe('42');
    expect(rows.find((row) => row.label === 'Play time tonight')!.value).toBe('4 min');
    expect(rows.find((row) => row.label === 'Play time in all')!.value).toBe('2 h 48 min');
    const result = dailyResult(final.save, 49)!;
    expect(dailyShareText({ night: 49, lanterns: result.lanterns, stars: result.stars, attempts: result.attempts, url: 'https://example.com/', wording: 'a' })).toBe(
      "Keeper's Light · Night 49\n🏮🏮🏮 ⭐⭐⭐\nLit on the first try\nhttps://example.com/",
    );
  });
});
