import type { Locator, Page } from '@playwright/test';
import { GAME } from '../../src/config/game';
import type { LoggedEvent } from '../../src/contracts/events';
import type { SaveData } from '../../src/contracts/save';
import { SLIP_GRACE_MS } from '../../src/core/run';
import { ENTRY_QUIET_MS } from '../../src/ui/lib/timeEntry';
import { expect, test } from './helpers/fixtures';
import {
  allWritten,
  answerSheet,
  boardShown,
  events,
  eventsNamed,
  finishTonightQuietly,
  lightNights,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  save,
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
 * focus inside until Escape closes it and gives the focus back. A reminder time typed with the
 * keys is one change (DESIGN.md section 7, `settings_change`), also when the page is hidden before
 * the entry is finished. Plus the keyboard half of test 35.
 */

declare global {
  interface Window {
    /** Put there by the test of a time typed as the page is hidden: when the last key went down in the reminder time field (performance.now()). */
    __e2eLastTimeKeyAt?: number;
  }
}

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

/** What the game has reported of the reminder (`settings_change` for it), in order. */
async function reminderChanges(page: Page): Promise<string[]> {
  return (await eventsNamed(page, 'settings_change')).filter((event) => event.props.key === 'reminders').map((event) => event.props.value);
}

/** The reminder as the stored save holds it. */
async function storedReminder(page: Page): Promise<SaveData['settings']['reminders']> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!).settings.reminders, GAME.storage.save);
}

/** More's reminder time field, with the focus brought to it by Tab: on its first part, the hour. */
async function tabToReminderTime(page: Page): Promise<Locator> {
  await openTab(page, 'more');
  await tabTo(page, '[data-reminder-time]');
  return page.locator('[data-reminder-time]');
}

/** The keys of 05:45 in the time field, a part at a time: Chromium fires `change` as each part is done. */
const TYPED_TIME = { keys: ['0', '5', '4', '5', 'a'], time: '05:45', hour: 5, minute: 45 } as const;

test('a reminder time typed with the keys is one change: one settings_change with that time, and the save keeps it', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  const field = await tabToReminderTime(page);
  expect(await field.inputValue()).not.toBe(TYPED_TIME.time);

  for (const key of TYPED_TIME.keys) await page.keyboard.press(key);
  await expect(field).toHaveValue(TYPED_TIME.time);
  await page.keyboard.press('Enter');
  await expect.poll(() => reminderChanges(page)).toEqual([TYPED_TIME.time]);
  expect((await save(page)).settings.reminders).toMatchObject({ hour: TYPED_TIME.hour, minute: TYPED_TIME.minute });
  await allWritten(page);
  expect(await storedReminder(page)).toMatchObject({ hour: TYPED_TIME.hour, minute: TYPED_TIME.minute });

  // Nothing follows: not once the field has rested, nor when the focus leaves it.
  await page.waitForTimeout(ENTRY_QUIET_MS + 500);
  await field.blur();
  await settled(page);
  expect(await reminderChanges(page)).toEqual([TYPED_TIME.time]);
  await expect(field).toHaveValue(TYPED_TIME.time);
});

test('a reminder time still being typed when the page is hidden is kept, and reported before the session ends', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  const field = await tabToReminderTime(page);
  await field.evaluate((input) => input.addEventListener('keydown', () => (window.__e2eLastTimeKeyAt = performance.now())));
  for (const key of TYPED_TIME.keys) await page.keyboard.press(key);

  // In one task of the page, so that the entry cannot rest in between: what was sent so far, then
  // the page hidden as a tab put away is (setVisibility in helpers/game.ts does the same).
  const before = await page.evaluate(() => {
    const sent = window.__kl!.events().filter((event) => event.name === 'settings_change' && (event.props as { key: string }).key === 'reminders').length;
    const restedMs = performance.now() - window.__e2eLastTimeKeyAt!;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
    return { sent, restedMs };
  });
  test.info().annotations.push({ type: 'measured', description: `page hidden ${Math.round(before.restedMs)} ms after the last key` });
  expect(before.restedMs, 'ms from the last key to the page hidden: the entry had not rested yet').toBeLessThan(ENTRY_QUIET_MS);
  expect(before.sent, 'reminder settings_change events before the page was hidden').toBe(0);

  expect(await reminderChanges(page)).toEqual([TYPED_TIME.time]);
  // Written at once: the page may be about to go.
  expect(await storedReminder(page)).toMatchObject({ hour: TYPED_TIME.hour, minute: TYPED_TIME.minute });
  const order = (await events(page)).flatMap((event) => {
    if (event.name === 'session_end') return [event.name];
    const { key, value } = event.props as Partial<LoggedEvent<'settings_change'>['props']>;
    return event.name === 'settings_change' && key === 'reminders' ? [value] : [];
  });
  expect(order, 'the time is reported before the session ends').toEqual([TYPED_TIME.time, 'session_end']);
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
