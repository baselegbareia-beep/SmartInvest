import type { Page } from '@playwright/test';
import { computeIslandLayout } from '../../src/game/island/layout';
import { expect, test } from './helpers/fixtures';
import { boardShown, centres, finger, lightNights, openGame, openTab, passFirstNight, pinNight, snapshot } from './helpers/game';
import type { Point } from './helpers/game';

/**
 * Guards for fixes only a browser can see (tests 28 and 29): taking either fix out leaves every
 * unit test green. The island must not repaint for a tap, and a touch the system takes away must
 * neither undo the line nor pick a house.
 */

declare global {
  interface Window {
    /** Paint calls on 2D canvases and texture uploads, counted from the first line of the page on. */
    __e2ePaint?: { draws: number; uploads: number };
  }
}

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
  await context.addInitScript(() => {
    const paint = { draws: 0, uploads: 0 };
    window.__e2ePaint = paint;
    for (const name of ['fill', 'stroke', 'fillRect', 'drawImage'] as const) {
      const real = CanvasRenderingContext2D.prototype[name] as (...args: unknown[]) => unknown;
      Object.defineProperty(CanvasRenderingContext2D.prototype, name, {
        configurable: true,
        writable: true,
        value(this: CanvasRenderingContext2D, ...args: unknown[]) {
          paint.draws += 1;
          return Reflect.apply(real, this, args);
        },
      });
    }
    for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      for (const name of ['texImage2D', 'texSubImage2D'] as const) {
        const real = proto[name] as (...args: unknown[]) => unknown;
        Object.defineProperty(proto, name, {
          configurable: true,
          writable: true,
          value(this: WebGLRenderingContext, ...args: unknown[]) {
            paint.uploads += 1;
            return Reflect.apply(real, this, args);
          },
        });
      }
    }
  });
});

/** A player with three nights lit, on the Island tab. */
async function islandWithHousesLit(page: Page): Promise<void> {
  await openGame(page);
  await passFirstNight(page);
  await lightNights(page, NIGHT, 3, NIGHT);
  await openTab(page, 'island');
}

/** Where the island's houses stand on screen, from the island's own geometry and the stage's size. */
async function houseSpots(page: Page): Promise<Point[]> {
  const { box, canvas, total } = await page.evaluate(() => {
    const element = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
    const rect = element.getBoundingClientRect();
    return {
      box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      canvas: { width: element.width, height: element.height },
      total: window.__kl!.state().island.season.total,
    };
  });
  // The layout is made in canvas pixels; the page works in CSS pixels.
  const scale = canvas.width / box.width;
  const layout = computeIslandLayout(canvas.width, canvas.height, total);
  return layout.houses.map((house) => ({ x: box.x + house.x / scale, y: box.y + house.y / scale }));
}

const paintNow = (page: Page): Promise<{ draws: number; uploads: number }> => page.evaluate(() => ({ ...window.__e2ePaint! }));

/** Waits until half a second passes with no painting at all: the island has settled. */
async function untilStill(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const before = await paintNow(page);
        await page.waitForTimeout(500);
        const after = await paintNow(page);
        return after.draws - before.draws + after.uploads - before.uploads;
      },
      { timeout: 15_000 },
    )
    .toBe(0);
}

test('the island does not repaint for a tap on a house or the Next button', async ({ page }) => {
  await islandWithHousesLit(page);
  const lit = await page.evaluate(() => window.__kl!.state().island.season.lit);
  expect(lit).toBeGreaterThanOrEqual(3);
  const spots = await houseSpots(page);
  await untilStill(page);

  for (const house of [1, 2, 3]) {
    const before = await paintNow(page);
    await page.touchscreen.tap(spots[house - 1]!.x, spots[house - 1]!.y);
    await page.waitForFunction((wanted) => window.__kl!.state().island.selected?.house === wanted, house);
    await page.waitForTimeout(600);
    expect(await paintNow(page), `after a tap on house ${house}`).toEqual(before);
  }
  const before = await paintNow(page);
  // With a house picked, its card carries the steppers.
  await page.locator('[data-step="1"]').filter({ visible: true }).tap();
  await page.waitForFunction(() => window.__kl!.state().island.selected?.house !== 3);
  await page.waitForTimeout(600);
  expect(await paintNow(page), 'after "Next"').toEqual(before);
});

test('a touch taken away while a line is drawn keeps the line, and the console stays empty', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);
  const points = await centres(page, solution.slice(0, 4));
  const touch = await finger(page);

  await touch.down(points[0]!);
  for (const [index, point] of points.entries()) {
    if (index === 0) continue;
    const from = points[index - 1]!;
    for (let step = 1; step <= 4; step++) await touch.move({ x: from.x + ((point.x - from.x) * step) / 4, y: from.y + ((point.y - from.y) * step) / 4 });
  }
  await expect.poll(async () => (await snapshot(page)).path).toEqual(solution.slice(0, 4));
  await touch.cancel();
  await page.waitForTimeout(500);
  expect((await snapshot(page)).path, 'the line drawn so far is kept').toEqual(solution.slice(0, 4));

  // The next stroke goes on from the head.
  await touch.stroke(page, solution.slice(3, 6));
  await expect.poll(async () => (await snapshot(page)).path).toEqual(solution.slice(0, 6));
});

test('a touch taken away on a house selects nothing; a tap there does', async ({ page }) => {
  await islandWithHousesLit(page);
  const [house] = await houseSpots(page);
  const touch = await finger(page);

  await touch.down(house!);
  await page.waitForTimeout(80);
  await touch.cancel();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__kl!.state().island.selected)).toBeNull();

  await touch.down(house!);
  await page.waitForTimeout(80);
  await touch.up();
  await page.waitForFunction(() => window.__kl!.state().island.selected?.house === 1);
});
