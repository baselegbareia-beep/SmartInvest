import type { BrowserContext, Page } from '@playwright/test';
import type { Sheet } from '../../src/app/state';
import { encodeWatchCode } from '../../src/core/watchCode';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  finishTonightQuietly,
  lightNights,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  setDayOffset,
  settled,
  sheetShown,
  snapshot,
  solveQuietly,
  stillDrawn,
} from './helpers/game';

/**
 * Test 21: the layout at the edges: a small phone with large text, a phone turned on its side,
 * and every sheet scrolled to its end.
 */

/** Large text, chosen in More. The page is left on the tab it was on. */
async function chooseLargeText(page: Page): Promise<void> {
  const tab = (await snapshot(page)).tab;
  await openTab(page, 'more');
  await page.locator('[role="switch"][data-key="text_size"]').click();
  await page.waitForFunction(() => window.__kl!.state().look.largeText);
  await openTab(page, tab);
}

async function stageHeight(page: Page): Promise<number> {
  return (await page.locator('#stage').boundingBox())!.height;
}

/** Lines the title takes: one rectangle per line of its text. */
function titleLines(page: Page): Promise<number> {
  return page.locator('.kl-title').evaluate((title) => {
    const range = document.createRange();
    range.selectNodeContents(title);
    const tops = new Set([...range.getClientRects()].filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
    return tops.size;
  });
}

/**
 * The open sheet, scrolled to its end: the close mark is still what a tap at its centre reaches.
 * Returns how far the body scrolled, so a caller can see the check was not made on a short sheet only.
 */
async function closeMarkClearAtEnd(page: Page, kind: Sheet['kind']): Promise<number> {
  await sheetShown(page, kind);
  // A toast shown meanwhile has its own test below. This check is about the sheet's own content,
  // so it waits for the toast to go.
  await page.waitForFunction(() => window.__kl!.state().toast === null, null, { timeout: 15_000 });
  const scrolled = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.sheet-layer:not(.is-leaving) .sheet__body')!;
    body.scrollTop = body.scrollHeight;
    return body.scrollTop;
  });
  await stillDrawn(page, '.sheet-layer:not(.is-leaving) .sheet__close');
  const hit = await page.evaluate(() => {
    const close = document.querySelector<HTMLElement>('.sheet-layer:not(.is-leaving) .sheet__close')!;
    const box = close.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { clear: top !== null && close.contains(top), on: top ? `${top.tagName.toLowerCase()}.${[...top.classList].join('.')}` : 'nothing' };
  });
  expect(hit.clear, `${kind}: at the close mark lies ${hit.on}`).toBe(true);
  return scrolled;
}

/**
 * A player with large text who lit nights 1 and 2 and missed nights 3 to 6: night 7 opens with the
 * offer to mend the streak.
 */
async function toRepairOffer(page: Page, context: BrowserContext): Promise<void> {
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);
  await chooseLargeText(page);
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-2');
  await finishTonightQuietly(page);
  await setDayOffset(page, 6);
  await sheetShown(page, 'streak_repair');
}

/**
 * The controls whose tap target is smaller than 44 x 44 px. Measured by hit-testing, 21 px from
 * the centre in the four directions, because a target may reach past the drawn button (the streak
 * chip's is an invisible frame around it).
 */
function smallTargets(page: Page): Promise<string[]> {
  return page.locator('[data-control], button[data-tab], [data-streak-chip]').evaluateAll((items) =>
    items.flatMap((item) => {
      const box = item.getBoundingClientRect();
      if (box.width === 0) return [];
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const reached = [
        [x - 21, y],
        [x + 21, y],
        [x, y - 21],
        [x, y + 21],
      ].every(([px, py]) => item.contains(document.elementFromPoint(px!, py!)));
      return reached ? [] : [`${item.outerHTML.slice(0, 70)} (${Math.round(box.width)} x ${Math.round(box.height)})`];
    }),
  );
}

test.describe('a small phone with large text', () => {
  test.use({ viewport: { width: 320, height: 568 } });

  test('the title stays on one line and the stage is at least 300 px tall', async ({ page, context }) => {
    await pinNight(context, 3);
    await openGame(page);
    await passFirstNight(page);
    await chooseLargeText(page);
    await boardShown(page, 'daily-3');
    expect(await titleLines(page)).toBe(1);
    expect(await stageHeight(page)).toBeGreaterThanOrEqual(300);
  });

  test('every sheet, scrolled to its end, leaves the close mark clear', async ({ page, context }) => {
    await pinNight(context, 3);
    await openGame(page);
    for (const board of [1, 2, 3]) {
      await boardShown(page, `ftue-${board}`);
      await solveQuietly(page);
    }
    let scrolled = await closeMarkClearAtEnd(page, 'prologue');
    await answerSheet(page, 'primary');
    await noSheet(page);
    await chooseLargeText(page);

    await boardShown(page, 'daily-3');
    await solveQuietly(page);
    scrolled += await closeMarkClearAtEnd(page, 'daily_done');
    await answerSheet(page, 'secondary');
    scrolled += await closeMarkClearAtEnd(page, 'share');
    await answerSheet(page, 'dismiss');
    await sheetShown(page, 'daily_done');
    await answerSheet(page, 'primary');
    await noSheet(page);

    // The third lit night brings the reminder offer.
    await setDayOffset(page, 1);
    await lightNights(page, 4, 1, 3);
    await setDayOffset(page, 2);
    await boardShown(page, 'daily-5');
    await solveQuietly(page);
    await sheetShown(page, 'daily_done');
    await answerSheet(page, 'primary');
    scrolled += await closeMarkClearAtEnd(page, 'reminder_prompt');
    await answerSheet(page, 'dismiss');
    await noSheet(page);

    // A friend's island, its link followed while the game is open on Night Watch.
    await openTab(page, 'watch');
    await boardShown(page, /^watch-/);
    await page.evaluate((code) => {
      location.hash = `watch-${code}`;
    }, encodeWatchCode({ seedBase: 2_468_024, index: 2, mechanics: [], curve: 'saw' }));
    scrolled += await closeMarkClearAtEnd(page, 'challenge_intro');
    expect(scrolled, 'some sheet was long enough to scroll').toBeGreaterThan(0);
  });

  test('the note on a new mechanic and the repair offer leave the close mark clear', async ({ page, context }) => {
    await toRepairOffer(page, context);
    await closeMarkClearAtEnd(page, 'streak_repair');
    await answerSheet(page, 'dismiss');
    await noSheet(page);

    // Night 9 brings the mirrors to a player who has not met them: their note comes first.
    await setDayOffset(page, 8);
    await closeMarkClearAtEnd(page, 'discovery');
  });

  test('a toast shown over an open sheet leaves its close mark clear', async ({ page, context }) => {
    // Over a tall sheet's head the toast rests just under it, or short of the close mark (DESIGN.md section 9, Toasts).
    await toRepairOffer(page, context);
    await answerSheet(page, 'dismiss');
    await noSheet(page);
    // Night 9: the note on mirrors opens with the new-night toast on screen.
    await setDayOffset(page, 8);
    await sheetShown(page, 'discovery');
    expect((await snapshot(page)).toast, 'the new-night toast is still on screen').not.toBeNull();
    // Where the sheet and the toast come to rest: both may still be rising.
    await stillDrawn(page, ['.sheet-layer:not(.is-leaving) .sheet__close', '.kl-layer .toast']);
    const hit = await page.evaluate(() => {
      const close = document.querySelector<HTMLElement>('.sheet-layer:not(.is-leaving) .sheet__close')!;
      const box = close.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return { clear: top !== null && close.contains(top), on: top ? `${top.tagName.toLowerCase()}.${[...top.classList].join('.')}` : 'nothing' };
    });
    expect(hit.clear, `at the close mark lies ${hit.on}`).toBe(true);
  });
});

test.describe('a phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 } });

  test('the stage is at least 300 px tall and every control at least 44 px', async ({ page, context }) => {
    await pinNight(context, 3);
    await openGame(page);
    await passFirstNight(page);
    await boardShown(page, 'daily-3');
    expect(await stageHeight(page)).toBeGreaterThanOrEqual(300);

    expect(await smallTargets(page)).toEqual([]);
    expect(await page.locator('[data-control]').count()).toBeGreaterThanOrEqual(3);

    await finishTonightQuietly(page);
    await openTab(page, 'watch');
    await boardShown(page, /^watch-/);
    expect(await stageHeight(page)).toBeGreaterThanOrEqual(300);
    expect(await smallTargets(page)).toEqual([]);
  });
});

test('a resting streak chip opens the repair offer, not the popover', async ({ page, context }) => {
  await pinNight(context, 1);
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await setDayOffset(page, 1);
  await boardShown(page, 'daily-2');
  await finishTonightQuietly(page);
  await setDayOffset(page, 6);
  await sheetShown(page, 'streak_repair');
  await answerSheet(page, 'dismiss');
  await noSheet(page);

  await page.locator('[data-streak-chip]').tap();
  await sheetShown(page, 'streak_repair');
  await settled(page);
  await expect(page.locator('[data-streak-popover]')).toHaveCount(0);
  await expect(page.locator('[data-streak-chip]')).toHaveAttribute('aria-expanded', 'false');
});
