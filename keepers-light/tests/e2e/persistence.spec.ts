import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  reload,
  save,
  settled,
  sheetShown,
  snapshot,
} from './helpers/game';

/** What a reload keeps (DESIGN.md section 8): the line in progress, a finished night, the settings. */

const NIGHT = 3;

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, NIGHT);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
});

test('a half-drawn line survives a reload', async ({ page }) => {
  await dragSolution(page, 5);
  const drawn = (await snapshot(page)).path;
  expect(drawn).toHaveLength(6);
  await reload(page);
  await boardShown(page, `daily-${NIGHT}`);
  expect((await snapshot(page)).path).toEqual(drawn);
});

test('a finished night stays finished after a reload', async ({ page }) => {
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await reload(page);
  await settled(page);
  const now = await snapshot(page);
  expect(now).toMatchObject({ sheet: null, done: true, tab: 'tonight' });
  expect(now.path).toEqual(solution);
  expect(Object.keys((await save(page)).daily.results)).toEqual([String(NIGHT)]);
});

test('settings persist across a reload', async ({ page }) => {
  await openTab(page, 'more');
  const sound = page.locator('[role="switch"][data-key="sound"]');
  const contrast = page.locator('[role="switch"][data-key="contrast"]');
  await expect(sound).toHaveAttribute('aria-checked', 'true');
  await expect(contrast).toHaveAttribute('aria-checked', 'false');
  await sound.click();
  await contrast.click();
  await expect(sound).toHaveAttribute('aria-checked', 'false');
  await expect(contrast).toHaveAttribute('aria-checked', 'true');

  await reload(page);
  await openTab(page, 'more');
  await expect(sound).toHaveAttribute('aria-checked', 'false');
  await expect(contrast).toHaveAttribute('aria-checked', 'true');
  expect((await save(page)).settings).toMatchObject({ sound: false, contrast: 'high' });
});
