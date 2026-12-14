import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as plain } from '@playwright/test';
import type { Page } from '@playwright/test';
import { ADDRESS } from './helpers/addresses';
import { BUILD_VARIABLES } from './helpers/builds';
import { seal, test } from './helpers/fixtures';
import { DEFAULT_NIGHT, UNPINNED, boardShown, gameUrl, nightAt, openGame, pinDefaultNight, pinNight, pinnedNight, ready, sheetShown } from './helpers/game';

/**
 * The rules every other test stands on (playwright.config.ts): nothing the browser sends reaches
 * another machine, no service worker keeps files between tests, every test plays a night it
 * chose, and no `.env` file of the project reaches a build under test. This project runs first.
 * If a test here fails, the phone and desktop tests do not run; the `alone` timing tests still do,
 * because they are this project's teardown, which Playwright runs whatever the outcome.
 */

const NOWHERE = 'https://example.invalid/';

/**
 * A request from `page` to a name that can never resolve must die at the dead proxy: refused
 * there, not merely failed. A proxy that accepts the connection (one that could pass the request
 * on) fails it otherwise, with net::ERR_TUNNEL_CONNECTION_FAILED. `page` is in a context without
 * routes: a route would answer the request in the proxy's place.
 */
async function diesAtTheDeadProxy(page: Page): Promise<void> {
  const failed = page.waitForEvent('requestfailed', (request) => request.url() === NOWHERE);
  const refused = await page.evaluate(async (url) => {
    try {
      await fetch(url, { mode: 'no-cors', cache: 'no-store' });
      return false;
    } catch {
      return true;
    }
  }, NOWHERE);
  expect(refused, 'the request was refused').toBe(true);
  expect((await failed).failure()?.errorText, 'how the request failed').toBe('net::ERR_PROXY_CONNECTION_FAILED');
}

plain('a request that no route handler answers dies at the dead proxy', async ({ page }) => {
  await page.goto(ADDRESS.web + 'licenses.txt');
  await diesAtTheDeadProxy(page);
});

plain('a context made with browser.newContext has the dead proxy too', async ({ browser }) => {
  // Playwright Test gives a context a test makes the project's `use.proxy`, as it gives the fixtures' own.
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(ADDRESS.web + 'licenses.txt');
    await diesAtTheDeadProxy(page);
  } finally {
    await context.close();
  }
});

plain("the browser's own proxy, met by a context made without one, is dead too", async ({ browser }) => {
  // `proxy: undefined` keeps Playwright Test from giving this context `use.proxy`, so its requests
  // meet the proxy the browser was launched with, the layer behind every other. It is given no
  // address to open: the `.invalid` host is all it asks for.
  const bare = await browser.newContext({ proxy: undefined });
  try {
    await diesAtTheDeadProxy(await bare.newPage());
  } finally {
    await bare.close();
  }
});

test('the context route answers and counts every request to another host', async ({ page, outside }) => {
  outside.expected('example.invalid');
  await page.goto(ADDRESS.web + 'licenses.txt');
  const status = await page.evaluate(async () => (await fetch('https://example.invalid/probe', { cache: 'no-store' })).status);
  expect(status).toBe(200);
  expect(outside.requests.map((request) => request.url)).toEqual(['https://example.invalid/probe']);
});

plain('a request to a host the test did not name fails it, though it named another', async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const sealed = await seal(context);
    sealed.outside.expected('named.invalid');
    const page = await context.newPage();
    await page.goto(ADDRESS.web + 'licenses.txt');
    await page.evaluate(async () => {
      for (const host of ['named.invalid', 'other.invalid']) await fetch(`https://${host}/probe`, { cache: 'no-store' });
    });
    expect(() => sealed.verify()).toThrow(/requests to a host other than 127\.0\.0\.1, named\.invalid[\s\S]*https:\/\/other\.invalid\/probe/);
    sealed.outside.expected('other.invalid');
    expect(() => sealed.verify()).not.toThrow();
  } finally {
    await context.close();
  }
});

plain('a WebSocket to another host is recorded, closed at once, and fails the test with its own message', async ({ browser }) => {
  const context = await browser.newContext();
  try {
    const sealed = await seal(context);
    const page = await context.newPage();
    await page.goto(ADDRESS.web + 'licenses.txt');
    const closed = await page.evaluate(
      () =>
        new Promise<number>((done) => {
          const socket = new WebSocket('wss://socket.invalid/live');
          socket.addEventListener('close', (event) => done(event.code));
        }),
    );
    expect(closed).toBe(1008);
    expect(sealed.outside.sockets.map((socket) => socket.url)).toEqual(['wss://socket.invalid/live']);
    expect(sealed.outside.requests).toEqual([]);
    expect(() => sealed.verify()).toThrow(/WebSockets to a host other than 127\.0\.0\.1[\s\S]*wss:\/\/socket\.invalid\/live/);
  } finally {
    await context.close();
  }
});

plain("a worker's WebSocket to another host is not seen by the routes, and the dead proxy refuses it", async ({ browser }) => {
  // The worker cannot tell who refused its socket: any proxy that refuses it closes it with 1006
  // too. A worker's socket meets the proxy of the worker's context, and its context is made with
  // browser.newContext, which Playwright Test gives `use.proxy`. A page in another context made
  // so, left unsealed so that no route answers in the proxy's place, shows which proxy that is. It
  // is given no address to open: the `.invalid` host is all it asks for.
  const unsealed = await browser.newContext();
  try {
    await diesAtTheDeadProxy(await unsealed.newPage());
  } finally {
    await unsealed.close();
  }

  const context = await browser.newContext();
  try {
    const sealed = await seal(context);
    const page = await context.newPage();
    await page.goto(ADDRESS.web + 'licenses.txt');
    const heard = await page.evaluate(
      () =>
        new Promise<string[]>((done) => {
          const source = `const socket = new WebSocket('ws://worker-socket.invalid/live');
            socket.onopen = () => postMessage('open');
            socket.onerror = () => postMessage('error');
            socket.onclose = (event) => postMessage('close ' + event.code);`;
          const worker = new Worker(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
          const seen: string[] = [];
          worker.onmessage = (event) => {
            const heard = String(event.data);
            seen.push(heard);
            if (heard === 'open' || heard.startsWith('close')) done(seen);
          };
        }),
    );
    // 1006: the connection failed before it opened. A socket the route had closed would say 1008.
    expect(heard, "what the worker's socket did").toEqual(['error', 'close 1006']);
    expect(sealed.outside.sockets, 'sockets the routes saw').toEqual([]);
    expect(sealed.outside.requests).toEqual([]);
    expect(() => sealed.verify()).not.toThrow();
  } finally {
    await context.close();
  }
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

/** The page's clock is on `night`, less than a minute past 10:00 UTC (the pin was made just now). */
async function onNight(page: Page, night: number): Promise<void> {
  expect(await pinnedNight(page)).toBe(night);
  const since = (await page.evaluate(() => Date.now())) - nightAt(night);
  expect(since).toBeGreaterThanOrEqual(0);
  expect(since).toBeLessThan(60_000);
}

test('a test that pins no night plays the default one, in every context the fixtures make', async ({ page, sealedContext }) => {
  await openGame(page);
  await onNight(page, DEFAULT_NIGHT);
  const friend = await sealedContext();
  const other = await friend.context.newPage();
  await openGame(other);
  await onNight(other, DEFAULT_NIGHT);
});

test("a test's own pin wins over the default night, whichever was made first", async ({ page, context, browser }) => {
  // Here the fixtures pinned the default before the test's pin; in the second context it comes after.
  await pinNight(context, 9);
  await openGame(page);
  await onNight(page, 9);

  const later = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const sealed = await seal(later);
    await pinNight(later, 10);
    await pinDefaultNight(later);
    const other = await later.newPage();
    await openGame(other);
    await onNight(other, 10);
    // Checked once the context is closed, as `sealedContext` does: a beacon sent while it closes counts.
    await later.close();
    sealed.verify();
  } finally {
    await later.close();
  }
});

plain('a game opened without a pinned night is stopped with a message that says how to pin one', async ({ browser }) => {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const sealed = await seal(context);
    const page = await context.newPage();
    await page.goto(gameUrl());
    await expect(ready(page)).rejects.toThrow(UNPINNED);
    // A test that opened it with `page.goto` and skipped `ready` is stopped where it waits.
    await expect(boardShown(page, /./)).rejects.toThrow(UNPINNED);
    await expect(sheetShown(page, 'prologue')).rejects.toThrow(UNPINNED);
    await context.close();
    sealed.verify();
  } finally {
    await context.close();
  }
});

/** The text of every TypeScript file under `dir`. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [readFileSync(path, 'utf8')] : [];
  });
}

plain('every build variable the code reads is set for each build of the suite', () => {
  const read = new Set<string>();
  for (const text of sources('src')) for (const found of text.matchAll(/import\.meta\.env\.(VITE_[A-Z0-9_]+)/g)) read.add(found[1]!);
  const names = /const ENV_NAMES = \[([^\]]*)\]/.exec(readFileSync('vite.config.ts', 'utf8'));
  expect(names, 'ENV_NAMES in vite.config.ts').not.toBeNull();
  for (const found of names![1]!.matchAll(/'(VITE_[A-Z0-9_]+)'/g)) read.add(found[1]!);
  expect(read.size).toBeGreaterThan(0);
  expect([...BUILD_VARIABLES].sort(), 'BUILD_VARIABLES in tests/e2e/helpers/builds.ts').toEqual([...read].sort());
});
