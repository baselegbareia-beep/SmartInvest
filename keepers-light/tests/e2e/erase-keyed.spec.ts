import type { Page, Request } from '@playwright/test';
import { GAME } from '../../src/config/game';
import { TOASTS } from '../../src/content/strings';
import { ADDRESS, DEAD_PROXY, STATISTICS } from './helpers/addresses';
import { bodyText, expect, test } from './helpers/fixtures';
import type { OutsideRequest } from './helpers/fixtures';
import { countLoads, finishTonightQuietly, openGame, openTab, passFirstNight, pinNight, ready, reload, save, snapshot } from './helpers/game';

/**
 * Test 34: "Erase progress" on a build with (made-up) statistics keys, where GameAnalytics keeps
 * entries of its own in localStorage. After the erase and its one reload nothing on the device
 * names the erased player, and the new player's statistics start again at session 1. From the
 * confirming tap until the new page has started no request reaches a statistics host, and the
 * ones after it name the new player only (DESIGN.md section 8, "Erase progress").
 */

/** The confirming tap is ignored this long after the button was armed (src/ui/index.ts, ERASE_GUARD_MS). */
const PAST_ERASE_GUARD_MS = 450;
const ERASE_MARK = 'kl.erased.v1';

test.use({
  // As in privacy.spec.ts: without the flag PostHog takes the browser for a bot and sends nothing,
  // and only one of the two services would be erasing.
  launchOptions: { args: ['--disable-blink-features=AutomationControlled'], proxy: DEAD_PROXY },
});

test.beforeEach(async ({ context, outside }) => {
  outside.expected(STATISTICS.posthogHost, STATISTICS.gameAnalyticsHost);
  await pinNight(context, 3);
  // PostHog also reads the browser's brands, which name the headless browser.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined }));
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

/** One request the browser started, in the order it started them. */
interface Started {
  host: string;
  url: string;
  /** document, script, fetch, xhr, ping ... */
  type: string;
  /** The player ids a statistics request names (GameAnalytics' user_id, PostHog's distinct_id and $device_id). */
  ids: string[];
}

const STATISTICS_HOSTS: readonly string[] = [STATISTICS.posthogHost, STATISTICS.gameAnalyticsHost];
/** Asked for by the page itself the moment the confirming tap reaches it, before the game hears of the tap. */
const TAP_MARK = '/__e2e-erase-tap';

function playerIds(request: Request): string[] {
  const body = bodyText(request) ?? '';
  return [...new Set([...body.matchAll(/"(?:user_id|distinct_id|\$device_id)"\s*:\s*"([^"]+)"/g)].map((match) => match[1]!))];
}

test('from the confirming tap until the new page has started no request reaches a statistics host, and the ones after it name the new player only', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000);
  // Every request the browser starts, also one no route gets to answer (a beacon sent while the
  // page closes goes to the dead proxy): the order they start in is the order of these events.
  const started: Started[] = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    const statistics = STATISTICS_HOSTS.includes(url.hostname);
    started.push({ host: url.hostname, url: url.href, type: request.resourceType(), ids: statistics ? playerIds(request) : [] });
  });
  await context.route(`**${TAP_MARK}`, (route) => route.fulfill({ status: 204 }));
  // Capturing on the window comes before any listener of the game's, on the tap that confirms.
  await context.addInitScript((mark) => {
    window.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('[data-erase="confirm"]') !== null) void fetch(mark, { keepalive: true });
      },
      true,
    );
  }, TAP_MARK);

  await openGame(page, { base: ADDRESS.keyed });
  await passFirstNight(page);
  const erased = (await save(page)).playerId;
  const statistics = (from: number, to = started.length): Started[] => started.slice(from, to).filter((one) => STATISTICS_HOSTS.includes(one.host));
  await expect
    .poll(() => STATISTICS_HOSTS.filter((host) => statistics(0).some((one) => one.host === host && one.ids.includes(erased))), { timeout: 30_000 })
    .toEqual(STATISTICS_HOSTS);

  // Straight on to the erase: what the player did in More is still waiting to be sent.
  expect(await eraseProgress(page)).toBe(1);
  const fresh = (await save(page)).playerId;
  expect(fresh).not.toBe(erased);

  const tap = started.findIndex((one) => one.url.endsWith(TAP_MARK));
  expect(tap, 'the confirming tap reached the page').toBeGreaterThanOrEqual(0);
  const newPage = started.findIndex((one, index) => index > tap && one.type === 'document' && one.url.startsWith(ADDRESS.keyed));
  expect(newPage, 'the erase asked for a new page').toBeGreaterThan(tap);
  expect(statistics(tap, newPage).map((one) => one.url), 'statistics requests between the tap and the new page').toEqual([]);

  // Both services start again, for the new player.
  await expect.poll(() => STATISTICS_HOSTS.filter((host) => statistics(newPage).some((one) => one.host === host)), { timeout: 30_000 }).toEqual(STATISTICS_HOSTS);
  const after = statistics(newPage);
  expect(
    after.filter((one) => one.ids.length === 0 || one.ids.some((id) => id !== fresh)).map((one) => `${one.url} ${JSON.stringify(one.ids)}`),
    'statistics requests after the erase that do not name the new player alone',
  ).toEqual([]);
});
