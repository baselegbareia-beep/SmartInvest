import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { ShareType } from '../../src/contracts/events';
import { MORE } from '../../src/content/strings';
import { encodeWatchCode } from '../../src/core/watchCode';
import { ADDRESS, PORTAL_SDK_HOST } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  drag,
  eventsNamed,
  gameUrl,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  ready,
  reload,
  sheet,
  sheetShown,
  solveQuietly,
} from './helpers/game';
import { PORTAL_GAME_PAGE, answerPortalSdk, arriveByInvite, portalCalls, sdkPresent } from './helpers/portal';

/**
 * The portal build (`--mode crazygames`), tests 23 and 36: its page asks for the portal's SDK
 * without waiting for it; the game plays with the SDK slow, refused or present; the privacy text
 * names the portal; and every share carries the portal's invite link when the SDK gives one.
 */

const NIGHT = 3;
const BUILD = 'dist-e2e-crazygames';

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

test('the built page asks for the SDK with async and registers no service worker', () => {
  const page = readFileSync(join(BUILD, 'index.html'), 'utf8');
  const tags = page.match(/<script\b[^>]*>/g) ?? [];
  const sdk = tags.filter((tag) => tag.includes(`//${PORTAL_SDK_HOST}/`));
  expect(sdk).toHaveLength(1);
  expect(sdk[0]).toMatch(/\sasync[\s>=]/);
  expect(existsSync(join(BUILD, 'sw.js'))).toBe(false);
  expect(existsSync(join(BUILD, 'manifest.webmanifest'))).toBe(false);
  const scripts = readdirSync(join(BUILD, 'assets')).filter((file) => file.endsWith('.js'));
  for (const file of scripts) expect(readFileSync(join(BUILD, 'assets', file), 'utf8'), file).not.toContain('serviceWorker.register(');
});

test('with the SDK three seconds late the first board takes input before it, and the first move still reaches it', async ({ page, outside }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  answerPortalSdk(outside, 'links', held);
  const sentAt = Date.now() + 3000;
  const timer = setTimeout(release, 3000);
  try {
    // An async script holds back the page's load event, not the game: wait for the document only.
    await page.goto(gameUrl({ base: ADDRESS.portal }), { waitUntil: 'domcontentloaded' });
    await ready(page);
    // The board is ready while the SDK's script is still on its way.
    expect(outside.to(PORTAL_SDK_HOST)).toHaveLength(1);
    expect(await sdkPresent(page)).toBe(false);

    // The first move of a first-night board, before the SDK is there.
    const line = await page.evaluate(() => window.__kl!.level()!.solution.slice(0, 2));
    await drag(page, line);
    await page.waitForFunction(() => window.__kl!.path().length === 2);
    expect(await sdkPresent(page), 'the SDK is still held back').toBe(false);
    expect(Date.now(), 'all of the above happened before the SDK was answered').toBeLessThan(sentAt);
  } catch (error) {
    clearTimeout(timer);
    release();
    throw error;
  }
  await held;
  // The game tells the late SDK everything it missed, in order (asking for invite links is not part of that).
  const lifecycle = async (): Promise<string[]> => (await portalCalls(page)).map(([name]) => name).filter((name) => name !== 'inviteLink');
  await expect.poll(lifecycle).toEqual(['init', 'loadingStart', 'loadingStop', 'gameplayStart']);
});

test('with the SDK refused the game plays', async ({ page, outside, problems }) => {
  answerPortalSdk(outside, 'refused');
  // The browser reports the refused script itself.
  problems.allow(/Failed to load resource: net::ERR_FAILED/);
  await openGame(page, { base: ADDRESS.portal });
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  expect(await sdkPresent(page)).toBe(false);
});

async function shareText(page: Page): Promise<string> {
  await sheetShown(page, 'share');
  const shown = await sheet(page);
  if (shown?.kind !== 'share') throw new Error('not the share sheet');
  return shown.text;
}

/** Sends the open share sheet with its filled button and returns what that reported. */
async function sendShare(page: Page): Promise<{ type: ShareType; method: string }> {
  const before = (await eventsNamed(page, 'share_click')).length;
  await answerSheet(page, 'primary');
  await page.waitForFunction((count) => window.__kl!.events().filter((event) => event.name === 'share_click').length > count, before);
  const { type, method } = (await eventsNamed(page, 'share_click')).at(-1)!.props;
  return { type, method };
}

function portalLink(text: string): URL {
  const link = new URL(text.split('\n').at(-1)!);
  expect(link.origin + link.pathname).toBe(PORTAL_GAME_PAGE);
  return link;
}

test("the privacy text names the portal, and every share carries the portal's invite link", async ({ page, context, outside }) => {
  answerPortalSdk(outside, 'links');
  await openGame(page, { base: ADDRESS.portal });
  await passFirstNight(page);

  await openTab(page, 'more');
  // Beside the portal's own code the game speaks for itself only.
  const privacy = await page.evaluate(() => window.__kl!.state().more.privacy);
  expect(privacy.slice(0, 3)).toEqual([MORE.privacyDevicePortal, MORE.privacyNothingSentByGame, MORE.privacyPortal]);
  expect(privacy).not.toContain(MORE.privacyDevice);
  expect(privacy).not.toContain(MORE.privacyNothingSent);
  const shown = await page.locator('section[aria-labelledby="kl-more-privacy"] .prose p').allTextContents();
  expect(shown).toEqual(privacy);

  // Tonight's result.
  await openTab(page, 'tonight');
  await boardShown(page, `daily-${NIGHT}`);
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'secondary');
  expect([...portalLink(await shareText(page)).searchParams]).toEqual([['source', 'share_daily']]);
  expect(await sendShare(page)).toEqual({ type: 'daily_result', method: 'portal' });
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await noSheet(page);

  // A challenge from a lit Night Watch island.
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await solveQuietly(page);
  await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'challenge_friend'));
  await page.locator('[data-control="challenge_friend"]').click();
  const challenge = portalLink(await shareText(page));
  expect(challenge.searchParams.get('source')).toBe('share_watch');
  expect(challenge.searchParams.get('watch')).toMatch(/^[A-Za-z0-9-]{4,24}$/);
  expect(await sendShare(page)).toEqual({ type: 'watch_challenge', method: 'portal' });
  await noSheet(page);

  // The game itself.
  await openTab(page, 'more');
  await page.locator('[data-intent="share_game"]').click();
  expect([...portalLink(await shareText(page)).searchParams]).toEqual([['source', 'share_game']]);
  expect(await sendShare(page)).toEqual({ type: 'game_link', method: 'portal' });
  await noSheet(page);

  // The reply to a friend's island this visit came to through the portal's invite link.
  const code = encodeWatchCode({ seedBase: 3_141_592, index: 4, mechanics: [], curve: 'saw' });
  await arriveByInvite(context, { watch: code, source: 'share_watch' });
  await reload(page);
  await sheetShown(page, 'challenge_intro');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, /^watch-/);
  await solveQuietly(page);
  await sheetShown(page, 'challenge_done');
  await answerSheet(page, 'secondary');
  expect([...portalLink(await shareText(page)).searchParams]).toEqual([['source', 'share_reply']]);
  expect(await sendShare(page)).toEqual({ type: 'challenge_reply', method: 'portal' });

  const reported = (await eventsNamed(page, 'share_click')).map((event) => event.props.method);
  expect(reported).toEqual(['portal', 'portal', 'portal', 'portal']);
});

test('with no invite link the result goes out without a link, and there is no challenge or game to share', async ({ page, outside }) => {
  answerPortalSdk(outside, 'no-links');
  await openGame(page, { base: ADDRESS.portal });
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'secondary');
  const text = await shareText(page);
  expect(text).not.toMatch(/https?:/);
  const sent = await sendShare(page);
  expect(sent.type).toBe('daily_result');
  expect(sent.method).not.toBe('portal');
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await noSheet(page);

  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await solveQuietly(page);
  await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'next_watch'));
  await expect(page.locator('[data-control="challenge_friend"]')).toHaveCount(0);

  await openTab(page, 'more');
  await expect(page.locator('[data-intent="share_game"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__kl!.state().more.privacy)).toContain(MORE.privacyPortal);
});
