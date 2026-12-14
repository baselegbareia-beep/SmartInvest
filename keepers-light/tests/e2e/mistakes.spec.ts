import type { Page } from '@playwright/test';
import { CAPTIONS } from '../../src/content/strings';
import { SLIP_GRACE_MS } from '../../src/core/run';
import { expect, test } from './helpers/fixtures';
import {
  PAST_SLIP_GRACE_MS,
  boardShown,
  deadWalk,
  drag,
  dragSolution,
  eventsNamed,
  openGame,
  passFirstNight,
  pinNight,
  pressControl,
  sheet,
  sheetShown,
  snapshot,
} from './helpers/game';

/**
 * Mistakes are free (DESIGN.md section 3): a stuck line is undone, restarted or hinted, and only
 * the stars remember. Stars: 3 for a clean line, 2 for at most three undos and no hint, else 1.
 * A tile taken back within 0.8 s of being drawn is a slip, not an undo, three times a board.
 */

const NIGHT = 3;

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, NIGHT);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
});

async function finish(page: Page): Promise<{ stars: number; undos: number; hints: number }> {
  await dragSolution(page);
  await sheetShown(page, 'daily_done');
  const complete = (await eventsNamed(page, 'level_complete')).find((event) => event.props.id === `daily-${NIGHT}`);
  const done = await sheet(page);
  expect(done?.kind === 'daily_done' && done.stars).toBe(complete?.props.stars);
  return { stars: complete!.props.stars, undos: complete!.props.undos, hints: complete!.props.hints };
}

test('a stuck line: Undo glows, a drag back and the Undo button each step back, Restart returns to the keeper, and the stars show it', async ({ page }) => {
  const walk = await deadWalk(page);
  await drag(page, walk);
  let now = await snapshot(page);
  expect(now.path).toEqual(walk);
  expect(now.glowing).toEqual(['undo']);
  await expect(page.locator('[data-control="undo"]')).toHaveClass(/btn--glow/);

  await page.waitForTimeout(PAST_SLIP_GRACE_MS);
  await drag(page, walk.slice(-2).reverse());
  now = await snapshot(page);
  expect(now.path).toEqual(walk.slice(0, -1));

  await page.waitForTimeout(PAST_SLIP_GRACE_MS);
  await pressControl(page, 'undo');
  await page.waitForFunction((length) => window.__kl!.path().length === length, walk.length - 2);

  await pressControl(page, 'restart');
  await page.waitForFunction(() => window.__kl!.path().length === 1);
  expect((await snapshot(page)).glowing).toEqual([]);

  // Two steps back and one restart: three undos, two stars.
  expect(await finish(page)).toEqual({ stars: 2, undos: 3, hints: 0 });
});

test('a hint on a dead line says to step back and costs stars', async ({ page }) => {
  await drag(page, await deadWalk(page));
  await pressControl(page, 'hint');
  await page.waitForFunction((words) => window.__kl!.state().play.caption.text === words, CAPTIONS.hintStepBack);
  const [hint] = await eventsNamed(page, 'hint_used');
  expect(hint?.props.kind).toBe('step_back');

  await pressControl(page, 'restart');
  await page.waitForFunction(() => window.__kl!.path().length === 1);
  const result = await finish(page);
  expect(result.hints).toBe(1);
  expect(result.stars).toBe(1);
});

/** Draws one tile beyond the head along the reference line and takes it straight back, in one stroke. */
async function slip(page: Page): Promise<void> {
  const [head, next] = await page.evaluate(() => {
    const kl = window.__kl!;
    const length = kl.path().length;
    return kl.level()!.solution.slice(length - 1, length + 1);
  });
  await drag(page, [head!, next!, head!], { samples: 2 });
}

test('three quick take-backs are forgiven: the line still earns three stars', async ({ page }) => {
  await dragSolution(page, 3);
  for (let n = 0; n < 3; n++) await slip(page);
  expect((await snapshot(page)).path).toHaveLength(4);
  expect(await finish(page)).toEqual({ stars: 3, undos: 0, hints: 0 });
});

test('a tile taken back with the Undo button within 0.8 s is a slip: the line still earns three stars', async ({ page }) => {
  await dragSolution(page, 3);
  // Each moment is read in the page just after it, so the gap measured is close to the real one,
  // not a bound on it. A real gap over the slip grace would make the game count an undo, and the
  // stars below would show it.
  const drawnAt = await page.evaluate(() => performance.now());
  await pressControl(page, 'undo');
  const pressedAt = await page.evaluate(() => performance.now());
  await page.waitForFunction(() => window.__kl!.path().length === 3);
  expect(pressedAt - drawnAt, 'ms from the last tile drawn to the Undo press').toBeLessThan(SLIP_GRACE_MS);
  expect(await finish(page)).toEqual({ stars: 3, undos: 0, hints: 0 });
});

test('a fourth quick take-back counts as an undo', async ({ page }) => {
  await dragSolution(page, 3);
  for (let n = 0; n < 4; n++) await slip(page);
  expect(await finish(page)).toEqual({ stars: 2, undos: 1, hints: 0 });
});
