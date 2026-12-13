import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import {
  boardShown,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  rewriteSave,
  snapshot,
} from './helpers/game';
import type { Snapshot } from './helpers/game';

/**
 * Night Watch (DESIGN.md section 7): endless boards, one tap from one to the next. The first 17
 * are hand-checked; from the 18th on they come in laps of three easy boards, a hard one and a
 * breather (the 'saw' curve, the control arm of its experiment).
 */

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
});

async function nextBoard(page: Page, previous: string): Promise<Snapshot> {
  await page.waitForFunction((id) => {
    const kl = window.__kl!;
    const level = kl.level();
    return level !== null && level.id !== id && kl.path().length === 1 && kl.state().sheet === null;
  }, previous);
  return snapshot(page);
}

test('Night Watch boards follow one another with one tap, and Skip moves on', async ({ page }) => {
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  const first = await snapshot(page);
  expect(first.controls).toContain('skip_watch');

  await dragSolution(page);
  await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'next_watch'));
  await pressControl(page, 'next_watch');
  const second = await nextBoard(page, first.level!.id);
  expect(second.controls).toContain('skip_watch');

  await dragSolution(page, 2);
  await pressControl(page, 'skip_watch');
  const third = await nextBoard(page, second.level!.id);
  expect(third.level?.id).not.toBe(first.level?.id);

  const abandoned = await eventsNamed(page, 'level_abandon');
  // Events name a Night Watch board by its place in the player's run.
  expect(abandoned.map((event) => event.props)).toEqual([expect.objectContaining({ mode: 'watch', id: 'watch-2', reason: 'skipped' })]);
  expect((await eventsNamed(page, 'night_watch_start')).length).toBeGreaterThan(0);
});

test('past the 17th board a lap is three easy boards, a hard one and a breather', async ({ page }) => {
  await rewriteSave(page, (data) => {
    data.watch.level = 17;
    data.watch.progress = null;
  });
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);

  const lap: Array<{ tier: string; cells: number; difficulty: number }> = [];
  for (let board = 0; board < 5; board++) {
    const grade = await page.evaluate(() => window.__kl!.level()!.grade);
    lap.push({ tier: grade.tier, cells: grade.cells, difficulty: grade.difficulty });
    const id = (await snapshot(page)).level!.id;
    await pressControl(page, 'skip_watch');
    await nextBoard(page, id);
  }
  // Each board aims at its tier and may settle for the one beside it (src/core/recipes.ts, SAW).
  expect(['easy', 'gentle']).toContain(lap[0]!.tier);
  expect(['easy', 'gentle']).toContain(lap[1]!.tier);
  expect(['easy', 'gentle']).toContain(lap[2]!.tier);
  expect(['hard', 'medium']).toContain(lap[3]!.tier);
  expect(['gentle', 'easy']).toContain(lap[4]!.tier);
  // The peak is the hardest of the lap, and the breather a smaller board after it.
  for (const index of [0, 1, 2, 4]) expect(lap[3]!.difficulty).toBeGreaterThan(lap[index]!.difficulty);
  expect(lap[4]!.cells).toBeLessThan(lap[3]!.cells);
});
