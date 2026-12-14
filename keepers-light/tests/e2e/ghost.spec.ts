import { DEFAULT_TUNABLES } from '../../src/config/tunables';
import { keepDrawingBuffer, pictureOfBoard, pixelsApart } from './helpers/canvas';
import { expect, test } from './helpers/fixtures';
import { boardShown, lightBoard, openGame } from './helpers/game';

/**
 * The ghost fingertip of the first night (DESIGN.md section 4): on board 1 it shows the way from
 * the first frame; on every board after it, it comes only once the player has waited
 * `tunables.ftue.idleHintMs` (5 s) without a move. Audit finding e2e-audit-7: with the wait
 * taken out of BoardScene.open() (mutant M02) the ghost was on board 2 at once and no test saw it.
 * tests/unit/game/sceneTiming.test.ts reads the guard itself; this test watches the canvas.
 */

declare global {
  interface Window {
    /** performance.now() when board 2 came on screen. */
    __e2eBoardTwoAt?: number;
  }
}

/** Board 2 is on the canvas, still, a second after it came: its entrance has ended by then. */
const SETTLED_MS = 1000;
/** The idle time before the ghost comes, from the game's own tunables. */
const IDLE_MS = DEFAULT_TUNABLES.ftue.idleHintMs;
/** Up to here nothing may move on board 2: a second short of the idle time leaves a busy machine room. */
const NO_GHOST_UNTIL_MS = IDLE_MS - 1000;
/** The ghost is first seen by now: a picture every STEP_MS, and room for a busy machine. */
const GHOST_BY_MS = IDLE_MS + 2000;
const STEP_MS = 250;

test('board 2 shows no ghost in its first 4 s; it comes once the player has waited', async ({ page, context }) => {
  await keepDrawingBuffer(context);
  await openGame(page);
  await boardShown(page, 'ftue-1');
  // Noted in the page, on the frame board 2 appears.
  await page.evaluate(() => {
    const watch = (): void => {
      if (window.__kl!.level()?.id === 'ftue-2') window.__e2eBoardTwoAt = performance.now();
      else requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await lightBoard(page);
  await boardShown(page, 'ftue-2');
  const since = (): Promise<number> => page.evaluate(() => performance.now() - window.__e2eBoardTwoAt!);

  await page.waitForFunction((ms) => performance.now() - window.__e2eBoardTwoAt! >= ms, SETTLED_MS);
  await pictureOfBoard(page, 'settled');
  const moved: Array<{ at: number; apart: number }> = [];
  for (;;) {
    await page.waitForTimeout(STEP_MS);
    await pictureOfBoard(page, 'now');
    // Read after the picture: the picture was taken no later than this.
    const at = await since();
    if (at > NO_GHOST_UNTIL_MS) break;
    moved.push({ at: Math.round(at), apart: await pixelsApart(page, 'settled', 'now') });
  }
  expect(moved.length, 'pictures taken between 1 s and 4 s').toBeGreaterThanOrEqual(6);
  expect(moved.filter((picture) => picture.apart > 0), 'pictures of board 2 unlike the settled board before 4 s').toEqual([]);

  // The same pictures do see the ghost when it comes, at the idle time: the board was quiet, not unseen.
  let first: { at: number; apart: number };
  do {
    await page.waitForTimeout(STEP_MS);
    await pictureOfBoard(page, 'now');
    first = { at: Math.round(await since()), apart: await pixelsApart(page, 'settled', 'now') };
  } while (first.apart === 0 && first.at <= GHOST_BY_MS);
  test.info().annotations.push({ type: 'measured', description: `the ghost first seen ${first.at} ms after board 2 came (idle time ${IDLE_MS} ms)` });
  expect(first.apart, `the ghost on board 2 by ${GHOST_BY_MS} ms`).toBeGreaterThan(0);
  // The picture before it, STEP_MS earlier, showed none: the ghost came after the idle time less that step.
  expect(first.at, 'ms from board 2 to the first picture with its ghost').toBeGreaterThan(IDLE_MS - STEP_MS);
  expect(first.at, 'ms from board 2 to the first picture with its ghost').toBeLessThanOrEqual(GHOST_BY_MS);
});
