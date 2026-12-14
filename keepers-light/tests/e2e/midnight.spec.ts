import type { BrowserContext, Page } from '@playwright/test';
import { DAILY_DONE, TOASTS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import {
  advanceClock,
  advanceClockTo,
  answerSheet,
  boardShown,
  dragSolution,
  nightAt,
  noSheet,
  openGame,
  passFirstNight,
  pinNight,
  sheet,
  sheetShown,
  solveQuietly,
  toastShown,
} from './helpers/game';

/**
 * 00:00 UTC (DESIGN.md section 6, Done for today and the new night): the game knows the night has
 * turned within a tick of it (250 ms), and the new night's board comes at once when nothing holds
 * it back, or at once when what held it back is over: the done-for-today sheet closed. A puzzle
 * finished just after midnight gets the late sheet, which keeps its own closing line.
 */

const NIGHT = 3;
const MIDNIGHT = nightAt(NIGHT + 1, { hour: 0 });
/** One tick of the game's clock check, with room for a busy machine. */
const AT_ONCE_MS = 1000;

/** Night 3's puzzle lit at about 23:59 UTC, its done-for-today sheet open. */
async function litBeforeMidnight(page: Page, context: BrowserContext): Promise<void> {
  await pinNight(context, NIGHT, { hour: 23, minute: 59, second: 0 });
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
}

interface Seen {
  /** performance.now() of the first click from here on. */
  clickAt: number | null;
  /** performance.now() and the page's clock on the first frame that shows the new night's board. */
  boardAt: number | null;
  boardClock: number | null;
}

declare global {
  interface Window {
    __e2eSeen?: Seen;
  }
}

/** Notes, in the page, the next click and the first frame that shows the board `id`. */
async function noteArrival(page: Page, id: string): Promise<void> {
  await page.evaluate((wanted) => {
    const seen: Seen = { clickAt: null, boardAt: null, boardClock: null };
    window.__e2eSeen = seen;
    document.addEventListener('click', () => void (seen.clickAt ??= performance.now()), { capture: true });
    const look = (): void => {
      if (window.__kl!.level()?.id === wanted) {
        seen.boardAt = performance.now();
        seen.boardClock = Date.now();
      } else {
        requestAnimationFrame(look);
      }
    };
    requestAnimationFrame(look);
  }, id);
}

/** The closing line of the open done-for-today sheet; null with another sheet or none. */
async function closingLine(page: Page): Promise<string | null> {
  const open = await sheet(page);
  return open?.kind === 'daily_done' ? open.closing : null;
}

async function arrived(page: Page): Promise<Seen> {
  await expect
    .poll(() => page.evaluate(() => window.__e2eSeen!.boardAt !== null), { message: "the new night's board has come", timeout: 10_000 })
    .toBe(true);
  return page.evaluate(() => window.__e2eSeen!);
}

for (const { second, how } of [
  { second: 5, how: 'primary' },
  { second: 50, how: 'dismiss' },
] as const) {
  test(`a done-for-today sheet closed ${second} s after 00:00 UTC (${how === 'primary' ? 'Done for today' : 'its close mark'}) brings the new night's board at once`, async ({ page, context }) => {
    await litBeforeMidnight(page, context);
    await advanceClockTo(page, MIDNIGHT + second * 1000);
    // Within a tick the sheet says so itself.
    await expect.poll(() => closingLine(page)).toBe(DAILY_DONE.closingReady(NIGHT));

    await noteArrival(page, `daily-${NIGHT + 1}`);
    await answerSheet(page, how);
    const seen = await arrived(page);
    expect(seen.boardAt! - seen.clickAt!, "ms from closing the sheet to the new night's board").toBeLessThan(AT_ONCE_MS);
    await noSheet(page);
    await toastShown(page, TOASTS.newNight);
  });
}

test("with no sheet open, a lit board gives way to the new night's board within a second of 00:00 UTC, not before", async ({ page, context }) => {
  await litBeforeMidnight(page, context);
  await answerSheet(page, 'primary');
  await noSheet(page);
  await noteArrival(page, `daily-${NIGHT + 1}`);
  await advanceClockTo(page, MIDNIGHT - 1000);

  const seen = await arrived(page);
  expect(seen.boardClock! - MIDNIGHT, "ms past 00:00 UTC on the page's clock when the new night's board came").toBeGreaterThanOrEqual(0);
  expect(seen.boardClock! - MIDNIGHT, "ms past 00:00 UTC on the page's clock when the new night's board came").toBeLessThan(AT_ONCE_MS);
  await toastShown(page, TOASTS.newNight);
});

test('the late sheet keeps its own closing line while minutes pass', async ({ page, context }) => {
  await pinNight(context, NIGHT, { hour: 23, minute: 59, second: 0 });
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  await dragSolution(page, 4);
  // 00:00:20 UTC: the line in progress keeps its night, and finished now it gets the late sheet.
  await advanceClockTo(page, MIDNIGHT + 20_000);
  await toastShown(page, TOASTS.newNightKept);
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));

  // A minute and more, ticks included: the line every open done sheet has redrawn is not this one's.
  await advanceClock(page, 61_000);
  await page.waitForTimeout(1000);
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));
  await advanceClock(page, 60_000);
  await page.waitForTimeout(1000);
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));
});
