import { afterEach, describe, expect, it, vi } from 'vitest';
import { Board } from '../../../src/core/rules';
import type { Level } from '../../../src/core/types';
import { BASE_PAD, CLIFF_DROP, edgePoints, islandSeed, outlinePoints, paintIsland } from '../../../src/game/board/land';
import { metricsFor } from '../../../src/game/board/layout';
import type { PaintLook } from '../../../src/game/board/paint';
import { paletteFor } from '../../../src/game/palette';
import { rgba } from '../../../src/game/shared/color';
import { makeLevel } from './helpers';
import { bodyOf, codeOf, sourceOf } from './source';

/**
 * The picture of the island (H3): shallows and reflection, foam, cliff, grooves, flagstones,
 * bridges and the unlit lanterns, painted once per board into one texture.
 *
 * Review finding quality-1 (results/review-quality.md) still holds it to its cost: at a quarter of
 * the processor's speed a board's picture once took about 39 ms because every tile drew blurred and
 * clipped shapes of its own. Here nothing on the picture itself is blurred or clipped, the soft
 * shapes are blurred once on a small canvas and stretched, and the details of the whole island are
 * gathered into a few paths.
 *
 * A canvas cannot be had in plain Node, so the context here writes down what it is asked to do.
 */

interface Gradient {
  kind: string;
  args: number[];
  stops: [number, string][];
}

interface Op {
  /** A method called, or a property set (`set` then holds the value in args[0]). */
  kind: 'call' | 'set';
  name: string;
  args: unknown[];
  /** What was in force when it was made. */
  fill: unknown;
  stroke: unknown;
  dx: number;
  dy: number;
  turned: boolean;
}

interface FakeCanvas {
  width: number;
  height: number;
  ops: Op[];
  getContext(kind: string): unknown;
}

/** A canvas whose 2D context records every call and every property set, and the origin in force. */
function recordingCanvas(withContext = true): FakeCanvas {
  const ops: Op[] = [];
  let state = { fill: '#000000' as unknown, stroke: '#000000' as unknown, dx: 0, dy: 0, turned: false };
  const saved: (typeof state)[] = [];
  const canvas: FakeCanvas = { width: 0, height: 0, ops, getContext: () => (withContext ? context : null) };
  const context: unknown = new Proxy(
    {},
    {
      get(_target, key) {
        const name = String(key);
        if (name === 'canvas') return canvas;
        return (...args: unknown[]) => {
          ops.push({ kind: 'call', name, args, ...state });
          if (name === 'save') saved.push({ ...state });
          if (name === 'restore') state = saved.pop() ?? state;
          if (name === 'translate') state = { ...state, dx: state.dx + Number(args[0]), dy: state.dy + Number(args[1]) };
          if (name === 'rotate' || name === 'scale' || name === 'setTransform' || name === 'transform') state = { ...state, turned: true };
          if (name.startsWith('create') && name.endsWith('Gradient')) {
            const gradient: Gradient & { addColorStop(at: number, color: string): void } = {
              kind: name,
              args: args.map(Number),
              stops: [],
              addColorStop(at, color) {
                gradient.stops.push([at, color]);
              },
            };
            return gradient;
          }
          return undefined;
        };
      },
      set(_target, key, value) {
        const name = String(key);
        ops.push({ kind: 'set', name, args: [value], ...state });
        if (name === 'fillStyle') state = { ...state, fill: value };
        if (name === 'strokeStyle') state = { ...state, stroke: value };
        return true;
      },
    },
  );
  return canvas;
}

/** Canvases the painter makes for itself, in the order it asks for them. */
function ownCanvases(withContext = true): FakeCanvas[] {
  const made: FakeCanvas[] = [];
  vi.stubGlobal('document', {
    createElement: (tag: string) => {
      expect(tag).toBe('canvas');
      const canvas = recordingCanvas(withContext);
      made.push(canvas);
      return canvas;
    },
  });
  return made;
}

const TILE = 120;
const look = (highContrast = false): PaintLook => ({ palette: paletteFor(highContrast), glass: 0xffc56b, highContrast, m: metricsFor(TILE, 2, highContrast) });
const PAD = Math.ceil(TILE * BASE_PAD);

/**
 * 5 x 3: thirteen stone tiles, a bridge at 7 that is crossed east to west, water at 14, a lantern at 13.
 *
 *     K . . . .         0  1  2  3  4
 *     . . = . .         5  6  7  8  9
 *     . . . o ~        10 11 12 13  ~
 */
function islandLevel(id = 'test'): Level {
  const land = new Array<number>(15).fill(1);
  land[14] = 0;
  return { ...makeLevel({ w: 5, h: 3, land, start: 0, solution: [0, 1, 2, 3, 4, 9, 8, 7, 6, 5, 10, 11, 12, 13], lanterns: [13], bridges: [{ cell: 7, axis: 'h' }] }), id };
}
const island = (id?: string): Board => new Board(islandLevel(id));
/** Stone tiles: land that is not the bridge. */
const STONE = [0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13];
/** Stone tiles with no stone south of them: under 2 lies the bridge's water, under 9 the sea. */
const CLIFFS = [2, 9, 10, 11, 12, 13];

/** A board of w x h stone tiles and nothing else, its line a snake. */
function plain(w: number, h: number, id = 'plain'): Board {
  const solution: number[] = [];
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) solution.push(y * w + (y % 2 === 0 ? i : w - 1 - i));
  return new Board({ ...makeLevel({ w, h, start: 0, solution }), id });
}

function paint(board: Board, highContrast = false): { picture: FakeCanvas; own: FakeCanvas[] } {
  const own = ownCanvases();
  const picture = recordingCanvas();
  paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, board, look(highContrast), null);
  return { picture, own };
}

/** The red, green and blue of an 'rgba(r, g, b, a)' colour. */
function channelsOf(color: string): [number, number, number] {
  const [r, g, b] = color
    .slice(color.indexOf('(') + 1, -1)
    .split(',')
    .map(Number);
  return [r!, g!, b!];
}

/** WCAG 2 contrast ratio of two colours given as red, green and blue, 1 to 21. */
function contrast(a: readonly number[], b: readonly number[]): number {
  const linear = (channel: number): number => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = ([r, g, b]: readonly number[]): number => 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const calls = (canvas: FakeCanvas, name: string): Op[] => canvas.ops.filter((op) => op.kind === 'call' && op.name === name);
const sets = (canvas: FakeCanvas, name: string): Op[] => canvas.ops.filter((op) => op.kind === 'set' && op.name === name);
const gradient = (style: unknown): Gradient | null => (typeof style === 'object' && style !== null && 'stops' in style ? (style as Gradient) : null);
const indices = (canvas: FakeCanvas, test: (op: Op) => boolean): number[] => canvas.ops.flatMap((op, i) => (test(op) ? [i] : []));

describe('paintIsland: the same island for every player (H3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('paints exactly the same picture every time for one board, and draws on nothing random', () => {
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('the island must not draw on Math.random');
    });
    try {
      const first = paint(island('ftue-1')).picture.ops;
      const again = paint(island('ftue-1')).picture.ops;
      expect(JSON.stringify(again)).toBe(JSON.stringify(first));
    } finally {
      random.mockRestore();
    }
  });

  it('gives another board of the same shape an island of its own: the details come from its id', () => {
    const one = JSON.stringify(paint(island('ftue-1')).picture.ops);
    const other = JSON.stringify(paint(island('night-7')).picture.ops);
    expect(other).not.toBe(one);
    expect(islandSeed('ftue-1')).toBe(islandSeed('ftue-1'));
    expect(islandSeed('ftue-1')).not.toBe(islandSeed('ftue-2'));
  });

  it('keeps every island as it is from one version to the next: the seed of an id is pinned', () => {
    // A shared screenshot of a board must match the board another player sees.
    expect([islandSeed('ftue-1'), islandSeed('daily-14'), islandSeed('')]).toEqual([PINNED.ftue1, PINNED.daily14, PINNED.empty]);
  });
});

/** islandSeed of three ids, as shipped. */
const PINNED = { ftue1: 1420399961, daily14: 150511832, empty: 848780120 };

describe('paintIsland: what is on the picture, back to front (H3)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('blurs and clips nothing on the picture itself: the shallows and the reflection are blurred once, small, and stretched over it', () => {
    const { picture, own } = paint(island());
    expect(sets(picture, 'shadowBlur')).toEqual([]);
    expect(sets(picture, 'filter')).toEqual([]);
    expect(calls(picture, 'clip')).toEqual([]);

    expect(own).toHaveLength(1);
    const soft = own[0]!;
    const k = 16 / TILE;
    expect([soft.width, soft.height]).toEqual([Math.ceil((5 * TILE + 2 * PAD) * k), Math.ceil((3 * TILE + 2 * PAD) * k)]);
    // Two soft shapes, each one fill with a blur of about a sixth of a tile; then the blur is off.
    const blurs = sets(soft, 'shadowBlur').map((op) => op.args[0]);
    expect(blurs).toEqual([0.16 * 16, 0.15 * 16, 0]);
    expect(calls(soft, 'fill')).toHaveLength(2);
    // Then the outer band of all four sides fades out, so the soft shapes never end in a cut at the picture's edge.
    const fades = calls(soft, 'fillRect');
    expect(fades).toHaveLength(4);
    expect(sets(soft, 'globalCompositeOperation').map((op) => op.args[0])).toEqual(['destination-in']);
    expect(soft.ops.indexOf(sets(soft, 'globalCompositeOperation')[0]!)).toBeGreaterThan(soft.ops.indexOf(calls(soft, 'fill')[1]!));
    for (const op of fades) {
      expect(op.args).toEqual([0, 0, soft.width, soft.height]);
      expect(gradient(op.fill)?.stops).toEqual([
        [0, 'rgba(0, 0, 0, 0)'],
        [1, 'rgba(0, 0, 0, 1)'],
      ]);
    }
    const band = 0.12 * 16;
    expect(fades.map((op) => gradient(op.fill)?.args)).toEqual([
      [0, 0, band, 0],
      [soft.width, 0, soft.width - band, 0],
      [0, 0, 0, band],
      [0, soft.height, 0, soft.height - band],
    ]);

    // Set down once, first of all, over the whole picture.
    const copies = calls(picture, 'drawImage');
    expect(copies).toHaveLength(1);
    expect(copies[0]!.args).toEqual([soft, -PAD, -PAD, soft.width / k, soft.height / k]);
    const firstPaint = picture.ops.findIndex((op) => op.kind === 'call' && /^(fill|stroke|fillRect|strokeRect)$/.test(op.name));
    expect(picture.ops.indexOf(copies[0]!)).toBeLessThan(firstPaint);
  });

  it('paints the foam, then the cliff, the grooves, the flagstones and their rims, then the bridge, then the lanterns', () => {
    const { picture } = paint(island());
    const { palette } = look();
    const foam = [0.55, 0.78, 1].map((share) => rgba(palette.moon, 0.34 * share));
    const foamAt = indices(picture, (op) => op.kind === 'call' && op.name === 'stroke' && foam.includes(op.stroke as string));
    const cliffAt = indices(picture, (op) => op.kind === 'call' && op.name === 'fill' && gradient(op.fill)?.stops[0]?.[1] === rgba(palette.cliffTop));
    const grooveAt = indices(picture, (op) => op.kind === 'call' && op.name === 'fill' && op.fill === rgba(palette.groove));
    const faceAt = indices(picture, (op) => op.kind === 'call' && op.name === 'fill' && gradient(op.fill) !== null && !cliffAt.includes(picture.ops.indexOf(op)));
    const rimAt = indices(picture, (op) => op.kind === 'call' && op.name === 'stroke' && op.stroke === rgba(palette.rim, 0.75));
    const bridgeAt = indices(picture, (op) => op.kind === 'call' && op.name === 'translate' && op.args[0] === 2 * TILE + TILE / 2 && op.args[1] === TILE + TILE / 2);
    const lanternAt = indices(picture, (op) => op.kind === 'call' && op.name === 'stroke' && op.stroke === rgba(palette.frame));

    expect(foamAt.length).toBeGreaterThan(0);
    expect(cliffAt).toHaveLength(CLIFFS.length);
    // The grooves, and later the dark pane of the one lantern.
    expect(grooveAt).toHaveLength(2);
    expect(faceAt).toHaveLength(STONE.length);
    expect(rimAt).toHaveLength(1);
    expect(bridgeAt).toHaveLength(1);
    expect(lanternAt.length).toBeGreaterThan(0);

    expect(Math.max(...foamAt)).toBeLessThan(Math.min(...cliffAt));
    expect(Math.max(...cliffAt)).toBeLessThan(grooveAt[0]!);
    expect(grooveAt[0]!).toBeLessThan(Math.min(...faceAt));
    expect(Math.max(...faceAt)).toBeLessThan(rimAt[0]!);
    expect(rimAt[0]!).toBeLessThan(bridgeAt[0]!);
    expect(bridgeAt[0]!).toBeLessThan(Math.min(...lanternAt));
    expect(bridgeAt[0]!).toBeLessThan(grooveAt[1]!);
  });

  it('puts a cliff under every stone edge with no stone south of it, one gradient for each row of them', () => {
    const { picture } = paint(island());
    const { palette } = look();
    const cliffs = calls(picture, 'fill').filter((op) => gradient(op.fill)?.stops[0]?.[1] === rgba(palette.cliffTop));
    expect(new Set(cliffs.map((op) => op.fill)).size).toBe(new Set(CLIFFS.map((cell) => Math.floor(cell / 5))).size);
    // Each gradient runs from the middle of its row's tiles down to the foot of the cliff.
    for (const op of cliffs) {
      const [, y0, , y1] = gradient(op.fill)!.args;
      const row = Math.round((y0! - TILE / 2) / TILE);
      expect(y1! - y0!).toBe(TILE / 2 + Math.round(TILE * CLIFF_DROP));
      expect(CLIFFS.some((cell) => Math.floor(cell / 5) === row)).toBe(true);
    }
  });

  it('keeps everything inside the picture: nothing is drawn past the room kept round the grid', () => {
    for (const board of [island(), plain(6, 7), plain(1, 1, 'one')]) {
      const { picture } = paint(board);
      const [left, top, right, bottom] = [-PAD, -PAD, board.w * TILE + PAD, board.h * TILE + PAD];
      for (const op of picture.ops) {
        if (op.kind !== 'call') continue;
        const x = op.dx;
        const y = op.dy;
        const a = op.args.map(Number);
        let box: [number, number, number, number] | null = null;
        if (op.name === 'moveTo' || op.name === 'lineTo') box = [a[0]!, a[1]!, a[0]!, a[1]!];
        if (op.name === 'ellipse') box = [a[0]! - a[2]!, a[1]! - a[3]!, a[0]! + a[2]!, a[1]! + a[3]!];
        if (op.name === 'arc') box = [a[0]! - a[2]!, a[1]! - a[2]!, a[0]! + a[2]!, a[1]! + a[2]!];
        if (!box || op.turned) continue;
        expect(box[0] + x, `${op.name} on ${board.level.id}`).toBeGreaterThanOrEqual(left);
        expect(box[1] + y, `${op.name} on ${board.level.id}`).toBeGreaterThanOrEqual(top);
        expect(box[2] + x, `${op.name} on ${board.level.id}`).toBeLessThanOrEqual(right);
        expect(box[3] + y, `${op.name} on ${board.level.id}`).toBeLessThanOrEqual(bottom);
      }
    }
  });

  it('gathers the details into a few paths: one gradient fill for each flagstone and each stretch of cliff, and a handful of fills and strokes besides', () => {
    for (const [w, h] of [
      [3, 3],
      [6, 7],
    ] as const) {
      const board = plain(w, h);
      const { picture } = paint(board);
      const stones = w * h;
      const cliffs = w;
      expect(calls(picture, 'createLinearGradient')).toHaveLength(stones + 1);
      // Groove, grit (two strengths), pebbles and two fills a rock; foam (three strengths), loose
      // foam, strata, rims (two strengths), shade, cracks, tufts and one stroke a rock; three rocks at most.
      const drawn = calls(picture, 'fill').length + calls(picture, 'stroke').length;
      expect(drawn, `${w} x ${h}`).toBeLessThanOrEqual(stones + cliffs + 4 + 10 + 3 * 3);
      expect(drawn, `${w} x ${h}`).toBeGreaterThanOrEqual(stones + cliffs + 4 + 3);
    }
  });

  it('paints the lanterns dark: a hollow pane in the pale frame, no glow', () => {
    const { picture } = paint(island());
    expect(calls(picture, 'createRadialGradient')).toEqual([]);
    expect(sets(picture, 'globalCompositeOperation')).toEqual([]);
  });

  it("keeps a dark lantern's pale frame 5:1 or more against every flagstone as painted, 6.5:1 in high contrast", () => {
    // A lantern that is not lit is told apart by its frame alone (readable without colour): more
    // than the 4.5:1 of text, with room for the soft edge of a thin stroke.
    for (const highContrast of [false, true]) {
      const { picture } = paint(plain(6, 7), highContrast);
      const frame = channelsOf(rgba(paletteFor(highContrast).frame));
      const stones = calls(picture, 'fill').flatMap((op) => {
        const fill = gradient(op.fill);
        // A flagstone's gradient runs down its diagonal; the cliff's runs straight down.
        return fill && fill.args[2]! - fill.args[0]! === fill.args[3]! - fill.args[1]! && fill.args[2]! > fill.args[0]! ? [fill] : [];
      });
      expect(stones).toHaveLength(42);
      const least = Math.min(...stones.flatMap((stone) => stone.stops.map(([, color]) => contrast(frame, channelsOf(color)))));
      // Measured: 5.18 and 6.57 at the lightest stone.
      expect(least, highContrast ? 'high contrast' : 'plain').toBeGreaterThanOrEqual(highContrast ? 6.5 : 5);
    }
  });

  it('high contrast outlines every flagstone in full and leaves out grit, cracks and tufts', () => {
    const { palette } = look(true);
    const { picture } = paint(island(), true);
    const strokes = calls(picture, 'stroke').map((op) => op.stroke);
    // One path holds the outline of every stone, each one closed run of points round all four corners.
    const outline = picture.ops.findIndex((op) => op.kind === 'call' && op.name === 'stroke' && op.stroke === rgba(palette.rim, 1));
    const begun = picture.ops.slice(0, outline).map((op) => op.kind === 'call' && op.name === 'beginPath').lastIndexOf(true);
    const path = picture.ops.slice(begun, outline).filter((op) => op.kind === 'call' && (op.name === 'moveTo' || op.name === 'lineTo'));
    const runs: number[][] = [];
    for (const op of path) {
      if (op.name === 'moveTo') runs.push([]);
      runs[runs.length - 1]!.push(Number(op.args[0]), Number(op.args[1]));
    }
    expect(runs).toHaveLength(STONE.length);
    for (const run of runs) {
      expect(run.slice(-2)).toEqual(run.slice(0, 2));
      const xs = run.filter((_, i) => i % 2 === 0);
      const ys = run.filter((_, i) => i % 2 === 1);
      // It reaches every side of its stone: the left and right, the top and the bottom.
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      expect(right - left).toBeCloseTo(look(true).m.face - look(true).m.dpr * 1.5, 6);
      expect(bottom - top).toBeCloseTo(look(true).m.face - look(true).m.dpr * 1.5, 6);
    }
    expect(strokes).not.toContain(rgba(0x080e1a, 0.55));
    const fills = calls(picture, 'fill').map((op) => op.fill);
    expect(fills).not.toContain(rgba(palette.fogDim, 0.18));
    expect(fills).not.toContain(rgba(palette.fogDim, 0.09));
    // Stronger foam, so that the coast reads without the soft shapes.
    expect(strokes).toContain(rgba(palette.moon, 0.7));
    // The plain look has them.
    const plainFills = calls(paint(island()).picture, 'fill').map((op) => op.fill);
    expect(plainFills).toContain(rgba(look().palette.fogDim, 0.18));
  });

  it('leaves the soft shapes out, and paints the rest, when no second canvas can be had', () => {
    const own = ownCanvases(false);
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);
    expect(own).toHaveLength(1);
    expect(calls(picture, 'drawImage')).toEqual([]);
    expect(calls(picture, 'fill').filter((op) => gradient(op.fill) !== null)).toHaveLength(STONE.length + CLIFFS.length);
    expect(sets(picture, 'shadowBlur')).toEqual([]);
    expect(calls(picture, 'save')).toHaveLength(calls(picture, 'restore').length);
  });
});

describe('outlinePoints: the whole outline of a flagstone in high contrast', () => {
  const corners = { nw: 20, ne: 8, se: 20, sw: 8 };

  it('runs the upper edge, the top-right corner, the lower edge, the bottom-left corner, and closes', () => {
    const points = outlinePoints(10, 20, 100, corners, 1);
    const upper = edgePoints(10, 20, 100, corners, 1, 'upper');
    const lower = edgePoints(10, 20, 100, corners, 1, 'lower');
    expect(points.slice(0, upper.length)).toEqual(upper);
    expect(points.slice(upper.length + 10, upper.length + 10 + lower.length)).toEqual(lower);
    expect(points.slice(-2)).toEqual(upper.slice(0, 2));
    // The two corners the rims leave out: on their arcs, 1 px inside the stone.
    const ne = points.slice(upper.length, upper.length + 10);
    for (let i = 0; i < ne.length; i += 2) expect(Math.hypot(ne[i]! - 102, ne[i + 1]! - 28)).toBeCloseTo(7, 9);
    const sw = points.slice(upper.length + 10 + lower.length, upper.length + 20 + lower.length);
    for (let i = 0; i < sw.length; i += 2) expect(Math.hypot(sw[i]! - 18, sw[i + 1]! - 112)).toBeCloseTo(7, 9);
    // Each corner run joins the edges on either side of it.
    expect(ne.slice(0, 2)).toEqual(upper.slice(-2));
    expect(ne.slice(-2).map((v) => Math.round(v * 1e9) / 1e9)).toEqual(lower.slice(0, 2));
    expect(sw.slice(0, 2).map((v) => Math.round(v * 1e9) / 1e9)).toEqual(lower.slice(-2));
    expect(sw.slice(-2).map((v) => Math.round(v * 1e9) / 1e9)).toEqual(upper.slice(0, 2));
  });
});

describe('edgePoints: the rim and the shade of a flagstone', () => {
  const corners = { nw: 20, ne: 8, se: 20, sw: 8 };

  it('runs up the left side, round the top-left corner and along the top, inside the stone', () => {
    const points = edgePoints(10, 20, 100, corners, 1, 'upper');
    expect(points.slice(0, 2)).toEqual([11, 119 - 7]);
    expect(points.slice(-2)).toEqual([109 - 7, 21]);
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i]).toBeGreaterThanOrEqual(11 - 1e-9);
      expect(points[i]).toBeLessThanOrEqual(109 + 1e-9);
      expect(points[i + 1]).toBeGreaterThanOrEqual(21 - 1e-9);
      expect(points[i + 1]).toBeLessThanOrEqual(119 + 1e-9);
    }
    // The corner: five points on the arc of the rounded corner (its centre 20 px in from both sides), 1 px inside it.
    const arc = points.slice(2, 12);
    for (let i = 0; i < arc.length; i += 2) expect(Math.hypot(arc[i]! - 30, arc[i + 1]! - 40)).toBeCloseTo(19, 9);
  });

  it('runs down the right side, round the bottom-right corner and along the bottom', () => {
    const points = edgePoints(10, 20, 100, corners, 1, 'lower');
    expect(points.slice(0, 2)).toEqual([109, 21 + 7]);
    expect(points.slice(-2)).toEqual([11 + 7, 119]);
    const arc = points.slice(2, 12);
    for (let i = 0; i < arc.length; i += 2) expect(Math.hypot(arc[i]! - 90, arc[i + 1]! - 100)).toBeCloseTo(19, 9);
  });

  it('is a plain corner where the radius is no more than the inset', () => {
    const points = edgePoints(0, 0, 50, { nw: 1, ne: 1, se: 1, sw: 1 }, 1, 'upper');
    expect(points.slice(0, 2)).toEqual([1, 49]);
    for (let i = 2; i < 12; i += 2) expect(points.slice(i, i + 2)).toEqual([1, 1]);
  });
});

describe('the board above the island picture (H3)', () => {
  const layer = sourceOf('src/game/board/BoardLayer.ts');

  it('tints covered tiles only a little, so the stone stays blue-grey under the line', () => {
    const warm = codeOf(bodyOf(layer, /\n  private warmAlpha\(\): number \{/));
    expect(warm).toMatch(/if \(this\.allLit\) return this\.look\.highContrast \? 0\.1 : 0\.06;\s*return this\.look\.highContrast \? 0\.08 : 0\.05;/);
  });

  it("stacks the board back to front: the island, cut-off tiles, the warm wash, hint outlines, pools and the line glow, the rim under the line, the line, the standing marks over it, fog, the head, then a lantern's flare and the ghost", () => {
    const build = codeOf(bodyOf(layer, /\n  constructor\(scene: Phaser\.Scene, atlases: AtlasCache, config: LayerConfig\) \{/));
    const order = [
      'paintIsland(baseCtx',
      'this.root.add([this.strandBeds, this.strandFaces, this.strandMarks]);',
      'FRAME.warm)',
      'this.root.add(this.hintBox);',
      'this.lightKey, `light${li}`',
      'this.glowKey)',
      'FRAME.segEdge)',
      'FRAME.segRim)',
      'FRAME.seg)',
      'FRAME.segCore)',
      "FRAME.mirrorBack : FRAME.mirror)",
      'FRAME.keeper)',
      'FRAME.lantern)',
      'this.buildFog(cell)',
      'FRAME.head)',
      'FRAME.chevron)',
      'this.root.add(this.topBox);',
      'FRAME.preview)',
      'FRAME.trail)',
      'FRAME.ghost)',
    ];
    const at = order.map((text) => build.indexOf(text));
    order.forEach((text, i) => expect(at[i], text).toBeGreaterThan(-1));
    for (let i = 1; i < at.length; i++) expect(at[i], `${order[i - 1]} before ${order[i]}`).toBeGreaterThan(at[i - 1]!);
  });

  it('adds light only where there is light: a pool for each lantern, the line glow and two flares that show only as a lantern lights', () => {
    const code = codeOf(layer);
    const build = codeOf(bodyOf(layer, /\n  constructor\(scene: Phaser\.Scene, atlases: AtlasCache, config: LayerConfig\) \{/));
    expect(code.match(/Phaser\.BlendModes\.ADD/g)).toHaveLength(6);
    expect(build.match(/Phaser\.BlendModes\.ADD/g)).toHaveLength(3);
    expect(build).toMatch(/lanterns\.forEach\(\(cell, li\) => \{\s*lightTexture\.add\([^;]*;\s*const glow = [^;]*;\s*this\.root\.add\(glow\.setVisible\(false\)\.setBlendMode\(Phaser\.BlendModes\.ADD\)\);/);
    // The flares are made hidden, as sprite() makes every sprite, and hide again once spread (H8).
    expect(build).toMatch(/for \(let i = 0; i < 2; i\+\+\) this\.flares\.push\(this\.sprite\(this\.topBox, FRAME\.preview\)\.setBlendMode\(Phaser\.BlendModes\.ADD\)\);/);
    expect(codeOf(bodyOf(layer, /\n  private sprite\(parent: Container, frame: string\): Image \{/))).toMatch(/\.setVisible\(false\);/);
    // The win's comet, made hidden the first time a board is won (H14).
    expect(codeOf(bodyOf(layer, /\n  private cometSprites\(\): Image\[\] \{/))).toMatch(/\.setBlendMode\(Phaser\.BlendModes\.ADD\)\.setVisible\(false\);/);
    // The other two: the embers, and the ghost's preview glows, made only as the ghost passes a lantern.
    expect(code).toMatch(/blendMode: Phaser\.BlendModes\.ADD,/);
    expect(code.match(/this\.addPreview\(/g)).toHaveLength(1);
    expect(codeOf(bodyOf(layer, /\n  private showPreviews\(route: number\[\], stepped: boolean\): void \{/))).toMatch(/this\.addPreview\(cell\)/);
  });

  it('paints the island once, when the layer is made', () => {
    const code = codeOf(layer);
    expect(code.match(/paintIsland\(/g)).toHaveLength(1);
    const build = codeOf(bodyOf(layer, /\n  constructor\(scene: Phaser\.Scene, atlases: AtlasCache, config: LayerConfig\) \{/));
    expect(build).toMatch(/paintIsland\(baseCtx, board, this\.paintLook\(\), this\.rare\);/);
  });
});
