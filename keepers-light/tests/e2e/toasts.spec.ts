import type { BrowserContext, Page } from '@playwright/test';
import { GAME } from '../../src/config/game';
import { glassById } from '../../src/content/cosmetics';
import { TOASTS } from '../../src/content/strings';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  eventsNamed,
  finishTonightQuietly,
  noSheet,
  openGame,
  openTab,
  pinNight,
  pressControl,
  setDayOffset,
  sheetShown,
  solveQuietly,
  stillDrawn,
  toastShown,
} from './helpers/game';

/**
 * Where a toast rests beside a lit board (DESIGN.md section 9, Toasts). On a play tab it rests
 * over the caption's place, never over the controls; while a lit Night Watch board shows its stars
 * and line there, it rests at the top of the stage instead, so the result stays in view. Measured
 * with the boxes the browser draws, for the toasts that come over such a board: the rare
 * lantern's glass, the mended streak, "Copied".
 */

const NIGHT = 3;

/** The game's settings file, as an earlier visit would have kept it: no first-night boards, and a rare lantern on every Night Watch board. */
async function settingsFile(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ({ key, file }) => {
      if (sessionStorage.getItem('e2e-seeded') !== null) return;
      localStorage.setItem(key, file);
      sessionStorage.setItem('e2e-seeded', '1');
    },
    {
      key: GAME.storage.remoteConfig,
      file: JSON.stringify({ tunables: { 'ftue.enabled': false, 'watch.rareLanternChance': 1, 'watch.rareLanternMinSolved': 0 }, experiments: {} }),
    },
  );
}

/** How much of each part the resting toast covers, in square CSS pixels (null: the part is not on screen). */
interface Covered {
  text: string;
  /** The toast lies wholly inside the window. */
  inView: boolean;
  stars: number | null;
  resultLine: number | null;
  controls: number | null;
  board: number | null;
  doneNote: number | null;
}

/** Waits until the toast has finished coming in and the parts under it are at rest, then measures what it lies over. */
async function covered(page: Page): Promise<Covered> {
  await stillDrawn(page, ['.kl-layer .toast', '.kl-below .caption', '.kl-below .controls', '#stage']);
  await page.waitForFunction(() => {
    const toast = document.querySelector('.kl-layer .toast');
    return toast !== null && toast.getAnimations({ subtree: true }).every((animation) => animation.playState === 'finished');
  });
  return page.evaluate(() => {
    const toast = document.querySelector('.kl-layer .toast')!.getBoundingClientRect();
    const over = (box: { left: number; right: number; top: number; bottom: number } | null): number | null =>
      box === null ? null : Math.max(0, Math.min(toast.right, box.right) - Math.max(toast.left, box.left)) * Math.max(0, Math.min(toast.bottom, box.bottom) - Math.max(toast.top, box.top));
    const part = (selector: string): number | null => {
      const element = document.querySelector(selector);
      return element === null ? null : over(element.getBoundingClientRect());
    };
    // The board as drawn: every land tile, half a tile around its centre.
    const kl = window.__kl!;
    const level = kl.level();
    let board: number | null = null;
    if (level !== null) {
      const spots = level.land.flatMap((tile, cell) => (tile === 1 ? [kl.cellCenter(cell)!] : []));
      const first = kl.cellCenter(0)!;
      const half = Math.hypot(kl.cellCenter(1)!.x - first.x, kl.cellCenter(1)!.y - first.y) / 2;
      board = over({
        left: Math.min(...spots.map((spot) => spot.x)) - half,
        right: Math.max(...spots.map((spot) => spot.x)) + half,
        top: Math.min(...spots.map((spot) => spot.y)) - half,
        bottom: Math.max(...spots.map((spot) => spot.y)) + half,
      });
    }
    return {
      text: kl.state().toast?.text ?? '',
      inView: toast.top >= 0 && toast.left >= 0 && toast.bottom <= window.innerHeight && toast.right <= window.innerWidth,
      stars: part('.kl-below .caption--result .stars'),
      resultLine: part('.kl-below .caption--result .caption__text'),
      controls: part('.kl-below .controls'),
      board,
      doneNote: part('.kl-below .caption--done'),
    };
  });
}

async function toastGone(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__kl!.state().toast === null, null, { timeout: 20_000 });
}

/** Copies what the share sheet holds; the sheet closes and "Copied" comes. */
async function copyFromShareSheet(page: Page, control: string): Promise<void> {
  await pressControl(page, control);
  await sheetShown(page, 'share');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await toastShown(page, TOASTS.copied);
}

for (const size of [
  { width: 390, height: 844, large: false },
  { width: 320, height: 568, large: true },
]) {
  // On a tall phone the board sits low in the stage and the toast lies over open sea; on a small
  // one with large text it may lie over the top of a finished board, as it would over its foot.
  const clearOfBoard = size.height >= 844;
  test(`at ${size.width} x ${size.height}${size.large ? ' with large text' : ''} the toasts over a lit board leave its stars, its line and the controls clear${
    clearOfBoard ? ', and the board too' : ''
  }`, async ({ page, context }) => {
    test.setTimeout(90_000);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(ADDRESS.web).origin });
    await settingsFile(context);
    await pinNight(context, NIGHT);
    await page.setViewportSize({ width: size.width, height: size.height });
    await openGame(page);
    await boardShown(page, `daily-${NIGHT}`);
    if (size.large) {
      await openTab(page, 'more');
      await page.locator('[role="switch"][data-key="text_size"]').click();
      await expect(page.locator('body')).toHaveClass(/large-text/);
      await openTab(page, 'tonight');
    }

    // Tonight's lit board shows no stars or line: its done note stands in the caption's place,
    // where a toast rests as over any caption. The controls stay clear.
    await finishTonightQuietly(page);
    await copyFromShareSheet(page, 'share_result');
    const overTonight = await covered(page);
    expect(overTonight.inView).toBe(true);
    expect(overTonight.controls, "tonight's lit board: the controls").toBe(0);
    test.info().annotations.push({ type: 'measured', description: `tonight's lit board: "Copied" covers ${overTonight.doneNote} px² of the done note, in the caption's place` });
    await toastGone(page);

    // Nights 4 to 6 away, beyond the two freezes: the streak rests, and a Night Watch board mends it.
    await setDayOffset(page, 4);
    await sheetShown(page, 'streak_repair');
    await answerSheet(page, 'primary');
    await noSheet(page);
    await page.waitForFunction(() => window.__kl!.state().tab === 'watch');
    await boardShown(page, /^watch-/);
    await solveQuietly(page);
    await page.waitForFunction(() => window.__kl!.state().play.result !== null);
    const [unlock] = await eventsNamed(page, 'cosmetic_unlock');
    expect(unlock?.props.source).toBe('rare_lantern');
    const seen: Covered[] = [];
    for (const text of [TOASTS.rareGlass(glassById(unlock!.props.id).name), TOASTS.streakMended(1)]) {
      await toastShown(page, text);
      seen.push(await covered(page));
    }
    await toastGone(page);
    await copyFromShareSheet(page, 'challenge_friend');
    seen.push(await covered(page));

    for (const one of seen) {
      expect(one.inView, one.text).toBe(true);
      expect(one.stars, `${one.text}: the stars`).toBe(0);
      expect(one.resultLine, `${one.text}: the result's line`).toBe(0);
      expect(one.controls, `${one.text}: the controls`).toBe(0);
      if (clearOfBoard) expect(one.board, `${one.text}: the board`).toBe(0);
    }
    expect(seen.map((one) => one.text)).toEqual([TOASTS.rareGlass(glassById(unlock!.props.id).name), TOASTS.streakMended(1), TOASTS.copied]);
  });
}
