import { describe, expect, it } from 'vitest';
import {
  BOTTOM_MARGIN,
  EDGE_SLACK,
  HYSTERESIS,
  MAX_TILE_CSS,
  cellAt,
  cellCentreX,
  cellCentreY,
  computeLayout,
  landBounds,
  metricsFor,
  pickCell,
  sameScale,
  swipeCells,
} from '../../../src/game/board/layout';
import type { GridShape } from '../../../src/game/board/layout';
import { gridLayout } from './helpers';

function full(w: number, h: number): GridShape {
  return { w, h, land: new Array<number>(w * h).fill(1) };
}

describe('computeLayout', () => {
  it('caps the tile so a small board does not become giant', () => {
    const layout = computeLayout(390, 430, 1, full(3, 3))!;
    expect(layout.tile).toBe(MAX_TILE_CSS);
  });

  it('scales the cap with the device pixel ratio', () => {
    const layout = computeLayout(780, 860, 2, full(3, 3))!;
    expect(layout.tile).toBe(MAX_TILE_CSS * 2);
    expect(layout.dpr).toBe(2);
  });

  it('centres the board and sits it low, about 4% of the height above the bottom', () => {
    const stageW = 390;
    const stageH = 430;
    const layout = computeLayout(stageW, stageH, 1, full(3, 3))!;
    const width = 3 * layout.tile;
    expect(layout.x).toBe(Math.round((stageW - width) / 2));
    const bottomGap = stageH - (layout.y + 3 * layout.tile);
    expect(bottomGap).toBe(Math.round(BOTTOM_MARGIN * stageH));
    // The leftover space is above the board.
    expect(layout.y).toBeGreaterThan(bottomGap * 5);
  });

  it('shrinks the tile to fit a wide board, never past the side margins', () => {
    const layout = computeLayout(390, 430, 1, full(7, 5))!;
    expect(layout.tile).toBeLessThan(MAX_TILE_CSS);
    expect(layout.x).toBeGreaterThanOrEqual(10);
    expect(layout.x + 7 * layout.tile).toBeLessThanOrEqual(380);
  });

  it('shrinks the tile to fit a short stage and keeps the whole board inside it', () => {
    const layout = computeLayout(390, 200, 1, full(5, 6))!;
    expect(layout.tile).toBeLessThanOrEqual(Math.floor(200 / 6));
    expect(layout.y).toBeGreaterThanOrEqual(0);
    expect(layout.y + 6 * layout.tile).toBeLessThanOrEqual(200);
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

    const layout = computeLayout(390, 430, 1, grid)!;
    expect(layout.tile).toBe(MAX_TILE_CSS);
    const landLeft = layout.x + 1 * layout.tile;
    const landRight = layout.x + 4 * layout.tile;
    expect(landLeft).toBe(390 - landRight);
    const landBottom = layout.y + 4 * layout.tile;
    expect(430 - landBottom).toBe(Math.round(BOTTOM_MARGIN * 430));
  });

  it('gives nothing for a stage with no room, or a level with no land', () => {
    expect(computeLayout(0, 0, 2, full(4, 4))).toBeNull();
    expect(computeLayout(390, 0, 2, full(4, 4))).toBeNull();
    expect(computeLayout(12, 12, 1, full(8, 8))).toBeNull();
    expect(computeLayout(390, 430, 1, { w: 2, h: 2, land: [0, 0, 0, 0] })).toBeNull();
  });

  it('recognises a layout that is another one moved', () => {
    const a = computeLayout(390, 430, 1, full(6, 6))!;
    const b = computeLayout(390, 470, 1, full(6, 6))!;
    const c = computeLayout(300, 430, 1, full(6, 6))!;
    expect(sameScale(a, b)).toBe(true);
    expect(b.y - a.y).toBe(Math.round(BOTTOM_MARGIN * 430) - Math.round(BOTTOM_MARGIN * 470) + 40);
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
});
