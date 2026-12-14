import { availableParallelism, loadavg } from 'node:os';
import type { Page } from '@playwright/test';
import { ADDRESS } from '../helpers/addresses';
import { expect, test } from '../helpers/fixtures';
import {
  boardShown,
  centres,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  gameUrl,
  nextWatchBoard,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  ready,
  rewriteSave,
  snapshot,
} from '../helpers/game';
import { answerPortalSdk, sdkPresent } from '../helpers/portal';

/**
 * Test 26 and the time limit of test 23: the tests that measure time, run one at a time after
 * everything else (the `alone` project). Every limit here is the brief's, with the margin the
 * measurements in results/lead-noworker.md show (frame gaps p95 about 29 ms against 50; a new
 * board in about 0.4 s against 1 s), and counts are preferred where they answer the question.
 *
 * What they measure is the game's own pace on this machine, so they want it not busy with other
 * work. On four cores they pass beside two busy processes as on a quiet machine (frame gaps p95
 * 33.3 ms with the processor four times slower). Beside three or four, that p95 can reach three
 * frames (50 ms) and miss its limit. In the runs measured there it was the only limit to miss, and
 * Restart stayed within its own; one run beside four once saw more, the game drawing a frame only
 * every 50 ms and Restart over its limit. The message of each time limit gives the load.
 */

declare global {
  interface Window {
    /** Gaps between animation frames since the last reset, in milliseconds. */
    __e2eGaps?: number[];
    /** WebGL draw calls since the page started. */
    __e2eDraws?: number;
    /** Restart and the stroke after it, as the page saw them (performance.now()). */
    __e2eRestart?: { clickAt: number | null; emptyAt: number | null; drawnAt: number | null };
  }
}

/** From now on, the page keeps the gap between one animation frame and the next. */
async function recordFrames(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gaps: number[] = [];
    window.__e2eGaps = gaps;
    let last = performance.now();
    const tick = (now: number): void => {
      gaps.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const resetGaps = (page: Page): Promise<void> => page.evaluate(() => void window.__e2eGaps!.splice(0));
/** The gaps since the last reset, without the first (it spans the reset itself). */
const takeGaps = (page: Page): Promise<number[]> => page.evaluate(() => window.__e2eGaps!.splice(0).slice(1));

/** How busy the machine is, for a time limit's message: a limit missed on a busy machine says so. */
function machine(): string {
  return `load average ${loadavg()[0]!.toFixed(1)} on ${availableParallelism()} cores`;
}

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Tonight lit, the player's Night Watch run moved on to the 6 x 6 laps (board 43 on), on the Night Watch tab. */
async function deepInTheWatch(page: Page): Promise<void> {
  await pinNight(page.context(), 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await rewriteSave(page, (data) => {
    data.watch.level = 42;
    data.watch.progress = null;
  });
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
}

/** A slow stroke along the first `tiles` tiles of the reference line, several pointer positions per tile. */
async function slowStroke(page: Page, tiles: number): Promise<void> {
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);
  const points = await centres(page, solution.slice(0, tiles));
  await page.mouse.move(points[0]!.x, points[0]!.y);
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 6 });
  await page.mouse.up();
}

test('frames stay smooth while a line is dragged across a 6 x 6 board', async ({ page }) => {
  await deepInTheWatch(page);
  for (let tries = 0; tries < 6; tries++) {
    const { level } = await snapshot(page);
    if (level!.w === 6 && level!.h === 6) break;
    await nextWatchBoard(page);
  }
  const { level } = await snapshot(page);
  expect([level!.w, level!.h]).toEqual([6, 6]);

  await recordFrames(page);
  await page.waitForTimeout(300);
  await resetGaps(page);
  await slowStroke(page, level!.cells);
  const gaps = await takeGaps(page);
  test.info().annotations.push({
    type: 'measured',
    description: `frame gaps while drawing: median ${quantile(gaps, 0.5).toFixed(1)} ms, p95 ${quantile(gaps, 0.95).toFixed(1)} ms, ${gaps.length} frames`,
  });
  expect(gaps.length, 'frames counted during the stroke').toBeGreaterThan(30);
  expect(quantile(gaps, 0.5), `median frame gap while drawing; p95 ${quantile(gaps, 0.95).toFixed(1)} ms; ${machine()}`).toBeLessThan(20);
});

test('with the Journal open the canvas does no rendering work', async ({ page, context }) => {
  await context.addInitScript(() => {
    window.__e2eDraws = 0;
    for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      for (const name of ['drawElements', 'drawArrays'] as const) {
        const real = proto[name] as (...args: unknown[]) => unknown;
        Object.defineProperty(proto, name, {
          configurable: true,
          writable: true,
          value(this: WebGLRenderingContext, ...args: unknown[]) {
            window.__e2eDraws! += 1;
            return Reflect.apply(real, this, args);
          },
        });
      }
    }
  });
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  const drawsOver = async (ms: number): Promise<number> => {
    const before = await page.evaluate(() => window.__e2eDraws!);
    await page.waitForTimeout(ms);
    return (await page.evaluate(() => window.__e2eDraws!)) - before;
  };
  expect(await drawsOver(1000), 'the board on tonight is drawn').toBeGreaterThan(0);

  await openTab(page, 'journal');
  // The frame that hides the board may still draw.
  await page.waitForTimeout(300);
  expect(await drawsOver(1500), 'draw calls with the Journal open').toBe(0);

  await openTab(page, 'tonight');
  expect(await drawsOver(1000), 'drawing again on tonight').toBeGreaterThan(0);
});

test('without a worker and with the processor four times slower, boards made meanwhile do not hold the game up', async ({ page, context }) => {
  test.setTimeout(150_000);
  await context.addInitScript(() => {
    Object.defineProperty(window, 'Worker', { value: undefined, configurable: true, writable: true });
  });
  await deepInTheWatch(page);
  await recordFrames(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  const playing: number[] = [];
  const waits: number[] = [];
  try {
    for (let board = 0; board < 10; board++) {
      const id = (await snapshot(page)).level!.id;
      // The player looks at the board, draws a little and pauses: the next boards are made meanwhile.
      await resetGaps(page);
      await page.waitForTimeout(500);
      await slowStroke(page, 7);
      await page.waitForTimeout(900);
      playing.push(...(await takeGaps(page)));

      await page.evaluate(() => window.__kl!.solve());
      await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'next_watch'));
      const pressed = Date.now();
      await page.locator('[data-control="next_watch"]').click();
      await page.waitForFunction(
        (previous) => {
          const level = window.__kl!.level();
          return level !== null && level.id !== previous && window.__kl!.path().length === 1;
        },
        id,
        { polling: 16 },
      );
      waits.push(Date.now() - pressed);
    }
  } finally {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  }
  const p95 = quantile(playing, 0.95);
  test.info().annotations.push({
    type: 'measured',
    description: `CPU x4, no worker: frame gaps p50 ${quantile(playing, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms over ${playing.length} frames; waits for the next board ${waits.join(' ')} ms`,
  });
  expect(playing.length).toBeGreaterThan(200);
  expect(p95, `frame gaps while playing and idling: p50 ${quantile(playing, 0.5).toFixed(1)}, p95 ${p95.toFixed(1)} ms; ${machine()}`).toBeLessThan(50);
  expect(Math.max(...waits), `each "Next watch" until its board: ${waits.join(' ')} ms; ${machine()}`).toBeLessThan(1000);
});

test("in the portal build the first board takes input in under 1.5 s while the portal's SDK takes 3 s", async ({ page, context, outside }) => {
  await pinNight(context, 3);
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  answerPortalSdk(outside, 'links', held);
  const timer = setTimeout(release, 3000);
  try {
    // The SDK's async script holds back the load event, not the game.
    await page.goto(gameUrl({ base: ADDRESS.portal }), { waitUntil: 'domcontentloaded' });
    await ready(page);
    expect(await sdkPresent(page)).toBe(false);
    const [loaded] = await eventsNamed(page, 'load_time');
    test.info().annotations.push({ type: 'measured', description: `portal build, first board after ${loaded?.props.ms} ms` });
    expect(loaded?.props.ms, `milliseconds from the start of the page to the first board; ${machine()}`).toBeLessThan(1500);
  } finally {
    clearTimeout(timer);
    release();
  }
});

/** Under this a restarted board takes the next stroke (the brief's limit for test 26). */
const RESTART_READY_MS = 300;

test('Restart on a drawn line has the board ready for a new stroke within 300 ms', async ({ page }) => {
  await pinNight(page.context(), 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  await dragSolution(page, 7);
  const [keeper, next] = await centres(page, (await page.evaluate(() => window.__kl!.level()!.solution)).slice(0, 2));

  // Noted in the page: the press on Restart, the frame with the line back at the keeper, the frame with the next stroke's first tile.
  await page.evaluate(() => {
    const seen = { clickAt: null as number | null, emptyAt: null as number | null, drawnAt: null as number | null };
    window.__e2eRestart = seen;
    document.addEventListener(
      'click',
      (event) => {
        if (event.target instanceof Element && event.target.closest('[data-control="restart"]')) seen.clickAt ??= performance.now();
      },
      { capture: true },
    );
    const look = (): void => {
      const length = window.__kl!.path().length;
      if (seen.clickAt !== null && seen.emptyAt === null && length === 1) seen.emptyAt = performance.now();
      if (seen.emptyAt !== null && length === 2) {
        seen.drawnAt = performance.now();
        return;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await pressControl(page, 'restart');
  // The next stroke at once, again and again until the board takes it: the first one it takes is when it was ready.
  for (let attempt = 0; attempt < 50; attempt++) {
    await page.mouse.move(keeper!.x, keeper!.y);
    await page.mouse.down();
    await page.mouse.move(next!.x, next!.y, { steps: 2 });
    await page.mouse.up();
    if ((await page.evaluate(() => window.__kl!.path().length)) === 2) break;
  }
  await page.waitForFunction(() => window.__e2eRestart!.drawnAt !== null);
  const seen = await page.evaluate(() => window.__e2eRestart!);
  const ready = seen.drawnAt! - seen.clickAt!;
  test.info().annotations.push({ type: 'measured', description: `Restart: line at the keeper after ${(seen.emptyAt! - seen.clickAt!).toFixed(0)} ms, next stroke taken after ${ready.toFixed(0)} ms` });
  expect(ready, `ms from the press on Restart to the first tile of the next stroke on the board; ${machine()}`).toBeLessThan(RESTART_READY_MS);
});

test('the web build has its first board ready within 3 s of opening', async ({ page }) => {
  await pinNight(page.context(), 3);
  await page.goto(gameUrl());
  await ready(page);
  const sinceStart = await page.evaluate(() => performance.now());
  const [loaded] = await eventsNamed(page, 'load_time');
  test.info().annotations.push({ type: 'measured', description: `web build: first board after ${loaded?.props.ms} ms (load_time), ready ${sinceStart.toFixed(0)} ms after the page began` });
  expect(loaded?.props.ms, `load_time: ms from the start of the page to the first board; ${machine()}`).toBeLessThan(3000);
  expect(sinceStart, `ms from the start of the page until the first board takes input, read once it does; ${machine()}`).toBeLessThan(3000);
});
