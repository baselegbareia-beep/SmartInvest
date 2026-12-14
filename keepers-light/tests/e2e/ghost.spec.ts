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
/** Up to here nothing may move on board 2: the ghost waits 5 s, and 4 s leaves a busy machine a second. */
const NO_GHOST_UNTIL_MS = 4000;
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

  // The same pictures do see the ghost when it comes: the board was quiet, not unseen.
  await expect
    .poll(
      async () => {
        await pictureOfBoard(page, 'now');
        return pixelsApart(page, 'settled', 'now');
      },
      { message: 'the ghost on board 2 once the player has waited', timeout: 15_000, intervals: [STEP_MS] },
    )
    .toBeGreaterThan(0);
  expect(await since(), 'ms from board 2 to its ghost').toBeGreaterThan(NO_GHOST_UNTIL_MS);
});
