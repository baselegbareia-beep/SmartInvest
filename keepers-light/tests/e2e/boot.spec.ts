import { readdirSync } from 'node:fs';
import type { BrowserContext, Page, Route } from '@playwright/test';
import { BOOT } from '../../src/content/strings';
import { ADDRESS, PORTAL_SDK_HOST, STATISTICS, STATISTICS_HOSTS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { Outside, Problems } from './helpers/fixtures';
import { gameFrame } from './helpers/frame';
import { boardShown, finishTonightQuietly, gameUrl, lightBoard, openTab, passFirstNight, pinNight, pressControl, ready, rewriteSave } from './helpers/game';
import type { Surface } from './helpers/game';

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
    /** Set by the double-fault test when the late step of boot() is refused: what was on the page then. */
    __e2eLateStep?: { drawn: boolean; noteUp: boolean };
    /** Every error event of the page, in order: its message, and whether the game had started by then. */
    __e2eErrors?: Array<{ message: string; started: boolean }>;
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
  expect(await noteText(page)).toBe(BOOT.tooOld);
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
  outside.expected(...STATISTICS_HOSTS);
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
  outside.expected(PORTAL_SDK_HOST);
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

// --- Two failures, and failures that are not the game's (DESIGN.md section 8, the start-up note) ---

for (const first of [
  { error: 'Error', named: 'an Error', words: BOOT.failed, says: 'the game could not start' },
  { error: 'SyntaxError', named: 'a SyntaxError', words: BOOT.tooOld, says: 'the browser is too old' },
]) {
  test(`after ${first.named} of the game's own script that stopped nothing, a late step of boot() that throws leaves one note, saying ${first.says}`, async ({
    page,
    context,
    problems,
  }) => {
    problems.allow(/^uncaught: an error of the game that stopped nothing$/);
    problems.allow(/^uncaught: a late step of boot\(\) was refused$/);
    // One statement in front of the game's own script: it lets the script go on, then throws from its file.
    await page.route(
      `**/assets/${builtFile(WEB, /^index-.*\.js$/)}`,
      served(`await new Promise((go) => setTimeout(() => { go(); throw new ${first.error}('an error of the game that stopped nothing'); }, 0));\n`),
    );
    // By the time the game's view reads the stage's style the interface is drawn; the browser refuses that call.
    await context.addInitScript(() => {
      const real = window.getComputedStyle;
      window.getComputedStyle = function getComputedStyle(element: Element, pseudo?: string | null): CSSStyleDeclaration {
        if (element instanceof Element && element.classList.contains('kl-stage')) {
          window.__e2eLateStep = { drawn: document.getElementById('app')?.firstChild != null, noteUp: document.getElementById('kl-failed') !== null };
          throw new Error('a late step of boot() was refused');
        }
        return real.call(window, element, pseudo);
      };
    });
    await page.goto(gameUrl());
    await page.waitForFunction(() => window.__e2eLateStep !== undefined);
    expect(await page.evaluate(() => window.__e2eLateStep), 'the interface was drawn and the first note up when the late step failed').toEqual({
      drawn: true,
      noteUp: true,
    });
    const failedAt = await page.evaluate(() => performance.now());
    await page.waitForFunction((at) => performance.now() >= at + 2000, failedAt);

    const notes = await page.evaluate(() =>
      [...document.querySelectorAll('#kl-failed')].map((note) => {
        const box = note.getBoundingClientRect();
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return { text: note.textContent, onTop: top !== null && note.contains(top) };
      }),
    );
    expect(notes).toEqual([{ text: first.words, onTop: true }]);
    expect(problems.seen.filter((line) => line.startsWith('uncaught: '))).toHaveLength(2);
  });
}

/** Errors in code that is not a file of the game, made while the game's script is still on its way. */
const FOREIGN: Array<{ what: string; code: string; error: RegExp }> = [
  { what: 'an inline script that throws', code: "throw new Error('a stranger tripped');", error: /a stranger tripped/ },
  { what: 'an eval that throws', code: 'eval("throw new Error(\'a stranger tripped in eval\')");', error: /a stranger tripped in eval|unsafe-eval/ },
  { what: 'a timer given a string that throws', code: 'setTimeout("throw new Error(\'a stranger tripped in a timer\')", 0);', error: /a stranger tripped in a timer/ },
  { what: 'a selector this browser refuses', code: "document.querySelector('a:has-text(x)');", error: /a:has-text\(x\)/ },
];

/** How long the game's own script is held back: the foreign code runs 0.3 s into the page's life. */
const ENTRY_HELD_MS = 3000;

/**
 * Holds back the game's own script, and 0.3 s into the life of the game's page (not of a page
 * that embeds it) runs `code` as an inline script, as an extension or a host page might. Every
 * error event of the page is written down.
 */
async function foreignWhileLoading(page: Page, code: string): Promise<void> {
  await page.route(/\/assets\/index-[^/]*\.js$/, async (route) => {
    await new Promise((done) => setTimeout(done, ENTRY_HELD_MS));
    await route.continue().catch(() => undefined);
  });
  await page.addInitScript((text) => {
    if (location.pathname.startsWith('/__')) return;
    window.__e2eErrors = [];
    window.addEventListener('error', (event) => window.__e2eErrors!.push({ message: event.message, started: window.__kl !== undefined }), true);
    setTimeout(() => {
      const script = document.createElement('script');
      script.textContent = text;
      (document.head ?? document.documentElement).append(script);
    }, 300);
  }, code);
}

/**
 * The game started after the wait, no note was ever in the document, and the foreign error did
 * happen before the game had started (where the page let the code run at all).
 */
async function startedWithoutNote(surface: Surface, error: RegExp | null): Promise<void> {
  await ready(surface);
  await boardShown(surface, 'ftue-1');
  expect(await surface.evaluate(() => window.__e2eFailedSeen)).toBe(false);
  await expect(surface.locator('#kl-failed')).toHaveCount(0);
  if (error === null) return;
  const seen = (await surface.evaluate(() => window.__e2eErrors)) ?? [];
  expect(seen, 'the foreign code failed while the game was loading').toContainEqual({ message: expect.stringMatching(error), started: false });
}

for (const { what, code, error } of FOREIGN) {
  test(`${what} while the game is loading raises no note`, async ({ page, problems }) => {
    problems.allow(/^uncaught: .*(a stranger tripped|a:has-text\(x\))/);
    await foreignWhileLoading(page, code);
    await page.goto(gameUrl());
    await startedWithoutNote(page, error);
  });
}

test.describe('in the sandboxed preview', () => {
  // As in frame.spec.ts: Playwright's own blocking of service workers throws in a sandboxed frame.
  test.use({ serviceWorkers: 'allow' });

  for (const { what, code, error } of FOREIGN) {
    test(`${what} while the game is loading raises no note`, async ({ page, problems }) => {
      problems.allow(/^uncaught: .*(a stranger tripped|a:has-text\(x\)|unsafe-eval)/);
      // The host's policy allows inline scripts but no eval of a string: an eval is refused with an
      // error of its own, a timer's string is refused without one.
      problems.allow(/Content Security Policy directive because 'unsafe-eval' is not an allowed source|^console:  Note that 'script-src' was not explicitly set/);
      await foreignWhileLoading(page, code);
      await page.goto(ADDRESS.frame);
      await startedWithoutNote(await gameFrame(page), /setTimeout/.test(code) ? null : error);
    });
  }
});
