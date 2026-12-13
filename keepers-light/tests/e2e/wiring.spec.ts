import { expect, test } from './helpers/fixtures';
import { finishTonightQuietly, openGame, openTab, passFirstNight, pinNight } from './helpers/game';

/**
 * Test 35: two lines of wiring that only a browser reaches (the mutants U6b and U8 of the
 * interface survive every unit test). "Read page N" is on the card of a lit house on the island:
 * the done-for-today sheet shows the page itself, with no such button.
 */

test('"Read page N" on the island leaves the focus on that page of the Journal', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await openTab(page, 'island');

  // The stepper selects a lit house without a tap on the canvas.
  await page.locator('[data-step="1"]').first().tap();
  const read = page.locator('.house__read');
  await read.waitFor();
  const pageNumber = Number(await read.getAttribute('data-page'));
  expect(pageNumber).toBeGreaterThan(0);
  await read.tap();

  await page.waitForFunction(() => window.__kl!.state().tab === 'journal');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''), { message: 'the heading of that page has the focus' })
    .toBe(`kl-journal-page-${pageNumber}-label`);
  await expect(page.locator(`#kl-journal-page-${pageNumber}-label`)).toBeInViewport();
});

test('a tap on the streak chip opens its popover and a second tap closes it', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);

  const chip = page.locator('[data-streak-chip]');
  const popover = page.locator('[data-streak-popover]');
  await expect(chip).toHaveAttribute('aria-expanded', 'false');
  await expect(popover).toHaveCount(0);

  await chip.tap();
  await expect(popover).toBeVisible();
  await expect(chip).toHaveAttribute('aria-expanded', 'true');

  await chip.tap();
  await expect(popover).toHaveCount(0);
  await expect(chip).toHaveAttribute('aria-expanded', 'false');
});
