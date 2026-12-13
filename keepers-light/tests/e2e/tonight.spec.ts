import type { EventName } from '../../src/contracts/events';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  eventNames,
  eventsNamed,
  lightNights,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  setDayOffset,
  sheet,
  sheetShown,
  snapshot,
  solveQuietly,
} from './helpers/game';

/** Tonight's puzzle and the done-for-today sheet (DESIGN.md section 7). */

test('tonight: a clean solve shows the done-for-today sheet, and Done returns to the lit board', async ({ page, context }) => {
  const night = 3;
  await pinNight(context, night);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${night}`);
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);

  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  const done = await sheet(page);
  if (done?.kind !== 'daily_done') throw new Error('not the done-for-today sheet');
  // A clean line: three stars.
  expect(done.stars).toBe(3);
  expect(done.page?.n).toBe(1);
  const layer = page.locator('.sheet-layer[data-sheet="daily_done"]');
  await expect(layer.locator('.sheet__title')).toHaveText(done.title);
  await expect(layer.locator('.stars--large')).toBeVisible();
  await expect(layer.locator('.sheet__summary')).toHaveText(done.summary);
  await expect(layer.locator('.tally__line', { hasText: done.houseLine })).toBeVisible();
  await expect(layer.locator('article.page')).toHaveCount(1);
  await expect(layer.locator('.sheet__closing')).toHaveText(done.closing);

  const names = await eventNames(page);
  const wanted: EventName[] = ['level_complete', 'daily_complete', 'done_for_today_shown'];
  const order = wanted.map((name) => names.lastIndexOf(name));
  expect(order.every((index) => index >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  const complete = await eventsNamed(page, 'daily_complete');
  expect(complete.map((event) => event.props)).toEqual([expect.objectContaining({ day: night, stars: 3 })]);

  await answerSheet(page, 'primary');
  await noSheet(page);
  const lit = await snapshot(page);
  expect(lit).toMatchObject({ tab: 'tonight', done: true });
  expect(lit.path).toEqual(solution);
  const note = await page.evaluate(() => window.__kl!.state().play.done!.text);
  await expect(page.locator('.kl-below')).toContainText(note);

  await openTab(page, 'journal');
  const pages = await page.evaluate(() => window.__kl!.state().journal.pages.map((one) => one.n));
  expect(pages).toEqual([0, 1]);
  await expect(page.locator('.kl-scroll--journal article.page:not(.page--note)')).toHaveCount(2);

  await openTab(page, 'island');
  expect(await page.evaluate(() => window.__kl!.state().island.season.lit)).toBe(1);
});

test('on the seventh lit night the lamp-glass line is on screen without scrolling at 390 x 844', async ({ page, context }) => {
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);
  await lightNights(page, 1, 6, 1);
  await setDayOffset(page, 6);
  await boardShown(page, 'daily-7');
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  const done = await sheet(page);
  expect(done?.kind === 'daily_done' && done.unlocks.length).toBeGreaterThan(0);

  const line = page.locator('.sheet-layer[data-sheet="daily_done"] .unlocks li').first();
  await expect(line).toBeVisible();
  const placed = await line.evaluate((element) => {
    const body = element.closest('.sheet__body')!;
    const own = element.getBoundingClientRect();
    const view = body.getBoundingClientRect();
    return { scrolled: body.scrollTop, top: own.top, bottom: own.bottom, viewTop: view.top, viewBottom: view.bottom, screen: window.innerHeight };
  });
  expect(placed.scrolled).toBe(0);
  expect(placed.top).toBeGreaterThanOrEqual(placed.viewTop);
  expect(placed.bottom).toBeLessThanOrEqual(Math.min(placed.viewBottom, placed.screen));
});
