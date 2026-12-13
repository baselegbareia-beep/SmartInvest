import { expect, test as plain } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ADDRESS } from './helpers/addresses';
import { test } from './helpers/fixtures';
import { openGame } from './helpers/game';

/**
 * The rules every other test stands on (playwright.config.ts): nothing the browser sends reaches
 * another machine, and no service worker keeps files between tests. This project runs first; if
 * a test here fails, no other test runs.
 */

/** A request to a name that can never resolve, made from a page on this machine. True when it was refused. */
async function refused(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    try {
      await fetch('https://example.invalid/', { mode: 'no-cors', cache: 'no-store' });
      return false;
    } catch {
      return true;
    }
  });
}

plain('a request that no route handler answers dies at the dead proxy', async ({ page }) => {
  await page.goto(ADDRESS.web + 'licenses.txt');
  expect(await refused(page)).toBe(true);
});

plain('a context made with browser.newContext has the dead proxy too', async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(ADDRESS.web + 'licenses.txt');
    expect(await refused(page)).toBe(true);
  } finally {
    await context.close();
  }
});

test('the context route answers and counts every request to another host', async ({ page, outside }) => {
  outside.expected();
  await page.goto(ADDRESS.web + 'licenses.txt');
  const status = await page.evaluate(async () => (await fetch('https://example.invalid/probe', { cache: 'no-store' })).status);
  expect(status).toBe(200);
  expect(outside.requests.map((request) => request.url)).toEqual(['https://example.invalid/probe']);
});

test('the web build plays without a service worker in these tests', async ({ page }) => {
  // Playwright's block answers the game's own registration (made once the page has loaded) with this warning.
  const blocked = page.waitForEvent('console', (message) => message.text().includes('Service Worker registration blocked'));
  await openGame(page);
  await blocked;
  const workers = await page.evaluate(async () => ({
    registrations: (await navigator.serviceWorker.getRegistrations()).length,
    controlled: navigator.serviceWorker.controller !== null,
  }));
  expect(workers).toEqual({ registrations: 0, controlled: false });
});
