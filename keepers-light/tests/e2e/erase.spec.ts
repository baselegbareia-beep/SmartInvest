import { ERASE_TEXT } from '../../src/ui/view/more';
import { expect, test } from './helpers/fixtures';
import { countLoads, finishTonightQuietly, openGame, openTab, passFirstNight, pinNight, ready, save, snapshot } from './helpers/game';

/**
 * "Erase progress" (DESIGN.md section 8): two steps, then a new player in this browser. The
 * settings stay; everything else, the player's id and the event log included, starts again.
 */

/** The confirming tap is ignored this long after the button was armed (src/ui/index.ts, ERASE_GUARD_MS). */
const PAST_ERASE_GUARD_MS = 450;

test('Erase progress keeps the settings, reloads once, and a new first night begins', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  const before = await save(page);

  await openTab(page, 'more');
  for (const key of ['analytics', 'sound', 'haptics', 'contrast']) {
    const toggle = page.locator(`[role="switch"][data-key="${key}"]`);
    const was = await toggle.getAttribute('aria-checked');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', was === 'true' ? 'false' : 'true');
  }
  const settings = (await save(page)).settings;
  expect(settings).toMatchObject({ analytics: false, sound: false, haptics: false, contrast: 'high' });

  const arm = page.locator('[data-erase="arm"]');
  await arm.scrollIntoViewIfNeeded();
  await arm.click();
  await expect(page.locator('.erase__question')).toHaveText(ERASE_TEXT.question);
  const loads = countLoads(page);
  await page.waitForTimeout(PAST_ERASE_GUARD_MS);
  const reloaded = page.waitForEvent('load');
  await page.locator('[data-erase="confirm"]').click();
  await reloaded;
  await ready(page);
  // Time for a second reload, which must not come.
  await page.waitForTimeout(1500);
  expect(loads.count).toBe(1);

  const now = await snapshot(page);
  // A bare first night is its own word that progress was erased: no toast says it again.
  expect(now).toMatchObject({ bare: true, tab: 'tonight', toast: null });
  expect(now.level?.id).toBe('ftue-1');
  const after = await save(page);
  expect(after.settings).toEqual(settings);
  expect(after.playerId).not.toBe(before.playerId);
  expect(after.daily.results).toEqual({});
  const log = await page.evaluate(() => window.__kl!.events());
  expect(log.filter((event) => ['daily_complete', 'level_complete', 'ftue_step_5'].includes(event.name))).toEqual([]);
  expect(new Set(log.map((event) => event.session))).toEqual(new Set([1]));
});
