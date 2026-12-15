import { describe, expect, it } from 'vitest';
import { skyFrame } from '../../../src/game/board/backdrop';
import {
  BOTTOM_MARGIN,
  CLIFF_ROOM,
  COMFORT_BESIDE_CSS,
  EDGE_SLACK,
  HYSTERESIS,
  LAMP_CLEAR_CSS,
  MAX_TILE_CSS,
  cellAt,
  cellCentreX,
  cellCentreY,
  computeLayout,
  fitTile,
  landBounds,
  metricsFor,
  pickCell,
  sameScale,
  swipeCells,
  tileFor,
} from '../../../src/game/board/layout';
import type { GridShape } from '../../../src/game/board/layout';
import { gridLayout } from './helpers';

function full(w: number, h: number): GridShape {
  return { w, h, land: new Array<number>(w * h).fill(1) };
}

/** The land boxes of Appendix A, as [width, height] in tiles. */
const BOXES: [number, number][] = [
  [3, 3],
  [4, 4],
  [4, 5],
  [5, 5],
  [5, 6],
  [6, 6],
  [6, 7],
  [7, 7],
];

/**
 * Appendix A of the design (DESIGN-HOOK-FINAL, H2): the six stages, CSS px, and for each box the
 * tile and the top of the board in the stage. The numbers are the design calculator's
 * (hook/design/final-work/fit-final2.cjs).
 */
const APPENDIX_A: { stage: string; width: number; height: number; tiles: number[]; tops: number[] }[] = [
  { stage: 'phone 390x569', width: 390, height: 569, tiles: [96, 90, 76, 72, 64, 60, 56, 50], tops: [218, 148, 134, 156, 135, 161, 131, 175] },
  { stage: 'panel 760x545', width: 760, height: 545, tiles: [96, 88, 76, 76, 76, 76, 70, 68], tops: [195, 134, 111, 111, 35, 35, 4, 19] },
  { stage: 'portal column 1280x445', width: 1280, height: 445, tiles: [94, 76, 76, 76, 66, 66, 56, 56], tops: [106, 91, 15, 15, 3, 3, 12, 12] },
  { stage: 'portal rail 912x720', width: 912, height: 720, tiles: [96, 96, 96, 96, 80, 80, 76, 68], tops: [363, 267, 171, 171, 178, 178, 127, 187] },
  { stage: 'portal rail 592x540', width: 592, height: 540, tiles: [96, 88, 72, 72, 60, 60, 56, 56], tops: [190, 129, 128, 128, 133, 133, 103, 103] },
  { stage: 'phone sideways 489x390', width: 489, height: 390, tiles: [96, 84, 68, 68, 58, 58, 50, 50], tops: [46, 3, 6, 6, 2, 2, 3, 3] },
];

describe('computeLayout: the board under the night (H2)', () => {
  describe.each(APPENDIX_A)('$stage', ({ width, height, tiles, tops }) => {
    it('gives the tiles of Appendix A, in CSS px', () => {
      const frame = skyFrame({ width, height });
      expect(BOXES.map(([w, h]) => tileFor(frame, w, h))).toEqual(tiles);
    });

    it('lays the boards out with those tiles and tops at one and two device pixels per CSS pixel', () => {
      for (const dpr of [1, 2]) {
        const got = BOXES.map(([w, h]) => computeLayout(width * dpr, height * dpr, dpr, full(w, h))!);
        expect(got.map((layout) => layout.tile / dpr)).toEqual(tiles);
        // The top is rounded to a whole device pixel: within half a CSS pixel of the calculator's.
        got.forEach((layout, i) => expect(Math.abs(layout.y / dpr - tops[i])).toBeLessThanOrEqual(0.5));
      }
    });
  });

  it('makes the first board of the night 288 px wide on a phone (three quarters of it), its top at stage y 218', () => {
    const layout = computeLayout(780, 1138, 2, full(3, 3))!;
    expect((3 * layout.tile) / 2).toBe(288);
    expect(layout.y / 2).toBe(218);
    expect((layout.x + 1.5 * layout.tile) / 2).toBe(195);
  });

  it('caps the tile at MAX_TILE_CSS', () => {
    expect(MAX_TILE_CSS).toBe(96);
    for (const dpr of [1, 1.5, 2]) {
      const layout = computeLayout(900 * dpr, 1200 * dpr, dpr, full(3, 3))!;
      expect(layout.tile).toBe(2 * Math.floor((MAX_TILE_CSS * dpr) / 2));
    }
  });

  it('gives smaller or equal tiles to a bigger box, on every stage', () => {
    for (let width = 300; width <= 1400; width += 55) {
      for (let height = 260; height <= 900; height += 40) {
        const frame = skyFrame({ width, height });
        for (let w = 3; w <= 8; w++) {
          for (let h = 3; h <= 8; h++) {
            const tile = tileFor(frame, w, h);
            if (w < 8) expect(tileFor(frame, w + 1, h)).toBeLessThanOrEqual(tile);
            if (h < 8) expect(tileFor(frame, w, h + 1)).toBeLessThanOrEqual(tile);
          }
        }
      }
    }
  });

  it("never covers the lamp where the tower stands over the column ('over')", () => {
    let checked = 0;
    for (let width = 300; width <= 660; width += 30) {
      for (let height = 420; height <= 1000; height += 29) {
        const frame = skyFrame({ width, height });
        if (frame.mode !== 'over') continue;
        for (const dpr of [1, 2]) {
          for (let w = 3; w <= 8; w++) {
            for (let h = 3; h <= 8; h++) {
              const layout = computeLayout(width * dpr, height * dpr, dpr, full(w, h));
              if (!layout) continue;
              // Under the lamp with LAMP_CLEAR_CSS to spare, up to the rounding of one device pixel.
              expect(layout.y / dpr).toBeGreaterThanOrEqual(frame.lamp.y + LAMP_CLEAR_CSS - 1 / dpr);
              checked++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("never gives a tile under min(76, the fit with no sky) where the tower stands beside the column ('beside')", () => {
    let checked = 0;
    for (let width = 680; width <= 1600; width += 60) {
      for (let height = 420; height <= 1000; height += 45) {
        const frame = skyFrame({ width, height });
        if (frame.mode !== 'beside') continue;
        for (let w = 3; w <= 8; w++) {
          for (let h = 3; h <= 8; h++) {
            expect(tileFor(frame, w, h)).toBeGreaterThanOrEqual(Math.min(COMFORT_BESIDE_CSS, fitTile(frame, w, h, 0)));
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('puts the south edge of the land CLIFF_ROOM of a tile above the bottom margin, and centres the land', () => {
    for (const { width, height } of APPENDIX_A) {
      for (const [w, h] of BOXES) {
        const stageW = width * 2;
        const stageH = height * 2;
        const layout = computeLayout(stageW, stageH, 2, full(w, h))!;
        expect(layout.y + h * layout.tile).toBe(Math.round(stageH - BOTTOM_MARGIN * stageH - CLIFF_ROOM * layout.tile));
        expect(layout.x).toBe(Math.round((stageW - w * layout.tile) / 2));
      }
    }
  });

  it('always gives an even, whole tile and whole pixel positions', () => {
    for (let width = 200; width <= 900; width += 37) {
      for (const dpr of [1, 1.5, 2]) {
        const layout = computeLayout(width, width * 1.1, dpr, full(6, 6));
        if (!layout) continue;
        expect(layout.tile % 2).toBe(0);
        expect(Number.isInteger(layout.x)).toBe(true);
        expect(Number.isInteger(layout.y)).toBe(true);
        expect(Number.isInteger(cellCentreX(layout, 7))).toBe(true);
        expect(Number.isInteger(cellCentreY(layout, 7))).toBe(true);
      }
    }
  });

  it('fits the land, not the empty rows and columns around it', () => {
    // A 5 x 5 box whose land is the 3 x 2 block at columns 1-3, rows 2-3.
    const land = new Array<number>(25).fill(0);
    for (const cell of [11, 12, 13, 16, 17, 18]) land[cell] = 1;
    const grid = { w: 5, h: 5, land };
    expect(landBounds(grid)).toEqual({ minX: 1, minY: 2, maxX: 3, maxY: 3 });

    const layout = computeLayout(390, 569, 1, grid)!;
    expect(layout.tile).toBe(tileFor(skyFrame({ width: 390, height: 569 }), 3, 2));
    const landLeft = layout.x + 1 * layout.tile;
    const landRight = layout.x + 4 * layout.tile;
    expect(landLeft).toBe(390 - landRight);
    const landBottom = layout.y + 4 * layout.tile;
    expect(landBottom).toBe(Math.round(569 - BOTTOM_MARGIN * 569 - CLIFF_ROOM * layout.tile));
  });

  it('gives nothing for a stage with no room, or a level with no land', () => {
    expect(computeLayout(0, 0, 2, full(4, 4))).toBeNull();
    expect(computeLayout(390, 0, 2, full(4, 4))).toBeNull();
    expect(computeLayout(12, 12, 1, full(8, 8))).toBeNull();
    expect(computeLayout(390, 430, 1, { w: 2, h: 2, land: [0, 0, 0, 0] })).toBeNull();
  });

  it('recognises a layout that is another one moved', () => {
    // The same tile on a slightly taller stage: only the place differs.
    const a = computeLayout(390, 569, 1, full(6, 6))!;
    const b = computeLayout(390, 575, 1, full(6, 6))!;
    const c = computeLayout(300, 569, 1, full(6, 6))!;
    expect(sameScale(a, b)).toBe(true);
    expect(b.y).not.toBe(a.y);
    expect(sameScale(a, c)).toBe(false);
  });
});

describe('cellAt', () => {
  const layout = gridLayout(4, 3);

  it('maps a point to the cell under it', () => {
    expect(cellAt(layout, 50, 50)).toBe(0);
    expect(cellAt(layout, 399, 299)).toBe(11);
    expect(cellAt(layout, 100, 0)).toBe(1);
    expect(cellAt(layout, 99.9, 199.9)).toBe(4);
  });

  it('forgives a thumb that overshoots the edge of the board by less than the slack', () => {
    const slack = EDGE_SLACK * layout.tile;
    expect(cellAt(layout, -slack + 1, 50)).toBe(0);
    expect(cellAt(layout, 400 + slack - 1, 250)).toBe(11);
    expect(cellAt(layout, 150, 300 + slack - 1)).toBe(9);
    expect(cellAt(layout, -slack - 1, 50)).toBe(-1);
    expect(cellAt(layout, 150, 300 + slack + 1)).toBe(-1);
    expect(cellAt(layout, 5000, 5000)).toBe(-1);
  });
});

describe('pickCell (pointer to tile, with hysteresis)', () => {
  const layout = gridLayout(4, 4);
  const band = HYSTERESIS * layout.tile;

  it('is the plain cell under the pointer when there is no sticky tile', () => {
    expect(pickCell(layout, 150, 50, -1)).toBe(1);
  });

  it('stays on the sticky tile until its border is crossed by a tenth of a tile', () => {
    // Sticky on cell 0 (x 0..100). The border with cell 1 is at x = 100.
    expect(pickCell(layout, 100 + band - 1, 50, 0)).toBe(0);
    expect(pickCell(layout, 100 + band, 50, 0)).toBe(1);
  });

  it('does not flicker for a finger resting on a border', () => {
    let on = 0;
    let changes = 0;
    // A finger wobbling 6 px either side of the border between cells 0 and 1.
    for (let i = 0; i < 200; i++) {
      const x = 100 + (i % 2 === 0 ? 6 : -6);
      const next = pickCell(layout, x, 50, on);
      if (next !== on) changes++;
      on = next;
    }
    expect(changes).toBe(0);
  });

  it('needs the same extra travel to come back', () => {
    // Now on cell 1; the finger drifts back over the border.
    expect(pickCell(layout, 100 - band + 1, 50, 1)).toBe(1);
    expect(pickCell(layout, 100 - band - 1, 50, 1)).toBe(0);
  });

  it('applies the band on every side, corners included', () => {
    // On cell 5 (x 100..200, y 100..200): just outside the corner, inside the band.
    expect(pickCell(layout, 205, 205, 5)).toBe(5);
    expect(pickCell(layout, 215, 215, 5)).toBe(10);
    expect(pickCell(layout, 95, 150, 5)).toBe(5);
    expect(pickCell(layout, 150, 85, 5)).toBe(1);
  });

  it('lets go of a sticky tile when the pointer leaves the board', () => {
    expect(pickCell(layout, -200, 50, 0)).toBe(-1);
  });

  it('ignores a sticky cell that is not on the grid', () => {
    expect(pickCell(layout, 150, 50, 99)).toBe(1);
  });
});

describe('swipeCells (swipe interpolation)', () => {
  it('lists the cells of a row in the order a swipe crosses them', () => {
    expect(swipeCells(5, 5, 9)).toEqual([6, 7, 8, 9]);
    expect(swipeCells(5, 9, 6)).toEqual([8, 7, 6]);
  });

  it('lists the cells of a column in order', () => {
    expect(swipeCells(5, 2, 22)).toEqual([7, 12, 17, 22]);
    expect(swipeCells(5, 22, 12)).toEqual([17, 12]);
  });

  it('gives the single cell for a neighbour', () => {
    expect(swipeCells(5, 12, 13)).toEqual([13]);
    expect(swipeCells(5, 12, 7)).toEqual([7]);
  });

  it('never guesses a diagonal', () => {
    expect(swipeCells(5, 0, 6)).toEqual([]);
    expect(swipeCells(5, 12, 4)).toEqual([]);
    // Cells 4 and 5 are numbered next to each other but lie in different rows.
    expect(swipeCells(5, 4, 5)).toEqual([]);
  });

  it('gives nothing for the same cell or a cell off the board', () => {
    expect(swipeCells(5, 7, 7)).toEqual([]);
    expect(swipeCells(5, 7, -1)).toEqual([]);
    expect(swipeCells(5, -1, 7)).toEqual([]);
  });
});

describe('metricsFor', () => {
  it('keeps every size whole and the line about a third of a tile, on an even width', () => {
    for (let tile = 24; tile <= 152; tile += 2) {
      const m = metricsFor(tile, 2, false);
      expect(m.face + m.gap).toBe(tile);
      expect(m.line % 2).toBe(0);
      expect(m.core % 2).toBe(0);
      expect(m.gap % 2).toBe(0);
      expect(Math.abs(m.line - tile / 3)).toBeLessThanOrEqual(2);
      expect(m.core).toBeLessThan(m.line);
      expect(Number.isInteger(m.radius)).toBe(true);
    }
  });

  it('draws thicker marks in high contrast', () => {
    expect(metricsFor(120, 2, true).stroke).toBeGreaterThan(metricsFor(120, 2, false).stroke);
  });

  it('lays the flagstones close: a groove of 4 CSS px and corners 0.12 of the face at a full-size tile (H3)', () => {
    // 96 CSS px on a 2x screen.
    expect(metricsFor(192, 2, false)).toMatchObject({ gap: 8, face: 184, radius: 22 });
    // The smallest boards keep a groove of whole pixels.
    expect(metricsFor(40, 1, false)).toMatchObject({ gap: 2, face: 38, radius: 5 });
  });
});
