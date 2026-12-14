import type { BrowserContext, Page } from '@playwright/test';
import { GAME } from '../../src/config/game';
import { DEFAULT_TUNABLES } from '../../src/config/tunables';
import { CAPTIONS, MORE, STREAK_CHIP } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import { boardShown, drag, finishTonightQuietly, lightNights, openGame, openTab, passFirstNight, pinNight, save, setDayOffset, settled, snapshot } from './helpers/game';

/**
 * Words the player reads at set moments (DESIGN.md sections 4 and 6): How to play in More, with
 * its line about the streak only where there is a streak; the note under a hard night's board for
 * a newcomer, before the first move; and the streak chip's words for two, one and no freezes ready.
 */

/** The game's settings file, as an earlier visit would have kept it, with these tunables. */
async function settingsFile(context: BrowserContext, tunables: Record<string, string | number | boolean>): Promise<void> {
  await context.addInitScript(
    ({ key, file }) => {
      if (sessionStorage.getItem('e2e-seeded') !== null) return;
      localStorage.setItem(key, file);
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: GAME.storage.remoteConfig, file: JSON.stringify({ tunables, experiments: {} }) },
  );
}

async function howToPlay(page: Page): Promise<{ state: string[]; shown: string[] }> {
  await openTab(page, 'more');
  const state = await page.evaluate(() => window.__kl!.state().more.howToPlay);
  const shown = await page.locator('section[aria-labelledby="kl-more-how"] .prose p').allTextContents();
  return { state, shown };
}

test.describe('How to play', () => {
  test.beforeEach(async ({ context }) => {
    await pinNight(context, 3);
  });

  test('says how the streak holds and mends, from the number of freezes', async ({ page }) => {
    await openGame(page);
    await passFirstNight(page);
    const expected = [...MORE.howToPlay, MORE.howToPlayStreak(DEFAULT_TUNABLES.streak.maxFreezes), MORE.keyboard];
    expect(await howToPlay(page)).toEqual({ state: expected, shown: expected });
  });

  test('says nothing of a streak where there is none', async ({ page, context }) => {
    // The settings file may turn the streak off (the arm of the streak experiment without one).
    await settingsFile(context, { 'streak.mode': 'none' });
    await openGame(page);
    await passFirstNight(page);
    await finishTonightQuietly(page);
    expect((await snapshot(page)).streak, 'no streak chip').toBeNull();
    const expected = [...MORE.howToPlay, MORE.keyboard];
    expect(await howToPlay(page)).toEqual({ state: expected, shown: expected });
  });
});

/** The caption in the state and on screen, read once the frame that draws the state has passed. */
async function captionWords(page: Page): Promise<{ state: string; shown: string }> {
  await settled(page);
  return {
    state: (await snapshot(page)).caption,
    shown: (await page.locator('.kl-below .caption .caption__text').textContent()) ?? '',
  };
}

test("a hard night says so under the board before the first move, until three nights are lit", async ({ page, context }) => {
  // Night 4 is a Thursday: medium. Nights 6 and 7 are hard.
  await pinNight(context, 4);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-4');
  expect((await snapshot(page)).level?.tier).toBe('medium');
  expect((await captionWords(page)).state).not.toBe(CAPTIONS.hardNight);

  await lightNights(page, 4, 2, 4);
  await setDayOffset(page, 2);
  await boardShown(page, 'daily-6');
  expect((await snapshot(page)).level?.tier).toBe('hard');
  expect(await captionWords(page), 'two nights lit').toEqual({ state: CAPTIONS.hardNight, shown: CAPTIONS.hardNight });
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);
  await drag(page, solution.slice(0, 2));
  await page.waitForFunction(() => window.__kl!.path().length === 2);
  expect(await captionWords(page), 'after the first move').toEqual({ state: '', shown: '' });

  await finishTonightQuietly(page);
  await setDayOffset(page, 3);
  await boardShown(page, 'daily-7');
  expect((await snapshot(page)).level?.tier).toBe('hard');
  expect(await captionWords(page), 'three nights lit').toEqual({ state: '', shown: '' });
});

test("the streak chip's words with two, one and no streak freezes ready", async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  const chip = page.locator('[data-streak-chip]');
  const words = page.locator('[data-streak-popover]');
  const read = async (): Promise<string> => {
    await chip.click();
    const text = (await words.textContent()) ?? '';
    await chip.click();
    await expect(words).toHaveCount(0);
    return text;
  };
  const streak = async (): Promise<[number, number, number]> => {
    const { current, freezes, best } = (await save(page)).streak;
    return [current, freezes, best];
  };

  await finishTonightQuietly(page);
  expect(await streak()).toEqual([1, 2, 1]);
  expect(await read()).toBe(STREAK_CHIP.live(1, 2, 1));

  // Night 4 missed: a freeze keeps the streak.
  await setDayOffset(page, 2);
  await boardShown(page, 'daily-5');
  expect(await streak()).toEqual([1, 1, 1]);
  expect(await read()).toBe(STREAK_CHIP.live(1, 1, 1));
  await finishTonightQuietly(page);
  expect(await read()).toBe(STREAK_CHIP.live(2, 1, 2));

  // Night 6 missed: the last freeze.
  await setDayOffset(page, 4);
  await boardShown(page, 'daily-7');
  expect(await streak()).toEqual([2, 0, 2]);
  expect(await read()).toBe(STREAK_CHIP.live(2, 0, 2));
});
