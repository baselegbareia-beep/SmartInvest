import { afterEach, describe, expect, it, vi } from 'vitest';
import { Board } from '../../../src/core/rules';
import { metricsFor } from '../../../src/game/board/layout';
import { paintIsland } from '../../../src/game/board/paint';
import type { PaintLook } from '../../../src/game/board/paint';
import { paletteFor } from '../../../src/game/palette';
import { makeLevel } from './helpers';

/**
 * Review finding quality-1 (results/review-quality.md), the larger half: the picture of an island
 * drew one blurred shoal and one tile face (a gradient, a clip, a stroke) for every tile. The
 * browser gives each such shape a pass of its own, and at a quarter of the processor's speed a
 * board of 35 tiles took about 39 ms to paint. Each shape is now painted once, into a small
 * picture of its own, and that picture is set down for every tile: about 7 ms, and the same
 * picture on the screen (the browser proof compares the two builds pixel by pixel).
 *
 * A canvas cannot be had in plain Node, so the context here writes down what it is asked to do.
 */

interface Call {
  name: string;
  args: unknown[];
  /** The shadow and the origin in force when the call was made. */
  blur: number;
  dx: number;
  dy: number;
}

interface FakeCanvas {
  width: number;
  height: number;
  calls: Call[];
  getContext(kind: string): unknown;
}

/** A 2D context that records every call, and keeps as much state as the tests ask about. */
function recordingCanvas(withContext = true): FakeCanvas {
  const calls: Call[] = [];
  let state = { shadowBlur: 0, dx: 0, dy: 0 };
  const saved: (typeof state)[] = [];
  const gradient = { addColorStop: () => undefined };
  const canvas: FakeCanvas = { width: 0, height: 0, calls, getContext: () => (withContext ? context : null) };
  const context: unknown = new Proxy(
    {},
    {
      get(_target, key) {
        const name = String(key);
        if (name === 'shadowBlur') return state.shadowBlur;
        if (name === 'canvas') return canvas;
        return (...args: unknown[]) => {
          calls.push({ name, args, blur: state.shadowBlur, dx: state.dx, dy: state.dy });
          if (name === 'save') saved.push({ ...state });
          if (name === 'restore') state = saved.pop() ?? state;
          if (name === 'translate') state = { ...state, dx: state.dx + Number(args[0]), dy: state.dy + Number(args[1]) };
          return name.startsWith('create') ? gradient : undefined;
        };
      },
      set(_target, key, value) {
        if (key === 'shadowBlur') state = { ...state, shadowBlur: Number(value) };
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

/**
 * 5 x 3: thirteen stone tiles, a bridge at 7 that is crossed east to west, water at 14, a lantern at 13.
 *
 *     K . . . .         0  1  2  3  4
 *     . . = . .         5  6  7  8  9
 *     . . . o ~        10 11 12 13  ~
 */
function island(): Board {
  const land = new Array<number>(15).fill(1);
  land[14] = 0;
  return new Board(makeLevel({ w: 5, h: 3, land, start: 0, solution: [0, 1, 2, 3, 4, 9, 8, 7, 6, 5, 10, 11, 12, 13], lanterns: [13], bridges: [{ cell: 7, axis: 'h' }] }));
}
const LAND = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const STONE = LAND.filter((cell) => cell !== 7);
const corner = (cell: number): [number, number] => [(cell % 5) * TILE, Math.floor(cell / 5) * TILE];

const named = (canvas: FakeCanvas, name: string): Call[] => canvas.calls.filter((call) => call.name === name);

describe('paintIsland: every costly shape is painted once and set down for each tile', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws no blurred shape on the island itself: the shoal of every tile is a copy', () => {
    const own = ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);

    expect(picture.calls.filter((call) => call.blur > 0)).toEqual([]);
    expect(named(picture, 'clip')).toEqual([]);
    expect(own).toHaveLength(2);
    const [shoal] = own;
    // One blurred shape in all, on the small picture.
    const blurred = [...own, picture].flatMap((canvas) => canvas.calls.filter((call) => call.blur > 0 && (call.name === 'fill' || call.name === 'stroke')));
    expect(blurred).toHaveLength(1);
    expect(blurred[0]?.blur).toBeCloseTo(TILE * 0.16, 6);
    expect(named(shoal!, 'fill')).toHaveLength(1);
  });

  it('sets the shoal down once for every land tile, with room for the whole of its soft edge', () => {
    const own = ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);
    const [shoal] = own;

    const reach = (shoal!.width - TILE) / 2;
    expect(shoal!.height).toBe(shoal!.width);
    expect(Number.isInteger(reach)).toBe(true);
    // The grown tile and three deviations of the blur (a canvas shadow blurs by half its shadowBlur).
    expect(reach).toBeGreaterThanOrEqual(TILE * 0.07 + 1.5 * TILE * 0.16);
    expect(reach).toBeLessThan(TILE * 0.5);
    // Painted around its own (0, 0), which lies `reach` inside the small picture.
    expect(named(shoal!, 'fill')[0]).toMatchObject({ dx: reach, dy: reach });

    const copies = named(picture, 'drawImage').filter((call) => call.args[0] === shoal);
    expect(copies.map((call) => [call.args[1], call.args[2]])).toEqual(LAND.map((cell) => [corner(cell)[0] - reach, corner(cell)[1] - reach]));
  });

  it('paints one tile face and sets it down for every stone tile; a bridge is not stone', () => {
    const own = ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);
    const face = own[1]!;

    expect([face.width, face.height]).toEqual([TILE, TILE]);
    // The face: a gradient fill, and the lit top edge as one stroke clipped to the face.
    expect(named(face, 'createLinearGradient')).toHaveLength(1);
    expect(named(face, 'clip')).toHaveLength(1);
    expect(named(face, 'stroke')).toHaveLength(1);
    expect(named(face, 'fill')).toHaveLength(1);
    expect(named(picture, 'createLinearGradient')).toEqual([]);

    const copies = named(picture, 'drawImage').filter((call) => call.args[0] === face);
    expect(copies.map((call) => [call.args[1], call.args[2]])).toEqual(STONE.map(corner));
    expect(named(picture, 'drawImage')).toHaveLength(LAND.length + STONE.length);
  });

  it('every copy lands on whole pixels and at the size it was painted: nothing is resampled', () => {
    ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);
    for (const call of named(picture, 'drawImage')) {
      expect(call.args).toHaveLength(3);
      expect(Number.isInteger(call.args[1]) && Number.isInteger(call.args[2])).toBe(true);
      expect([call.dx, call.dy]).toEqual([0, 0]);
    }
  });

  it('keeps the order of the picture: shoal under faces, then the bridge, then the lantern', () => {
    const own = ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);
    const [shoal, face] = own;
    const at = (test: (call: Call) => boolean): number[] => picture.calls.map((call, i) => (test(call) ? i : -1)).filter((i) => i >= 0);
    const shoals = at((call) => call.name === 'drawImage' && call.args[0] === shoal);
    const faces = at((call) => call.name === 'drawImage' && call.args[0] === face);
    const planks = at((call) => call.name === 'fillRect');
    const lanternOutline = at((call) => call.name === 'stroke').pop() ?? -1;
    expect(Math.max(...shoals)).toBeLessThan(Math.min(...faces));
    expect(Math.max(...faces)).toBeLessThan(Math.min(...planks));
    expect(Math.max(...planks)).toBeLessThan(lanternOutline);
    // The bridge is drawn in place, at the middle of its own tile.
    expect(picture.calls[Math.min(...planks)]).toMatchObject({ dx: corner(7)[0] + TILE / 2, dy: corner(7)[1] + TILE / 2 });
  });

  it('high contrast paints the outline of the face into the same small picture', () => {
    const own = ownCanvases();
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(true), null);
    expect(named(own[1]!, 'stroke')).toHaveLength(2);
    expect(named(picture, 'drawImage')).toHaveLength(LAND.length + STONE.length);
  });

  it('draws every shape in place when no second canvas can be had, and leaves no shadow behind', () => {
    const own = ownCanvases(false);
    const picture = recordingCanvas();
    paintIsland(picture.getContext('2d') as CanvasRenderingContext2D, island(), look(), null);

    expect(own).toHaveLength(2);
    expect(named(picture, 'drawImage')).toEqual([]);
    const blurred = picture.calls.filter((call) => call.blur > 0 && call.name === 'fill');
    expect(blurred.map((call) => [call.dx, call.dy])).toEqual(LAND.map(corner));
    expect(named(picture, 'clip').map((call) => [call.dx, call.dy])).toEqual(STONE.map(corner));
    // After the last shoal nothing is drawn with a shadow, and the origin is back where it was.
    const last = picture.calls.lastIndexOf(blurred[blurred.length - 1]!);
    expect(picture.calls.slice(last + 1).filter((call) => call.blur > 0 && (call.name === 'fill' || call.name === 'stroke' || call.name === 'fillRect'))).toEqual([]);
    expect(picture.calls[picture.calls.length - 1]).toMatchObject({ dx: 0, dy: 0 });
    expect(named(picture, 'save')).toHaveLength(named(picture, 'restore').length);
  });
});
