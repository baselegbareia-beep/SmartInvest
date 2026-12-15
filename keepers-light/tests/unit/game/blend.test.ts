import { describe, expect, it } from 'vitest';
import type Phaser from 'phaser';
import { addLightAsIs } from '../../../src/game/shared/blend';

/** The WebGL constants the engine's blend table holds, as a browser's context gives them. */
const GL = { ZERO: 0, ONE: 1, ONE_MINUS_SRC_ALPHA: 0x0303, DST_ALPHA: 0x0304 } as const;
const ADD = 1;

type Renderer = Phaser.Renderer.Canvas.CanvasRenderer | Phaser.Renderer.WebGL.WebGLRenderer;

/** The engine's WebGL table as it stands after boot: 28 modes, NORMAL everywhere but ADD (and a few the board never uses). */
function webglTable(): { gl: typeof GL; blendModes: { func: number[] }[] } {
  const blendModes = Array.from({ length: 28 }, (): { func: number[] } => ({ func: [GL.ONE, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ONE_MINUS_SRC_ALPHA] }));
  blendModes[ADD] = { func: [GL.ONE, GL.DST_ALPHA, GL.ONE, GL.DST_ALPHA] };
  return { gl: GL, blendModes };
}

/** A premultiplied pixel, channels 0 to 1. */
type Pixel = [number, number, number, number];

/** One draw of premultiplied `src` over `dst` with a blend func [srcRGB, dstRGB, srcA, dstA] and FUNC_ADD, as WebGL does it. */
function blend(src: Pixel, dst: Pixel, func: number[]): Pixel {
  const factor = (name: number | undefined): number => {
    if (name === GL.ONE) return 1;
    if (name === GL.DST_ALPHA) return dst[3];
    if (name === GL.ONE_MINUS_SRC_ALPHA) return 1 - src[3];
    return 0;
  };
  const [sRgb, dRgb, sA, dA] = func.map(factor) as [number, number, number, number];
  const rgb = (i: number): number => Math.min(1, src[i]! * sRgb + dst[i]! * dRgb);
  return [rgb(0), rgb(1), rgb(2), Math.min(1, src[3] * sA + dst[3] * dA)];
}

/** The soft shallows at the shoal's edge on the first board, read from the 2D renderer: rgb (16, 47, 80) at alpha 115. */
const SHALLOWS: Pixel = [(16 / 255) * (115 / 255), (47 / 255) * (115 / 255), (80 / 255) * (115 / 255), 115 / 255];
/** An empty texel of the line's glow: the glow is one additive picture over the whole island. */
const EMPTY: Pixel = [0, 0, 0, 0];

describe('additive light over the see-through canvas', () => {
  it("squared the cover under the engine's own ADD: the shallows came out 0.20 for 0.45", () => {
    const before = blend(EMPTY, SHALLOWS, webglTable().blendModes[ADD]!.func);
    expect(before[3]).toBeCloseTo(SHALLOWS[3] ** 2, 6);
    expect(Math.round(before[3] * 255)).toBe(52);
  });

  it('makes ADD plain addition on a WebGL renderer, so an empty texel leaves the pixel as it was', () => {
    const table = webglTable();
    addLightAsIs(table as unknown as Renderer, ADD);
    expect(table.blendModes[ADD]!.func).toEqual([GL.ONE, GL.ONE, GL.ONE, GL.ONE]);
    expect(blend(EMPTY, SHALLOWS, table.blendModes[ADD]!.func)).toEqual(SHALLOWS);
  });

  it("still adds light, keeping what was there, as the 2D renderer's 'lighter' does", () => {
    const table = webglTable();
    addLightAsIs(table as unknown as Renderer, ADD);
    const light: Pixel = [0.2, 0.15, 0.05, 0.25];
    const out = blend(light, SHALLOWS, table.blendModes[ADD]!.func);
    out.forEach((channel, i) => expect(channel).toBeCloseTo(Math.min(1, light[i]! + SHALLOWS[i]!), 9));
  });

  it('is the same as before over an opaque pixel and over an empty one', () => {
    const table = webglTable();
    const engine = [...table.blendModes[ADD]!.func];
    addLightAsIs(table as unknown as Renderer, ADD);
    const light: Pixel = [0.2, 0.15, 0.05, 0.25];
    for (const dst of [[0.2, 0.3, 0.44, 1], EMPTY] as Pixel[]) {
      expect(blend(light, dst, table.blendModes[ADD]!.func)).toEqual(blend(light, dst, engine));
    }
  });

  it('puts in a new array and changes no other mode', () => {
    const table = webglTable();
    const old = table.blendModes[ADD]!.func;
    const others = table.blendModes.filter((_, i) => i !== ADD).map((mode) => mode.func);
    addLightAsIs(table as unknown as Renderer, ADD);
    expect(table.blendModes[ADD]!.func).not.toBe(old);
    expect(old).toEqual([GL.ONE, GL.DST_ALPHA, GL.ONE, GL.DST_ALPHA]);
    expect(table.blendModes.filter((_, i) => i !== ADD).map((mode) => mode.func)).toEqual(others);
  });

  it("leaves the 2D renderer alone: its table is of composite operations and 'lighter' already adds", () => {
    const canvas = { blendModes: ['source-over', 'lighter', 'multiply'] };
    addLightAsIs(canvas as unknown as Renderer, ADD);
    expect(canvas.blendModes).toEqual(['source-over', 'lighter', 'multiply']);
  });

  it('does nothing for a mode the table does not have', () => {
    const table = webglTable();
    const before = table.blendModes.map((mode) => [...mode.func]);
    addLightAsIs(table as unknown as Renderer, 40);
    expect(table.blendModes.map((mode) => mode.func)).toEqual(before);
  });
});
