import type { Mechanic } from '../../src/config/game';
import { GAME } from '../../src/config/game';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  drag,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  noSheet,
  openGame,
  passFirstNight,
  pinNight,
  reload,
  setDayOffset,
  settled,
  sheet,
  sheetShown,
  snapshot,
  wrongStep,
} from './helpers/game';

/**
 * A player from launch week meets each mechanic on the night it first appears (DESIGN.md
 * section 6): the keeper's note once, before the board, and a one-line notice whenever a step
 * breaks its rule. Such a player is never given a lesson: each debut night's puzzle is its own.
 */

const DEBUTS = new Map<number, Mechanic>(
  (Object.entries(GAME.mechanicDebutNight) as Array<[Mechanic, number]>).map(([mechanic, night]) => [night, mechanic]),
);

test('a launch-week player meets each mechanic on its night, once, with a notice for a wrong step, and never a lesson', async ({ page, context }) => {
  test.setTimeout(180_000);
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);

  for (let night = 1; night <= 36; night++) {
    if (night > 1) await setDayOffset(page, night - 1);
    // Tonight's puzzle or a lesson, whichever comes.
    await page.waitForFunction(
      (wanted) => {
        const kl = window.__kl!;
        return kl.level()?.id === `daily-${wanted}` || kl.state().play.controls.some((control) => control.id === 'skip_lesson');
      },
      night,
    );
    const now = await snapshot(page);
    expect(now.controls, `night ${night}: a lesson`).not.toContain('skip_lesson');
    expect(now.level?.id).toBe(`daily-${night}`);

    const mechanic = DEBUTS.get(night);
    if (mechanic === undefined) {
      await settled(page);
      expect((await snapshot(page)).sheet, `night ${night}`).toBeNull();
      await finishTonightQuietly(page);
      continue;
    }

    await sheetShown(page, 'discovery');
    const note = await sheet(page);
    expect(note?.kind === 'discovery' && note.discovery.id).toBe(mechanic);
    await answerSheet(page, 'primary');
    await noSheet(page);

    const wrong = await wrongStep(page, mechanic);
    if (wrong.upTo > 0) await dragSolution(page, wrong.upTo);
    const before = (await snapshot(page)).path;
    await drag(page, [before[before.length - 1]!, wrong.cell]);
    await page.waitForFunction((caption) => window.__kl!.state().play.caption.text === caption, wrong.caption);
    const refused = await snapshot(page);
    expect(refused.path).toEqual(before);
    expect(refused.captionTone).toBe('notice');

    // The note is not shown again, after a reload either.
    await reload(page);
    await settled(page);
    expect((await snapshot(page)).sheet).toBeNull();
    const discoveries = await eventsNamed(page, 'discovery');
    expect(discoveries.filter((event) => event.props.id === mechanic).map((event) => event.props.mode)).toEqual(['daily']);

    await finishTonightQuietly(page);
  }
  const stored = await page.evaluate(() => window.__kl!.save());
  expect(Object.keys(stored.daily.results)).toHaveLength(36);
  expect(stored.streak.current).toBe(36);
});
