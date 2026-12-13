import type { Page } from '@playwright/test';
import { SHARE, TOASTS } from '../../src/content/strings';
import { dailyShareText } from '../../src/meta/share';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  eventsNamed,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  sheet,
  sheetShown,
  toastShown,
} from './helpers/game';
import { refuseCopying, stubShare } from './helpers/stubs';

/**
 * The share sheet (DESIGN.md section 7): every share first shows the exact text that would go
 * out, link included, and the ways to send it. Opening it sends nothing and reports nothing.
 */

const NIGHT = 3;
const shareLayer = '.sheet-layer:not(.is-leaving)[data-sheet="share"]';

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/** Tonight lit by a drag, its done-for-today sheet open. */
async function tonightLit(page: Page, base: string = ADDRESS.web): Promise<void> {
  await openGame(page, { base });
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
}

async function openDailyShare(page: Page): Promise<string> {
  await answerSheet(page, 'secondary');
  await sheetShown(page, 'share');
  const shown = await sheet(page);
  if (shown?.kind !== 'share') throw new Error('not the share sheet');
  return shown.text;
}

test('Share result shows the exact text with its link; Copy closes it, says so, and the done sheet is back as it was', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(ADDRESS.web).origin });
  await tonightLit(page);
  const lanterns = await page.evaluate(() => window.__kl!.level()!.lanterns.length);

  // Unfold the page and scroll the sheet, to see both kept.
  const done = page.locator('.sheet-layer:not(.is-leaving)[data-sheet="daily_done"]');
  const fold = done.locator('[data-card]');
  await fold.click();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  const scrolled = await done.locator('.sheet__body').evaluate((body) => {
    body.scrollTop = 48;
    return body.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(0);

  const text = await openDailyShare(page);
  const link = text.split('\n').pop()!;
  const url = new URL(link);
  expect(url.origin + url.pathname).toBe(ADDRESS.web);
  expect([...url.searchParams]).toEqual([['source', 'share_daily']]);
  expect(url.hash).toBe('');
  expect(text).toBe(dailyShareText({ night: NIGHT, lanterns, stars: 3, attempts: 1, url: link, wording: 'a' }));

  const field = page.locator(`${shareLayer} [data-share-text]`);
  await expect(field).toHaveValue(text);
  await expect(field).toHaveAttribute('readonly', '');
  await field.focus();
  expect(await field.evaluate((area: HTMLTextAreaElement) => [area.selectionStart, area.selectionEnd])).toEqual([0, text.length]);
  // There is no device share sheet here: copying is the one way, and opening sent nothing.
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="primary"]`)).toHaveText(SHARE.copy);
  expect(await eventsNamed(page, 'share_click')).toEqual([]);

  await answerSheet(page, 'primary');
  await toastShown(page, TOASTS.copied);
  await sheetShown(page, 'daily_done');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
  expect((await eventsNamed(page, 'share_click')).map((event) => event.props)).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
  await expect(done.locator('[data-action="secondary"]')).toBeFocused();
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  expect(await done.locator('.sheet__body').evaluate((body) => body.scrollTop)).toBe(scrolled);
});

test('with copying refused the sheet stays, says so calmly, and the text can be selected', async ({ page, context }) => {
  await refuseCopying(context);
  await tonightLit(page);
  const text = await openDailyShare(page);
  await answerSheet(page, 'primary');
  await expect(page.locator(`${shareLayer} .sharenote`)).toHaveText(SHARE.copyRefused);
  expect((await sheet(page))?.kind).toBe('share');
  expect((await eventsNamed(page, 'share_click')).map((event) => event.props.method)).toEqual(['manual']);
  const field = page.locator(`${shareLayer} [data-share-text]`);
  await field.click();
  expect(await field.evaluate((area: HTMLTextAreaElement) => area.value.slice(area.selectionStart, area.selectionEnd))).toBe(text);
});

test('with a device share sheet, Share hands it the text and reports web_share', async ({ page, context }) => {
  await stubShare(context, 'shared');
  await tonightLit(page);
  const text = await openDailyShare(page);
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="primary"]`)).toHaveText(SHARE.share);
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="secondary"]`)).toHaveText(SHARE.copy);
  expect(await page.evaluate(() => window.__e2eShared)).toEqual([]);

  await answerSheet(page, 'primary');
  await sheetShown(page, 'daily_done');
  expect(await page.evaluate(() => window.__e2eShared)).toEqual([{ text }]);
  expect((await eventsNamed(page, 'share_click')).map((event) => event.props.method)).toEqual(['web_share']);
});

test('a share the player cancels leaves the sheet as it was and sends nothing', async ({ page, context }) => {
  await stubShare(context, 'cancelled');
  await tonightLit(page);
  await openDailyShare(page);
  await answerSheet(page, 'primary');
  await page.waitForFunction(() => window.__e2eShared!.length === 1);
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="primary"]`)).toHaveText(SHARE.share);
  const after = await sheet(page);
  expect(after?.kind === 'share' && after.shareLabel).toBe(SHARE.share);
  expect(await eventsNamed(page, 'share_click')).toEqual([]);
});

test('a share sheet that fails is not offered again in this visit', async ({ page, context }) => {
  await stubShare(context, 'failed');
  await tonightLit(page);
  await openDailyShare(page);
  await answerSheet(page, 'primary');
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="primary"]`)).toHaveText(SHARE.copy);
  await expect(page.locator(`${shareLayer} .sheet__foot [data-action="secondary"]`)).toHaveCount(0);
  expect(await eventsNamed(page, 'share_click')).toEqual([]);

  // Closed and opened again: still no Share button.
  await answerSheet(page, 'dismiss');
  await sheetShown(page, 'daily_done');
  await openDailyShare(page);
  const again = await sheet(page);
  expect(again?.kind === 'share' && again.shareLabel).toBeNull();
});

test('Share the game in More opens the same sheet, its link marked share_game', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  await openTab(page, 'more');
  await page.locator('[data-intent="share_game"]').click();
  await sheetShown(page, 'share');
  const shown = await sheet(page);
  if (shown?.kind !== 'share') throw new Error('not the share sheet');
  const link = new URL(shown.text.split('\n').pop()!);
  expect([...link.searchParams]).toEqual([['source', 'share_game']]);
  expect(await eventsNamed(page, 'share_click')).toEqual([]);
});

test('in the sandboxed preview build the daily result is offered without a link', async ({ page }) => {
  await tonightLit(page, ADDRESS.preview);
  const lanterns = await page.evaluate(() => window.__kl!.level()!.lanterns.length);
  const text = await openDailyShare(page);
  expect(text).toBe(dailyShareText({ night: NIGHT, lanterns, stars: 3, attempts: 1, url: '', wording: 'a' }));
  expect(text).not.toMatch(/https?:/);
});
