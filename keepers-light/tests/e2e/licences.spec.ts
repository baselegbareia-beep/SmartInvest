import type { Page } from '@playwright/test';
import { MORE } from '../../src/content/strings';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import { openGame, openTab, passFirstNight, pinNight } from './helpers/game';

/**
 * The licence notices (More > About): closed until asked for, then read once from `licenses.txt`
 * beside the game and shown in a block that scrolls down and takes the keyboard.
 */

test.beforeEach(async ({ context }) => {
  await pinNight(context, 3);
});

async function licencesState(page: Page): Promise<string> {
  return page.evaluate(() => window.__kl!.state().more.licences.state);
}

for (const [build, base] of [
  ['web', ADDRESS.web],
  ['sandboxed preview', ADDRESS.preview],
] as const) {
  test(`the licence notices are read once and shown in a block that scrolls down (${build} build)`, async ({ page, context }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let asked = 0;
    await context.route('**/licenses.txt', async (route) => {
      asked += 1;
      await held;
      await route.continue();
    });
    await openGame(page, { base });
    await passFirstNight(page);
    await openTab(page, 'more');

    const toggle = page.locator('[data-intent="licences"]');
    await toggle.scrollIntoViewIfNeeded();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await licencesState(page)).toBe('closed');
    expect(asked).toBe(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.waitForFunction(() => window.__kl!.state().more.licences.state === 'loading');
    await expect(page.locator('.licences__status')).toHaveText(MORE.licencesLoading);
    release();
    await page.waitForFunction(() => window.__kl!.state().more.licences.state === 'ready');

    const text = await page.evaluate(() => window.__kl!.state().more.licences.text);
    for (const name of ['Phaser', 'Matter.js', 'SIL Open Font License']) expect(text).toContain(name);
    const block = page.locator('.licences__scroll');
    await expect(block).toBeVisible();
    await expect(block).toHaveAttribute('tabindex', '0');
    const shape = await block.evaluate((element) => ({
      down: element.scrollHeight > element.clientHeight,
      sideways: element.scrollWidth > element.clientWidth,
      page: document.documentElement.scrollWidth > window.innerWidth,
    }));
    expect(shape).toEqual({ down: true, sideways: false, page: false });

    // It takes the keyboard: focused, a key scrolls it.
    await block.focus();
    await page.keyboard.press('PageDown');
    await expect.poll(() => block.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    // Closed and opened again: the file is not asked for a second time.
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
    await page.waitForFunction(() => window.__kl!.state().more.licences.state === 'ready');
    expect(asked).toBe(1);
  });
}

test('with the file withheld the notices are missing, and one calm sentence names the file', async ({ page, context, problems }) => {
  // The browser itself logs the refused file.
  problems.allow(/Failed to load resource: the server responded with a status of 404/);
  await context.route('**/licenses.txt', (route) => route.fulfill({ status: 404, body: 'Not found' }));
  await openGame(page);
  await passFirstNight(page);
  await openTab(page, 'more');
  const toggle = page.locator('[data-intent="licences"]');
  await toggle.scrollIntoViewIfNeeded();
  await toggle.click();
  await page.waitForFunction(() => window.__kl!.state().more.licences.state === 'missing');
  await expect(page.locator('.licences__status')).toHaveText(MORE.licencesMissing);
  await expect(page.locator('.licences__scroll')).toHaveCount(0);
});
