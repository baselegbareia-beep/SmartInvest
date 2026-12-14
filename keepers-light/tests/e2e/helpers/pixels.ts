import type { BrowserContext } from '@playwright/test';

/**
 * Reads the pixels of screenshots, in a blank page of the context (a browser decodes PNG; the
 * test needs no package for it).
 */

/** A colour channel must differ by more than this for a pixel to count as changed or as another colour. */
const CHANNEL_STEP = 20;

declare global {
  interface Window {
    /** Put on the reader's page by `pixelReader`: decodes a PNG given as base64. */
    __e2ePixels?: (data: string) => Promise<ImageData>;
  }
}

/** Where two pictures of the same box differ: anywhere, along its edge, or well inside it. */
export interface EdgeDifference {
  /** Pixels that differ between the two pictures, anywhere. */
  apart: number;
  /** Pixels of the edge band: less than `band` in from the edge, `corner` or more from each corner. */
  edge: number;
  /** Of those, how many differ between the two pictures. */
  edgeApart: number;
  /** Of those, how many are `colour` in the first picture. */
  edgeInColour: number;
  /** Pixels `inside` or more in from the edge, corners included, that differ between the two pictures. */
  insideApart: number;
}

/** Distances in the pictures' pixels. */
export interface EdgeOptions {
  band: number;
  /** A rounded corner is not a straight edge: the band keeps this far from each corner. */
  corner: number;
  inside: number;
  /** The colour looked for along the edge of the first picture, as `rgb(r, g, b)`. */
  colour: string;
}

export interface PixelReader {
  /** How many different colours the picture has. */
  colours(png: Buffer): Promise<number>;
  /** Where two pictures of the same size differ (`first` is the one whose edge is looked at for `colour`). */
  edgeDifference(first: Buffer, second: Buffer, options: EdgeOptions): Promise<EdgeDifference>;
}

export async function pixelReader(context: BrowserContext): Promise<PixelReader> {
  const page = await context.newPage();
  await page.evaluate(() => {
    window.__e2ePixels = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height);
    };
  });
  return {
    colours: (png) =>
      page.evaluate(async (data) => {
        const pixels = (await window.__e2ePixels!(data)).data;
        const seen = new Set<number>();
        for (let i = 0; i < pixels.length; i += 4) seen.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
        return seen.size;
      }, png.toString('base64')),
    edgeDifference: (first, second, options) =>
      page.evaluate(
        async ({ a, b, band, corner, inside, colour, step }) => {
          const decode = window.__e2ePixels!;
          const one = await decode(a);
          const other = await decode(b);
          if (one.width !== other.width || one.height !== other.height) {
            throw new Error(`the pictures differ in size: ${one.width} x ${one.height} and ${other.width} x ${other.height}`);
          }
          const wanted = (colour.match(/\d+/g) ?? []).map(Number);
          const { width, height } = one;
          const found: { apart: number; edge: number; edgeApart: number; edgeInColour: number; insideApart: number } = {
            apart: 0,
            edge: 0,
            edgeApart: 0,
            edgeInColour: 0,
            insideApart: 0,
          };
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const i = (y * width + x) * 4;
              let apart = false;
              let inColour = true;
              for (let channel = 0; channel < 3; channel++) {
                if (Math.abs(one.data[i + channel]! - other.data[i + channel]!) > step) apart = true;
                if (Math.abs(one.data[i + channel]! - (wanted[channel] ?? 0)) > step) inColour = false;
              }
              const inset = Math.min(x, y, width - 1 - x, height - 1 - y);
              const nearCorner = Math.min(x, width - 1 - x) < corner && Math.min(y, height - 1 - y) < corner;
              if (apart) found.apart += 1;
              if (inset >= inside && apart) found.insideApart += 1;
              if (inset < band && !nearCorner) {
                found.edge += 1;
                if (apart) found.edgeApart += 1;
                if (inColour) found.edgeInColour += 1;
              }
            }
          }
          return found;
        },
        { a: first.toString('base64'), b: second.toString('base64'), ...options, step: CHANNEL_STEP },
      ),
  };
}
