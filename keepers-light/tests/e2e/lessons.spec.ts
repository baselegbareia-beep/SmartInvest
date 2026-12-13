import type { Page } from '@playwright/test';
import type { Mechanic } from '../../src/config/game';
import { GAME } from '../../src/config/game';
import { DISCOVERIES } from '../../src/content/discoveries';
import { CAPTIONS, HEADER, TOASTS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  eventsNamed,
  lightBoard,
  noSheet,
  openGame,
  passFirstNight,
  pinNight,
  pressControl,
  reload,
  save,
  setDayOffset,
  sheet,
  sheetShown,
  snapshot,
  toastShown,
} from './helpers/game';

/**
 * Lessons for a late joiner (DESIGN.md section 6): a player who was not there on a mechanic's
 * first night gets that night's small island first, one mechanic at a time, before a puzzle that
 * carries it. A lesson lights no house, opens no page and does not count for the streak.
 * Night 35 is a Sunday, a hard night, with all three mechanics on its puzzle.
 */

const ALL: Mechanic[] = ['mirror', 'fog', 'bridge'];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  if (found === null) throw new Error(`${selector} is not on screen`);
  return found;
}

/** The mechanic's note, answered, and its small island on screen, untouched. */
async function lessonComes(page: Page, mechanic: Mechanic): Promise<void> {
  await sheetShown(page, 'discovery');
  const note = await sheet(page);
  expect(note?.kind === 'discovery' && note.discovery.id).toBe(mechanic);
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, `daily-${GAME.mechanicDebutNight[mechanic]}`);
  const now = await snapshot(page);
  expect(now.subtitle).toBe(HEADER.lesson(DISCOVERIES[mechanic].title));
  expect(now.controls).toContain('skip_lesson');
  expect(now.caption).toBe(CAPTIONS.lesson(DISCOVERIES[mechanic].inSentence));
}

test('a newcomer on night 35 gets the mirror, fog and bridge lessons in order, then tonight', async ({ page, context }) => {
  await pinNight(context, 35);
  await openGame(page);
  await passFirstNight(page);

  let lessonBoxes: { stage: Box; controls: Box } | null = null;
  for (const mechanic of ALL) {
    await lessonComes(page, mechanic);
    if (lessonBoxes === null) lessonBoxes = { stage: await box(page, '#stage'), controls: await box(page, '.controls') };
    await lightBoard(page);
  }

  await boardShown(page, 'daily-35');
  const tonight = await snapshot(page);
  expect(tonight.controls).not.toContain('skip_lesson');
  expect(tonight.caption).toBe(CAPTIONS.hardNight);
  expect(tonight.level?.tier).toBe('hard');
  // The board does not move between a lesson and tonight's puzzle.
  expect({ stage: await box(page, '#stage'), controls: await box(page, '.controls') }).toEqual(lessonBoxes);

  const stored = await save(page);
  expect(stored.daily.results).toEqual({});
  expect(stored.chapter).toMatchObject({ pages: 0, houses: 0 });
  expect(stored.streak.current).toBe(0);

  const lessonIds = ALL.map((mechanic) => `lesson-${mechanic}`);
  for (const name of ['level_start', 'level_complete'] as const) {
    const lessons = (await eventsNamed(page, name)).filter((event) => event.props.mode === 'lesson');
    expect(lessons.map((event) => event.props.id), name).toEqual(lessonIds);
  }
  expect((await eventsNamed(page, 'discovery')).map((event) => event.props)).toEqual(ALL.map((id) => ({ id, mode: 'lesson' })));
});

test('a newcomer on night 9 gets one lesson, then tonight', async ({ page, context }) => {
  await pinNight(context, 9);
  await openGame(page);
  await passFirstNight(page);
  await lessonComes(page, 'mirror');
  await dragSolution(page);
  await boardShown(page, 'daily-9');
  expect((await snapshot(page)).controls).not.toContain('skip_lesson');
});

test('Skip to tonight goes straight to tonight; the notes of what is new still come', async ({ page, context }) => {
  await pinNight(context, 35);
  await openGame(page);
  await passFirstNight(page);
  await lessonComes(page, 'mirror');
  await dragSolution(page, 3);
  await pressControl(page, 'skip_lesson');

  // Tonight's puzzle, with the notes for the two mechanics not met yet, as a daily's notes.
  for (const mechanic of ['fog', 'bridge'] as const) {
    await sheetShown(page, 'discovery');
    expect(await page.evaluate(() => window.__kl!.level()!.id)).toBe('daily-35');
    const note = await sheet(page);
    expect(note?.kind === 'discovery' && note.discovery.id).toBe(mechanic);
    await answerSheet(page, 'primary');
    await page.waitForFunction(() => document.querySelector('.sheet-layer.is-leaving') === null);
  }
  await boardShown(page, 'daily-35');
  expect((await snapshot(page)).controls).not.toContain('skip_lesson');

  expect((await eventsNamed(page, 'discovery')).map((event) => event.props)).toEqual([
    { id: 'mirror', mode: 'lesson' },
    { id: 'fog', mode: 'daily' },
    { id: 'bridge', mode: 'daily' },
  ]);
  const abandoned = await eventsNamed(page, 'level_abandon');
  expect(abandoned.map((event) => event.props)).toEqual([expect.objectContaining({ mode: 'lesson', id: 'lesson-mirror', reason: 'skipped' })]);
});

test('a reload between two lessons does not repeat the one already lit', async ({ page, context }) => {
  await pinNight(context, 35);
  await openGame(page);
  await passFirstNight(page);
  await lessonComes(page, 'mirror');
  await lightBoard(page);
  await sheetShown(page, 'discovery');

  await reload(page);
  await lessonComes(page, 'fog');
  const lit = (await eventsNamed(page, 'level_complete')).filter((event) => event.props.mode === 'lesson');
  expect(lit.map((event) => event.props.id)).toEqual(['lesson-mirror']);
});

test('a new night that begins during a lesson leaves the lesson on screen, with a toast', async ({ page, context }) => {
  await pinNight(context, 35);
  await openGame(page);
  await passFirstNight(page);
  await lessonComes(page, 'mirror');
  await dragSolution(page, 3);
  const path = (await snapshot(page)).path;

  await setDayOffset(page, 1);
  await toastShown(page, TOASTS.newNight);
  const now = await snapshot(page);
  expect(now.level?.id).toBe(`daily-${GAME.mechanicDebutNight.mirror}`);
  expect(now.controls).toContain('skip_lesson');
  expect(now.path).toEqual(path);
});
