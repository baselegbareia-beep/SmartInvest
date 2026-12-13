import type { Page } from '@playwright/test';
import type { TabId } from '../../src/app/state';
import { CAPTIONS } from '../../src/content/strings';
import { keepDrawingBuffer, pixelsApart, stillPictureOfBoard } from './helpers/canvas';
import { expect, test } from './helpers/fixtures';
import { boardShown, centres, drag, eventsNamed, openGame, openTab, passFirstNight, pinNight, pressControl, snapshot } from './helpers/game';

/**
 * The step-back mark and its words (DESIGN.md section 5, Hints). On a line that cannot be
 * finished a hint marks the last tile from which it can and dims what lies beyond; the caption
 * says to step back to it. Mark and words have no clock: they stay while the line reaches past the
 * marked tile, also across a visit to another tab, and go together when the line is back on the
 * marked tile, grows, or starts again. The mark is read on the canvas: the board is compared with
 * the same line drawn without a hint.
 */

// With reduced motion nothing on the board moves by itself: a picture of it holds still.
test.use({ reducedMotion: 'reduce' });

const NIGHT = 3;
/** The mark dims every tile past the marked one: thousands of pixels. The same line without a mark differs in none. */
const MARK_PIXELS = 500;
const TABS: readonly TabId[] = ['tonight', 'watch', 'island', 'journal', 'more'];

test.beforeEach(async ({ page, context }) => {
  await keepDrawingBuffer(context);
  await pinNight(context, NIGHT);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
});

interface DeadLine {
  /** From the keeper; it cannot be finished. */
  line: number[];
  /** Its longest beginning that can still be finished: the marked tile is `line[keep - 1]`. */
  keep: number;
}

/**
 * A line on the board on screen that cannot be finished and runs at least two tiles past its
 * longest beginning that can: found by trying every line of up to nine tiles from the keeper, and
 * for each, whether some way on covers every land tile.
 */
async function deadLine(page: Page): Promise<DeadLine> {
  const found = await page.evaluate(() => {
    const level = window.__kl!.level()!;
    if (level.mirrors.length + level.bridges.length + level.fog.length > 0) throw new Error(`${level.id} has mechanics, which this search does not know`);
    const { w, h, land } = level;
    const total = land.filter((tile) => tile === 1).length;
    const near = (cell: number): number[] => {
      const x = cell % w;
      const y = Math.floor(cell / w);
      const out: number[] = [];
      if (y > 0) out.push(cell - w);
      if (x < w - 1) out.push(cell + 1);
      if (y < h - 1) out.push(cell + w);
      if (x > 0) out.push(cell - 1);
      return out.filter((next) => land[next] === 1);
    };
    // Whether a line can be finished depends only on its head and the tiles it has taken.
    const known = new Map<string, boolean>();
    const finishable = (head: number, taken: boolean[], length: number): boolean => {
      if (length === total) return true;
      const key = `${head}:${taken.map((on) => (on ? 1 : 0)).join('')}`;
      const seen = known.get(key);
      if (seen !== undefined) return seen;
      let can = false;
      for (const next of near(head)) {
        if (taken[next]) continue;
        taken[next] = true;
        can = finishable(next, taken, length + 1);
        taken[next] = false;
        if (can) break;
      }
      known.set(key, can);
      return can;
    };
    const lineFinishable = (line: readonly number[]): boolean => {
      const taken = land.map(() => false);
      for (const cell of line) taken[cell] = true;
      return finishable(line[line.length - 1]!, taken, line.length);
    };
    const best: Array<{ line: number[]; keep: number }> = [];
    const walk = (line: number[]): void => {
      if (!lineFinishable(line)) {
        let keep = 1;
        for (let n = 1; n <= line.length; n++) if (lineFinishable(line.slice(0, n))) keep = n;
        const sofar = best[0];
        if (sofar === undefined || line.length - keep > sofar.line.length - sofar.keep) best[0] = { line: line.slice(), keep };
      }
      if (line.length === 9) return;
      for (const next of near(line[line.length - 1]!)) if (!line.includes(next)) walk([...line, next]);
    };
    walk([level.start]);
    return best[0] ?? null;
  });
  if (found === null || found.line.length - found.keep < 2) throw new Error('no dead line runs two tiles past its last finishable tile on this board');
  return found;
}

async function lineLength(page: Page, length: number): Promise<void> {
  await page.waitForFunction((wanted) => window.__kl!.path().length === wanted, length);
}

/**
 * Draws the line, then takes it back one tile at a time with Undo, keeping a picture of the board
 * at every length (`plain-<length>`): the line as it looks without any mark.
 */
async function plainPictures(page: Page, line: readonly number[]): Promise<void> {
  await drag(page, line);
  await lineLength(page, line.length);
  for (let length = line.length; length >= 1; length--) {
    await stillPictureOfBoard(page, `plain-${length}`);
    if (length === 1) break;
    await pressControl(page, 'undo');
    await lineLength(page, length - 1);
  }
}

/**
 * Whether the board shows the mark and the caption its words, read once the board holds still;
 * its picture is kept as `now`. Without a mark the board is exactly the plain line of its length.
 */
async function expectMark(page: Page, shown: boolean, when: string): Promise<void> {
  const { path, caption } = await snapshot(page);
  await stillPictureOfBoard(page, 'now');
  const apart = await pixelsApart(page, 'now', `plain-${path.length}`);
  const words = page.locator('.kl-below .caption .caption__text');
  if (shown) {
    expect(apart, `${when}: pixels apart from the plain line of ${path.length} tiles`).toBeGreaterThan(MARK_PIXELS);
    expect(caption, when).toBe(CAPTIONS.hintStepBack);
    await expect(words, when).toHaveText(CAPTIONS.hintStepBack);
  } else {
    expect(apart, `${when}: pixels apart from the plain line of ${path.length} tiles`).toBe(0);
    expect(caption, when).not.toBe(CAPTIONS.hintStepBack);
    await expect(words, when).not.toHaveText(CAPTIONS.hintStepBack);
  }
}

test('the mark and its words stay after 12 s and after an Undo short of the marked tile; a step on, the marked tile, or Restart takes both away', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { line, keep } = await deadLine(page);
  await plainPictures(page, line);

  await drag(page, line);
  await lineLength(page, line.length);
  await pressControl(page, 'hint');
  expect((await eventsNamed(page, 'hint_used')).map((event) => event.props.kind)).toEqual(['step_back']);
  await expectMark(page, true, 'after the hint');
  await page.waitForTimeout(12_000);
  await expectMark(page, true, '12 s later');
  await pressControl(page, 'undo');
  await lineLength(page, line.length - 1);
  await expectMark(page, true, 'after one Undo, still past the marked tile');

  // A step on: the tile just taken back is drawn again.
  await drag(page, line.slice(-2));
  await lineLength(page, line.length);
  await expectMark(page, false, 'after a step on');

  await pressControl(page, 'hint');
  await expectMark(page, true, 'after a second hint');
  for (let length = line.length - 1; length >= keep; length--) {
    await pressControl(page, 'undo');
    await lineLength(page, length);
  }
  await expectMark(page, false, 'back on the marked tile');

  await drag(page, line.slice(keep - 1));
  await lineLength(page, line.length);
  await pressControl(page, 'hint');
  await expectMark(page, true, 'after a third hint');
  await pressControl(page, 'restart');
  await lineLength(page, 1);
  await expectMark(page, false, 'after Restart');
  expect((await eventsNamed(page, 'hint_used')).map((event) => event.props.kind)).toEqual(['step_back', 'step_back', 'step_back']);
});

for (const tab of ['tonight', 'watch'] as const) {
  test(`on ${tab === 'tonight' ? "tonight's board" : 'a Night Watch board'} the mark and its words come back from every other tab, the shorter mark after an Undo too, and a tap on the marked tile takes both away`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    if (tab === 'watch') {
      await openTab(page, 'watch');
      await boardShown(page, /^watch-/);
    }
    const { line, keep } = await deadLine(page);
    await plainPictures(page, line);
    await drag(page, line);
    await lineLength(page, line.length);
    await pressControl(page, 'hint');
    await expectMark(page, true, 'after the hint');
    await stillPictureOfBoard(page, 'marked');

    const back = async (away: TabId): Promise<void> => {
      await openTab(page, away);
      await openTab(page, tab);
      await page.waitForFunction(() => window.__kl!.level() !== null && window.__kl!.state().sheet === null);
    };
    for (const away of TABS.filter((other) => other !== tab)) {
      await back(away);
      await expectMark(page, true, `${away} and back`);
      expect(await pixelsApart(page, 'now', 'marked'), `${away} and back: the same mark as before`).toBe(0);
    }

    await pressControl(page, 'undo');
    await lineLength(page, line.length - 1);
    await expectMark(page, true, 'after one Undo');
    await stillPictureOfBoard(page, 'shorter');
    await back('journal');
    await expectMark(page, true, 'after one Undo, journal and back');
    expect(await pixelsApart(page, 'now', 'shorter'), 'the shorter mark comes back as it was').toBe(0);

    const [marked] = await centres(page, [line[keep - 1]!]);
    await page.mouse.click(marked!.x, marked!.y);
    await lineLength(page, keep);
    await expectMark(page, false, 'a tap on the marked tile');
    await back('journal');
    await expectMark(page, false, 'then journal and back');
    // Drawn again on each return, never told or counted again.
    expect(await eventsNamed(page, 'hint_used')).toHaveLength(1);
  });
}
