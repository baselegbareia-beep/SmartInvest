import type { Page } from '@playwright/test';
import { TOASTS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import { answerSheet, pinNight, sheetShown, snapshot, solveQuietly, stillDrawn } from './helpers/game';
import { restingToast, sizeName, staleCopy } from './helpers/notice';
import type { Size } from './helpers/notice';

/**
 * A toast over an open sheet never hides what the keyboard focus is on (DESIGN.md section 9,
 * Toasts): each control Tab reaches is scrolled into view below the toast. Measured in the real
 * game on a phone-sized window on its side, where the sheets scroll, with the stale-copy notice
 * resting over the sheet's head (helpers/notice.ts).
 *
 * The sheet body itself takes the focus too, as a region that scrolls; its top may lie under the
 * toast (a known issue of the toast round: it is not a control), so it is not measured here.
 */

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/** Presses Tab until the focus comes back to where it began, and says, for each control on the way, how much of it lay under the toast. */
async function tabAround(page: Page): Promise<{ visited: string[]; under: string[] }> {
  const visited: string[] = [];
  const under: string[] = [];
  for (let press = 0; press < 40; press++) {
    await page.keyboard.press('Tab');
    // The sheet may still be rising when the first Tab lands on it.
    await stillDrawn(page, [':focus', '.kl-layer .toast']);
    const toast = await restingToast(page);
    const focus = await page.evaluate((box) => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || active === document.body) return null;
      const rect = active.getBoundingClientRect();
      const area = Math.max(0, Math.min(box.right, rect.right) - Math.max(box.left, rect.left)) * Math.max(0, Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top));
      const label = active.getAttribute('aria-label') ?? active.getAttribute('data-action') ?? active.textContent?.trim().slice(0, 30) ?? '';
      return { what: `${active.tagName.toLowerCase()}.${[...active.classList].join('.')} "${label}"`, region: active.classList.contains('sheet__body'), area: Math.round(area) };
    }, toast);
    if (focus === null) continue;
    if (visited.includes(focus.what)) break;
    visited.push(focus.what);
    if (!focus.region && focus.area > 0) under.push(`${focus.what}: ${focus.area} px² under the toast`);
  }
  return { visited, under };
}

for (const size of [{ width: 568, height: 320 }, { width: 568, height: 320, large: true }] as readonly Size[]) {
  test.describe(`at ${sizeName(size)}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('Tab on the done-for-today sheet and on the share sheet never leaves the focused control under the toast', async ({ context }) => {
      const page = await staleCopy(context, size);
      await solveQuietly(page);
      await sheetShown(page, 'daily_done');
      expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
      const done = await tabAround(page);
      expect(done.visited.length, 'controls Tab reached on the done-for-today sheet').toBeGreaterThanOrEqual(2);
      expect(done.under, 'on the done-for-today sheet').toEqual([]);

      await answerSheet(page, 'secondary');
      await sheetShown(page, 'share');
      expect((await snapshot(page)).toast).toBe(TOASTS.staleCopy);
      const share = await tabAround(page);
      expect(share.visited.length, 'controls Tab reached on the share sheet').toBeGreaterThanOrEqual(2);
      expect(share.under, 'on the share sheet').toEqual([]);
    });
  });
}
