import { ADDRESS, STATISTICS_HOSTS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import { boardShown, gameUrl, pinNight, ready, reload } from './helpers/game';

/**
 * Test 25, the one test with service workers allowed: the installable web build's worker takes
 * over the page and keeps the game, its licence notices included, for a visit without network.
 * It runs on the build with (made-up) statistics keys, so that there are statistics files to keep
 * out of the cache: they are fetched only by players who have statistics on.
 */

test.use({ serviceWorkers: 'allow' });

test('the worker controls the page, and the game and its notices open offline; the statistics files are not kept', async ({ page, context, outside, problems }) => {
  // The statistics hosts are answered by the seal; offline, the browser reports what it cannot fetch.
  outside.expected(...STATISTICS_HOSTS);
  problems.allow(/net::ERR_INTERNET_DISCONNECTED/);
  await pinNight(context, 3);
  const statisticsFiles: string[] = [];
  page.on('request', (request) => {
    if (/\/assets\/sdk-[^/]+\.js$/.test(request.url())) statisticsFiles.push(request.url());
  });

  await page.goto(gameUrl({ base: ADDRESS.keyed }));
  await ready(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) await reload(page);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? null)).toBe('activated');
  // The page asked for the statistics files (statistics are on), so the worker had its chance to keep them.
  await expect.poll(() => statisticsFiles.length).toBeGreaterThanOrEqual(1);

  await context.setOffline(true);
  try {
    await reload(page);
    await boardShown(page, 'ftue-1');
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

    const notices = await page.evaluate(async () => {
      const response = await fetch('./licenses.txt');
      return { status: response.status, text: await response.text() };
    });
    expect(notices.status).toBe(200);
    expect(notices.text).toContain('Phaser');
    expect(notices.text).toContain('SIL Open Font License');

    const kept = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) urls.push(request.url);
      }
      return urls;
    });
    expect(kept.some((url) => /\/assets\/phaser-[^/]+\.js/.test(url)), 'the engine is kept').toBe(true);
    // The statistics SDKs are the `sdk-*` chunks; the game's own small adapters for them are its code like any other.
    expect(kept.filter((url) => /\/assets\/sdk-[^/]+\.js/.test(url)), 'statistics files in a cache').toEqual([]);
  } finally {
    await context.setOffline(false);
  }
});
