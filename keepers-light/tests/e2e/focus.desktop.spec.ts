import type { Page } from '@playwright/test';
import { expect, test } from './helpers/fixtures';
import { openGame, openTab, passFirstNight, pinNight } from './helpers/game';

/**
 * The focus ring (DESIGN.md section 9, Focus): one ring, 2 px of fog white, drawn on `:focus` and
 * taken away where the browser says the focus need not be seen (a click), so that a browser that
 * does not know `:focus-visible` still shows where the focus is. Read from the outline the browser
 * computes for a button, a tab, a switch and the stage.
 */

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
  { name: 'the stage', selector: '.kl-stage', tab: 'tonight' },
];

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

/** The ring the design asks for: 2 px, solid, in the interface's fog white. */
async function fogRing(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--fog)';
    document.querySelector('.kl')!.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return `solid 2px ${colour}`;
  });
}

/** Presses Tab, from nothing focused, until the part has the focus. */
async function tabTo(page: Page, selector: string): Promise<void> {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  for (let press = 0; press < 60; press++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate((wanted) => document.activeElement === document.querySelector(wanted), selector)) return;
  }
  throw new Error(`Tab never reached ${selector}`);
}

/** A mouse click on the part; on the stage, on open water in its top corner, away from the board. */
async function clickOn(page: Page, selector: string): Promise<void> {
  const box = (await page.locator(selector).boundingBox())!;
  if (selector === '.kl-stage') await page.mouse.click(box.x + 12, box.y + 12);
  else await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test.beforeEach(async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
});

test('Tab shows the ring on a button, a tab, a switch and the stage; a mouse click shows none', async ({ page }) => {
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

test('with every :focus-visible rule gone, as an older browser drops them, Tab still shows the ring, and so does a click', async ({ page }) => {
  const wanted = await fogRing(page);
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
    // (A click on the stage's open water gives it no focus.)
    if (part.selector === '.kl-stage') continue;
    await openTab(page, part.tab);
    await clickOn(page, part.selector);
    expect(await ring(page, part.selector), `${part.name}, clicked`).toEqual({ focused: true, outline: wanted });
  }
});
