import type { Page } from '@playwright/test';
import { GAME } from '../../src/config/game';
import { TOASTS } from '../../src/content/strings';
import { ADDRESS, STATISTICS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { OutsideRequest } from './helpers/fixtures';
import { countLoads, finishTonightQuietly, openGame, openTab, passFirstNight, pinNight, ready, reload, save, snapshot } from './helpers/game';

/**
 * Test 34: "Erase progress" on a build with (made-up) statistics keys, where GameAnalytics keeps
 * entries of its own in localStorage. After the erase and its one reload nothing on the device
 * names the erased player, and the new player's statistics start again at session 1.
 *
 * Stage 2: "from the confirming tap until the new page has started no request reaches a
 * statistics host" is not asserted here. The colleague's work on the erase is still changing
 * that window; this suite asserts everything else about the erase.
 */

/** The confirming tap is ignored this long after the button was armed (src/ui/index.ts, ERASE_GUARD_MS). */
const PAST_ERASE_GUARD_MS = 450;
const ERASE_MARK = 'kl.erased.v1';

test.beforeEach(async ({ context, outside }) => {
  outside.expected();
  await pinNight(context, 3);
});

async function storedEntries(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((key) => [key, localStorage.getItem(key) ?? ''])));
}

/** Two taps in More, the second after the guard, and the one page load that follows. */
async function eraseProgress(page: Page): Promise<number> {
  await openTab(page, 'more');
  const arm = page.locator('[data-erase="arm"]');
  await arm.scrollIntoViewIfNeeded();
  await arm.click();
  await page.waitForTimeout(PAST_ERASE_GUARD_MS);
  const loads = countLoads(page);
  const reloaded = page.waitForEvent('load');
  await page.locator('[data-erase="confirm"]').click();
  await reloaded;
  await ready(page);
  // Time for a second reload, which must not come.
  await page.waitForTimeout(1000);
  return loads.count;
}

interface GaEvent {
  category?: string;
  user_id?: string;
  session_num?: number;
}

/** The events GameAnalytics sent, from the requests to its host (its bodies are JSON arrays). */
function gaEvents(requests: readonly OutsideRequest[]): GaEvent[] {
  return requests
    .filter((request) => request.host === STATISTICS.gameAnalyticsHost && /\/events(\?|$)/.test(request.url) && request.body !== null)
    .flatMap((request) => {
      try {
        const body: unknown = JSON.parse(request.body!);
        return Array.isArray(body) ? (body as GaEvent[]) : [];
      } catch {
        return [];
      }
    });
}

test('after the erase nothing stored names the erased player, and the new one starts at session 1', async ({ page, outside }) => {
  test.setTimeout(90_000);
  await openGame(page, { base: ADDRESS.keyed });
  await passFirstNight(page);
  await page.waitForFunction(() => Object.keys(localStorage).some((key) => key.startsWith('GA::')), null, { timeout: 30_000 });
  // A second session for the player who will be erased: their next one would be number 3.
  await reload(page);
  const erased = (await save(page)).playerId;
  const before = await storedEntries(page);
  expect(Object.keys(before).filter((key) => key.startsWith('GA::')).length).toBeGreaterThan(0);
  expect(Object.values(before).some((value) => value.includes(erased))).toBe(true);

  const sentBefore = outside.requests.length;
  expect(await eraseProgress(page)).toBe(1);

  const after = await storedEntries(page);
  expect(after[ERASE_MARK], 'the erase mark is gone once the new page has started').toBeUndefined();
  const fresh = (await save(page)).playerId;
  expect(fresh).not.toBe(erased);
  expect(Object.entries(after).filter(([, value]) => value.includes(erased)).map(([key]) => key), 'stored entries that name the erased player').toEqual([]);
  expect((await snapshot(page)).level?.id).toBe('ftue-1');

  // GameAnalytics sends its events in batches, every few seconds.
  await expect
    .poll(() => gaEvents(outside.requests.slice(sentBefore)).filter((event) => event.user_id === fresh).length, { timeout: 30_000 })
    .toBeGreaterThan(0);
  const ofNewPlayer = gaEvents(outside.requests.slice(sentBefore)).filter((event) => event.user_id === fresh);
  expect(new Set(ofNewPlayer.map((event) => event.session_num))).toEqual(new Set([1]));
});

test('without first-night boards the page after the erase says so once', async ({ page, context }) => {
  // A settings file kept from an earlier visit that turns the first-night boards off.
  await context.addInitScript(
    ({ key, file }) => {
      if (sessionStorage.getItem('e2e-seeded') !== null) return;
      localStorage.setItem(key, file);
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: GAME.storage.remoteConfig, file: JSON.stringify({ tunables: { 'ftue.enabled': false }, experiments: {} }) },
  );
  await openGame(page, { base: ADDRESS.keyed });
  const start = await snapshot(page);
  expect(start).toMatchObject({ bare: false, toast: null });
  expect(start.level?.id).toBe('daily-3');
  await finishTonightQuietly(page);

  expect(await eraseProgress(page)).toBe(1);
  expect((await snapshot(page)).toast).toBe(TOASTS.erased);
  expect((await storedEntries(page))[ERASE_MARK]).toBeUndefined();

  await reload(page);
  expect((await snapshot(page)).toast, 'the next page load says nothing').toBeNull();
});
