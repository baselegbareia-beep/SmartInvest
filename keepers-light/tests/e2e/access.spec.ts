import type { Page } from '@playwright/test';
import { hudLabels } from '../../src/ui/view/play';
import { expect, test } from './helpers/fixtures';
import {
  boardShown,
  drag,
  dragSolution,
  finishTonightQuietly,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  sheetShown,
  answerSheet,
  snapshot,
  stillDrawn,
  wrongStep,
} from './helpers/game';

/**
 * Test 20: accessibility basics. Contrast is computed from the styles the browser applied, over
 * the colour actually behind each text (semi-transparent layers composed down to the first
 * opaque one), for every control that can be used now; names are what assistive technology is
 * given.
 */

interface Contrast {
  what: string;
  text: string;
  ratio: number;
}

/** The contrast ratio of every element matching `selectors` that shows text, against what lies behind it. */
function contrasts(page: Page, selectors: readonly string[]): Promise<Contrast[]> {
  return page.evaluate((wanted) => {
    type Rgba = [number, number, number, number];
    const parse = (value: string): Rgba => {
      const parts = value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0];
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, value.startsWith('rgba') ? (parts[3] ?? 1) : 1];
    };
    const over = (top: Rgba, below: Rgba): Rgba => {
      const a = top[3];
      return [top[0] * a + below[0] * (1 - a), top[1] * a + below[1] * (1 - a), top[2] * a + below[2] * (1 - a), 1];
    };
    const luminance = ([r, g, b]: Rgba): number => {
      const channel = (c: number): number => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    /** The colour behind `element`: its own background and its ancestors', composed down to an opaque one. */
    const behind = (element: Element): Rgba => {
      const layers: Rgba[] = [];
      for (let at: Element | null = element; at !== null; at = at.parentElement) {
        const colour = parse(getComputedStyle(at).backgroundColor);
        if (colour[3] > 0) layers.push(colour);
        if (colour[3] >= 1) break;
      }
      let result: Rgba = layers.length > 0 && layers[layers.length - 1]![3] >= 1 ? layers.pop()! : [255, 255, 255, 1];
      while (layers.length > 0) result = over(layers.pop()!, result);
      return result;
    };
    const out: Array<{ what: string; text: string; ratio: number }> = [];
    for (const selector of wanted) {
      for (const element of document.querySelectorAll<HTMLElement>(selector)) {
        const text = element.innerText.trim();
        const box = element.getBoundingClientRect();
        if (text === '' || box.width === 0 || box.height === 0 || getComputedStyle(element).visibility === 'hidden') continue;
        // A control that cannot be used now is dimmed on purpose; WCAG 1.4.3 exempts it.
        if (element.matches(':disabled, [aria-disabled="true"]')) continue;
        const style = getComputedStyle(element);
        const back = behind(element);
        const fore = over(parse(style.color), back);
        // The element's own opacity fades the text towards what is behind it.
        let opacity = 1;
        for (let at: Element | null = element; at !== null; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
        const seen = over([fore[0], fore[1], fore[2], opacity], back);
        const [light, dark] = [luminance(seen), luminance(back)].sort((a, b) => b - a) as [number, number];
        out.push({ what: selector, text: text.slice(0, 40), ratio: (light + 0.05) / (dark + 0.05) });
      }
    }
    return out;
  }, selectors);
}

const MAIN_TEXT = ['.kl-title', '.kl-subtitle', '.caption__text', '[data-control]', 'button[data-tab]', '[data-streak-chip]'];

/**
 * Every text matching `selectors` reads at 4.5:1 or more, measured once it has come to rest: a tab
 * bar still fading in after a board appears is not yet what the player reads.
 */
async function expectReadable(page: Page, screen: string, selectors: readonly string[] = MAIN_TEXT): Promise<number> {
  await stillDrawn(page, selectors);
  const found = await contrasts(page, selectors);
  for (const one of found) expect(one.ratio, `${screen}: "${one.text}" (${one.what})`).toBeGreaterThanOrEqual(4.5);
  return found.length;
}

/** Every button that assistive technology can reach has a name (a button with an empty name is matched by /^\s*$/). */
async function expectNamedButtons(page: Page, screen: string): Promise<void> {
  expect(await page.getByRole('button').count(), `${screen}: buttons`).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /^\s*$/ }), `${screen}: buttons without a name`).toHaveCount(0);
}

test('text on the main screens has a contrast of at least 4.5:1, and every button has a name', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');
  expect(await expectReadable(page, 'tonight'), 'texts measured on tonight').toBeGreaterThan(6);
  await expectNamedButtons(page, 'tonight');

  await finishTonightQuietly(page);
  await expectReadable(page, 'tonight, lit');
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  await expectReadable(page, 'watch');
  await expectNamedButtons(page, 'watch');
  for (const tab of ['journal', 'island', 'more'] as const) {
    await openTab(page, tab);
    await expectReadable(page, tab, ['.kl-title', '.kl-subtitle', 'button[data-tab]']);
    await expectNamedButtons(page, tab);
  }
});

test('high contrast keeps every text readable too', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await openTab(page, 'more');
  await page.locator('[role="switch"][data-key="contrast"]').click();
  await expect.poll(async () => (await snapshot(page)).tab).toBe('more');
  await openTab(page, 'tonight');
  await boardShown(page, 'daily-3');
  await expectReadable(page, 'tonight, high contrast');
});

test('the two counters are named in words that follow the line', async ({ page, context }) => {
  await pinNight(context, 3);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, 'daily-3');

  const names = async (): Promise<string[]> => page.locator('.hud__item[role="img"]').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') ?? ''));
  const expected = async (): Promise<string[]> => {
    const { hud } = await snapshot(page);
    const labels = hudLabels(hud!);
    return [labels.lanterns, labels.tiles];
  };
  expect(await names()).toEqual(await expected());
  expect((await names())[0]).toMatch(/^0 of \d+ lanterns lit$/);

  await dragSolution(page, Math.floor((await snapshot(page)).level!.cells / 2));
  const midway = await snapshot(page);
  expect(midway.hud!.covered).toBeGreaterThan(1);
  expect(await names()).toEqual(await expected());
  await expect(page.getByRole('img', { name: hudLabels(midway.hud!).tiles })).toBeVisible();
});

test('a move refused twice for the same reason is announced twice', async ({ page, context }) => {
  // A newcomer on night 9 meets the mirrors on a lesson island first.
  await pinNight(context, 9);
  await openGame(page);
  await passFirstNight(page);
  await sheetShown(page, 'discovery');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, 'daily-8');

  const wrong = await wrongStep(page, 'mirror');
  if (wrong.upTo > 0) await dragSolution(page, wrong.upTo);
  await page.evaluate(() => {
    const live = document.querySelector('.kl-live')!;
    const heard: string[] = [];
    (window as Window & { __e2eHeard?: string[] }).__e2eHeard = heard;
    new MutationObserver(() => heard.push(live.textContent ?? '')).observe(live, { childList: true, characterData: true, subtree: true });
  });
  const head = (await snapshot(page)).path.at(-1)!;
  for (let attempt = 0; attempt < 2; attempt++) {
    await drag(page, [head, wrong.cell]);
    await page.waitForFunction((caption) => window.__kl!.state().play.caption.text === caption, wrong.caption);
  }
  await expect
    .poll(() => page.evaluate(() => ((window as Window & { __e2eHeard?: string[] }).__e2eHeard ?? []).filter((words) => words !== '')))
    .toEqual([wrong.caption, wrong.caption]);
  await expect(page.locator('.kl-live')).toHaveText(wrong.caption);
});

/** Two pictures of the stage `gapMs` apart, from `afterMs` after the last step of the winning line. */
async function stageStill(page: Page, afterMs: number, gapMs: number, count: number): Promise<boolean> {
  const box = (await page.locator('#stage').boundingBox())!;
  await page.waitForTimeout(afterMs);
  const shots: Buffer[] = [];
  for (let shot = 0; shot < count; shot++) {
    shots.push(await page.screenshot({ clip: box, animations: 'allow', caret: 'initial' }));
    await page.waitForTimeout(gapMs);
  }
  return shots.every((one) => one.equals(shots[0]!));
}

for (const reduced of [true, false]) {
  test(`reduced motion ${reduced ? 'removes' : 'off keeps'} the win's sparks, jolt and sea`, async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await pinNight(context, 3);
    await openGame(page);
    await passFirstNight(page);
    await finishTonightQuietly(page);
    await openTab(page, 'watch');
    await boardShown(page, /^watch-/);
    expect((await page.evaluate(() => window.__kl!.state().look.reduceMotion))).toBe(reduced);

    // A Night Watch board stays on screen once lit: nothing covers the stage during the win.
    await dragSolution(page);
    // The lights' short fade is over by 400 ms; the full win throws sparks, jolts and washes for a second.
    const still = await stageStill(page, 400, 120, 4);
    if (reduced) expect(still, 'nothing on the stage moves after the lights come up').toBe(true);
    else expect(still, 'the same pictures without reduced motion do show movement').toBe(false);
  });
}
