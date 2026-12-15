import type { Page } from '@playwright/test';
import { encodeWatchCode } from '../../src/core/watchCode';
import { CHALLENGE, FIRST_NIGHT_END, TOASTS } from '../../src/content/strings';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  gameUrl,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  ready,
  reload,
  save,
  settled,
  sheet,
  sheetShown,
  snapshot,
  solveQuietly,
  toastShown,
} from './helpers/game';

/**
 * A friend's challenge (DESIGN.md section 7): a lit Night Watch board can be sent as a link,
 * `?source=share_watch#watch-<code>`, that opens the same island for the friend, with a note
 * first. The island is kept, with its line, until it is lit or left.
 */

const NIGHT = 3;

/** Codes of the friend's islands in the tests that do not need a sender: boards of the hand-checked pack. */
const CODE_A = encodeWatchCode({ seedBase: 1_234_567, index: 3, mechanics: [], curve: 'saw' });
const CODE_B = encodeWatchCode({ seedBase: 7_654_321, index: 5, mechanics: [], curve: 'saw' });

/** The link as a friend follows it, with the test hook added. */
function followed(code: string): string {
  return gameUrl({ query: { source: 'share_watch' }, hash: `watch-${code}` });
}

/** A player whose first night and tonight are behind them, on the Tonight tab. */
async function regularPlayer(page: Page): Promise<void> {
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
}

/** Follows a friend's link in a new page load and answers its note. */
async function acceptChallenge(page: Page, code: string): Promise<void> {
  await page.goto(followed(code));
  await ready(page);
  await sheetShown(page, 'challenge_intro');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, /^watch-/);
  await page.waitForFunction((kept) => window.__kl!.save().watch.challenge?.code === kept, code);
}

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

test("Challenge a friend gives a link that opens the same island for the friend, after its note", async ({ page, sealedContext }) => {
  await regularPlayer(page);
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  const island = await page.evaluate(() => {
    const level = window.__kl!.level()!;
    return { land: level.land, lanterns: level.lanterns, w: level.w };
  });
  await dragSolution(page);
  await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'challenge_friend'));
  await pressControl(page, 'challenge_friend');
  await sheetShown(page, 'share');
  const shared = await sheet(page);
  if (shared?.kind !== 'share') throw new Error('not the share sheet');
  const link = new URL(shared.text.split('\n').pop()!);
  expect(link.origin + link.pathname).toBe(ADDRESS.web);
  expect([...link.searchParams]).toEqual([['source', 'share_watch']]);
  expect(link.hash).toMatch(/^#watch-[A-Za-z0-9-]{4,24}$/);
  const code = link.hash.slice('#watch-'.length);

  // A friend who has never played.
  const friend = await sealedContext();
  await pinNight(friend.context, NIGHT);
  const other = await friend.context.newPage();
  await other.goto(followed(code));
  await ready(other);
  // The first night comes first; its last sheet offers the friend's island.
  await passFirstNight(other);
  await sheetShown(other, 'challenge_intro');
  const [arrival] = await eventsNamed(other, 'session_start');
  expect(arrival?.props).toMatchObject({ source: 'share_watch', first_source: 'share_watch' });
  // The source has left the address; the island's code stays until its note is answered.
  expect(await other.evaluate(() => [location.search, location.hash])).toEqual(['?e2e=1', `#watch-${code}`]);
  expect((await save(other)).watch.challenge).toBeNull();

  // A reload with the note open shows it again.
  await reload(other);
  await sheetShown(other, 'challenge_intro');
  expect((await save(other)).watch.challenge).toBeNull();

  await answerSheet(other, 'primary');
  await noSheet(other);
  await boardShown(other, /^watch-/);
  const theirs = await other.evaluate(() => {
    const level = window.__kl!.level()!;
    return { land: level.land, lanterns: level.lanterns, w: level.w };
  });
  expect(theirs).toEqual(island);
  expect((await save(other)).watch.challenge).toEqual({ code, progress: null });
  expect(await other.evaluate(() => location.hash)).toBe('');
  expect((await snapshot(other)).controls).toEqual(['undo', 'restart', 'hint', 'leave_challenge']);
});

test("the prologue of a newcomer who came by a friend's link offers the friend's island", async ({ page }) => {
  await page.goto(followed(CODE_A));
  await ready(page);
  for (const board of [1, 2, 3]) {
    await boardShown(page, `ftue-${board}`);
    await solveQuietly(page);
  }
  await sheetShown(page, 'prologue');
  const prologue = await sheet(page);
  expect(prologue?.kind === 'prologue' && prologue.primary).toBe(FIRST_NIGHT_END.friendsIsland);
});

test("a friend's island half-played comes back after a reload, and lighting it brings its own sheet", async ({ page }) => {
  await regularPlayer(page);
  await acceptChallenge(page, CODE_A);
  await dragSolution(page, 4);
  const line = (await snapshot(page)).path;

  await reload(page);
  await settled(page);
  expect(await snapshot(page)).toMatchObject({ tab: 'tonight', sheet: null });
  await openTab(page, 'watch');
  await settled(page);
  const back = await snapshot(page);
  expect(back).toMatchObject({ sheet: null });
  expect(back.path).toEqual(line);
  expect(back.controls).toContain('leave_challenge');

  await dragSolution(page);
  await sheetShown(page, 'challenge_done');
  const done = await sheet(page);
  expect(done?.kind === 'challenge_done' && done.title).toBe(CHALLENGE.doneTitle);
  const layer = page.locator('.sheet-layer:not(.is-leaving)[data-sheet="challenge_done"]');
  await expect(layer.locator('[data-action="secondary"]')).toHaveText(CHALLENGE.reply);
  await expect(layer.locator('[data-action="primary"]')).toHaveText(CHALLENGE.close);
  await expect(layer.locator('[data-action="tertiary"]')).toHaveText(CHALLENGE.goWatch);
  expect((await save(page)).watch.challenge).toBeNull();

  await answerSheet(page, 'secondary');
  await sheetShown(page, 'share');
  const reply = await sheet(page);
  if (reply?.kind !== 'share') throw new Error('not the share sheet');
  expect([...new URL(reply.text.split('\n').pop()!).searchParams]).toEqual([['source', 'share_reply']]);
});

test("Back to your own watch forgets the friend's island and shows the player's own board with its line", async ({ page }) => {
  await regularPlayer(page);
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await dragSolution(page, 2);
  const own = await snapshot(page);

  await acceptChallenge(page, CODE_A);
  await dragSolution(page, 3);
  await pressControl(page, 'leave_challenge');
  await page.waitForFunction(() => window.__kl!.save().watch.challenge === null);
  await page.waitForFunction((id) => window.__kl!.level()?.id === id, own.level!.id);
  const after = await snapshot(page);
  expect(after.path).toEqual(own.path);
  expect(after.controls).not.toContain('leave_challenge');
  // (The own board was put away with reason session_end when the link was followed in a new page load.)
  const left = (await eventsNamed(page, 'level_abandon')).filter((event) => event.props.mode === 'challenge').map((event) => event.props);
  expect(left).toEqual([expect.objectContaining({ id: `challenge-${CODE_A}`, reason: 'left' })]);
});

test('a link followed while the game is open on Night Watch opens its note', async ({ page }) => {
  await regularPlayer(page);
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await page.evaluate((code) => {
    location.hash = `watch-${code}`;
  }, CODE_A);
  await sheetShown(page, 'challenge_intro');
});

test("a second link while a friend's island is in play waits, and replaces it only when its note is answered", async ({ page }) => {
  await regularPlayer(page);
  await acceptChallenge(page, CODE_A);
  await dragSolution(page, 3);
  const first = await snapshot(page);

  await page.evaluate((code) => {
    location.hash = `watch-${code}`;
  }, CODE_B);
  await toastShown(page, TOASTS.challengeWaiting);
  const waiting = await snapshot(page);
  expect(waiting.badges).toContain('watch');
  expect(waiting.path).toEqual(first.path);
  expect(waiting.sheet).toBeNull();

  await page.locator('button[data-tab="watch"]').click();
  await sheetShown(page, 'challenge_intro');
  expect((await save(page)).watch.challenge?.code).toBe(CODE_A);
  await answerSheet(page, 'primary');
  await page.waitForFunction((code) => window.__kl!.save().watch.challenge?.code === code, CODE_B);
});
