import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  finishTonightQuietly,
  lightBoard,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  reload,
  settled,
  sheetShown,
  snapshot,
} from './helpers/game';

/**
 * A browser that will not keep the game's progress (private modes, blocked site data): the game
 * plays all the same and says, in More, that progress lasts for this visit only.
 */

test.beforeEach(async ({ context }) => {
  await pinNight(context, 3);
});

test('with storage blocked the game plays, and More says progress lasts for this visit only', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
  await openGame(page);
  await boardShown(page, 'ftue-1');
  await lightBoard(page);
  await boardShown(page, 'ftue-2');
  await lightBoard(page);
  await boardShown(page, 'ftue-3');
  await lightBoard(page);
  await sheetShown(page, 'prologue');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, 'daily-3');

  await openTab(page, 'more');
  expect(await page.evaluate(() => window.__kl!.state().more.progressIsSaved)).toBe(false);
  await expect(page.locator('.more .notice')).toBeVisible();
});

test('storage that reads but refuses writes: the visit starts from the stored progress', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  // From the next page load on, nothing can be written.
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
  });
  await reload(page);
  await settled(page);
  const now = await snapshot(page);
  expect(now).toMatchObject({ bare: false, done: true, tab: 'tonight', streak: 1 });
});
