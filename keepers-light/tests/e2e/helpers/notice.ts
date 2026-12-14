import type { BrowserContext, Page } from '@playwright/test';
import { GAME } from '../../../src/config/game';
import { TOASTS } from '../../../src/content/strings';
import { allWritten, finishTonightQuietly, openGame, openTab, passFirstNight, snapshot, toastShown } from './game';

/**
 * A toast that rests where a test can measure it, in the real game: the notice of a stale copy
 * (DESIGN.md section 8). Two copies of the game share one browser, as two tabs do; the one opened
 * first and kept on screen is saved over by the other, and from then on it says so in a toast that
 * stays until it is answered. It is the longest toast there is, with a button of its own.
 */

export interface Size {
  width: number;
  height: number;
  /** Large text, chosen in More. */
  large?: boolean;
}

export function sizeName(size: Size): string {
  return `${size.width} x ${size.height}${size.large ? ', large text' : ''}`;
}

/**
 * The game's settings file as an earlier visit would have kept it, with these tunables (e.g.
 * `{ 'watch.access': 'afterDaily' }`). Written once per tab, before the game reads it.
 */
export async function settingsFile(context: BrowserContext, tunables: Record<string, unknown>): Promise<void> {
  await context.addInitScript(
    ({ key, file }) => {
      // A new tab is about:blank before it goes anywhere, and has no storage to write to.
      if (location.protocol !== 'http:' || sessionStorage.getItem('e2e-seeded') !== null) return;
      localStorage.setItem(key, file);
      sessionStorage.setItem('e2e-seeded', '1');
    },
    { key: GAME.storage.remoteConfig, file: JSON.stringify({ tunables, experiments: {} }) },
  );
}

/**
 * A copy of the game at `size`, past its first night and with tonight still dark, on the Tonight
 * tab, showing the stale-copy notice: another copy has lit tonight meanwhile and saved. The other
 * copy is closed again; this one plays on, and keeps nothing.
 */
export async function staleCopy(context: BrowserContext, size: Size): Promise<Page> {
  const first = await context.newPage();
  await openGame(first);
  await passFirstNight(first);
  await allWritten(first);
  await first.close();

  const stale = await context.newPage();
  await stale.setViewportSize({ width: size.width, height: size.height });
  await openGame(stale);
  if (size.large) {
    await openTab(stale, 'more');
    await stale.locator('[role="switch"][data-key="text_size"]').click();
    await stale.waitForFunction(() => window.__kl!.state().look.largeText);
    await openTab(stale, 'tonight');
  }
  await allWritten(stale);

  const other = await context.newPage();
  await openGame(other);
  await finishTonightQuietly(other);
  await allWritten(other);
  await other.close();
  await toastShown(stale, TOASTS.staleCopy);
  if ((await snapshot(stale)).toast !== TOASTS.staleCopy) throw new Error('the stale-copy notice is not the toast on screen');
  return stale;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Once it has come in and stopped moving: where the toast on screen lies, in CSS pixels. */
export async function restingToast(page: Page): Promise<Box> {
  await page.waitForFunction(() => {
    const toast = document.querySelector('.kl-layer .toast');
    return toast !== null && toast.getAnimations({ subtree: true }).every((animation) => animation.playState === 'finished');
  });
  return page.evaluate(() => {
    const box = document.querySelector('.kl-layer .toast')!.getBoundingClientRect();
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
  });
}

export interface Covered {
  /** The element, as a failure message can show it. */
  what: string;
  /** Square CSS pixels of it under the toast. */
  area: number;
}

/**
 * The elements matching `selector` (those drawn, with a size) and how much of each lies under
 * the resting toast. Only those with some part under it are returned.
 */
export async function underToast(page: Page, selector: string): Promise<Covered[]> {
  const toast = await restingToast(page);
  return page.locator(selector).evaluateAll(
    (elements, box) =>
      elements.flatMap((element) => {
        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return [];
        const area = Math.max(0, Math.min(box.right, rect.right) - Math.max(box.left, rect.left)) * Math.max(0, Math.min(box.bottom, rect.bottom) - Math.max(box.top, rect.top));
        if (area <= 0) return [];
        const label = element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40) ?? '';
        return [{ what: `${element.tagName.toLowerCase()}.${[...element.classList].join('.')} "${label}"`, area: Math.round(area) }];
      }),
    toast,
  );
}
