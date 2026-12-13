import type { BrowserContext, Page } from '@playwright/test';
import { TOASTS } from '../../src/content/strings';
import { expect, test } from './helpers/fixtures';
import {
  allWritten,
  countLoads,
  eventNames,
  finishTonightQuietly,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  ready,
  save,
  setVisibility,
  settled,
  snapshot,
  toastShown,
} from './helpers/game';

/**
 * Two copies of the game in one browser (DESIGN.md section 8): they share one save. A copy that
 * another has saved over is stale: it writes nothing more, and reloads when it comes to the front
 * or, while both are on screen, offers to.
 */

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/**
 * A player whose first night is done and whose tonight is still dark: what both copies start
 * from. With `largeText` the player has chosen large text in More.
 */
async function firstNightDone(context: BrowserContext, largeText = false): Promise<void> {
  const page = await context.newPage();
  await openGame(page);
  await passFirstNight(page);
  if (largeText) {
    await openTab(page, 'more');
    await page.locator('[role="switch"][data-key="text_size"]').click();
  }
  await page.waitForFunction((large) => {
    const stored = JSON.parse(localStorage.getItem('kl.save.v1') ?? 'null');
    return stored?.ftue?.done === true && (stored.settings.textSize === 'large') === large;
  }, largeText);
  await page.close();
}

/** Until the stored save holds tonight's result: the copy that lit it has saved it. */
async function tonightStored(page: Page): Promise<void> {
  await page.waitForFunction((night) => String(night) in JSON.parse(localStorage.getItem('kl.save.v1')!).daily.results, NIGHT);
}

async function storedResults(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('kl.save.v1')!).daily.results as object));
}

test('a copy in the background reloads when it comes to the front, and shows the night lit', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await openGame(b);
  await setVisibility(b, 'hidden');
  await allWritten(b);

  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);
  const lit = (await save(a)).daily.results;

  const loads = countLoads(b);
  const reloaded = b.waitForEvent('load');
  await setVisibility(b, 'visible');
  await reloaded;
  await ready(b);
  await settled(b);
  expect(loads.count).toBe(1);
  expect(await snapshot(b)).toMatchObject({ done: true, toast: null });
  expect((await save(b)).daily.results).toEqual(lit);
  expect(await storedResults(b)).toEqual([String(NIGHT)]);
});

test('with both copies on screen the stale one offers a reload and waits for it', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await openGame(b);
  await allWritten(b);
  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);

  await toastShown(b, TOASTS.staleCopy);
  const notice = b.locator('.toast');
  await expect(notice.locator('.toast__action')).toHaveText(TOASTS.staleAction);
  const loads = countLoads(b);
  // The stale copy does not reload by itself: three seconds go by without a page load.
  await b.waitForTimeout(3000);
  expect(loads.count).toBe(0);
  // Nothing it does is kept meanwhile.
  expect(await storedResults(b)).toEqual([String(NIGHT)]);

  const reloaded = b.waitForEvent('load');
  await notice.locator('.toast__action').click();
  await reloaded;
  await ready(b);
  expect(loads.count).toBe(1);
  expect((await snapshot(b)).done).toBe(true);
});

test('a page loaded in the background starts its session when it is first shown', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await b.addInitScript(() => {
    if (sessionStorage.getItem('e2e.shown') !== null) return;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    (window as Window & { __e2eLogAtLoad?: number }).__e2eLogAtLoad = (JSON.parse(localStorage.getItem('kl.events.v1') ?? '[]') as unknown[]).length;
  });
  await openGame(b);
  const atLoad = await b.evaluate(() => (window as Window & { __e2eLogAtLoad?: number }).__e2eLogAtLoad!);
  await settled(b);
  expect((await eventNames(b)).slice(atLoad)).toEqual(['load_time']);

  await b.evaluate(() => sessionStorage.setItem('e2e.shown', '1'));
  await setVisibility(b, 'visible');
  await b.waitForFunction((from) => window.__kl!.events().slice(from).some((event) => event.name === 'session_start'), atLoad);
  await settled(b);
  expect((await eventNames(b)).slice(atLoad).filter((name) => name === 'session_start')).toHaveLength(1);
});

test('a page loaded in the background reloads once when shown if another copy lit tonight meanwhile', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await b.addInitScript(() => {
    if (sessionStorage.getItem('e2e.shown') !== null) return;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  });
  await openGame(b);
  await allWritten(b);

  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);
  await a.close();

  const loads = countLoads(b);
  const reloaded = b.waitForEvent('load');
  await b.evaluate(() => sessionStorage.setItem('e2e.shown', '1'));
  await setVisibility(b, 'visible');
  await reloaded;
  await ready(b);
  await settled(b);
  expect(loads.count).toBe(1);
  expect(await snapshot(b)).toMatchObject({ done: true, toast: null, sheet: null });
});

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  for (const large of [false, true]) {
    test(`a notice that stays leaves Erase progress reachable at ${size.width} x ${size.height}${large ? ', large text' : ''}`, async ({ context }) => {
      await firstNightDone(context, large);
      const b = await context.newPage();
      await b.setViewportSize(size);
      await openGame(b);
      expect((await save(b)).settings.textSize).toBe(large ? 'large' : 'standard');
      await openTab(b, 'more');
      await allWritten(b);
      // A copy opened after B has written its last save is the live one: B is stale once it saves.
      const a = await context.newPage();
      await openGame(a);
      await finishTonightQuietly(a);
      await tonightStored(a);
      await toastShown(b, TOASTS.staleCopy);
      await expect(b.locator('.more')).toHaveClass(/is-under-notice/);

      const erase = b.locator('[data-erase="arm"]');
      await erase.evaluate((button) => {
        const scroller = button.closest('.kl-scroll')!;
        scroller.scrollTop = scroller.scrollHeight;
      });
      await settled(b);
      const centre = await erase.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, onButton: hit !== null && button.contains(hit) };
      });
      expect(centre.onButton).toBe(true);
      await b.mouse.click(centre.x, centre.y);
      await expect(b.locator('[data-erase="confirm"]')).toBeVisible();
    });
  }
}
