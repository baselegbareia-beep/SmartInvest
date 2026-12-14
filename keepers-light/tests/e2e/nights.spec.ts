import type { BrowserContext, Page } from '@playwright/test';
import { CAPTIONS, DAILY_DONE, STREAK_REPAIR, TOASTS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import {
  advanceClock,
  answerSheet,
  boardShown,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  lightBoard,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  save,
  setDayOffset,
  settled,
  sheet,
  sheetShown,
  snapshot,
  solveQuietly,
  toastShown,
} from './helpers/game';

/**
 * Nights and the streak (DESIGN.md section 7): a new puzzle every UTC day, a streak of nights in
 * a row, two free freezes for nights away, a sheet to mend a streak after a longer absence.
 */

/**
 * A player who lit nights 1 and 2 and missed nights 3 to 6: two freezes do not cover four nights,
 * and night 7 opens with the offer to mend the streak of 2. Nights before the first mechanic, so
 * no lesson comes between the offer and what follows it.
 */
async function restingStreak(page: Page, context: BrowserContext): Promise<void> {
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-2');
  await finishTonightQuietly(page);
  await setDayOffset(page, 6);
  await sheetShown(page, 'streak_repair');
}

test('a new night brings a new puzzle, and lighting it makes the streak two', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  expect((await snapshot(page)).streak).toBe(1);

  await setDayOffset(page, 1);
  await boardShown(page, 'daily-4');
  expect((await snapshot(page)).path).toHaveLength(1);
  await finishTonightQuietly(page);
  expect((await snapshot(page)).streak).toBe(2);
  expect((await save(page)).streak.current).toBe(2);
});

test('two nights away: the freezes keep the streak, and say so', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-4');
  await finishTonightQuietly(page);

  // Nights 5 and 6 are missed.
  await setDayOffset(page, 4);
  await boardShown(page, 'daily-7');
  await toastShown(page, TOASTS.freezeUsed(2, 2));
  const [used] = await eventsNamed(page, 'streak_freeze_used');
  expect(used?.props).toEqual({ count: 2, streak: 2, freezes_left: 0 });
  await finishTonightQuietly(page);
  expect((await snapshot(page)).streak).toBe(3);
});

test('after a longer absence the repair sheet comes, and one Night Watch board mends the streak', async ({ page, context }) => {
  await restingStreak(page, context);
  expect((await snapshot(page)).streak).toBe(0);
  await answerSheet(page, 'primary');
  await noSheet(page);
  await page.waitForFunction(() => window.__kl!.state().tab === 'watch');
  await boardShown(page, /^watch-/);
  expect((await snapshot(page)).caption, 'before the first move').toBe(CAPTIONS.mendHere);
  await lightBoard(page);
  await toastShown(page, TOASTS.streakMended(2));
  const [repair] = await eventsNamed(page, 'streak_repair');
  expect(repair?.props).toEqual({ choice: 'mended', previous: 2 });
  expect((await save(page)).streak.current).toBe(2);
});

test('with the Night Watch board on the table already lit, the repair sheet\'s button brings the next board, which says it mends the streak', async ({
  page,
  context,
}) => {
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);
  // A Night Watch board lit before the absence: it stays on the table, lit.
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  const lit = (await snapshot(page)).level!.id;
  await solveQuietly(page);
  await page.waitForFunction(() => window.__kl!.state().play.result !== null);
  await openTab(page, 'tonight');
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-2');
  await finishTonightQuietly(page);

  // Nights 3 to 6 missed: two freezes do not cover four nights.
  await setDayOffset(page, 6);
  await sheetShown(page, 'streak_repair');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await page.waitForFunction(() => window.__kl!.state().tab === 'watch');
  await boardShown(page, /^watch-/);
  const landed = await snapshot(page);
  expect(landed.level!.id).not.toBe(lit);
  expect(landed).toMatchObject({ result: null, done: false, caption: CAPTIONS.mendHere });
  expect(landed.path).toHaveLength(1);
  await expect(page.locator('.kl-below .caption .caption__text')).toHaveText(CAPTIONS.mendHere);

  await lightBoard(page);
  await toastShown(page, TOASTS.streakMended(2));
  expect((await eventsNamed(page, 'streak_repair')).map((event) => event.props)).toEqual([{ choice: 'mended', previous: 2 }]);
  expect((await save(page)).streak.current).toBe(2);
});

test("the repair sheet says the offer lasts until tonight's puzzle is lit; closed, tonight's board says so until a Night Watch island mends the streak", async ({
  page,
  context,
}) => {
  await restingStreak(page, context);
  const offer = await sheet(page);
  expect(offer?.kind === 'streak_repair' ? offer.body : null, "the offer's words").toBe(STREAK_REPAIR.body(2, 2));
  await expect(page.locator('.sheet-layer:not(.is-leaving)[data-sheet="streak_repair"] .sheet__body')).toContainText(STREAK_REPAIR.body(2, 2));
  await answerSheet(page, 'dismiss');
  await noSheet(page);

  // Tonight's board, before its first move: its line says what lighting it first would do.
  await boardShown(page, 'daily-7');
  const before = await snapshot(page);
  expect(before.path, 'the line, at the keeper').toHaveLength(1);
  expect(before.caption).toBe(CAPTIONS.restingStreak);
  await expect(page.locator('.kl-below .caption .caption__text')).toHaveText(CAPTIONS.restingStreak);

  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await lightBoard(page);
  await toastShown(page, TOASTS.streakMended(2));
  expect((await save(page)).streak).toMatchObject({ current: 2, broken: null });

  // Mended: tonight's board no longer says it.
  await openTab(page, 'tonight');
  await boardShown(page, 'daily-7');
  const after = await snapshot(page);
  expect(after.path, 'the line, at the keeper').toHaveLength(1);
  expect(after.caption).not.toBe(CAPTIONS.restingStreak);
  await expect(page.locator('.kl-below .caption .caption__text')).toHaveText(after.caption);
});

test('tonight\'s puzzle lit before any Night Watch island starts the streak fresh, as the offer said, and an island lit after it mends nothing', async ({
  page,
  context,
}) => {
  await restingStreak(page, context);
  await answerSheet(page, 'dismiss');
  await noSheet(page);
  await boardShown(page, 'daily-7');
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  const done = await sheet(page);
  expect(done?.kind === 'daily_done' ? done.streakLine : null, "the done-for-today sheet's streak line").toBe(DAILY_DONE.streakFirst);
  expect((await save(page)).streak).toMatchObject({ current: 1, best: 2, broken: null });
  await answerSheet(page, 'primary');
  // The third lit night brings the reminder offer; it is closed unanswered.
  await sheetShown(page, 'reminder_prompt');
  await answerSheet(page, 'dismiss');
  await noSheet(page);

  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  expect((await snapshot(page)).caption, 'the Night Watch island, before its first move').not.toBe(CAPTIONS.mendHere);
  await lightBoard(page);
  await page.waitForFunction(() => window.__kl!.state().play.result !== null);
  expect(await eventsNamed(page, 'streak_repair')).toEqual([]);
  expect((await save(page)).streak).toMatchObject({ current: 1, best: 2, broken: null });
  expect((await snapshot(page)).streak, 'the streak in the header').toBe(1);
});

test('a clock set back one day shows that night again, quietly, with the streak unchanged', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-4');
  await finishTonightQuietly(page);
  expect((await snapshot(page)).streak).toBe(2);
  // The new-night toast of the step forward has had its time.
  await page.waitForFunction(() => window.__kl!.state().toast === null, null, { timeout: 20_000 });

  await setDayOffset(page, 0);
  await page.waitForFunction(() => window.__kl!.level()?.id === 'daily-3');
  await settled(page);
  const now = await snapshot(page);
  expect(now).toMatchObject({ toast: null, sheet: null, streak: 2, done: true });
  expect((await save(page)).streak.current).toBe(2);
});

test('a daily finished in the first minute after midnight gets the late sheet, for its own night', async ({ page, context }) => {
  await pinNight(context, 3, { hour: 23, minute: 59, second: 0 });
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  await dragSolution(page, 4);

  // 00:00:20 UTC: night 4 has begun while night 3's line is in progress. The line keeps its own
  // night, and the puzzle finished now is night 3's.
  await advanceClock(page, 80_000);
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  const late = await sheet(page);
  if (late?.kind !== 'daily_done') throw new Error('not the done-for-today sheet');
  expect(late.title).toBe(DAILY_DONE.title(3));
  expect(late.doneLabel).toBe(DAILY_DONE.lateDone);
  expect(late.closing).toBe(DAILY_DONE.lateClosing(3));
  expect((await eventsNamed(page, 'daily_complete')).map((event) => event.props.day)).toEqual([3]);

  await answerSheet(page, 'primary');
  await boardShown(page, 'daily-4');
});
