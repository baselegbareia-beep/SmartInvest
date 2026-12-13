import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Frame, Page } from '@playwright/test';
import { SHARE } from '../../src/content/strings';
import { encodeWatchCode } from '../../src/core/watchCode';
import { ADDRESS, PORTS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  lightBoard,
  noSheet,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  ready,
  sheet,
  sheetShown,
  snapshot,
  solveQuietly,
} from './helpers/game';
import { refuseCopyCommand } from './helpers/stubs';

/**
 * The sandboxed preview (`--mode artifact`, tests 23 and 24): its files as built, and the game in
 * `<iframe sandbox="allow-scripts">` on a page of another origin, served with its host's headers
 * (helpers/servers.ts). In such a frame the origin is opaque: storage is refused, there is no
 * clipboard API, and nothing outside may be asked for.
 */

const NIGHT = 3;
const BUILD = 'dist-e2e-artifact';

// Playwright's blocking of service workers is a script of its own in every frame, and in a frame
// sandboxed without allow-same-origin that script throws an uncaught error of its own (the browser
// refuses it `navigator.serviceWorker`). The browser itself disables service workers in such a
// frame, and the page around it registers none: the first test below checks that none exists.
test.use({ serviceWorkers: 'allow' });

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/** Opens the page that embeds the preview and returns the game's frame once its first board takes input. */
async function openFrame(page: Page, hash?: string): Promise<Frame> {
  await page.goto(hash === undefined ? ADDRESS.frame : `${ADDRESS.frame}?hash=${hash}`);
  let frame: Frame | undefined;
  await expect
    .poll(() => {
      frame = page.frames().find((one) => {
        const url = new URL(one.url());
        return url.port === String(PORTS.preview) && url.pathname === '/index.html';
      });
      return frame !== undefined;
    })
    .toBe(true);
  await ready(frame!);
  return frame!;
}

test('the built preview asks for nothing outside and registers no service worker', () => {
  expect(existsSync(join(BUILD, 'sw.js'))).toBe(false);
  expect(existsSync(join(BUILD, 'manifest.webmanifest'))).toBe(false);
  const page = readFileSync(join(BUILD, 'index.html'), 'utf8');
  const references = [...page.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((match) => match[1]!);
  expect(references.length).toBeGreaterThan(0);
  for (const reference of references) expect(reference, 'a file the page asks for').not.toMatch(/^(https?:)?\/\//);
  for (const file of readdirSync(join(BUILD, 'assets'))) {
    const text = readFileSync(join(BUILD, 'assets', file), 'utf8');
    if (file.endsWith('.css')) {
      for (const [, url] of text.matchAll(/url\(\s*["']?([^"')]+)/g)) expect(url, `${file}: url()`).not.toMatch(/^(https?:)?\/\//);
    }
    if (file.endsWith('.js')) expect(text, file).not.toContain('serviceWorker.register(');
  }
});

test('in the frame the first boards are drawn and lit, with storage refused and said so', async ({ page }) => {
  const frame = await openFrame(page);
  await boardShown(frame, 'ftue-1');
  await lightBoard(frame);
  await boardShown(frame, 'ftue-2');
  await lightBoard(frame);
  await boardShown(frame, 'ftue-3');
  await lightBoard(frame);
  await sheetShown(frame, 'prologue');
  await answerSheet(frame, 'primary');
  await boardShown(frame, `daily-${NIGHT}`);

  await openTab(frame, 'more');
  expect(await frame.evaluate(() => window.__kl!.state().more.progressIsSaved)).toBe(false);
  await expect(frame.locator('.more .notice')).toBeVisible();
  expect(await frame.evaluate(() => origin)).toBe('null');
  expect(page.context().serviceWorkers()).toEqual([]);
});

test("in the frame a friend's island opens from the fragment, and can be left", async ({ page }) => {
  const code = encodeWatchCode({ seedBase: 1_357_913, index: 3, mechanics: [], curve: 'saw' });
  // Storage is refused in the frame: every visit starts from the first night.
  const followed = await openFrame(page, `watch-${code}`);
  expect(new URL(followed.url()).hash).toBe(`#watch-${code}`);
  // The newcomer's prologue offers the friend's island first: its note opens on Night Watch.
  await passFirstNight(followed);
  await sheetShown(followed, 'challenge_intro');
  expect((await snapshot(followed)).tab).toBe('watch');
  await answerSheet(followed, 'primary');
  await noSheet(followed);
  await boardShown(followed, /^watch-/);
  expect((await snapshot(followed)).controls).toContain('leave_challenge');
  await pressControl(followed, 'leave_challenge');
  await followed.waitForFunction(() => !window.__kl!.state().play.controls.some((control) => control.id === 'leave_challenge'));
});

test('in the frame nothing offers a link to send: no challenge, no game to share; the result is copied', async ({ page }) => {
  const frame = await openFrame(page);
  await passFirstNight(frame);
  await boardShown(frame, `daily-${NIGHT}`);
  await solveQuietly(frame);
  await sheetShown(frame, 'daily_done');

  await answerSheet(frame, 'secondary');
  await sheetShown(frame, 'share');
  const shown = await sheet(frame);
  if (shown?.kind !== 'share') throw new Error('not the share sheet');
  expect(shown.text).not.toMatch(/https?:/);
  await expect(frame.locator('.sheet-layer:not(.is-leaving)[data-sheet="share"] [data-share-text]')).toHaveValue(shown.text);
  // Chromium still allows the older copy command in such a frame: Copy works and closes the sheet.
  await answerSheet(frame, 'primary');
  await sheetShown(frame, 'daily_done');
  await answerSheet(frame, 'primary');
  await noSheet(frame);

  await openTab(frame, 'watch');
  await boardShown(frame, /^watch-/);
  await solveQuietly(frame);
  await frame.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'next_watch'));
  await expect(frame.locator('[data-control="challenge_friend"]')).toHaveCount(0);
  await openTab(frame, 'more');
  await expect(frame.locator('[data-intent="share_game"]')).toHaveCount(0);
});

test('in the frame with the copy command refused, the share sheet stays and says so', async ({ page, context }) => {
  await refuseCopyCommand(context);
  const frame = await openFrame(page);
  await passFirstNight(frame);
  await boardShown(frame, `daily-${NIGHT}`);
  await solveQuietly(frame);
  await sheetShown(frame, 'daily_done');
  await answerSheet(frame, 'secondary');
  await sheetShown(frame, 'share');
  await answerSheet(frame, 'primary');
  const layer = frame.locator('.sheet-layer:not(.is-leaving)[data-sheet="share"]');
  await expect(layer.locator('.sharenote')).toHaveText(SHARE.copyRefused);
  expect((await snapshot(frame)).sheet).toBe('share');
});

test('in the frame the licence notices open', async ({ page }) => {
  const frame = await openFrame(page);
  await passFirstNight(frame);
  await openTab(frame, 'more');
  const button = frame.locator('[data-intent="licences"]');
  await button.click();
  await frame.waitForFunction(() => window.__kl!.state().more.licences.state === 'ready');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(frame.locator('.licences__scroll')).toContainText('Phaser');
});
