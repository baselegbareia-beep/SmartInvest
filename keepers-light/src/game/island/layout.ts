/**
 * The geography of Skerry Wick, as pure data: coast, hills, skerries, the path from the quay to
 * the tower, and one spot for every house along it.
 *
 * The island is authored once in a fixed design space (DESIGN_W x DESIGN_H units, y down) and then
 * placed in the stage by one uniform scale and an offset, so it is the same island on every device
 * and at every size. Nothing here uses Math.random: the coastline's wobble and the houses' small
 * differences come from a seeded generator, and the only non-arithmetic operation is Math.sqrt
 * (exactly rounded on every engine).
 */

export interface Pt {
  x: number;
  y: number;
}

export interface HouseSpot {
  /** Centre of the house, stage pixels. */
  x: number;
  y: number;
  /** Width of the house, stage pixels. Its height is about the same. */
  size: number;
  /** Distance along the path (stage pixels from the quay) where this house stands. Rises with the house number. */
  station: number;
  /** Which of the three house shapes to draw. */
  variant: 0 | 1 | 2;
  /** Mirrors the chimney and window, so that neighbours differ. */
  flip: boolean;
}

export interface IslandLayout {
  /** Stage size this layout was fitted to, pixels. */
  width: number;
  height: number;
  /** Pixels per design unit. */
  unit: number;
  /** The coastline: a closed polygon (the last point joins the first). */
  coast: Pt[];
  /** Closed contours of higher ground, lowest first. All inside the coast. */
  hills: Pt[][];
  /** Small rocks off the shore, each a closed polygon. */
  skerries: Pt[][];
  /** The path from the quay (first point) to the tower (last point). */
  path: Pt[];
  /** Distance along the path at each of its points; pathLen[0] is 0. */
  pathLen: number[];
  /** House n is houses[n - 1]: number 1 nearest the quay, the last nearest the tower. */
  houses: HouseSpot[];
  /** The quay: a straight pier from the shore out into the bay. */
  quay: { from: Pt; to: Pt; width: number };
  /** The tower: centre of its base, and its height (it rises towards smaller y). */
  tower: { x: number; y: number; height: number };
}

export const DESIGN_W = 360;
export const DESIGN_H = 400;

/** Changing the seed changes the coastline's wobble and the houses' details, nothing else. */
const SEED = 0x5ce771;

/** The chapter length the island is drawn for. Other totals work; beyond it the houses shrink to fit. */
const DRAWN_FOR = 28;
const HOUSE_SIZE = 18;
const TOWER_HEIGHT = 56;
const QUAY_WIDTH = 10;

/** Coast control points, clockwise from the northern headland. The notch at the bottom is the harbour bay. */
const COAST: readonly number[] = [
  226, 44, 262, 57, 294, 87, 316, 127, 334, 170, 342, 215, 331, 245, 337, 275, 327, 313, 301, 347,
  265, 369, 229, 381, 199, 378, 184, 359, 177, 338, 156, 330, 135, 338, 128, 359, 112, 377, 82, 375,
  52, 354, 30, 320, 20, 277, 22, 234, 36, 193, 58, 157, 88, 127, 124, 104, 160, 83, 190, 57,
];

/** The way up: from the head of the bay, west round the low ground, east below the ridge, and back and forth to the tower. */
const PATH: readonly number[] = [
  156, 331, 155, 311, 128, 301, 92, 319, 60, 311, 50, 281, 70, 258, 114, 255, 162, 264, 208, 283,
  250, 309, 288, 317, 310, 294, 306, 262, 280, 240, 236, 230, 188, 223, 140, 215, 100, 208, 74, 190,
  76, 164, 100, 148, 140, 155, 188, 164, 236, 161, 268, 147, 278, 125, 258, 106, 230, 106, 204, 115,
  180, 110, 188, 93, 220, 85,
];

const HILLS: readonly (readonly number[])[] = [
  [112, 125, 158, 99, 204, 68, 248, 70, 286, 106, 304, 151, 300, 189, 252, 208, 196, 198, 140, 185, 100, 164],
  [176, 102, 214, 74, 250, 82, 272, 114, 270, 147, 232, 162, 192, 151, 168, 129],
  [76, 236, 130, 224, 190, 236, 232, 260, 226, 292, 176, 302, 116, 288, 78, 270],
];

/** Skerries: centre x, centre y, radius. They sit in the corners of the chart, clear of the island. */
const SKERRIES: readonly number[] = [42, 66, 11, 78, 40, 6, 324, 46, 8, 336, 366, 9, 22, 378, 6];

/** Eight directions round a circle, so that a skerry needs no trigonometry. */
const RING: readonly number[] = [1, 0, 0.7071, 0.7071, 0, 1, -0.7071, 0.7071, -1, 0, -0.7071, -0.7071, 0, -1, 0.7071, -0.7071];

/** Houses stand in clusters of these sizes, in order from the quay; the pattern repeats if there are more houses. */
const CLUSTERS: readonly number[] = [3, 4, 3, 4, 4, 3, 4, 3];

interface HouseDesign {
  x: number;
  y: number;
  size: number;
  station: number;
  variant: 0 | 1 | 2;
  flip: boolean;
}

interface IslandDesign {
  coast: Pt[];
  hills: Pt[][];
  skerries: Pt[][];
  path: Pt[];
  pathLen: number[];
  houses: HouseDesign[];
  quay: { from: Pt; to: Pt; width: number };
  tower: { x: number; y: number; height: number };
}

/** A small seeded generator (mulberry32): the same sequence on every engine. Returns values in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toPoints(flat: readonly number[]): Pt[] {
  const points: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) points.push({ x: flat[i]!, y: flat[i + 1]! });
  return points;
}

function catmullRom(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: number): Pt {
  const t2 = t * t;
  const t3 = t2 * t;
  const blend = (a: number, b: number, c: number, d: number): number =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
  return { x: blend(p0.x, p1.x, p2.x, p3.x), y: blend(p0.y, p1.y, p2.y, p3.y) };
}

/** A smooth closed curve through the control points, `steps` points per control point. */
function smoothClosed(control: Pt[], steps: number): Pt[] {
  const n = control.length;
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = control[(i + n - 1) % n]!;
    const p1 = control[i]!;
    const p2 = control[(i + 1) % n]!;
    const p3 = control[(i + 2) % n]!;
    for (let k = 0; k < steps; k++) out.push(catmullRom(p0, p1, p2, p3, k / steps));
  }
  return out;
}

/** A smooth open curve through the control points, ending exactly on the last one. */
function smoothOpen(control: Pt[], steps: number): Pt[] {
  const n = control.length;
  const out: Pt[] = [];
  for (let i = 0; i + 1 < n; i++) {
    const p0 = control[Math.max(0, i - 1)]!;
    const p1 = control[i]!;
    const p2 = control[i + 1]!;
    const p3 = control[Math.min(n - 1, i + 2)]!;
    for (let k = 0; k < steps; k++) out.push(catmullRom(p0, p1, p2, p3, k / steps));
  }
  out.push({ ...control[n - 1]! });
  return out;
}

/** Twice the signed area: positive when the polygon runs clockwise on screen (y down). */
function signedArea2(poly: Pt[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

/**
 * Pushes every point of a closed curve in or out along its normal by smooth periodic noise, so
 * that a drawn-with-a-ruler outline becomes a coastline. Two octaves: bays and headlands, then
 * small rocks.
 */
function roughen(poly: Pt[], random: () => number, amplitude: number): Pt[] {
  const n = poly.length;
  const octave = (lattice: number): ((u: number) => number) => {
    const values: number[] = [];
    for (let i = 0; i < lattice; i++) values.push(random() * 2 - 1);
    return (u) => {
      const f = u * lattice;
      const i = Math.floor(f);
      const t = f - i;
      const s = t * t * (3 - 2 * t);
      const a = values[i % lattice]!;
      const b = values[(i + 1) % lattice]!;
      return a + (b - a) * s;
    };
  };
  const broad = octave(11);
  const fine = octave(37);
  const outward = signedArea2(poly) > 0 ? 1 : -1;
  return poly.map((p, i) => {
    const before = poly[(i + n - 1) % n]!;
    const after = poly[(i + 1) % n]!;
    const tx = after.x - before.x;
    const ty = after.y - before.y;
    const length = Math.sqrt(tx * tx + ty * ty) || 1;
    const u = i / n;
    const push = outward * amplitude * (broad(u) + 0.45 * fine(u));
    return { x: p.x + (ty / length) * push, y: p.y - (tx / length) * push };
  });
}

function cumulativeLengths(line: Pt[]): number[] {
  const out: number[] = [0];
  for (let i = 1; i < line.length; i++) {
    const dx = line[i]!.x - line[i - 1]!.x;
    const dy = line[i]!.y - line[i - 1]!.y;
    out.push(out[i - 1]! + Math.sqrt(dx * dx + dy * dy));
  }
  return out;
}

/** The point at `distance` along a polyline (clamped to its ends) and the unit direction of travel there. */
export function pointAlong(line: Pt[], lengths: number[], distance: number): { x: number; y: number; dx: number; dy: number } {
  const last = line.length - 1;
  const d = Math.min(Math.max(distance, 0), lengths[last]!);
  let i = 1;
  while (i < last && lengths[i]! < d) i++;
  const a = line[i - 1]!;
  const b = line[i]!;
  const span = lengths[i]! - lengths[i - 1]!;
  const t = span > 0 ? (d - lengths[i - 1]!) / span : 0;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.sqrt(dx * dx + dy * dy) || 1;
  return { x: a.x + dx * t, y: a.y + dy * t, dx: dx / length, dy: dy / length };
}

/** The stretch of a polyline between two distances along it, as a polyline of its own. */
export function sliceAlong(line: Pt[], lengths: number[], from: number, to: number): Pt[] {
  const total = lengths[lengths.length - 1]!;
  const start = Math.min(Math.max(from, 0), total);
  const end = Math.min(Math.max(to, 0), total);
  if (end <= start) return [];
  const first = pointAlong(line, lengths, start);
  const out: Pt[] = [{ x: first.x, y: first.y }];
  for (let i = 0; i < line.length; i++) {
    if (lengths[i]! > start && lengths[i]! < end) out.push({ x: line[i]!.x, y: line[i]!.y });
  }
  const final = pointAlong(line, lengths, end);
  out.push({ x: final.x, y: final.y });
  return out;
}

/** Even-odd test. Points exactly on an edge may fall either way. */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Shortest distance from a point to a polyline; `closed` adds the segment from the last point back to the first. */
export function distanceToLine(p: Pt, line: Pt[], closed: boolean): number {
  let best = Infinity;
  const count = closed ? line.length : line.length - 1;
  for (let i = 0; i < count; i++) {
    const a = line[i]!;
    const b = line[(i + 1) % line.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0;
    const ex = a.x + dx * t - p.x;
    const ey = a.y + dy * t - p.y;
    const dSq = ex * ex + ey * ey;
    if (dSq < best) best = dSq;
  }
  return Math.sqrt(best);
}

function skerry(cx: number, cy: number, radius: number, random: () => number): Pt[] {
  const control: Pt[] = [];
  for (let i = 0; i < 8; i++) {
    const r = radius * (0.7 + 0.5 * random());
    control.push({ x: cx + RING[i * 2]! * r * 1.25, y: cy + RING[i * 2 + 1]! * r * 0.8 });
  }
  return smoothClosed(control, 3);
}

/** How many houses stand in each cluster, in order, for `total` houses. */
export function clusterSizes(total: number): number[] {
  const sizes: number[] = [];
  let left = Math.max(0, Math.floor(total));
  for (let i = 0; left > 0; i++) {
    const size = Math.min(left, CLUSTERS[i % CLUSTERS.length]!);
    sizes.push(size);
    left -= size;
  }
  return sizes;
}

/**
 * Where along the path each house stands: a house-width or so apart inside a cluster, and the
 * rest of the way shared out as the walks between clusters.
 */
function stationsFor(total: number, pathLength: number, houseSize: number): number[] {
  const sizes = clusterSizes(total);
  const startMargin = 18;
  const endMargin = 34;
  const usable = pathLength - startMargin - endMargin;
  const insideSteps = total - sizes.length;
  const walks = sizes.length - 1;
  // Never let a walk between clusters be shorter than twice the step inside one.
  const step = Math.min(houseSize * 1.12, usable / Math.max(1, insideSteps + 2 * walks));
  const walk = walks > 0 ? (usable - insideSteps * step) / walks : 0;
  const stations: number[] = [];
  let at = walks > 0 ? startMargin : startMargin + (usable - insideSteps * step) / 2;
  for (const size of sizes) {
    for (let j = 0; j < size; j++) {
      stations.push(at);
      at += j < size - 1 ? step : walk;
    }
  }
  return stations;
}

/**
 * Stands each house beside the path near its station. Houses alternate sides within a cluster; a
 * spot is taken only if it is clear of the coast, the path, the tower, the quay and every house
 * already placed. If the preferred spot is not clear, nearby ones are tried in a fixed order, and
 * if a cluster cannot be seated where it was planned, the whole cluster slides along the path
 * until it can.
 */
function placeHouses(design: Omit<IslandDesign, 'houses'>, total: number, random: () => number): HouseDesign[] {
  const { coast, path, pathLen, tower, quay } = design;
  const pathLength = pathLen[pathLen.length - 1]!;
  // A longer chapter gets smaller houses, a little smaller than the share of ground alone would
  // ask, so that they still find room on the bends.
  const crowd = total <= DRAWN_FOR ? 1 : 0.95 * Math.sqrt(DRAWN_FOR / total);
  const baseSize = HOUSE_SIZE * crowd;
  const stations = stationsFor(total, pathLength, baseSize);
  const sizes = clusterSizes(total);
  const towerAxis = [
    { x: tower.x, y: tower.y + 4 },
    { x: tower.x, y: tower.y - tower.height },
  ];
  const houses: HouseDesign[] = [];

  /** Clearance in design units; negative when the spot breaks a rule. */
  const slack = (p: Pt, size: number, neighbours: HouseDesign[]): number => {
    if (!pointInPolygon(p, coast)) return -distanceToLine(p, coast, true) - size;
    let worst = distanceToLine(p, coast, true) - (size * 0.5 + 6);
    worst = Math.min(worst, distanceToLine(p, path, false) - (size * 0.5 + 4));
    worst = Math.min(worst, distanceToLine(p, [quay.from, quay.to], false) - (size * 0.5 + 9));
    worst = Math.min(worst, distanceToLine(p, towerAxis, false) - (size * 0.5 + 12));
    for (const other of neighbours) {
      const dx = other.x - p.x;
      const dy = other.y - p.y;
      worst = Math.min(worst, Math.sqrt(dx * dx + dy * dy) - (size + other.size) * 0.74);
    }
    return worst;
  };

  let index = 0;
  for (let c = 0; c < sizes.length; c++) {
    const clusterSize = sizes[c]!;
    const firstSide = random() < 0.5 ? 1 : -1;
    const traits: { size: number; offset: number; variant: 0 | 1 | 2; flip: boolean; side: number }[] = [];
    for (let j = 0; j < clusterSize; j++) {
      const size = baseSize * (0.94 + 0.14 * random());
      const roll = random();
      traits.push({
        size,
        offset: size * (0.92 + 0.22 * random()),
        variant: roll < 0.45 ? 0 : roll < 0.8 ? 1 : 2,
        flip: random() < 0.5,
        side: j % 2 === 0 ? firstSide : -firstSide,
      });
    }
    // The cluster may slide up to two fifths of the way towards the next one (or the path's end)
    // and as far back, so clusters keep their order and stay apart.
    const first = stations[index]!;
    const last = stations[index + clusterSize - 1]!;
    const roomBefore = (c === 0 ? first - 10 : first - stations[index - 1]!) * 0.4;
    const roomAfter = (c === sizes.length - 1 ? pathLength - 16 - last : stations[index + clusterSize]! - last) * 0.4;
    const slides = [0];
    for (let step = 5; step <= Math.max(roomBefore, roomAfter); step += 5) {
      if (step <= roomAfter) slides.push(step);
      if (step <= roomBefore) slides.push(-step);
    }

    /**
     * Seats the cluster with its stations moved by `slide`. Normally each house looks only a step
     * either way along the path; `wide` lets it look as far as its neighbours' stations allow.
     */
    const seat = (slide: number, mirror: number, wide: boolean): { seated: HouseDesign[]; worst: number } => {
      const seated: HouseDesign[] = [];
      let worst = Infinity;
      for (let j = 0; j < clusterSize; j++) {
        const trait = traits[j]!;
        const station = stations[index + j]! + slide;
        const neighbours = [...houses, ...seated];
        const shifts = [0, 3 * crowd, -3 * crowd];
        if (wide) {
          const floor = (seated[j - 1]?.station ?? first + slide - roomBefore) + 2;
          const ceiling = (j < clusterSize - 1 ? stations[index + j + 1]! + slide : last + slide + roomAfter) - 2;
          for (let step = 5; step < 60; step += 2) {
            if (station + step < ceiling) shifts.push(step);
            if (station - step > floor) shifts.push(-step);
          }
        }
        const reaches = wide ? [0, 3, 6, -2, 10, 14, 18] : [0, 3, 6, -2, 10];
        let best: { p: Pt; station: number; slack: number } | null = null;
        search: for (const side of [trait.side * mirror, -trait.side * mirror]) {
          for (const shift of shifts) {
            for (const reach of reaches) {
              const at = pointAlong(path, pathLen, station + shift);
              const away = trait.offset + reach * crowd;
              const p = { x: at.x - at.dy * away * side, y: at.y + at.dx * away * side };
              const clearance = slack(p, trait.size, neighbours);
              if (best === null || clearance > best.slack) best = { p, station: station + shift, slack: clearance };
              if (clearance >= 0) break search;
            }
          }
        }
        seated.push({ x: best!.p.x, y: best!.p.y, size: trait.size, station: best!.station, variant: trait.variant, flip: trait.flip });
        worst = Math.min(worst, best!.slack);
      }
      return { seated, worst };
    };

    // Each position is tried as planned, then with the sides of the path swapped; the wide search
    // is the last resort.
    let bestSeating: { seated: HouseDesign[]; worst: number } | null = null;
    seating: for (const wide of [false, true]) {
      for (const slide of slides) {
        for (const mirror of [1, -1]) {
          const attempt = seat(slide, mirror, wide);
          if (bestSeating === null || attempt.worst > bestSeating.worst) bestSeating = attempt;
          if (attempt.worst >= 0) break seating;
        }
      }
    }
    houses.push(...bestSeating!.seated);
    index += clusterSize;
  }
  return houses;
}

const designs = new Map<number, IslandDesign>();

function designFor(total: number): IslandDesign {
  const cached = designs.get(total);
  if (cached) return cached;
  const random = seededRandom(SEED);
  const coast = roughen(smoothClosed(toPoints(COAST), 6), random, 3.2);
  const hills = HILLS.map((hill) => smoothClosed(toPoints(hill), 5));
  const skerries: Pt[][] = [];
  for (let i = 0; i + 2 < SKERRIES.length; i += 3) {
    skerries.push(skerry(SKERRIES[i]!, SKERRIES[i + 1]!, SKERRIES[i + 2]!, random));
  }
  const path = smoothOpen(toPoints(PATH), 10);
  const pathLen = cumulativeLengths(path);
  const start = path[0]!;
  const end = path[path.length - 1]!;
  const base: Omit<IslandDesign, 'houses'> = {
    coast,
    hills,
    skerries,
    path,
    pathLen,
    quay: { from: { x: start.x, y: start.y - 2 }, to: { x: start.x - 1, y: start.y + 36 }, width: QUAY_WIDTH },
    tower: { x: end.x + 4, y: end.y - 3, height: TOWER_HEIGHT },
  };
  const design: IslandDesign = { ...base, houses: placeHouses(base, total, random) };
  designs.set(total, design);
  return design;
}

/**
 * The island fitted to a stage of `width` x `height` pixels, with `total` houses. The whole
 * design box stays visible and centred; the box carries its own margin of open sea.
 *
 * Every house stands on land, clear of the shore, the path, the quay, the tower and the other
 * houses, for any total from 1 to 60 (the unit tests check each one). Past that the island is
 * simply too small and houses may touch.
 */
export function computeIslandLayout(width: number, height: number, total: number): IslandLayout {
  const design = designFor(Math.max(0, Math.floor(total)));
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const unit = Math.min(w / DESIGN_W, h / DESIGN_H);
  const ox = (w - DESIGN_W * unit) / 2;
  const oy = (h - DESIGN_H * unit) / 2;
  const place = (p: Pt): Pt => ({ x: ox + p.x * unit, y: oy + p.y * unit });
  return {
    width: w,
    height: h,
    unit,
    coast: design.coast.map(place),
    hills: design.hills.map((hill) => hill.map(place)),
    skerries: design.skerries.map((rock) => rock.map(place)),
    path: design.path.map(place),
    pathLen: design.pathLen.map((d) => d * unit),
    houses: design.houses.map((house) => ({
      ...place(house),
      size: house.size * unit,
      station: house.station * unit,
      variant: house.variant,
      flip: house.flip,
    })),
    quay: { from: place(design.quay.from), to: place(design.quay.to), width: design.quay.width * unit },
    tower: { ...place(design.tower), height: design.tower.height * unit },
  };
}

/**
 * The house nearest to (x, y), if its centre lies within `radius` pixels: its 1-based number, or
 * null. Ties go to the lower number.
 */
export function pickHouse(layout: IslandLayout, x: number, y: number, radius: number): number | null {
  let best: number | null = null;
  let bestSq = Infinity;
  layout.houses.forEach((house, i) => {
    const dx = house.x - x;
    const dy = house.y - y;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestSq) {
      best = i + 1;
      bestSq = dSq;
    }
  });
  return radius >= 0 && bestSq <= radius * radius ? best : null;
}

/**
 * How far along the path the line of light reaches: to the last lit house, or all the way to the
 * tower once the tower is lit. Zero while nothing is lit.
 */
export function litPathLength(layout: IslandLayout, lit: number, towerLit: boolean): number {
  if (towerLit) return layout.pathLen[layout.pathLen.length - 1]!;
  const count = Math.min(Math.max(Math.floor(lit), 0), layout.houses.length);
  return count > 0 ? layout.houses[count - 1]!.station : 0;
}
