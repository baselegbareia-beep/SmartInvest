import { readdirSync } from 'node:fs';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { BOOT } from '../../src/content/strings';
import { ADDRESS, PORTAL_SDK_HOST, STATISTICS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { Outside, Problems } from './helpers/fixtures';
import { boardShown, finishTonightQuietly, gameUrl, lightBoard, openTab, passFirstNight, pinNight, pressControl, ready, rewriteSave } from './helpers/game';

/**
 * Test 30: the note that says the game could not start (`#kl-failed`, put there by the small
 * script in index.html before any file of the game is read). It must come when a file the game
 * needs is refused or cannot run, say "too old" only when the browser could not read the script,
 * and never come for what the game can do without (statistics, fonts, the generator worker, a
 * portal's SDK), for somebody else's script, or for a moment on a normal start.
 */

/** A file of a build, found by the start of its name: the names carry a content hash. */
function builtFile(dir: string, pattern: RegExp): string {
  const file = readdirSync(`${dir}/assets`).find((name) => pattern.test(name));
  if (file === undefined) throw new Error(`no file like ${pattern} in ${dir}/assets`);
  return file;
}

const WEB = 'dist-e2e';

declare global {
  interface Window {
    /** Set by the watcher below: the failure note was in the document at some moment. */
    __e2eFailedSeen?: boolean;
  }
}

/** Watches the document from its first node on: was there ever a failure note? */
async function watchForNote(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.__e2eFailedSeen = false;
    new MutationObserver(() => {
      if (document.getElementById('kl-failed') !== null) window.__e2eFailedSeen = true;
    }).observe(document, { childList: true, subtree: true });
  });
}

async function noteText(page: Page): Promise<string> {
  const note = page.locator('#kl-failed');
  await note.waitFor();
  return (await note.textContent()) ?? '';
}

/** The game started and plays; no failure note was ever in the document. */
async function startsQuietly(page: Page, base: string = ADDRESS.web): Promise<void> {
  await page.goto(gameUrl({ base }));
  await ready(page);
  await boardShown(page, 'ftue-1');
  // The first two seconds of the page, as a person would see them.
  await page.waitForFunction(() => performance.now() > 2000);
  expect(await page.evaluate(() => window.__e2eFailedSeen)).toBe(false);
  await expect(page.locator('#kl-failed')).toHaveCount(0);
}

/** The text of the too-old note, as the served page holds it. */
async function tooOldSentence(page: Page): Promise<string> {
  const html = await (await page.request.get(ADDRESS.web)).text();
  const match = html.match(/TOO_OLD\s*=\s*(["'])(.+?)\1/);
  if (match === null) throw new Error('the served index.html has no TOO_OLD sentence');
  return match[2]!;
}

const refuse = (route: Route): Promise<void> => route.abort('blockedbyclient');

/** A route handler that refuses, and counts what it refused: a test of "without X" must have had X asked for. */
function refusing(): { handler: (route: Route) => Promise<void>; readonly count: number } {
  const counter = {
    count: 0,
    handler: async (route: Route): Promise<void> => {
      counter.count += 1;
      await refuse(route);
    },
  };
  return counter;
}

/** Prefixes the file's own text with `head`. */
function served(head: string): (route: Route) => Promise<void> {
  return async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, body: head + (await response.text()) });
  };
}

test.beforeEach(async ({ context }) => {
  await watchForNote(context);
});

const REFUSED_IS_FATAL: Array<{ what: string; file: RegExp }> = [
  { what: "the game's own script", file: /^index-.*\.js$/ },
  { what: 'the style sheet', file: /^index-.*\.css$/ },
  { what: 'the engine', file: /^phaser-.*\.js$/ },
];

for (const { what, file } of REFUSED_IS_FATAL) {
  test(`with ${what} refused the page says the game could not start`, async ({ page, problems }) => {
    // The browser reports the refused file itself.
    problems.allow(/Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/);
    await page.route(`**/assets/${builtFile(WEB, file)}`, refuse);
    await page.goto(gameUrl());
    expect(await noteText(page)).toBe(BOOT.failed);
  });
}

test('with a statement in front of the script that throws, the page says the game could not start', async ({ page, problems }) => {
  problems.allow(/^uncaught: thrown in front of the game$/);
  await page.route(`**/assets/${builtFile(WEB, /^index-.*\.js$/)}`, served('throw new Error("thrown in front of the game");\n'));
  await page.goto(gameUrl());
  expect(await noteText(page)).toBe(BOOT.failed);
  expect(await page.evaluate(() => window.__kl === undefined)).toBe(true);
});

test('with a script this browser cannot read, the page says the browser is too old', async ({ page, problems }) => {
  problems.allow(/^uncaught: .*(Unexpected|Invalid)/);
  await page.route(`**/assets/${builtFile(WEB, /^index-.*\.js$/)}`, served('const a = {}; a?.b ??= 1 ?. ;\n'));
  await page.goto(gameUrl());
  expect(await noteText(page)).toBe(await tooOldSentence(page));
  expect(await tooOldSentence(page)).not.toBe(BOOT.failed);
});

test('on a normal start the note is never there, not even for a moment', async ({ page }) => {
  await startsQuietly(page);
});

test('with the fonts refused the game plays and says nothing', async ({ page, problems }) => {
  problems.allow(/Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/);
  const fonts = refusing();
  await page.route('**/assets/*.woff2', fonts.handler);
  await startsQuietly(page);
  expect(fonts.count).toBeGreaterThan(0);
});

test('with the generator worker refused the game plays and says nothing', async ({ page, context, problems }) => {
  problems.allow(/Failed to load resource: net::ERR_BLOCKED_BY_CLIENT/);
  const worker = refusing();
  await context.route(`**/assets/${builtFile(WEB, /^genWorker-.*\.js$/)}`, worker.handler);
  // The worker makes the Night Watch boards that follow the stored openers.
  await pinNight(context, 3);
  await startsQuietly(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await rewriteSave(page, (data) => {
    data.watch.level = 17;
  });
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await lightBoard(page);
  await pressControl(page, 'next_watch');
  await boardShown(page, /^watch-/);
  expect(worker.count).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__e2eFailedSeen)).toBe(false);
  await expect(page.locator('#kl-failed')).toHaveCount(0);
});

function refuseStatistics(outside: Outside, problems: Problems): void {
  outside.expected();
  outside.answer((request) => (request.host === STATISTICS.posthogHost || request.host === STATISTICS.gameAnalyticsHost ? { abort: true } : undefined));
  problems.allow(/Failed to load resource: net::(ERR_BLOCKED_BY_CLIENT|ERR_FAILED)/);
}

test('with the statistics files and hosts refused the game plays and says nothing', async ({ page, outside, problems }) => {
  refuseStatistics(outside, problems);
  const files = refusing();
  await page.route('**/keyed/assets/sdk-*.js', files.handler);
  await startsQuietly(page, ADDRESS.keyed);
  expect(files.count).toBeGreaterThan(0);
});

test("with the portal's SDK refused the portal build plays and says nothing", async ({ page, outside, problems }) => {
  outside.expected();
  outside.answer((request) => (request.host === PORTAL_SDK_HOST ? { abort: true } : undefined));
  problems.allow(/Failed to load resource: net::ERR_FAILED/);
  await startsQuietly(page, ADDRESS.portal);
  expect(outside.to(PORTAL_SDK_HOST)).toHaveLength(1);
});

test("an error in a script that is not the game's raises no note", async ({ page, context, problems }) => {
  // The test's own blob: script throws, as a browser extension's might.
  problems.allow(/^uncaught: .*not the game/);
  await context.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const script = document.createElement('script');
      script.src = URL.createObjectURL(new Blob(['throw new Error("an error that is not the game\'s");'], { type: 'text/javascript' }));
      document.head.append(script);
    });
  });
  await startsQuietly(page);
  expect(problems.seen.some((line) => /not the game/.test(line)), 'the stranger script did throw').toBe(true);
});
