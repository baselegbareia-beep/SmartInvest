import { availableParallelism, loadavg } from 'node:os';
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
  snapshot,
  solveQuietly,
  toastShown,
} from './helpers/game';

/**
 * 00:00 UTC (DESIGN.md section 6, Done for today and the new night): the game knows the night has
 * turned within a tick of it (250 ms), and the new night's board comes at once when nothing holds
 * it back, or at once when what held it back is over: the done-for-today sheet closed, or tonight's
 * board lit and still celebrating. A puzzle finished just after midnight gets the late sheet, which
 * keeps its own closing line and stands alone: the toast that told of the new night goes.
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

/** The toast on screen and the sheet open with it, as one frame showed them. */
interface ToastMoment {
  id: number | null;
  text: string | null;
  sheet: string | null;
  /** performance.now() on the first frame that showed this. */
  at: number;
  /** performance.now() on the frame before it: the last one that showed what came before. */
  before: number;
}

declare global {
  interface Window {
    __e2eSeen?: Seen;
    __e2eToasts?: ToastMoment[];
    /** The page's clock and the open sheet on the first frame that showed the line drawn whole. */
    __e2eLineWhole?: { clock: number; sheet: string | null };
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

/** Notes in the page, frame by frame from now on, every change of the toast on screen or of the sheet open with it. */
async function noteToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const moments: ToastMoment[] = [];
    window.__e2eToasts = moments;
    let last = '';
    let before = performance.now();
    const look = (): void => {
      const state = window.__kl!.state();
      const at = performance.now();
      const key = `${state.toast?.id ?? null}|${state.sheet?.kind ?? null}`;
      if (key !== last) {
        last = key;
        moments.push({ id: state.toast?.id ?? null, text: state.toast?.text ?? null, sheet: state.sheet?.kind ?? null, at, before });
      }
      before = at;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

async function toastMoments(page: Page): Promise<ToastMoment[]> {
  return page.evaluate(() => window.__e2eToasts!);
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

test('the late sheet keeps its own closing line while minutes pass, and takes the place of the toast that told of the new night', async ({ page, context }) => {
  await pinNight(context, NIGHT, { hour: 23, minute: 59, second: 0 });
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  // The line drawn to its last tile but one: after 00:00 UTC it is finished with one short stroke,
  // so the late sheet follows the toast by little more than the celebration, on a busy machine too.
  const tiles = await page.evaluate(() => window.__kl!.level()!.solution.length);
  await dragSolution(page, tiles - 2);
  await noteToasts(page);
  // 00:00:20 UTC: the line in progress keeps its night, and finished now it gets the late sheet.
  await advanceClockTo(page, MIDNIGHT + 20_000);
  await toastShown(page, TOASTS.newNightKept);
  const keptMs = await page.evaluate(() => window.__kl!.state().toast!.durationMs);
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));

  // The sheet took the toast away (DESIGN.md section 6, no second message). The toast's own time
  // starts after the last frame without it (`before`); the sheet was open by the frame that first
  // showed it (`at`). Only a sheet that came within the toast's time shows that its going was the
  // sheet's doing; past it, this run cannot tell, and says how busy the machine was.
  const moments = await toastMoments(page);
  const came = moments.findIndex((moment) => moment.text === TOASTS.newNightKept);
  const opened = moments.findIndex((moment) => moment.sheet !== null);
  if (came === -1 || opened === -1) throw new Error(`no frame showed the kept toast, or the sheet: ${JSON.stringify(moments)}`);
  const shownMs = moments[opened]!.at - moments[came]!.before;
  const machine = `load average ${loadavg()[0]!.toFixed(1)} on ${availableParallelism()} cores`;
  test.info().annotations.push({ type: 'measured', description: `the late sheet ${shownMs.toFixed(0)} ms after the kept toast, whose own time is ${keptMs} ms; ${machine}` });
  expect(
    shownMs,
    `ms from the kept toast to the late sheet: over the toast's own ${keptMs} ms, this run cannot tell whether the sheet took the toast away. A busy machine draws the last stroke and the celebration slowly: ${machine}`,
  ).toBeLessThan(keptMs);
  expect(
    moments.slice(came, opened + 1).map(({ text, sheet }) => ({ text, sheet })),
    'the kept toast on screen until the frame the late sheet opened, and gone on that frame',
  ).toEqual([
    { text: TOASTS.newNightKept, sheet: null },
    { text: null, sheet: 'daily_done' },
  ]);
  expect((await snapshot(page)).toast, 'the toast with the late sheet open').toBeNull();

  // A minute and more, ticks included: the line every open done sheet has redrawn is not this one's.
  await advanceClock(page, 61_000);
  await page.waitForTimeout(1000);
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));
  await advanceClock(page, 60_000);
  await page.waitForTimeout(1000);
  expect(await closingLine(page)).toBe(DAILY_DONE.lateClosing(NIGHT));
  expect((await toastMoments(page)).filter((moment) => moment.sheet !== null && moment.text !== null), 'toasts on screen with the late sheet').toEqual([]);
});

test("tonight's board lit just before 00:00 UTC holds the new night back: its own done-for-today sheet says the next puzzle is ready, and closing it brings the new night with one toast", async ({
  page,
  context,
}) => {
  await pinNight(context, NIGHT, { hour: 23, minute: 59, second: 0 });
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  // On the first frame that shows the line drawn whole, the page's clock goes on to 00:00:01 UTC:
  // the celebration, which comes before the sheet, crosses midnight.
  await page.evaluate((midnight) => {
    const look = (): void => {
      const kl = window.__kl!;
      if (kl.path().length < kl.level()!.solution.length) {
        requestAnimationFrame(look);
        return;
      }
      window.__e2eLineWhole = { clock: Date.now(), sheet: kl.state().sheet?.kind ?? null };
      window.__e2eAdvanceClock!(midnight + 1000 - Date.now());
    };
    requestAnimationFrame(look);
  }, MIDNIGHT);
  await noteToasts(page);
  await dragSolution(page);
  // After the celebration comes the sheet of the night the board was lit; the new night waits for it.
  await page.waitForFunction((lit) => window.__kl!.state().sheet !== null || window.__kl!.level()?.id !== lit, `daily-${NIGHT}`);
  const after = await snapshot(page);
  expect({ sheet: after.sheet, board: after.level?.id ?? null }, 'what came after the celebration').toEqual({ sheet: 'daily_done', board: `daily-${NIGHT}` });
  await sheetShown(page, 'daily_done');
  const whole = await page.evaluate(() => window.__e2eLineWhole!);
  expect(MIDNIGHT - whole.clock, "ms before 00:00 UTC on the page's clock when the line was whole").toBeGreaterThan(0);
  expect(whole.sheet, 'the sheet open when the clock crossed 00:00 UTC').toBeNull();
  const done = await sheet(page);
  if (done?.kind !== 'daily_done') throw new Error('not the done-for-today sheet');
  expect({ title: done.title, closing: done.closing }, 'the sheet of the night the board was lit').toEqual({
    title: DAILY_DONE.title(NIGHT),
    closing: DAILY_DONE.closingReady(NIGHT),
  });
  expect((await toastMoments(page)).filter((moment) => moment.text !== null), 'toasts before the sheet is closed').toEqual([]);

  await answerSheet(page, 'primary');
  await boardShown(page, `daily-${NIGHT + 1}`);
  await toastShown(page, TOASTS.newNight);
  const told = (await toastMoments(page)).filter((moment) => moment.text === TOASTS.newNight || moment.text === TOASTS.newNightKept);
  expect(new Set(told.map((moment) => moment.id)).size, 'toasts that told of the new night').toBe(1);
  expect(told.filter((moment) => moment.sheet !== null), 'such toasts with a sheet open').toEqual([]);
});
