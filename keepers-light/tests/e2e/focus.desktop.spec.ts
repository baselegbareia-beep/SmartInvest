import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { answerSheet, dragSolution, noSheet, openGame, openTab, passFirstNight, pinNight, settled, sheetShown, solveQuietly } from './helpers/game';
import { pixelReader } from './helpers/pixels';
import type { EdgeDifference, PixelReader } from './helpers/pixels';
import { blur, expectRing, fogRing, focusRing, hasFocus, pixelsOfStageFocus, ringPlaces, STAGE, stagePicture } from './helpers/rings';

/**
 * The focus ring (DESIGN.md section 9, Focus): one ring, 2 px of fog white, shown only while the
 * player uses the keyboard. After a key it shows wherever the focus is; after a mouse click no
 * focus shows one, wherever it lands, also one the game moves by script (closing a sheet gives the
 * board the focus); a browser that does not know `:focus-visible` still shows it after a key. A
 * button, a tab and a switch are read from the outline the browser computes; the stage from its
 * pixels (./helpers/rings.ts). The phone's taps are in focus.spec.ts.
 */

// The sea stands still: two pictures of the stage differ only where something was changed.
test.use({ reducedMotion: 'reduce' });

interface Part {
  name: string;
  selector: string;
  /** The tab the part is on. */
  tab: 'tonight' | 'more';
}

const PARTS: readonly Part[] = [
  { name: 'a button under the board', selector: '[data-control="hint"]', tab: 'tonight' },
  { name: 'a tab', selector: 'button[data-tab="journal"]', tab: 'tonight' },
  { name: 'a switch', selector: '[role="switch"][data-key="sound"]', tab: 'more' },
];

const ARROW = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'] as const;

/**
 * The done-for-today sheet's default button (`data-autofocus`), the one it gives the focus when it
 * opens, as `focusRing` names it.
 */
const SHEET_DEFAULT = 'button action=primary autofocus=';

/** The outline of the part and whether it has the focus. */
async function ring(page: Page, selector: string): Promise<{ focused: boolean; outline: string }> {
  const focused = await hasFocus(page, selector);
  const { outline } = await focusRing(page);
  return { focused, outline: focused ? outline : 'none' };
}

/** Presses Tab, from nothing focused, until the part has the focus. */
async function tabTo(page: Page, selector: string): Promise<void> {
  await blur(page);
  for (let press = 0; press < 60; press++) {
    await page.keyboard.press('Tab');
    if (await hasFocus(page, selector)) return;
  }
  throw new Error(`Tab never reached ${selector}`);
}

/**
 * A mouse click on the part; on the stage, on open water in its top corner, away from the board.
 * The part is scrolled into view first: a switch in More lies below the fold of this window, and
 * a click at its place there would land on nothing.
 */
async function clickOn(page: Page, selector: string): Promise<void> {
  const part = page.locator(selector);
  await part.scrollIntoViewIfNeeded();
  const box = (await part.boundingBox())!;
  if (selector === STAGE) await page.mouse.click(box.x + 12, box.y + 12);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Tab to the stage, its picture, the picture after blur() and the ring the two show. */
async function stageRing(page: Page, reader: PixelReader): Promise<{ ring: EdgeDifference; blurred: Buffer }> {
  await tabTo(page, STAGE);
  const focused = await stagePicture(page);
  await blur(page);
  const blurred = await stagePicture(page);
  return { ring: await reader.edgeDifference(focused, blurred, await ringPlaces(page)), blurred };
}

/** A click on the board, from nothing focused, and how many pixels of the stage it changed. */
async function stageClicked(page: Page, reader: PixelReader, blurred: Buffer): Promise<number> {
  await blur(page);
  await clickOn(page, STAGE);
  return (await reader.edgeDifference(await stagePicture(page), blurred, await ringPlaces(page))).apart;
}

/** Tonight's board lit with the debug hook, and its done-for-today sheet closed with a click on "Done for today". */
async function doneByClick(page: Page): Promise<void> {
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await settled(page);
}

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

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
});

test('Tab shows the ring on a button, a tab and a switch; a mouse click shows none', async ({ page }) => {
  const wanted = await fogRing(page);
  for (const part of PARTS) {
    await openTab(page, part.tab);
    await clickOn(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, clicked`).toEqual({ focused: true, outline: 'none' });
    await openTab(page, part.tab);
    await tabTo(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, reached with Tab`).toEqual({ focused: true, outline: wanted });
  }
});

test("Tab shows the ring along the stage's edge, over its canvas; a mouse click on the board shows none, and takes it away", async ({ page, context }) => {
  const reader = await pixelReader(context);
  const { ring: found, blurred } = await stageRing(page, reader);
  expectRing(found, 'the stage reached with Tab');
  expect(await stageClicked(page, reader, blurred), 'pixels of the stage a click on the board changed').toBe(0);

  // The board had the focus from Tab: a click leaves it there, without its ring.
  await tabTo(page, STAGE);
  await clickOn(page, STAGE);
  expect(await hasFocus(page, STAGE), 'the stage keeps the focus through a click on the board').toBe(true);
  expect(await pixelsOfStageFocus(page, reader), 'pixels of the stage its focus changes after the click').toBe(0);
});

test('a mouse click that closes a sheet leaves no ring on the board', async ({ page, context }) => {
  const reader = await pixelReader(context);
  await doneByClick(page);
  expect((await focusRing(page)).focusVisible, 'the browser was told the focus need not be seen').toBe(false);
  expect(await pixelsOfStageFocus(page, reader), 'pixels of the stage the focus left by the sheet changed').toBe(0);
});

test('after a click left the board focused with no ring, one arrow key brings the ring', async ({ page, context }) => {
  const reader = await pixelReader(context);
  await doneByClick(page);
  expect(await hasFocus(page, STAGE), 'the sheet left the focus on the board').toBe(true);
  const clicked = await stagePicture(page);
  await page.keyboard.press('ArrowRight');
  await settled(page);
  const keyed = await stagePicture(page);
  await blur(page);
  const blurred = await stagePicture(page);
  const places = await ringPlaces(page);
  expect((await reader.edgeDifference(clicked, blurred, places)).apart, 'pixels of the stage its focus changed after the click').toBe(0);
  expectRing(await reader.edgeDifference(keyed, blurred, places), 'the stage after one arrow key');
});

for (const key of ['Enter', 'Escape'] as const) {
  test(`the done-for-today sheet that opened after a line drawn with the mouse, closed with ${key}, leaves the ring on the board`, async ({ page, context }) => {
    const reader = await pixelReader(context);
    await dragSolution(page);
    await sheetShown(page, 'daily_done');
    expect(await focusRing(page), 'the sheet that opened after the mouse drew the line').toEqual({
      focus: SHEET_DEFAULT,
      outline: 'none',
      focusVisible: false,
    });
    await page.keyboard.press(key);
    await noSheet(page);
    await settled(page);
    expect(await hasFocus(page, STAGE), 'the sheet gave the focus back to the board').toBe(true);
    const focused = await stagePicture(page);
    await blur(page);
    expectRing(await reader.edgeDifference(focused, await stagePicture(page), await ringPlaces(page)), `the stage after ${key}`);
  });
}

test('a sheet that opens after a line drawn with the arrow keys shows the ring on its button', async ({ page }) => {
  await tabTo(page, STAGE);
  for (const arrow of await arrowsAlong(page)) await page.keyboard.press(arrow);
  await sheetShown(page, 'daily_done');
  expect(await focusRing(page), 'the button the sheet gives the focus').toEqual({
    focus: SHEET_DEFAULT,
    outline: await fogRing(page),
    focusVisible: true,
  });
});

test('with every :focus-visible rule gone, as an older browser drops them, Tab still shows the ring, and a click now shows none', async ({ page, context }) => {
  const wanted = await fogRing(page);
  const reader = await pixelReader(context);
  // A browser that does not know the pseudo-class drops each rule whose selector names it, whole.
  const dropped = await page.evaluate(() => {
    let count = 0;
    const strip = (rules: CSSRuleList, remove: (index: number) => void): void => {
      for (let index = rules.length - 1; index >= 0; index--) {
        const rule = rules[index]!;
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(':focus-visible')) {
          remove(index);
          count += 1;
        } else if (rule instanceof CSSGroupingRule) {
          strip(rule.cssRules, (inner) => rule.deleteRule(inner));
        }
      }
    };
    for (const sheet of [...document.styleSheets]) strip(sheet.cssRules, (index) => sheet.deleteRule(index));
    return count;
  });
  expect(dropped, 'rules that name :focus-visible').toBeGreaterThan(0);
  for (const part of PARTS) {
    await openTab(page, part.tab);
    await tabTo(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, reached with Tab`).toEqual({ focused: true, outline: wanted });
    // Such a browser cannot tell a click from a key by itself: the game tells it.
    await openTab(page, part.tab);
    await clickOn(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, clicked`).toEqual({ focused: true, outline: 'none' });
  }

  // The stage, by its pixels. A click on the board gives it no focus, and takes away the ring of
  // a focus it had from Tab.
  await openTab(page, 'tonight');
  const { ring: found, blurred } = await stageRing(page, reader);
  expectRing(found, 'the stage reached with Tab');
  expect(await stageClicked(page, reader, blurred), 'pixels of the stage a click on the board changed').toBe(0);
  expect(await hasFocus(page, STAGE), 'the stage, focused by a click on the board').toBe(false);
  await tabTo(page, STAGE);
  await clickOn(page, STAGE);
  expect(await pixelsOfStageFocus(page, reader), 'pixels of the stage its focus changes after the click').toBe(0);

  // And a sheet closed with a click leaves none on the board.
  await doneByClick(page);
  expect(await pixelsOfStageFocus(page, reader), 'pixels of the stage the focus left by the sheet changed').toBe(0);
});
