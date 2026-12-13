import type { BrowserContext } from '@playwright/test';

/**
 * Reads the pixels of screenshots, in a blank page of the context (a browser decodes PNG; the
 * test needs no package for it).
 */
export interface PixelReader {
  /** How many different colours the picture has. */
  colours(png: Buffer): Promise<number>;
}

export async function pixelReader(context: BrowserContext): Promise<PixelReader> {
  const page = await context.newPage();
  return {
    colours: (png) =>
      page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
        const seen = new Set<number>();
        for (let i = 0; i < pixels.length; i += 4) seen.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
        return seen.size;
      }, png.toString('base64')),
  };
}
