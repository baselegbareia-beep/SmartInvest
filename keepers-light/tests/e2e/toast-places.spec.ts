import type { Page } from '@playwright/test';
import { SHARE, TOASTS } from '../../src/content/strings';
import { computeIslandLayout } from '../../src/game/island/layout';
import { expect, test } from './helpers/fixtures';
import { advanceClock, answerSheet, boardShown, finishTonightQuietly, openTab, pinNight, pressControl, sheet, sheetShown, snapshot, solveQuietly } from './helpers/game';
import type { Point } from './helpers/game';
import { restingToast, settingsFile, sizeName, staleCopy, underToast } from './helpers/notice';
import type { Size } from './helpers/notice';
import { stubShare } from './helpers/stubs';

/**
 * Where a resting toast lies (DESIGN.md section 9, Toasts), measured in the real game with the
 * boxes the browser draws. The toast is the stale-copy notice (helpers/notice.ts): it stays until
 * answered, so every place can be measured at rest, and it is the longest toast there is.
 *
 *  - On a phone on its side, a lit Night Watch board's stars and line stay clear of it.
 *  - On the Island tab, a house's card keeps its buttons and its close mark clear.
 *  - The streak popover lies over it.
 *  - On a closed Night Watch, the button to tonight's puzzle stays clear.
 *  - A sheet body scrolled to its end stays there when the sheet is drawn again under it: the
 *    done-for-today sheet as its closing line counts down, and the share sheet when the device's
 *    share sheet failed (its text field is fitted to its text at every draw).
 *
 * Keyboard focus under a toast is measured in toast-focus.desktop.spec.ts.
 */

const NIGHT = 3;
const ON_ITS_SIDE: readonly Size[] = [
  { width: 568, height: 320 },
  { width: 844, height: 390 },
];
/** The lit board also at the two sizes where an earlier layout laid the stale notice over its line: 667x375, and 844x390 with large text. */
const LIT_ON_ITS_SIDE: readonly Size[] = [...ON_ITS_SIDE, { width: 667, height: 375 }, { width: 844, height: 390, large: true }];

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

for (const size of LIT_ON_ITS_SIDE) {
  test(`a phone on its side (${sizeName(size)}): a lit Night Watch board keeps its stars, its line and its controls clear of the toast`, async ({ context }) => {
    const page = await staleCopy(context, size);
    await finishTonightQuietly(page);
    await openTab(page, 'watch');
    await boardShown(page, /^watch-/);
    await solveQuietly(page);
    await page.waitForFunction(() => window.__kl!.state().play.result !== null);
    expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
    const below = page.locator('.kl-below');
    await expect(below.locator('.caption--result .stars'), 'the stars').toBeVisible();
    await expect(below.locator('.caption--result .caption__text'), "the result's line").toBeVisible();
    await expect(below.locator('.controls [data-control]').first(), 'the controls').toBeVisible();
    expect(await underToast(page, '.kl-below .caption--result .stars'), 'the stars').toEqual([]);
    expect(await underToast(page, '.kl-below .caption--result .caption__text'), "the result's line").toEqual([]);
    expect(await underToast(page, '.kl-below .controls [data-control]'), 'the controls').toEqual([]);
  });
}

/** Where the island's houses stand on screen, from the island's own geometry and the stage's size. */
async function houseSpots(page: Page): Promise<Point[]> {
  const { box, canvas, total } = await page.evaluate(() => {
    const element = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
    const rect = element.getBoundingClientRect();
    return {
      box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      canvas: { width: element.width, height: element.height },
      total: window.__kl!.state().island.season.total,
    };
  });
  // The layout is made in canvas pixels; the page works in CSS pixels.
  const scale = canvas.width / box.width;
  return computeIslandLayout(canvas.width, canvas.height, total).houses.map((house) => ({ x: box.x + house.x / scale, y: box.y + house.y / scale }));
}

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568, large: true }, ...ON_ITS_SIDE] as readonly Size[]) {
  test(`the Island tab at ${sizeName(size)}: a house's card keeps its buttons and its close mark clear of the toast`, async ({ context }) => {
    const page = await staleCopy(context, size);
    await finishTonightQuietly(page);
    await openTab(page, 'island');
    const [house] = await houseSpots(page);
    // The island comes in with a short animation, and takes taps once it is in place.
    await expect
      .poll(
        async () => {
          await page.touchscreen.tap(house!.x, house!.y);
          return page.evaluate(() => window.__kl!.state().island.selected?.house ?? null);
        },
        { message: 'a tap on the first house picks it', intervals: [300] },
      )
      .toBe(1);
    await page.locator('.house [data-house-close]').waitFor();
    expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
    expect(await page.locator('.house button').count(), "the card's buttons").toBeGreaterThanOrEqual(3);
    expect(await underToast(page, '.house button'), "the card's buttons and close mark").toEqual([]);
  });
}

test('the streak popover lies over the toast', async ({ context }) => {
  // Over a lit Night Watch board the toast rests at the top of the stage, under the header's streak chip.
  const page = await staleCopy(context, { width: 390, height: 844 });
  await finishTonightQuietly(page);
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await solveQuietly(page);
  await page.waitForFunction(() => window.__kl!.state().play.result !== null);
  await page.locator('[data-streak-chip]').tap();
  const popover = page.locator('[data-streak-popover]');
  await popover.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-streak-popover]')!.getAnimations().every((animation) => animation.playState === 'finished'));
  expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);

  const toast = await restingToast(page);
  const over = await popover.evaluate((element, box) => {
    const rect = element.getBoundingClientRect();
    const shared = {
      left: Math.max(box.left, rect.left),
      top: Math.max(box.top, rect.top),
      right: Math.min(box.right, rect.right),
      bottom: Math.min(box.bottom, rect.bottom),
    };
    // Points across the popover, and across the part it shares with the toast: each must be the popover's.
    const grid = (part: typeof shared): Array<[number, number]> =>
      part.right - part.left < 2 || part.bottom - part.top < 2
        ? []
        : [0.05, 0.25, 0.5, 0.75, 0.95].flatMap((fx) => [0.05, 0.5, 0.95].map((fy): [number, number] => [part.left + fx * (part.right - part.left), part.top + fy * (part.bottom - part.top)]));
    const hidden = [...grid({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }), ...grid(shared)].filter(
      ([x, y]) => !element.contains(document.elementFromPoint(x, y)),
    );
    return { shared: grid(shared).length, hidden: hidden.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`) };
  }, toast);
  expect(over.shared, 'points the popover and the toast share').toBeGreaterThan(0);
  expect(over.hidden, 'points of the popover under something else').toEqual([]);
});

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568, large: true }, ...ON_ITS_SIDE] as readonly Size[]) {
  test(`a closed Night Watch at ${sizeName(size)} keeps its button to tonight's puzzle clear of the toast`, async ({ context }) => {
    await settingsFile(context, { 'watch.access': 'afterDaily' });
    const page = await staleCopy(context, size);
    await openTab(page, 'watch');
    await page.locator('.locked [data-control="go_tonight"]').waitFor();
    expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
    expect(await underToast(page, '.locked [data-control="go_tonight"]'), "the button to tonight's puzzle").toEqual([]);
  });
}

for (const size of [{ width: 568, height: 320 }, { width: 320, height: 568, large: true }] as readonly Size[]) {
  test(`at ${sizeName(size)} a sheet body scrolled to its end stays there while the sheet is drawn again under the toast`, async ({ context }) => {
    const page = await staleCopy(context, size);
    await solveQuietly(page);
    await sheetShown(page, 'daily_done');
    await restingToast(page);
    const body = page.locator('.sheet-layer:not(.is-leaving)[data-sheet="daily_done"] .sheet__body');
    const end = await body.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return { top: element.scrollTop, room: element.scrollHeight - element.clientHeight };
    });
    expect(end.room, 'the body scrolls').toBeGreaterThan(0);
    expect(end.top).toBe(end.room);

    // A minute later the closing line counts down, and the sheet is drawn again.
    const before = await sheet(page);
    await advanceClock(page, 60_000);
    await page.waitForFunction((line) => {
      const open = window.__kl!.state().sheet;
      return open?.kind === 'daily_done' && open.closing !== line;
    }, before?.kind === 'daily_done' ? before.closing : '');
    const after = await sheet(page);
    if (after?.kind !== 'daily_done') throw new Error('the done-for-today sheet is no longer open');
    // The new line is on screen: the sheet was drawn again.
    await expect(page.locator('.sheet-layer:not(.is-leaving)[data-sheet="daily_done"]')).toContainText(after.closing);
    expect(await body.evaluate((element) => element.scrollTop), 'where the body was scrolled').toBe(end.top);
    expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
  });
}

for (const size of [{ width: 568, height: 320 }, { width: 320, height: 568, large: true }] as readonly Size[]) {
  test(`at ${sizeName(size)} the share sheet scrolled to its end stays there while it is drawn again under the toast`, async ({ context }) => {
    await stubShare(context, 'failed');
    const page = await staleCopy(context, size);
    await finishTonightQuietly(page);
    await openTab(page, 'watch');
    await boardShown(page, /^watch-/);
    await solveQuietly(page);
    await page.waitForFunction(() => window.__kl!.state().play.result !== null);
    // The challenge text is the longest the share sheet shows.
    await pressControl(page, 'challenge_friend');
    await sheetShown(page, 'share');
    await restingToast(page);
    const layer = page.locator('.sheet-layer:not(.is-leaving)[data-sheet="share"]');
    await expect(layer.locator('.sheet__foot [data-action="primary"]')).toHaveText(SHARE.share);
    const body = layer.locator('.sheet__body');
    const end = await body.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return { top: element.scrollTop, room: element.scrollHeight - element.clientHeight };
    });
    expect(end.room, 'the body scrolls').toBeGreaterThan(0);
    expect(end.top).toBe(end.room);

    // The device's share sheet fails: the sheet stays, drawn again with Copy in Share's place, its text unchanged.
    await answerSheet(page, 'primary');
    await expect(layer.locator('.sheet__foot [data-action="primary"]')).toHaveText(SHARE.copy);
    expect(await body.evaluate((element) => ({ top: element.scrollTop, room: element.scrollHeight - element.clientHeight })), 'where the body was scrolled').toEqual(end);
    expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
  });
}
