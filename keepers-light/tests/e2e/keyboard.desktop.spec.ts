import type { Page } from '@playwright/test';
import { SLIP_GRACE_MS } from '../../src/core/run';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  eventsNamed,
  finishTonightQuietly,
  lightNights,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  setDayOffset,
  settled,
  sheetShown,
  snapshot,
  solveQuietly,
} from './helpers/game';

/**
 * Test 19: the whole game by keyboard, on a desktop. Arrow keys draw the line, Z steps back, R
 * restarts; a button that has the focus (Undo after a click, a tab after Tab and Enter) leaves the
 * arrows to the board, a time field keeps them; Tab reaches every control, a sheet keeps the
 * focus inside until Escape closes it and gives the focus back. Plus the keyboard half of test 35.
 */

const ARROW = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'] as const;

/** The arrow key for each step of the reference line of the board on screen, from the keeper on. */
async function arrowsAlong(page: Page): Promise<string[]> {
  const { w, solution } = await page.evaluate(() => window.__kl!.level()!);
  return solution.slice(1).map((cell, index) => {
    const from = solution[index]!;
    if (cell === from - w) return ARROW[0];
    if (cell === from + 1) return ARROW[1];
    if (cell === from + w) return ARROW[2];
    return ARROW[3];
  });
}

const pathLength = (page: Page): Promise<number> => page.evaluate(() => window.__kl!.path().length);

/** What has the keyboard focus, in words a failure message can show. */
function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return 'nothing';
    const data = Object.entries(active.dataset).map(([key, value]) => `${key}=${value}`).join(' ');
    return `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ''} ${data}`.trim();
  });
}

/** Presses Tab until `selector` has the focus. */
async function tabTo(page: Page, selector: string): Promise<void> {
  for (let press = 0; press < 60; press++) {
    if (await page.evaluate((wanted) => document.activeElement?.matches(wanted) === true, selector)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${selector}; last on ${await focused(page)}`);
}

test('arrows draw, also after a click on Undo and after Tab and Enter on a tab; Z steps back, R restarts', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  const arrows = await arrowsAlong(page);

  // Nothing has the focus yet: the keys go to the board.
  await page.keyboard.press(arrows[0]!);
  await page.keyboard.press(arrows[1]!);
  await expect.poll(() => pathLength(page)).toBe(3);

  // A mouse click on Undo leaves the focus on that button; the arrows still steer the line.
  await pressControl(page, 'undo');
  await expect.poll(() => pathLength(page)).toBe(2);
  expect(await focused(page)).toContain('control=undo');
  await page.keyboard.press(arrows[1]!);
  await expect.poll(() => pathLength(page)).toBe(3);

  // Tab, then Enter on the tab of tonight: the focus is on a tab button, and the arrows still steer.
  await tabTo(page, 'button[data-tab="tonight"]');
  await page.keyboard.press('Enter');
  expect(await focused(page)).toContain('tab=tonight');
  await page.keyboard.press(arrows[2]!);
  await expect.poll(() => pathLength(page)).toBe(4);

  await page.keyboard.press('z');
  await expect.poll(() => pathLength(page), { message: 'Z steps back' }).toBe(3);
  await page.keyboard.press('r');
  await expect.poll(() => pathLength(page), { message: 'R restarts' }).toBe(1);

  // And the whole line by keyboard lights the board.
  for (const key of arrows) await page.keyboard.press(key);
  await sheetShown(page, 'daily_done');
});

test('Z within 0.8 s of the last tile is a slip of the finger: the line still earns three stars', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  const arrows = await arrowsAlong(page);
  for (const key of arrows.slice(0, 3)) await page.keyboard.press(key);
  await expect.poll(() => pathLength(page)).toBe(4);
  // Each moment is read in the page just after it, so the gap measured is close to the real one,
  // not a bound on it. A real gap over the slip grace would make the game count an undo, and the
  // stars below would show it.
  const drawnAt = await page.evaluate(() => performance.now());
  await page.keyboard.press('z');
  const pressedAt = await page.evaluate(() => performance.now());
  await expect.poll(() => pathLength(page), { message: 'Z steps back' }).toBe(3);
  expect(pressedAt - drawnAt, 'ms from the last tile drawn to Z').toBeLessThan(SLIP_GRACE_MS);

  for (const key of arrows.slice(2)) await page.keyboard.press(key);
  await sheetShown(page, 'daily_done');
  const complete = (await eventsNamed(page, 'level_complete')).find((event) => event.props.id === 'daily-3');
  expect({ stars: complete?.props.stars, undos: complete?.props.undos }).toEqual({ stars: 3, undos: 0 });
});

test('Tab reaches every control under the board and every tab', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  const arrows = await arrowsAlong(page);
  // A line on the board, so that Undo and Restart are there to be pressed.
  await page.keyboard.press(arrows[0]!);
  await page.keyboard.press(arrows[1]!);
  await expect.poll(() => pathLength(page)).toBe(3);

  const { controls, disabled } = await snapshot(page);
  const wanted = [
    ...controls.filter((id) => !disabled.includes(id)).map((id) => `control=${id}`),
    ...['tonight', 'watch', 'journal', 'island', 'more'].map((tab) => `tab=${tab}`),
  ];
  expect(controls).toEqual(expect.arrayContaining(['undo', 'restart', 'hint']));

  const reached = new Set<string>();
  for (let press = 0; press < 40; press++) {
    await page.keyboard.press('Tab');
    reached.add(await focused(page));
  }
  for (const stop of wanted) expect([...reached].some((one) => one.includes(stop)), `Tab reaches ${stop}`).toBe(true);
  // Tabbing about is not a move: the line is where it was.
  expect(await pathLength(page)).toBe(3);
});

test('a sheet keeps the focus inside, Escape closes it and gives the focus back', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await openTab(page, 'more');
  await tabTo(page, '[data-intent="share_game"]');
  await page.keyboard.press('Enter');
  await sheetShown(page, 'share');

  const insideSheet = (): Promise<boolean> =>
    page.evaluate(() => document.activeElement?.closest('.sheet-layer:not(.is-leaving) .sheet') != null);
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press('Tab');
    expect(await insideSheet(), `after Tab ${press + 1}: ${await focused(page)}`).toBe(true);
  }
  for (let press = 0; press < 12; press++) {
    await page.keyboard.press('Shift+Tab');
    expect(await insideSheet(), `after Shift+Tab ${press + 1}: ${await focused(page)}`).toBe(true);
  }

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__kl!.state().sheet === null);
  await expect.poll(() => focused(page), { message: 'the focus is back on the button that opened the sheet' }).toContain('intent=share_game');
});

test('arrows inside the reminder time field change the time, not the line', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await lightNights(page, 3, 2, 3);
  await setDayOffset(page, 2);
  await page.waitForFunction(() => window.__kl!.level()?.id === 'daily-5');
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await sheetShown(page, 'reminder_prompt');

  const field = page.locator('[data-prompt-time]');
  const before = { time: await field.inputValue(), path: await page.evaluate(() => window.__kl!.path()) };
  await field.focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => field.inputValue(), { message: 'the field took the arrows' }).not.toBe(before.time);
  expect(await page.evaluate(() => window.__kl!.path())).toEqual(before.path);
  expect((await snapshot(page)).sheet).toBe('reminder_prompt');
});

test('"Read page N" by keyboard leaves the focus on that page of the Journal', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await openTab(page, 'island');

  await tabTo(page, '[data-step="1"]');
  await page.keyboard.press('Enter');
  const read = page.locator('.house__read');
  await read.waitFor();
  const pageNumber = Number(await read.getAttribute('data-page'));
  await tabTo(page, '.house__read');
  await page.keyboard.press('Enter');

  await page.waitForFunction(() => window.__kl!.state().tab === 'journal');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''), { message: 'the heading of the page that was asked for has the focus' })
    .toBe(`kl-journal-page-${pageNumber}-label`);
});

/**
 * Key events made by a script, as an extension's or an assistive tool's may be: one with no key at
 * all, and one whose key is a number. Each is sent to `selector` and to whatever has the focus.
 */
async function oddKeys(page: Page, selector: string): Promise<void> {
  await page.evaluate((wanted) => {
    for (const target of [document.querySelector(wanted)!, document.activeElement ?? document.body]) {
      target.dispatchEvent(new Event('keydown', { bubbles: true, cancelable: true }));
      const numbered = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
      Object.defineProperty(numbered, 'key', { value: 42 });
      target.dispatchEvent(numbered);
    }
  }, selector);
  await settled(page);
}

/** What a key could change: the line, the tab, the sheet and what the board says. */
async function keyed(page: Page): Promise<{ path: number[]; tab: string; sheet: string | null; caption: string; focus: string }> {
  const { path, tab, sheet, caption } = await snapshot(page);
  return { path, tab, sheet, caption, focus: await focused(page) };
}

test('a key event without a key, or with a key that is not a string, does nothing on the board or in a sheet, and throws nothing', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  const arrows = await arrowsAlong(page);
  await page.keyboard.press(arrows[0]!);
  await expect.poll(() => pathLength(page)).toBe(2);

  const onBoard = await keyed(page);
  await oddKeys(page, '.kl-stage');
  expect(await keyed(page), 'on the board').toEqual(onBoard);

  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await tabTo(page, '.sheet-layer:not(.is-leaving) .sheet__foot [data-action="primary"]');
  const inSheet = await keyed(page);
  await oddKeys(page, '.sheet-layer:not(.is-leaving) .sheet');
  expect(await keyed(page), 'with a sheet open').toEqual(inSheet);

  expect(await eventsNamed(page, 'error')).toEqual([]);
  // A real key still answers: Escape closes the sheet.
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__kl!.state().sheet === null);
});
