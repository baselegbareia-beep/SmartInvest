import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { answerSheet, noSheet, openGame, openTab, passFirstNight, pinNight, sheetShown, solveQuietly, stillDrawn } from './helpers/game';
import { pixelReader } from './helpers/pixels';
import type { EdgeDifference, EdgeOptions, PixelReader } from './helpers/pixels';

/**
 * The focus ring (DESIGN.md section 9, Focus): one ring, 2 px of fog white, drawn on `:focus` and
 * taken away where the browser says the focus need not be seen (a click), so that a browser that
 * does not know `:focus-visible` still shows where the focus is. A button, a tab and a switch are
 * read from the outline the browser computes. The stage is read from its pixels: its canvas lies
 * over anything the stage itself draws, so its ring is a layer over the canvas (`.kl-stage::after`),
 * and only a picture says whether it is seen.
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

const STAGE = '.kl-stage';

interface Ring {
  focused: boolean;
  /** The outline drawn round the part, or 'none'. */
  outline: string;
}

async function ring(page: Page, selector: string): Promise<Ring> {
  return page.evaluate((wanted) => {
    const part = document.querySelector(wanted)!;
    const style = getComputedStyle(part);
    const drawn = style.outlineStyle !== 'none' && style.outlineWidth !== '0px';
    return { focused: document.activeElement === part, outline: drawn ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}` : 'none' };
  }, selector);
}

/** The interface's fog white, as the browser computes a colour. */
async function fog(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--fog)';
    document.querySelector('.kl')!.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
}

/** The ring the design asks for: 2 px, solid, in the interface's fog white. */
async function fogRing(page: Page): Promise<string> {
  return `solid 2px ${await fog(page)}`;
}

async function blur(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
}

/** Presses Tab, from nothing focused, until the part has the focus. */
async function tabTo(page: Page, selector: string): Promise<void> {
  await blur(page);
  for (let press = 0; press < 60; press++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((wanted) => document.activeElement === document.querySelector(wanted), selector)) return;
  }
  throw new Error(`Tab never reached ${selector}`);
}

/** A mouse click on the part; on the stage, on open water in its top corner, away from the board. */
async function clickOn(page: Page, selector: string): Promise<void> {
  const box = (await page.locator(selector).boundingBox())!;
  if (selector === STAGE) await page.mouse.click(box.x + 12, box.y + 12);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/**
 * A picture of the stage at one CSS pixel a pixel, its box rounded inwards to whole pixels: its
 * outermost line then lies wholly within the ring's 2 px, at any fraction of a pixel the stage
 * starts at.
 */
async function stagePicture(page: Page): Promise<Buffer> {
  await stillDrawn(page, STAGE);
  const box = (await page.locator(STAGE).boundingBox())!;
  const x = Math.ceil(box.x);
  const y = Math.ceil(box.y);
  const clip = { x, y, width: Math.floor(box.x + box.width) - x, height: Math.floor(box.y + box.height) - y };
  return page.screenshot({ clip, scale: 'css', animations: 'disabled', caret: 'hide' });
}

/**
 * Where to look for the ring: the outermost line of pixels, away from the corners (rounded with
 * 14 px under `:focus-visible`); everything 6 px or more in must not change with it.
 */
async function ringPlaces(page: Page): Promise<EdgeOptions> {
  return { band: 1, corner: 16, inside: 6, colour: await fog(page) };
}

/** The stage's ring, as two pictures show it: the first with the focus on the stage, the second after `blur()`. */
function expectRing(found: EdgeDifference, what: string): void {
  expect(found.edge, `${what}: pixels along the stage's edge`).toBeGreaterThan(1000);
  expect(found.edgeInColour, `${what}: pixels along the stage's edge in fog white`).toBe(found.edge);
  expect(found.edgeApart, `${what}: pixels along the stage's edge that blur() changed`).toBe(found.edge);
  expect(found.insideApart, `${what}: pixels inside the stage that blur() changed`).toBe(0);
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
    expect((await ring(page, part.selector)).outline, `${part.name}, clicked`).toBe('none');
    await openTab(page, part.tab);
    await tabTo(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, reached with Tab`).toEqual({ focused: true, outline: wanted });
  }
});

test("Tab shows the ring along the stage's edge, over its canvas; a mouse click on the board shows none", async ({ page, context }) => {
  const reader = await pixelReader(context);
  const { ring: found, blurred } = await stageRing(page, reader);
  expectRing(found, 'the stage reached with Tab');
  expect(await stageClicked(page, reader, blurred), 'pixels of the stage a click on the board changed').toBe(0);
});

test.fixme(
  'a mouse click that closes a sheet leaves no ring on the board',
  {
    annotation: {
      type: 'issue',
      description: 'Game bug: focusBehindSheet (src/ui/index.ts) gives the stage the focus from nothing focused, which Chromium shows as :focus-visible, so the ring stays after a click or a tap.',
    },
  },
  async ({ page, context }) => {
    const reader = await pixelReader(context);
    await solveQuietly(page);
    await sheetShown(page, 'daily_done');
    await answerSheet(page, 'primary');
    await noSheet(page);
    const closed = await stagePicture(page);
    await blur(page);
    const blurred = await stagePicture(page);
    expect((await reader.edgeDifference(closed, blurred, await ringPlaces(page))).apart, 'pixels of the stage the focus left by the sheet changed').toBe(0);
  },
);

test('with every :focus-visible rule gone, as an older browser drops them, Tab still shows the ring, and so does a click', async ({ page, context }) => {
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
    // Such a browser cannot tell a click from a key: a control a click focuses shows the ring.
    await openTab(page, part.tab);
    await clickOn(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, clicked`).toEqual({ focused: true, outline: wanted });
  }

  // The stage, by its pixels. A click on the board gives it no focus, so it shows no ring either.
  await openTab(page, 'tonight');
  const { ring: found, blurred } = await stageRing(page, reader);
  expectRing(found, 'the stage reached with Tab');
  expect(await stageClicked(page, reader, blurred), 'pixels of the stage a click on the board changed').toBe(0);
  expect((await ring(page, STAGE)).focused, 'the stage, focused by a click on the board').toBe(false);
});
