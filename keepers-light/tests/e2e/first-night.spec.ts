import { PROLOGUE } from '../../src/content/journal';
import { CAPTIONS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  blindWalk,
  boardShown,
  drag,
  dragSolution,
  eventNames,
  eventsNamed,
  lightBoard,
  noSheet,
  openGame,
  openTab,
  pinNight,
  playFirstNightBoards,
  reload,
  save,
  sheet,
  sheetShown,
  snapshot,
  solveQuietly,
} from './helpers/game';

/**
 * The first night (DESIGN.md section 6): three boards with nothing but the board, the prologue,
 * and the choice between tonight's puzzle and tomorrow. Night 3 is a launch-week Wednesday: no
 * mechanic has had its debut yet, so "One more night" is tonight's puzzle itself.
 */

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/** First steps to try, by a fixed rule: up, right, down, left (or the reverse). */
const CLOCKWISE = [0, 1, 2, 3] as const;
const ANTICLOCKWISE = [3, 2, 1, 0] as const;

for (const [name, order] of [
  ['up, right, down, left', CLOCKWISE],
  ['left, down, right, up', ANTICLOCKWISE],
] as const) {
  test(`boards 1 and 2 are lit by any walk: first free tile ${name}`, async ({ page }) => {
    await openGame(page);
    for (const board of ['ftue-1', 'ftue-2']) {
      await boardShown(page, board);
      const { walk, land } = await blindWalk(page, order);
      // The walk ran until no step was left: on these boards that is always the whole island.
      expect(walk.length, `${board}: the walk ${walk.join(',')} stopped short`).toBe(land);
      await drag(page, walk, { samples: 2 });
      await page.waitForFunction((id) => window.__kl!.level()?.id !== id, board);
    }
    await boardShown(page, 'ftue-3');
    // No undo was ever needed, or offered: these boards have no controls at all.
    expect((await save(page)).ftue.boardsDone).toBe(2);
  });
}

test('the first night: three boards, the prologue, and One more night opens tonight', async ({ page }) => {
  await openGame(page);

  const loaded = await eventsNamed(page, 'load_time');
  expect(loaded).toHaveLength(1);
  expect(loaded[0]!.props.ms).toBeGreaterThan(0);

  // Board 1: the board alone. No counters, no buttons, no tab bar.
  const first = await snapshot(page);
  expect(first).toMatchObject({ tab: 'tonight', bare: true, hud: null, controls: [], sheet: null, streak: null });
  expect(first.level?.id).toBe('ftue-1');
  await expect(page.locator('[data-control]')).toHaveCount(0);
  await expect(page.locator('.kl-hud [role="img"]')).toHaveCount(0);
  for (const tab of await page.locator('button[data-tab]').all()) await expect(tab).toBeHidden();

  // The ghost fingertip is on board 1 from its first frame; a drag goes straight through it.
  await lightBoard(page);
  await boardShown(page, 'ftue-2');
  await lightBoard(page);
  await boardShown(page, 'ftue-3');
  // Board 3 brings Undo, still without the tab bar.
  expect((await snapshot(page)).controls).toEqual(['undo']);
  await lightBoard(page);

  await sheetShown(page, 'prologue');
  const prologue = await sheet(page);
  expect(prologue?.kind === 'prologue' && prologue.page.n).toBe(0);
  await expect(page.locator('.sheet-layer[data-sheet="prologue"]')).toContainText(PROLOGUE.short);

  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, `daily-${NIGHT}`);
  const tonight = await snapshot(page);
  expect(tonight).toMatchObject({ tab: 'tonight', bare: false });
  expect(tonight.path).toHaveLength(1);
  await expect(page.locator('button[data-tab="tonight"]')).toBeVisible();

  const steps = (await eventNames(page)).filter((name) => name.startsWith('ftue_step_'));
  expect(steps).toEqual(['ftue_step_1', 'ftue_step_2', 'ftue_step_3', 'ftue_step_4', 'ftue_step_5']);
});

test('a reload during the celebration of board 3 still brings the prologue', async ({ page }) => {
  await openGame(page);
  for (const board of ['ftue-1', 'ftue-2']) {
    await boardShown(page, board);
    await solveQuietly(page);
  }
  await boardShown(page, 'ftue-3');
  await dragSolution(page);
  // The line is complete and the celebration is playing: no sheet yet.
  await page.waitForFunction(() => window.__kl!.save().ftue.boardsDone === 3);
  expect(await page.evaluate(() => window.__kl!.state().sheet)).toBeNull();
  await reload(page);
  await sheetShown(page, 'prologue');
  expect(await page.evaluate(() => window.__kl!.state().bare)).toBe(true);
});

test('board 3: a wrong start gets stuck, Undo glows, and dragging back then along the right line lights it', async ({ page }) => {
  await openGame(page);
  for (const board of ['ftue-1', 'ftue-2']) {
    await boardShown(page, board);
    await solveQuietly(page);
  }
  await boardShown(page, 'ftue-3');

  // Keeper at 4; the lantern at 1 can only be reached from 5. Going 4, 5, 6 leaves it behind for good.
  await drag(page, [4, 5, 6]);
  let now = await snapshot(page);
  expect(now.path).toEqual([4, 5, 6]);
  // Not stuck yet: Undo is there and quiet.
  expect(now.controls).toEqual(['undo']);
  expect(now.glowing).toEqual([]);

  const dead = [6, 7, 11, 10, 9, 8, 12, 13, 14, 15];
  await drag(page, dead);
  now = await snapshot(page);
  expect(now.path).toEqual([4, 5, ...dead]);
  expect(now.glowing).toEqual(['undo']);
  expect(now).toMatchObject({ caption: CAPTIONS.stuckFirstNight, captionTone: 'notice' });
  await expect(page.locator('[data-control="undo"]')).toHaveClass(/btn--glow/);

  // Back along the line to the keeper, in one stroke.
  await drag(page, [...now.path].reverse());
  now = await snapshot(page);
  expect(now.path).toEqual([4]);
  expect(now.glowing).toEqual([]);

  await dragSolution(page);
  await sheetShown(page, 'prologue');
});

test('Continue tomorrow leads to the island and leaves tonight untouched', async ({ page }) => {
  await openGame(page);
  await playFirstNightBoards(page);
  await answerSheet(page, 'secondary');
  await noSheet(page);
  await page.waitForFunction(() => window.__kl!.state().tab === 'island');
  expect((await snapshot(page)).bare).toBe(false);
  await expect(page.locator('.kl')).toHaveAttribute('data-view', 'island');

  const stored = await save(page);
  expect(stored.daily.results).toEqual({});
  expect(stored.daily.progress).toBeNull();

  await openTab(page, 'tonight');
  await boardShown(page, `daily-${NIGHT}`);
  expect((await snapshot(page)).path).toHaveLength(1);
  expect(await eventsNamed(page, 'level_start')).toEqual(
    expect.not.arrayContaining([expect.objectContaining({ props: expect.objectContaining({ mode: 'daily' }) })]),
  );
});
