import { describe, expect, it } from 'vitest';
import {
  DESIGN_H,
  DESIGN_W,
  clusterSizes,
  computeIslandLayout,
  distanceToLine,
  litPathLength,
  pickHouse,
  pointAlong,
  pointInPolygon,
  seededRandom,
  sliceAlong,
} from '../../../src/game/island/layout';
import type { IslandLayout } from '../../../src/game/island/layout';

const STAGES: readonly (readonly [number, number])[] = [
  [390, 430],
  [360, 380],
  [640, 700],
  [320, 300],
  [700, 700],
  [780, 860],
  [600, 320],
  [300, 700],
];

const TOTAL = 28;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Checks every promise the layout makes about its houses. */
function expectSoundHouses(layout: IslandLayout, total: number): void {
  expect(layout.houses).toHaveLength(total);
  const pathEnd = layout.pathLen[layout.pathLen.length - 1]!;
  layout.houses.forEach((house, i) => {
    const label = `house ${i + 1} at ${layout.width}x${layout.height}`;
    expect(pointInPolygon(house, layout.coast), `${label} is on land`).toBe(true);
    // The whole drawing of a house (roof, rays) fits in a circle of its size round the centre.
    expect(distanceToLine(house, layout.coast, true), `${label} is clear of the shore`).toBeGreaterThan(house.size * 0.75);
    expect(distanceToLine(house, layout.path, false), `${label} is off the path`).toBeGreaterThan(house.size * 0.6);
    expect(distanceToLine(house, [layout.quay.from, layout.quay.to], false), `${label} is clear of the quay`).toBeGreaterThan(
      house.size,
    );
    const towerAxis = [
      { x: layout.tower.x, y: layout.tower.y },
      { x: layout.tower.x, y: layout.tower.y - layout.tower.height },
    ];
    expect(distanceToLine(house, towerAxis, false), `${label} is clear of the tower`).toBeGreaterThan(house.size);
    expect(house.station, `${label} stands along the path`).toBeGreaterThan(0);
    expect(house.station).toBeLessThan(pathEnd);
    for (let j = 0; j < i; j++) {
      const other = layout.houses[j]!;
      // Footprints are about `size` wide and tall: centres this far apart cannot touch.
      expect(distance(house, other), `${label} overlaps house ${j + 1}`).toBeGreaterThan((house.size + other.size) * 0.7);
    }
  });
}

describe('island layout', () => {
  it.each(STAGES)('places 28 distinct houses on land without overlap at %i x %i', (width, height) => {
    const layout = computeIslandLayout(width, height, TOTAL);
    expectSoundHouses(layout, TOTAL);
    const keys = new Set(layout.houses.map((house) => `${house.x.toFixed(3)},${house.y.toFixed(3)}`));
    expect(keys.size).toBe(TOTAL);
  });

  it.each(STAGES)('keeps the whole island, the quay and the tower inside a %i x %i stage', (width, height) => {
    const layout = computeIslandLayout(width, height, TOTAL);
    const margin = 2 * layout.unit;
    const points = [
      ...layout.coast,
      ...layout.skerries.flat(),
      layout.quay.from,
      layout.quay.to,
      { x: layout.tower.x, y: layout.tower.y - layout.tower.height },
    ];
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(margin);
      expect(p.x).toBeLessThanOrEqual(width - margin);
      expect(p.y).toBeGreaterThanOrEqual(margin);
      expect(p.y).toBeLessThanOrEqual(height - margin);
    }
    expect(layout.unit).toBeCloseTo(Math.min(width / DESIGN_W, height / DESIGN_H), 10);
  });

  it('is stable across calls, whatever was asked for in between', () => {
    const first = computeIslandLayout(390, 430, TOTAL);
    computeIslandLayout(640, 700, 12);
    computeIslandLayout(320, 300, 40);
    const second = computeIslandLayout(390, 430, TOTAL);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  it('is the same island at every size: only scale and offset differ', () => {
    const reference = computeIslandLayout(DESIGN_W, DESIGN_H, TOTAL);
    for (const [width, height] of STAGES) {
      const layout = computeIslandLayout(width, height, TOTAL);
      const ox = (width - DESIGN_W * layout.unit) / 2;
      const oy = (height - DESIGN_H * layout.unit) / 2;
      layout.houses.forEach((house, i) => {
        const expected = reference.houses[i]!;
        expect((house.x - ox) / layout.unit).toBeCloseTo(expected.x, 6);
        expect((house.y - oy) / layout.unit).toBeCloseTo(expected.y, 6);
        expect(house.size / layout.unit).toBeCloseTo(expected.size, 6);
        expect(house.variant).toBe(expected.variant);
        expect(house.flip).toBe(expected.flip);
      });
      layout.coast.forEach((p, i) => {
        expect((p.x - ox) / layout.unit).toBeCloseTo(reference.coast[i]!.x, 6);
        expect((p.y - oy) / layout.unit).toBeCloseTo(reference.coast[i]!.y, 6);
      });
    }
  });

  it("pins the island: a change to these numbers is a change to every player's map", () => {
    const layout = computeIslandLayout(DESIGN_W, DESIGN_H, TOTAL);
    const pin = [1, 14, 28].map((n) => {
      const house = layout.houses[n - 1]!;
      return [Math.round(house.x), Math.round(house.y), house.variant, house.flip];
    });
    expect(pin).toEqual([
      [129, 321, 1, true],
      [290, 224, 1, true],
      [190, 76, 0, true],
    ]);
    expect(Math.round(layout.pathLen[layout.pathLen.length - 1]!)).toBe(1155);
  });

  it('orders the houses along the path: number 1 nearest the quay, the last nearest the tower', () => {
    const layout = computeIslandLayout(390, 430, TOTAL);
    for (let i = 1; i < TOTAL; i++) {
      expect(layout.houses[i]!.station).toBeGreaterThan(layout.houses[i - 1]!.station);
    }
    const quay = layout.path[0]!;
    const towerDoor = layout.path[layout.path.length - 1]!;
    const first = layout.houses[0]!;
    const last = layout.houses[TOTAL - 1]!;
    for (const house of layout.houses.slice(1)) {
      expect(distance(first, quay)).toBeLessThan(distance(house, quay));
    }
    for (const house of layout.houses.slice(0, -1)) {
      expect(distance(last, towerDoor)).toBeLessThan(distance(house, towerDoor));
    }
    // Each house stands beside its own station on the path.
    for (const house of layout.houses) {
      const at = pointAlong(layout.path, layout.pathLen, house.station);
      expect(distance(house, at)).toBeLessThan(house.size * 2.2);
    }
  });

  it('runs the path from the quay at the bottom to the tower at the top, on land', () => {
    const layout = computeIslandLayout(390, 430, TOTAL);
    const start = layout.path[0]!;
    const end = layout.path[layout.path.length - 1]!;
    expect(start.y).toBeGreaterThan(layout.height * 0.7);
    expect(end.y).toBeLessThan(layout.height * 0.3);
    expect(layout.quay.to.y).toBeGreaterThan(layout.quay.from.y);
    expect(pointInPolygon(layout.quay.to, layout.coast)).toBe(false);
    expect(pointInPolygon({ x: layout.tower.x, y: layout.tower.y }, layout.coast)).toBe(true);
    // Past the first few points (the head of the bay) the path keeps clear of the shore.
    for (const p of layout.path.slice(6)) {
      expect(pointInPolygon(p, layout.coast)).toBe(true);
      expect(distanceToLine(p, layout.coast, true)).toBeGreaterThan(8 * layout.unit);
    }
    for (const hill of layout.hills) {
      for (const p of hill) expect(pointInPolygon(p, layout.coast)).toBe(true);
    }
    for (const rock of layout.skerries) {
      for (const p of rock) {
        expect(pointInPolygon(p, layout.coast)).toBe(false);
        expect(distanceToLine(p, layout.coast, true)).toBeGreaterThan(10 * layout.unit);
      }
    }
  });

  it('groups the houses in small clusters', () => {
    expect(clusterSizes(28)).toEqual([3, 4, 3, 4, 4, 3, 4, 3]);
    expect(clusterSizes(5)).toEqual([3, 2]);
    expect(clusterSizes(0)).toEqual([]);
    expect(clusterSizes(40).reduce((sum, n) => sum + n, 0)).toBe(40);
    const layout = computeIslandLayout(390, 430, TOTAL);
    // The walk between two clusters is longer than any step inside one.
    const steps = layout.houses.slice(1).map((house, i) => house.station - layout.houses[i]!.station);
    const boundaries = new Set<number>();
    let index = 0;
    for (const size of clusterSizes(TOTAL).slice(0, -1)) {
      index += size;
      boundaries.add(index - 1);
    }
    const inside = steps.filter((_, i) => !boundaries.has(i));
    const between = steps.filter((_, i) => boundaries.has(i));
    expect(Math.min(...between)).toBeGreaterThan(Math.max(...inside) * 2);
  });

  it('lays out any other number of houses soundly too, from 1 to 60', () => {
    for (let total = 1; total <= 60; total++) {
      const layout = computeIslandLayout(390, 430, total);
      expectSoundHouses(layout, total);
      for (let i = 1; i < total; i++) {
        expect(layout.houses[i]!.station, `order of house ${i + 1} of ${total}`).toBeGreaterThan(layout.houses[i - 1]!.station);
      }
    }
  });

  it('survives a stage with no size and no houses', () => {
    const empty = computeIslandLayout(0, 0, 0);
    expect(empty.houses).toEqual([]);
    expect(Number.isFinite(empty.unit)).toBe(true);
    expect(pickHouse(empty, 0, 0, 100)).toBeNull();
    expect(litPathLength(empty, 3, false)).toBe(0);
  });
});

describe('picking a house', () => {
  const layout = computeIslandLayout(390, 430, TOTAL);

  it('picks each house at its own centre, even with a small radius', () => {
    layout.houses.forEach((house, i) => {
      expect(pickHouse(layout, house.x, house.y, 4)).toBe(i + 1);
    });
  });

  it('picks the nearest house within the radius, all over the stage', () => {
    let picks = 0;
    for (let x = 3; x < layout.width; x += 11) {
      for (let y = 3; y < layout.height; y += 11) {
        const nearest = Math.min(...layout.houses.map((house) => distance(house, { x, y })));
        const picked = pickHouse(layout, x, y, 26);
        if (nearest > 26) {
          expect(picked).toBeNull();
        } else {
          expect(picked).not.toBeNull();
          expect(distance(layout.houses[picked! - 1]!, { x, y })).toBe(nearest);
          picks++;
        }
      }
    }
    expect(picks).toBeGreaterThan(200);
    const a = layout.houses[0]!;
    expect(pickHouse(layout, a.x + 9, a.y - 7, 26)).toBe(1);
  });

  it('returns null away from every house', () => {
    expect(pickHouse(layout, 2, 2, 26)).toBeNull();
    expect(pickHouse(layout, layout.width - 2, layout.height - 2, 26)).toBeNull();
    const a = layout.houses[0]!;
    expect(pickHouse(layout, a.x + 1, a.y, 0)).toBeNull();
    expect(pickHouse(layout, a.x + 1, a.y, -5)).toBeNull();
  });

  it('respects the radius exactly', () => {
    // The westernmost house has open ground to its west.
    const index = layout.houses.reduce((best, house, i) => (house.x < layout.houses[best]!.x ? i : best), 0);
    const house = layout.houses[index]!;
    expect(pickHouse(layout, house.x - 19.9, house.y, 20)).toBe(index + 1);
    expect(pickHouse(layout, house.x - 20.1, house.y, 20)).toBeNull();
  });

  it('gives a tie to the lower number', () => {
    const a = layout.houses[0]!;
    const b = layout.houses[1]!;
    const tied: IslandLayout = { ...layout, houses: [a, { ...b, x: a.x + 20, y: a.y }] };
    expect(pickHouse(tied, a.x + 10, a.y, 30)).toBe(1);
  });

  it('leaves every house a fair target at phone size', () => {
    // With the scene's 26 px radius, each house owns at least a 13 px circle of its own.
    layout.houses.forEach((house, i) => {
      for (const [dx, dy] of [[13, 0], [-13, 0], [0, 13], [0, -13]] as const) {
        expect(pickHouse(layout, house.x + dx, house.y + dy, 26)).toBe(i + 1);
      }
    });
  });
});

describe('the line of light', () => {
  const layout = computeIslandLayout(390, 430, TOTAL);
  const full = layout.pathLen[layout.pathLen.length - 1]!;

  it('reaches the last lit house, or the tower once it is lit', () => {
    expect(litPathLength(layout, 0, false)).toBe(0);
    expect(litPathLength(layout, 1, false)).toBe(layout.houses[0]!.station);
    expect(litPathLength(layout, 14, false)).toBe(layout.houses[13]!.station);
    expect(litPathLength(layout, 28, false)).toBe(layout.houses[27]!.station);
    expect(litPathLength(layout, 28, false)).toBeLessThan(full);
    expect(litPathLength(layout, 28, true)).toBe(full);
    expect(litPathLength(layout, 99, false)).toBe(layout.houses[27]!.station);
    expect(litPathLength(layout, -3, false)).toBe(0);
  });

  it('slices the path between two distances', () => {
    const slice = sliceAlong(layout.path, layout.pathLen, 50, 120);
    let length = 0;
    for (let i = 1; i < slice.length; i++) length += distance(slice[i]!, slice[i - 1]!);
    expect(length).toBeCloseTo(70, 6);
    const start = pointAlong(layout.path, layout.pathLen, 50);
    expect(slice[0]!.x).toBeCloseTo(start.x, 9);
    expect(slice[0]!.y).toBeCloseTo(start.y, 9);
    expect(sliceAlong(layout.path, layout.pathLen, 120, 50)).toEqual([]);
    expect(sliceAlong(layout.path, layout.pathLen, 0, 0)).toEqual([]);
    const whole = sliceAlong(layout.path, layout.pathLen, -10, full + 10);
    expect(whole[0]).toEqual(layout.path[0]);
    expect(whole[whole.length - 1]).toEqual(layout.path[layout.path.length - 1]);
  });

  it('walks the path with a unit direction and clamps at its ends', () => {
    const middle = pointAlong(layout.path, layout.pathLen, full / 2);
    expect(Math.hypot(middle.dx, middle.dy)).toBeCloseTo(1, 9);
    expect(pointAlong(layout.path, layout.pathLen, -5)).toMatchObject(layout.path[0]!);
    expect(pointAlong(layout.path, layout.pathLen, full + 5)).toMatchObject(layout.path[layout.path.length - 1]!);
  });
});

describe('geometry helpers', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];

  it('tells inside from outside', () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: 5, y: -1 }, square)).toBe(false);
  });

  it('measures the distance to an open or closed line', () => {
    expect(distanceToLine({ x: 5, y: 3 }, square, true)).toBeCloseTo(3, 9);
    expect(distanceToLine({ x: -4, y: 5 }, square, true)).toBeCloseTo(4, 9);
    // Open: the left side (last point back to the first) is not there.
    expect(distanceToLine({ x: -4, y: 5 }, square, false)).toBeCloseTo(Math.hypot(4, 5), 9);
    expect(distanceToLine({ x: 3, y: 4 }, [{ x: 0, y: 0 }], false)).toBe(Infinity);
    expect(distanceToLine({ x: 3, y: 4 }, [{ x: 0, y: 0 }, { x: 0, y: 0 }], false)).toBeCloseTo(5, 9);
  });

  it('draws the same random sequence from the same seed', () => {
    const a = seededRandom(42);
    const b = seededRandom(42);
    const c = seededRandom(43);
    const fromA = [a(), a(), a(), a()];
    expect([b(), b(), b(), b()]).toEqual(fromA);
    expect([c(), c(), c(), c()]).not.toEqual(fromA);
    for (const value of fromA) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});
