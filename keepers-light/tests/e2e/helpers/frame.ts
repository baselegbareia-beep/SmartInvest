import { expect } from '@playwright/test';
import type { Frame, Page } from '@playwright/test';
import { ADDRESS, PORTS } from './addresses';
import { ready } from './game';

/**
 * The sandboxed preview in its frame: the page at ADDRESS.frame holds it in
 * `<iframe sandbox="allow-scripts">` (helpers/servers.ts).
 */

/** The game's frame inside the page that embeds the preview, as soon as the frame has its document. */
export async function gameFrame(page: Page): Promise<Frame> {
  let frame: Frame | undefined;
  await expect
    .poll(() => {
      frame = page.frames().find((one) => {
        const url = new URL(one.url());
        return url.port === String(PORTS.preview) && url.pathname === '/index.html';
      });
      return frame !== undefined;
    })
    .toBe(true);
  return frame!;
}

/** Opens the page that embeds the preview and returns the game's frame once its first board takes input. */
export async function openFrame(page: Page, hash?: string): Promise<Frame> {
  await page.goto(hash === undefined ? ADDRESS.frame : `${ADDRESS.frame}?hash=${hash}`);
  const frame = await gameFrame(page);
  await ready(frame);
  return frame;
}
