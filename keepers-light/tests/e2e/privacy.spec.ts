import type { Page } from '@playwright/test';
import { MORE } from '../../src/content/strings';
import { ADDRESS, DEAD_PROXY, STATISTICS, STATISTICS_HOSTS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { Outside, OutsideRequest } from './helpers/fixtures';
import { finishTonightQuietly, openGame, openTab, passFirstNight, pinNight, reload } from './helpers/game';

/**
 * Statistics in a build that has keys for them (made-up keys, hosts that cannot exist; every
 * request is answered on this machine). The privacy text says what this copy sends; the switch
 * in More stops it at once; a browser's Global Privacy Control signal counts as "off".
 */

test.use({
  // Without this flag the statistics client takes the browser for a bot (navigator.webdriver)
  // and sends nothing, and there would be nothing to test.
  launchOptions: { args: ['--disable-blink-features=AutomationControlled'], proxy: DEAD_PROXY },
});

const HOSTS: readonly string[] = [STATISTICS.posthogHost, STATISTICS.gameAnalyticsHost];

test.beforeEach(async ({ context }) => {
  await pinNight(context, 3);
  // The client also reads the browser's brands, which name the headless browser.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined }));
});

function statistics(outside: Outside): OutsideRequest[] {
  return outside.requests.filter((request) => HOSTS.includes(request.host));
}

async function privacy(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__kl!.state().more.privacy);
}

/** The events of one request to the PostHog host, as sent. */
function posthogEvents(request: OutsideRequest): Array<{ event: string; properties: Record<string, unknown> }> {
  if (request.body === null) return [];
  const parsed: unknown = JSON.parse(request.body);
  const list = Array.isArray(parsed) ? parsed : (parsed as { batch?: unknown[] }).batch ?? [parsed];
  return list as Array<{ event: string; properties: Record<string, unknown> }>;
}

/** The client's own properties that may leave (src/services/analytics/posthog.ts): none describes the visitor. */
const CLIENT_PROPERTIES = ['$lib', '$lib_version', '$process_person_profile', '$geoip_disable'];

test('the keyed build says what it sends, and each statistics event carries only the allowed properties', async ({ page, outside }) => {
  outside.expected(...STATISTICS_HOSTS);
  await openGame(page, { base: ADDRESS.keyed });
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await expect.poll(() => outside.to(STATISTICS.posthogHost).filter((request) => request.body !== null).length, { timeout: 20_000 }).toBeGreaterThan(2);

  await openTab(page, 'more');
  const text = await privacy(page);
  expect(text[0]).toBe(MORE.privacyDevice);
  expect(text.some((line) => line.startsWith(MORE.privacyStatistics))).toBe(true);
  expect(text).toEqual(expect.arrayContaining([MORE.privacyAddress, MORE.privacySwitch]));
  expect(text).not.toContain(MORE.privacyOffNow);
  expect(text).not.toContain(MORE.privacyNothingSent);

  const visitor = await page.evaluate(() => ({ userAgent: navigator.userAgent, language: navigator.language }));
  const events = outside.to(STATISTICS.posthogHost).flatMap(posthogEvents);
  expect(events.length).toBeGreaterThan(2);
  for (const sent of events) {
    const names = Object.keys(sent.properties);
    expect(names.filter((name) => name.startsWith('$') && !CLIENT_PROPERTIES.includes(name)), sent.event).toEqual([]);
    const flat = JSON.stringify(sent);
    expect(flat).not.toContain('127.0.0.1');
    expect(flat).not.toContain(visitor.userAgent);
    expect(flat).not.toContain(visitor.language);
  }
});

test('switching statistics off stops every request at once', async ({ page, outside }) => {
  outside.expected(...STATISTICS_HOSTS);
  await openGame(page, { base: ADDRESS.keyed });
  await passFirstNight(page);
  await expect.poll(() => statistics(outside).length, { timeout: 20_000 }).toBeGreaterThan(0);

  await openTab(page, 'more');
  const toggle = page.locator('[role="switch"][data-key="analytics"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  const off = outside.requests.length;
  expect(await privacy(page)).toContain(MORE.privacyOffNow);

  // Five seconds of play: tonight lit, Night Watch opened.
  await openTab(page, 'tonight');
  await finishTonightQuietly(page);
  await page.waitForTimeout(2500);
  await openTab(page, 'watch');
  await page.waitForTimeout(2500);
  expect(outside.requests.slice(off).filter((request) => HOSTS.includes(request.host))).toEqual([]);
});

test('with Global Privacy Control no request is ever made, and the text says nothing is sent', async ({ page, context }) => {
  // No statistics service is started at all: the text is that of a copy without one.
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true }));
  await openGame(page, { base: ADDRESS.keyed });
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await openTab(page, 'more');
  expect(await privacy(page)).toContain(MORE.privacyNothingSent);
  await page.waitForTimeout(3000);
  // The fixture fails the test for any request to another host.
});

test('the unkeyed build says it sends nothing at all, and sends nothing', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await openTab(page, 'more');
  const text = await privacy(page);
  expect(text.slice(0, 2)).toEqual([MORE.privacyDevice, MORE.privacyNothingSent]);
  expect(text.some((line) => line.startsWith(MORE.privacyStatistics))).toBe(false);
  expect(text).not.toContain(MORE.privacyDevicePortal);
  expect(text).not.toContain(MORE.privacyPortal);
});

for (const left of ['off', 'on'] as const) {
  test(`statistics files that arrive late: with the switch turned ${left} meanwhile, ${left === 'off' ? 'nothing' : 'something'} is sent`, async ({ page, context, outside }) => {
    outside.expected(...STATISTICS_HOSTS);
    // The first visit: the first night, so that More can be reached on the next one.
    await openGame(page, { base: ADDRESS.keyed });
    await passFirstNight(page);

    let release: () => void = () => undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let asked = 0;
    await context.route(/\/assets\/sdk-[a-z]+-[^/]*\.js$/, async (route) => {
      asked += 1;
      await held;
      await route.continue().catch(() => undefined);
    });
    await reload(page);
    await expect.poll(() => asked, { timeout: 10_000 }).toBeGreaterThan(0);

    const toggle = page.locator('[role="switch"][data-key="analytics"]');
    if (left === 'off') {
      await openTab(page, 'more');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
    }
    const before = statistics(outside).length;
    release();
    if (left === 'off') {
      await page.waitForTimeout(3000);
      expect(statistics(outside).slice(before)).toEqual([]);
    } else {
      await expect.poll(() => statistics(outside).length - before, { timeout: 20_000 }).toBeGreaterThan(0);
    }
  });
}
