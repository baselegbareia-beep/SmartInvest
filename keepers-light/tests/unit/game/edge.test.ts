import { describe, expect, it } from 'vitest';
import { EDGE_FADE_STOPS, edgeBands, edgeFade, fadeSpan } from '../../../src/game/board/edge';
import type { BoardLayout, GridShape } from '../../../src/game/board/layout';
import { computeLayout } from '../../../src/game/board/layout';

function grid(w: number, h: number, land?: number[]): GridShape {
  return { w, h, land: land ?? new Array<number>(w * h).fill(1) };
}

describe('edgeBands', () => {
  it('reaches from each edge to the centres of the outermost tiles when the board sits close', () => {
    // 4 x 4 tiles of 100 in a stage of 440 x 700: 20 free at each side, 30 under it, 270 above.
    const layout: BoardLayout = { dpr: 1, w: 4, h: 4, tile: 100, x: 20, y: 270 };
    expect(edgeBands(layout, 440, 700, grid(4, 4))).toEqual({ left: 70, top: 100, right: 70, bottom: 80 });
  });

  it('is never wider than one tile, however much room there is', () => {
    const layout: BoardLayout = { dpr: 1, w: 3, h: 3, tile: 60, x: 400, y: 300 };
    expect(edgeBands(layout, 1000, 800, grid(3, 3))).toEqual({ left: 60, top: 60, right: 60, bottom: 60 });
  });

  it('measures from the land, not from empty rows and columns of the grid', () => {
    // Land only in the middle column and the middle row of a 3 x 3 grid's centre cell.
    const land = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    const layout: BoardLayout = { dpr: 1, w: 3, h: 3, tile: 100, x: -90, y: -80 };
    // The one land tile spans x 10..110 and y 20..120 in a stage of 130 x 150.
    expect(edgeBands(layout, 130, 150, grid(3, 3, land))).toEqual({ left: 60, top: 70, right: 70, bottom: 80 });
  });

  it('keeps half a tile when the board touches or overhangs an edge', () => {
    const layout: BoardLayout = { dpr: 1, w: 2, h: 2, tile: 100, x: -10, y: 0 };
    const bands = edgeBands(layout, 180, 200, grid(2, 2));
    expect(bands).toEqual({ left: 50, top: 50, right: 50, bottom: 50 });
  });

  it('falls back to the whole grid for a level with no land', () => {
    const layout: BoardLayout = { dpr: 1, w: 2, h: 2, tile: 100, x: 10, y: 10 };
    expect(edgeBands(layout, 220, 220, grid(2, 2, [0, 0, 0, 0]))).toEqual({ left: 60, top: 60, right: 60, bottom: 60 });
  });

  it('gives usable bands for the real layouts of a phone, a small phone and a phone on its side', () => {
    const stages: [number, number, number][] = [
      [390, 569, 2],
      [320, 280, 2],
      [520, 154, 2],
      [520, 525, 1],
    ];
    for (const [cssW, cssH, dpr] of stages) {
      for (const [w, h] of [
        [4, 4],
        [6, 7],
        [7, 5],
      ] as const) {
        const shape = grid(w, h);
        const layout = computeLayout(cssW * dpr, cssH * dpr, dpr, shape);
        expect(layout).not.toBeNull();
        if (!layout) continue;
        const bands = edgeBands(layout, cssW * dpr, cssH * dpr, shape);
        for (const band of [bands.left, bands.top, bands.right, bands.bottom]) {
          expect(band).toBeGreaterThanOrEqual(layout.tile / 2);
          expect(band).toBeLessThanOrEqual(layout.tile);
        }
      }
    }
  });
});

describe('edgeFade', () => {
  it('is nothing at the edge and outside the stage', () => {
    expect(edgeFade(0, 80)).toBe(0);
    expect(edgeFade(-12, 80)).toBe(0);
    expect(edgeFade(Number.NaN, 80)).toBe(0);
  });

  it('is whole from the inner side of the band on', () => {
    expect(edgeFade(80, 80)).toBe(1);
    expect(edgeFade(500, 80)).toBe(1);
  });

  it('is half way in the middle of the band and only ever grows inward', () => {
    expect(edgeFade(40, 80)).toBeCloseTo(0.5, 9);
    let last = 0;
    for (let distance = 0; distance <= 80; distance++) {
      const keep = edgeFade(distance, 80);
      expect(keep).toBeGreaterThanOrEqual(last);
      last = keep;
    }
  });

  it('eases in and out, so the fade has no visible start or end', () => {
    expect(edgeFade(4, 80)).toBeLessThan(0.01);
    expect(edgeFade(76, 80)).toBeGreaterThan(0.99);
  });

  it('with no band, light is whole right up to the edge', () => {
    expect(edgeFade(1, 0)).toBe(1);
    expect(edgeFade(0, 0)).toBe(0);
  });
});

describe('EDGE_FADE_STOPS', () => {
  it('samples the same curve from nothing to whole, in order', () => {
    expect(EDGE_FADE_STOPS[0]).toEqual([0, 0]);
    expect(EDGE_FADE_STOPS[EDGE_FADE_STOPS.length - 1]).toEqual([1, 1]);
    let lastAt = -1;
    for (const [at, keep] of EDGE_FADE_STOPS) {
      expect(at).toBeGreaterThan(lastAt);
      expect(keep).toBeCloseTo(edgeFade(at * 64, 64), 12);
      lastAt = at;
    }
  });

  it('is fine enough that straight lines between the stops stay close to the curve', () => {
    // 0.012 of full strength is three steps of an 8-bit channel at most: nothing an eye can find.
    for (let i = 1; i < EDGE_FADE_STOPS.length; i++) {
      const [a, ka] = EDGE_FADE_STOPS[i - 1]!;
      const [b, kb] = EDGE_FADE_STOPS[i]!;
      const middle = (a + b) / 2;
      expect(Math.abs((ka + kb) / 2 - edgeFade(middle, 1))).toBeLessThan(0.012);
    }
  });
});

describe('fadeSpan', () => {
  it('puts "gone" exactly on the stage edge at the scale given', () => {
    // A glow centred 150 px inside the edge, shown at 3 device pixels per picture pixel.
    const span = fadeSpan(150, 90, 3, 256);
    expect(span).toEqual({ gone: 50, whole: 20 });
    if (!span) return;
    expect(span.gone * 3).toBe(150);
    expect(150 - span.whole * 3).toBe(90);
  });

  it('ends the light sooner, never later, at a smaller scale', () => {
    const span = fadeSpan(150, 90, 3, 256);
    expect(span).not.toBeNull();
    if (!span) return;
    // Shown at 2.8 instead of 3, the picture pixel where light is gone lies inside the stage.
    expect(span.gone * 2.8).toBeLessThan(150);
  });

  it('lets the band reach past the centre of a glow that sits right at the edge', () => {
    expect(fadeSpan(30, 90, 3, 256)).toEqual({ gone: 10, whole: -20 });
  });

  it('is null when the picture never comes near the band', () => {
    // Half the picture is 128 px = 384 device pixels; the band starts 500 - 90 = 410 away.
    expect(fadeSpan(500, 90, 3, 256)).toBeNull();
    // One pixel into the band: a span again.
    expect(fadeSpan(473, 90, 3, 256)).toEqual({ gone: 473 / 3, whole: 383 / 3 });
  });

  it('handles a centre outside the stage: everything on that side is gone', () => {
    const span = fadeSpan(-20, 90, 2, 256);
    expect(span).toEqual({ gone: -10, whole: -55 });
  });
});
