import type { BrowserContext, Page } from '@playwright/test';

/**
 * Reading what the canvas shows over the board, inside the page: pictures are kept there under a
 * name and compared there, so no picture crosses to the test. The context must keep its drawing
 * buffer (keepDrawingBuffer) for the canvas to be read between frames.
 */

/** A colour channel must differ by more than this for a pixel to count as changed (the sea's slow swell stays under it). */
const CHANNEL_STEP = 20;

declare global {
  interface Window {
    /** Pictures of the board kept by name (pictureOfBoard). */
    __e2ePictures?: Record<string, { width: number; height: number; data: number[] }>;
  }
}

/** WebGL keeps each frame's picture until the next one, so the page can read the canvas between frames. */
export async function keepDrawingBuffer(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, type: string, options?: object) {
      const kept = /^(webgl|webgl2|experimental-webgl)$/.test(type) ? { ...options, preserveDrawingBuffer: true } : options;
      return Reflect.apply(real, this, [type, kept]);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/** The canvas over the board on screen (every land tile and the sea between them), kept in the page as `name`. */
export async function pictureOfBoard(page: Page, name: string): Promise<void> {
  await page.evaluate((as) => {
    const kl = window.__kl!;
    const level = kl.level();
    if (level === null) throw new Error('no board on screen');
    const canvas = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
    const box = canvas.getBoundingClientRect();
    const scale = canvas.width / box.width;
    const first = kl.cellCenter(0)!;
    const pitch = Math.hypot(kl.cellCenter(1)!.x - first.x, kl.cellCenter(1)!.y - first.y);
    const spots = level.land.flatMap((tile, cell) => (tile === 1 ? [kl.cellCenter(cell)!] : []));
    const left = Math.max(0, Math.floor((Math.min(...spots.map((spot) => spot.x)) - pitch / 2 - box.left) * scale));
    const top = Math.max(0, Math.floor((Math.min(...spots.map((spot) => spot.y)) - pitch / 2 - box.top) * scale));
    const right = Math.min(canvas.width, Math.ceil((Math.max(...spots.map((spot) => spot.x)) + pitch / 2 - box.left) * scale));
    const bottom = Math.min(canvas.height, Math.ceil((Math.max(...spots.map((spot) => spot.y)) + pitch / 2 - box.top) * scale));
    const width = right - left;
    const height = bottom - top;
    const copy = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
    copy.drawImage(canvas, left, top, width, height, 0, 0, width, height);
    window.__e2ePictures = { ...window.__e2ePictures, [as]: { width, height, data: Array.from(copy.getImageData(0, 0, width, height).data) } };
  }, name);
}

/** How many pixels of two kept pictures differ (all of them, if their sizes differ). */
export async function pixelsApart(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(
    ({ one, other, step }) => {
      const x = window.__e2ePictures![one]!;
      const y = window.__e2ePictures![other]!;
      if (x.width !== y.width || x.height !== y.height) return Math.max(x.width * x.height, y.width * y.height);
      let apart = 0;
      for (let i = 0; i < x.data.length; i += 4) {
        const most = Math.max(Math.abs(x.data[i]! - y.data[i]!), Math.abs(x.data[i + 1]! - y.data[i + 1]!), Math.abs(x.data[i + 2]! - y.data[i + 2]!));
        if (most > step) apart += 1;
      }
      return apart;
    },
    { one: a, other: b, step: CHANNEL_STEP },
  );
}

/** Pictures this far apart must all be the same for the board to count as still. */
const STILL_STEP_MS = 300;
const STILL_PICTURES = 3;

/**
 * The board once it has stopped changing (three pictures 0.3 s apart are the same: a change of
 * the board can take a frame or two to reach the canvas, longer on a busy machine), kept as
 * `name`. With reduced motion nothing on the board moves by itself.
 */
export async function stillPictureOfBoard(page: Page, name: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  await pictureOfBoard(page, name);
  let same = 1;
  while (same < STILL_PICTURES) {
    if (Date.now() > deadline) throw new Error(`the board kept changing for 10 s: no still picture "${name}"`);
    await page.waitForTimeout(STILL_STEP_MS);
    await pictureOfBoard(page, `${name}.next`);
    if ((await pixelsApart(page, name, `${name}.next`)) === 0) {
      same += 1;
    } else {
      await pictureOfBoard(page, name);
      same = 1;
    }
  }
}
