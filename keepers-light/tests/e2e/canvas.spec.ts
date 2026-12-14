import type { BrowserContext, Page } from '@playwright/test';
import { SPARE_ATLASES } from '../../src/game/board/atlas';
import { keepDrawingBuffer, pictureOfBoard } from './helpers/canvas';
import { expect, test } from './helpers/fixtures';
import {
  boardShown,
  centres,
  drag,
  dragSolution,
  finishTonightQuietly,
  lightBoard,
  nextWatchBoard,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  sheetShown,
  snapshot,
} from './helpers/game';
import type { Point } from './helpers/game';
import { pixelReader } from './helpers/pixels';

/**
 * What only the canvas shows (tests 27, 31, 37 and 38): the game without WebGL, the win's warm
 * wash, textures over a long run of boards, and a lost WebGL context. Pixels are read from
 * screenshots or from the canvas itself, never matched against stored pictures.
 */

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/**
 * A browser whose canvases have no WebGL: Phaser falls back to its 2D canvas renderer. Each
 * canvas keeps the kinds of context the page asked it for, in order (`contextsAsked`).
 */
async function withoutWebGl(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    const asked = new WeakMap<HTMLCanvasElement, string[]>();
    window.__e2eContextsAsked = (canvas) => asked.get(canvas) ?? [];
    HTMLCanvasElement.prototype.getContext = function getContext(this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      asked.set(this, [...(asked.get(this) ?? []), type]);
      return /^(webgl|webgl2|experimental-webgl)$/.test(type) ? null : Reflect.apply(real, this, [type, ...rest]);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

/** The kinds of context the page asked the stage's canvas for, in order. */
async function contextsAsked(page: Page): Promise<string[]> {
  return page.evaluate(() => window.__e2eContextsAsked!(document.querySelector<HTMLCanvasElement>('#stage canvas')!));
}

/** Night Watch, with tonight lit: a board that stays on screen once lit, with nothing over the stage. */
async function onNightWatch(page: Page): Promise<void> {
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
}

/** A screenshot of the stage above the board, where there is only sea (and, with WebGL, its swell). */
async function seaAboveBoard(page: Page): Promise<Buffer> {
  const stage = (await page.locator('#stage').boundingBox())!;
  const top = await page.evaluate(() => {
    const kl = window.__kl!;
    const level = kl.level()!;
    const first = kl.cellCenter(0)!;
    const below = kl.cellCenter(level.w)!;
    return first.y - (below.y - first.y) / 2;
  });
  return page.screenshot({ clip: { x: stage.x, y: stage.y, width: stage.width, height: Math.max(8, top - stage.y - 12) }, animations: 'allow' });
}

test('without WebGL the game plays on the 2D canvas, with no console error', async ({ page, context }) => {
  await withoutWebGl(context);
  await openGame(page);
  expect(await page.evaluate(() => document.querySelector('#stage canvas') instanceof HTMLCanvasElement)).toBe(true);
  // The game itself took a 2D context for the stage once WebGL was refused, and nothing else after it.
  const asked = await contextsAsked(page);
  expect(asked.filter((type) => !/webgl/.test(type)), 'contexts of the stage other than WebGL').toEqual(['2d']);
  expect(asked.at(-1)).toBe('2d');
  // And it draws there: over the board the canvas is painted, in the many colours of sea and tiles
  // (a canvas nobody drew on is transparent, one colour).
  await boardShown(page, 'ftue-1');
  await pictureOfBoard(page, 'board');
  const painted = await page.evaluate(() => {
    const picture = window.__e2ePictures!.board!;
    const colours = new Set<number>();
    let transparent = 0;
    for (let at = 0; at < picture.data.length; at += 4) {
      // Eight steps a channel: the shades of one colour count once.
      colours.add(((picture.data[at]! >> 5) << 6) | ((picture.data[at + 1]! >> 5) << 3) | (picture.data[at + 2]! >> 5));
      if (picture.data[at + 3]! < 255) transparent += 1;
    }
    return { transparent, colours: colours.size };
  });
  expect(painted.transparent, 'pixels over the board that are not painted').toBe(0);
  expect(painted.colours, 'colours over the board').toBeGreaterThanOrEqual(8);
  for (const board of [1, 2, 3]) {
    await boardShown(page, `ftue-${board}`);
    await lightBoard(page);
  }
  await sheetShown(page, 'prologue');
});

for (const webgl of [false, true]) {
  test(`${webgl ? 'with WebGL the sea swells' : 'on the 2D canvas the sea has no swell'}`, async ({ page, context }) => {
    // The swell is the only thing that moves in the sea; the 2D renderer leaves it out.
    if (!webgl) await withoutWebGl(context);
    await onNightWatch(page);
    // The closed sheet has left the document: only the canvas is in the picture.
    await page.waitForFunction(() => document.querySelector('.sheet-layer') === null);
    const first = await seaAboveBoard(page);
    await page.waitForTimeout(1500);
    const later = await seaAboveBoard(page);
    expect(first.equals(later), webgl ? 'the swell moves the sea' : 'the sea is still').toBe(!webgl);
  });
}

interface FrameSamples {
  /** Milliseconds from the first sample, one per frame. */
  at: number[];
  /** For each spot, its brightness (r + g + b) on the canvas in each frame. */
  warmth: number[][];
}

/**
 * The canvas at each of `spots` (page coordinates), in every frame for `ms` milliseconds. The wash
 * on one tile lasts about half a second: screenshots one after another can miss its peak, a
 * reading in every frame cannot.
 */
function sampleFrames(page: Page, spots: readonly Point[], ms: number): Promise<FrameSamples> {
  return page.evaluate(
    ({ points, duration }) =>
      new Promise<FrameSamples>((done) => {
        const canvas = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
        const probe = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!;
        const samples: FrameSamples = { at: [], warmth: points.map(() => []) };
        const start = performance.now();
        const frame = (): void => {
          const box = canvas.getBoundingClientRect();
          const scale = canvas.width / box.width;
          for (const [index, point] of points.entries()) {
            probe.drawImage(canvas, (point.x - box.left) * scale, (point.y - box.top) * scale, 1, 1, 0, 0, 1, 1);
            const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
            samples.warmth[index]!.push(r! + g! + b!);
          }
          const now = performance.now() - start;
          samples.at.push(now);
          if (now < duration) requestAnimationFrame(frame);
          else done(samples);
        };
        requestAnimationFrame(frame);
      }),
    { points: [...spots], duration: ms },
  );
}

test('the win wash rises over the tiles and settles again', async ({ page, context }) => {
  await keepDrawingBuffer(context);
  await onNightWatch(page);
  const level = await page.evaluate(() => window.__kl!.level()!);
  const [first, second] = await centres(page, [level.solution[0]!, level.solution[1]!]);
  const tile = Math.hypot(first!.x - second!.x, first!.y - second!.y);
  // Two tiles of the line, sampled near a corner, where the line itself does not pass.
  const cells = [level.solution[0]!, level.solution[Math.floor(level.solution.length / 2)]!];
  const spots = (await centres(page, cells)).map((centre) => ({ x: Math.round(centre.x - tile * 0.34), y: Math.round(centre.y - tile * 0.34) }));

  await dragSolution(page, level.solution.length - 2);
  const before = (await sampleFrames(page, spots, 0)).warmth.map((series) => series[0]!);
  // From before the last steps until well after the celebration, which lasts about a second.
  const sampling = sampleFrames(page, spots, 3500);
  await dragSolution(page);
  const { at, warmth } = await sampling;
  test.info().annotations.push({
    type: 'measured',
    description: `${at.length} frames read in ${Math.round(at.at(-1)!)} ms; ${warmth
      .map((samples, index) => `tile ${index}: before ${before[index]}, peak ${Math.max(...samples)}, settled ${samples.at(-1)}`)
      .join('; ')}`,
  });
  // The last 400 ms: the wash has settled by then.
  const end = at.findIndex((time) => time >= at.at(-1)! - 400);
  for (const [index, samples] of warmth.entries()) {
    const peak = Math.max(...samples);
    const settled = samples.at(-1)!;
    const shown = `${before[index]} -> ${samples.join(' ')}`;
    expect(samples.slice(end).every((value) => Math.abs(value - settled) <= 6), `tile ${index}: settled at the end ${shown}`).toBe(true);
    expect(settled, `tile ${index}: lit warmer than before ${shown}`).toBeGreaterThan(before[index]! + 10);
    expect(peak, `tile ${index}: rose above where it settled ${shown}`).toBeGreaterThan(settled + 15);
  }
});

declare global {
  interface Window {
    /** Textures made and deleted so far, counted from the first line of the page on. */
    __e2eTextures?: { made: number; deleted: number };
    /** Put there by withoutWebGl: the kinds of context asked of a canvas, in order. */
    __e2eContextsAsked?: (canvas: HTMLCanvasElement) => string[];
  }
}

test('textures do not pile up over 28 Night Watch boards in a row', async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.addInitScript(() => {
    const count = { made: 0, deleted: 0 };
    window.__e2eTextures = count;
    for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
      const create = proto.createTexture;
      const remove = proto.deleteTexture;
      proto.createTexture = function createTexture(this: WebGLRenderingContext) {
        count.made += 1;
        return Reflect.apply(create, this, []) as WebGLTexture;
      };
      proto.deleteTexture = function deleteTexture(this: WebGLRenderingContext, texture: WebGLTexture | null) {
        if (texture !== null) count.deleted += 1;
        Reflect.apply(remove, this, [texture]);
      };
    }
  });
  const live = (): Promise<number> => page.evaluate(() => window.__e2eTextures!.made - window.__e2eTextures!.deleted);

  await onNightWatch(page);
  const ids = new Set<string>([(await snapshot(page)).level!.id]);
  // Live textures with each new board on screen. Each board size has its own sprite sheet, a board
  // with a rare lantern has a small second one, and up to SPARE_ATLASES sheets no board uses are
  // kept for the way back (src/game/board/atlas.ts). So the count may grow by that many, plus the
  // rare sheet of the board on screen, and no further. A pile-up grows with every board.
  const series: number[] = [];
  for (let board = 1; board <= 28; board++) {
    ids.add(await nextWatchBoard(page));
    series.push(await live());
  }
  expect(ids.size, 'every board was a new one').toBe(29);
  test.info().annotations.push({ type: 'measured', description: `live textures with each board: ${series.join(' ')}` });
  const firstEight = Math.max(...series.slice(0, 8));
  const lastEight = Math.max(...series.slice(-8));
  expect(firstEight).toBeGreaterThan(0);
  expect(lastEight, `live textures with each board: ${series.join(' ')}`).toBeLessThanOrEqual(firstEight + SPARE_ATLASES + 1);
});

test('the picture survives a lost WebGL context', async ({ page, context }) => {
  const reader = await pixelReader(context);
  await openGame(page);
  await passFirstNight(page);
  await boardShown(page, `daily-${NIGHT}`);
  const solution = await page.evaluate(() => window.__kl!.level()!.solution);
  const half = Math.floor(solution.length / 2);
  await dragSolution(page, half);
  const line = (await snapshot(page)).path;
  expect(line).toHaveLength(half + 1);

  const outcome = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#stage canvas')!;
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    const lose = gl?.getExtension('WEBGL_lose_context');
    if (!gl || !lose) return 'no WEBGL_lose_context';
    lose.loseContext();
    await new Promise((done) => setTimeout(done, 400));
    lose.restoreContext();
    await new Promise((done) => setTimeout(done, 900));
    return gl.isContextLost() ? 'still lost' : 'restored';
  });
  expect(outcome).toBe('restored');
  expect((await snapshot(page)).path).toEqual(line);

  await drag(page, [solution[half]!, solution[half + 1]!]);
  await expect.poll(async () => (await snapshot(page)).path.length, { message: 'a further step is accepted' }).toBe(half + 2);

  const stage = (await page.locator('#stage').boundingBox())!;
  const picture = await page.screenshot({ clip: stage, animations: 'allow' });
  expect(await reader.colours(picture), 'the stage shows a picture, not one flat colour').toBeGreaterThan(1);
});
