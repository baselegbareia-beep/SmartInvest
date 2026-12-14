import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import { computeIslandLayout, litPathLength } from '../../../src/game/island/layout';
import type { IslandLayout } from '../../../src/game/island/layout';
import { paintIsland, paintTowerAt } from '../../../src/game/island/paint';
import type { IslandLook, IslandProgress } from '../../../src/game/island/paint';
import { PALETTE, paletteFor } from '../../../src/game/palette';
import { fingerprint, recordingContext } from './recordingContext';
import type { Op } from './recordingContext';

/**
 * The island map's lighthouse, painted by `paintTowerAt` so that the board's night backdrop can
 * stand the same tower on its horizon (DESIGN-HOOK H1). The painter was taken out of
 * `paintIsland` unchanged, and this proves it: the whole picture is recorded call by call and
 * pinned (the pins were taken before the extraction), and the tower painted on its own records
 * exactly what the picture records for it.
 */

const STAGES = [
  { width: 390, height: 600, px: 2 },
  { width: 760, height: 545, px: 1 },
] as const;

type Model = 'untouched' | 'houses lit' | 'tower lit';

const look = (highContrast: boolean, px: number): IslandLook => ({ palette: paletteFor(highContrast), glass: PALETTE.amber, highContrast, px });

function progressOf(model: Model, layout: IslandLayout): IslandProgress {
  const lit = model === 'untouched' ? 0 : model === 'houses lit' ? 9 : GAME.chapterLength;
  const towerLit = model === 'tower lit';
  return { lit, next: lit < layout.houses.length ? lit + 1 : null, towerLit, pathLit: litPathLength(layout, lit, towerLit), held: null };
}

/** The island picture painted for one model on one stage; the houses-lit island in high contrast, the others not. */
function recordIsland(model: Model, stage: (typeof STAGES)[number]): Op[] {
  const layout = computeIslandLayout(stage.width, stage.height, GAME.chapterLength);
  const { ctx, ops } = recordingContext(stage.width, stage.height);
  paintIsland(ctx, layout, look(model === 'houses lit', stage.px), progressOf(model, layout));
  return ops;
}

describe('paintIsland, recorded', () => {
  const PINNED: Record<string, { count: number; hash: string }> = {
    'untouched 390x600': { count: 3705, hash: '79898d23fd019cc3' },
    'houses lit 390x600': { count: 4105, hash: '3e2b677d7b35668f' },
    'tower lit 390x600': { count: 5008, hash: 'dcfdc1ca1302706d' },
    'untouched 760x545': { count: 3705, hash: '98c165ce4a7fdc01' },
    'houses lit 760x545': { count: 4105, hash: 'a2e1572a978c1d63' },
    'tower lit 760x545': { count: 5008, hash: '85f1bbb777f5bfae' },
  };

  for (const stage of STAGES) {
    for (const model of ['untouched', 'houses lit', 'tower lit'] as const) {
      const name = `${model} ${stage.width}x${stage.height}`;
      it(`draws the same picture as before the tower was taken out: ${name}`, () => {
        expect(fingerprint(recordIsland(model, stage))).toEqual(PINNED[name]);
      });
    }
  }
});

describe('paintTowerAt', () => {
  /**
   * The tower is the last thing paintIsland paints when no house wears the next mark, and the
   * first thing that differs between a dark and a lit tower: everything before it (sea, land,
   * path, quay, houses) is the same for both. So the picture of each, from the first operation
   * where the two part, is the tower's part of it.
   */
  function towerPartsOf(stage: (typeof STAGES)[number], highContrast: boolean): { dark: Op[]; lit: Op[] } {
    const layout = computeIslandLayout(stage.width, stage.height, GAME.chapterLength);
    const progress = (towerLit: boolean): IslandProgress => ({ lit: 12, next: null, towerLit, pathLit: litPathLength(layout, 12, false), held: null });
    const paint = (towerLit: boolean): Op[] => {
      const { ctx, ops } = recordingContext(stage.width, stage.height);
      paintIsland(ctx, layout, look(highContrast, stage.px), progress(towerLit));
      return ops;
    };
    const dark = paint(false);
    const lit = paint(true);
    let shared = 0;
    while (shared < Math.min(dark.length, lit.length) && JSON.stringify(dark[shared]) === JSON.stringify(lit[shared])) shared++;
    // The tower starts with the rock (dark) or the glow (lit): never with the same operation.
    expect(shared).toBeGreaterThan(1000);
    return { dark: dark.slice(shared), lit: lit.slice(shared) };
  }

  for (const stage of STAGES) {
    for (const highContrast of [false, true]) {
      const name = `${stage.width}x${stage.height}${highContrast ? ', high contrast' : ''}`;
      it(`given the base paintIsland derives, draws exactly the tower of the picture: ${name}`, () => {
        const layout = computeIslandLayout(stage.width, stage.height, GAME.chapterLength);
        const parts = towerPartsOf(stage, highContrast);
        for (const lit of [false, true]) {
          const { ctx, ops } = recordingContext(stage.width, stage.height);
          paintTowerAt(ctx, { x: layout.tower.x, y: layout.tower.y, height: layout.tower.height }, look(highContrast, stage.px), lit);
          expect(ops.length).toBeGreaterThan(20);
          expect(ops).toEqual(lit ? parts.lit : parts.dark);
        }
      });
    }
  }

  it('stands wherever it is put: the same drawing, moved with its base', () => {
    const at = (base: { x: number; y: number; height: number }): Op[] => {
      const { ctx, ops } = recordingContext();
      paintTowerAt(ctx, base, look(false, 1), false);
      return ops;
    };
    const near = at({ x: 100, y: 200, height: 50 });
    const far = at({ x: 300, y: 80, height: 50 });
    expect(far.map((op) => op.name)).toEqual(near.map((op) => op.name));
    const points = (ops: Op[]): number[][] => ops.flatMap((op) => (op.op === 'call' && (op.name === 'moveTo' || op.name === 'lineTo') ? [op.args as number[]] : []));
    const moved = points(far);
    const from = points(near);
    expect(moved.length).toBeGreaterThan(10);
    moved.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(from[i]![0]! + 200, 9);
      expect(y).toBeCloseTo(from[i]![1]! - 120, 9);
    });
  });
});
