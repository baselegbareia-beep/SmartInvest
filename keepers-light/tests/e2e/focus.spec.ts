import type { Locator, Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { boardShown, finger, noSheet, openGame, pinNight, settled, sheetShown, solveQuietly } from './helpers/game';
import { pixelReader } from './helpers/pixels';
import type { PixelReader } from './helpers/pixels';
import { focusRing, hasFocus, pixelsOfStageFocus, STAGE } from './helpers/rings';
import type { Ring } from './helpers/rings';

/**
 * The focus ring on a phone (DESIGN.md section 9, Focus): it shows only while the player uses the
 * keyboard, so after a tap no focus shows one, wherever the game moves it: back to the board when
 * a sheet closes, to a sheet's button when the sheet opens (by a tap or by itself), back to what
 * opened a sheet, to a journal page. Before anything is touched a phone counts as touched. A
 * button or a heading is read from the outline the browser computes, the stage from its pixels
 * (./helpers/rings.ts); each also from the browser's own judgement (`:focus-visible`), which the
 * game sets with every focus it moves. Every press here is a tap. The keyboard is in
 * focus.desktop.spec.ts.
 */

// The sea stands still: two pictures of the stage differ only where something was changed.
test.use({ reducedMotion: 'reduce' });

/** The open sheet's button for `action`; `dismiss` is the close mark in its head. */
function sheetButton(page: Page, kind: string, action: string): Locator {
  const layer = page.locator(`.sheet-layer:not(.is-leaving)[data-sheet="${kind}"]`);
  return action === 'dismiss' ? layer.locator('.sheet__close') : layer.locator(`.sheet__foot [data-action="${action}"]`).first();
}

/** Nothing shows a ring: the focus is on `focus` (a part of the description of what has it), with no outline, and the browser agrees. */
function expectNoRing(found: Ring, focus: string, what: string): void {
  expect(found.focus, `${what}: what has the focus`).toContain(focus);
  expect(found.outline, `${what}: the outline`).toBe('none');
  expect(found.focusVisible, `${what}: the browser judges the focus need not be seen`).toBe(false);
}

/** No ring on the board: the stage has the focus, the browser agrees it need not be seen, and no pixel shows it. */
async function expectNoRingOnStage(page: Page, reader: PixelReader, what: string): Promise<void> {
  expect(await hasFocus(page, STAGE), `${what}: the stage has the focus`).toBe(true);
  expect((await focusRing(page)).focusVisible, `${what}: the browser judges the focus need not be seen`).toBe(false);
  expect(await pixelsOfStageFocus(page, reader), `${what}: pixels of the stage its focus changes`).toBe(0);
}

/** The first night's three boards lit with the debug hook, which touches nothing: the prologue opens by itself. */
async function prologueUntouched(page: Page): Promise<void> {
  for (const board of [1, 2, 3]) {
    await boardShown(page, `ftue-${board}`);
    await solveQuietly(page);
  }
  await sheetShown(page, 'prologue');
}

/** The prologue answered with a tap on "One more night": tonight's board, at its keeper. */
async function oneMoreNight(page: Page): Promise<void> {
  await prologueUntouched(page);
  await sheetButton(page, 'prologue', 'primary').tap();
  await noSheet(page);
  await boardShown(page, 'daily-3');
  await settled(page);
}

/** Tonight's line drawn with a finger: the done-for-today sheet opens by itself after the celebration. */
async function drawTonight(page: Page): Promise<void> {
  const cells = await page.evaluate(() => window.__kl!.level()!.solution);
  await (await finger(page)).stroke(page, cells, { samples: 2 });
  await sheetShown(page, 'daily_done');
}

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
});

test('the prologue that opens before anything was touched shows no ring, and "One more night" leaves none on the board', async ({ page, context }) => {
  const reader = await pixelReader(context);
  await prologueUntouched(page);
  expectNoRing(await focusRing(page), 'action=primary', 'the prologue, before any touch');
  await sheetButton(page, 'prologue', 'primary').tap();
  await noSheet(page);
  await settled(page);
  await expectNoRingOnStage(page, reader, 'after "One more night"');
});

for (const answer of ['primary', 'dismiss'] as const) {
  const name = answer === 'primary' ? '"Done for today"' : 'its close mark';
  test(`the done-for-today sheet that opens after a line drawn with a finger shows no ring, and ${name} leaves none on the board`, async ({ page, context }) => {
    const reader = await pixelReader(context);
    await oneMoreNight(page);
    await drawTonight(page);
    expectNoRing(await focusRing(page), 'action=primary', 'the done-for-today sheet');
    await sheetButton(page, 'daily_done', answer).tap();
    await noSheet(page);
    await settled(page);
    await expectNoRingOnStage(page, reader, `after ${name}`);
  });
}

test('a sheet opened from More shows no ring on its button, and answered there leaves none on what opened it', async ({ page }) => {
  await oneMoreNight(page);
  await page.locator('button[data-tab="more"]').tap();
  await page.waitForFunction(() => window.__kl!.state().tab === 'more');
  await page.locator('[data-intent="share_game"]').tap();
  await sheetShown(page, 'share');
  expectNoRing(await focusRing(page), 'action=primary', 'the share sheet opened from More');
  await sheetButton(page, 'share', 'dismiss').tap();
  await noSheet(page);
  await settled(page);
  expectNoRing(await focusRing(page), 'intent=share_game', 'back on "Share the game"');
});

test('"Read page N" leaves no ring on that page of the Journal, nor does the house card on its step button', async ({ page }) => {
  await oneMoreNight(page);
  await drawTonight(page);
  await sheetButton(page, 'daily_done', 'primary').tap();
  await noSheet(page);
  await page.locator('button[data-tab="island"]').tap();
  await page.waitForFunction(() => window.__kl!.state().tab === 'island');
  await settled(page);
  await page.locator('[data-step="1"]').first().tap();
  const read = page.locator('.house__read');
  await read.waitFor();
  await settled(page);
  expectNoRing(await focusRing(page), 'step=1', 'the house card, on its step button');
  const pageNumber = Number(await read.getAttribute('data-page'));
  await read.tap();
  await page.waitForFunction(() => window.__kl!.state().tab === 'journal');
  await settled(page);
  expectNoRing(await focusRing(page), `#kl-journal-page-${pageNumber}-label`, 'the page "Read page N" opened');
});
