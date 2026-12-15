import { describe, expect, it } from 'vitest';
import { GLINTS, NightSchedule, TWINKLES, glintSpots, lampRoomBox, paintBackdrop, skyFrame, starsFor, twinkleStars } from '../../../src/game/board/backdrop';
import type { NightKey, SkyFrame } from '../../../src/game/board/backdrop';
import { fingerprint, recordingContext } from '../game-island/recordingContext';
import type { Op } from '../game-island/recordingContext';

/** The six stages of Appendix A (DESIGN-HOOK-FINAL, H2), CSS px, with the frame the design gives each. */
const STAGES: { name: string; width: number; height: number; mode: SkyFrame['mode']; horizon: number; towerX: number; towerH: number; lampY: number }[] = [
  { name: 'phone 390x569', width: 390, height: 569, mode: 'over', horizon: 108, towerX: 312, towerH: 99, lampY: 31 },
  { name: 'panel 760x545', width: 760, height: 545, mode: 'beside', horizon: 104, towerX: 700, towerH: 96, lampY: 29 },
  { name: 'portal column 1280x445', width: 1280, height: 445, mode: 'beside', horizon: 85, towerX: 1090, towerH: 78, lampY: 24 },
  { name: 'portal rail 912x720', width: 912, height: 720, mode: 'beside', horizon: 137, towerX: 814, towerH: 112, lampY: 50 },
  { name: 'portal rail 592x540', width: 592, height: 540, mode: 'over', horizon: 103, towerX: 452, towerH: 95, lampY: 29 },
  { name: 'phone sideways 489x390', width: 489, height: 390, mode: 'short', horizon: 74, towerX: 460, towerH: 68, lampY: 21 },
];

const PHONE = skyFrame({ width: 390, height: 569 });

describe('skyFrame (H1, H2)', () => {
  it.each(STAGES)('gives the frame of Appendix A for the $name stage', (stage) => {
    const frame = skyFrame({ width: stage.width, height: stage.height });
    expect(frame.mode).toBe(stage.mode);
    expect(frame.horizon).toBe(stage.horizon);
    expect(frame.tower).toEqual({ x: stage.towerX, y: stage.horizon, height: stage.towerH });
    expect(frame.lamp).toEqual({ x: stage.towerX, y: stage.lampY });
    expect(frame.column.width).toBe(Math.min(stage.width, 520));
    expect(frame.column.left).toBe((stage.width - frame.column.width) / 2);
    expect(frame.width).toBe(stage.width);
    expect(frame.height).toBe(stage.height);
  });

  it('puts the moon over the column, or in the middle of the left margin when the tower stands beside it', () => {
    expect(PHONE.moon).toEqual({ x: 59, y: 49, r: 10 });
    const panel = skyFrame({ width: 760, height: 545 });
    expect(panel.moon).toEqual({ x: 60, y: 47, r: 9 });
    // The moon's radius stays between 7 and 14 px however tall the sky.
    expect(skyFrame({ width: 390, height: 230 }).moon.r).toBe(7);
    expect(skyFrame({ width: 1200, height: 1400 }).moon.r).toBe(14);
  });

  it('keeps the horizon and the tower inside their bounds', () => {
    expect(skyFrame({ width: 390, height: 120 }).horizon).toBe(44);
    expect(skyFrame({ width: 390, height: 2000 }).horizon).toBe(150);
    expect(skyFrame({ width: 390, height: 2000 }).tower.height).toBe(112);
    expect(skyFrame({ width: 390, height: 120 }).tower.height).toBe(40);
  });
});

describe('starsFor', () => {
  const stars = starsFor(PHONE);

  it('is the same every time: a fixed seed, no Math.random', () => {
    expect(starsFor(skyFrame({ width: 390, height: 569 }))).toEqual(stars);
  });

  it('gives about 90 stars over a phone, as many per pixel over a wider sky', () => {
    expect(stars.length).toBeGreaterThanOrEqual(80);
    expect(stars.length).toBeLessThanOrEqual(100);
    const panel = skyFrame({ width: 760, height: 545 });
    const perPixel = (frame: SkyFrame): number => starsFor(frame).length / (frame.width * frame.horizon);
    expect(perPixel(panel) / perPixel(PHONE)).toBeGreaterThan(0.85);
    expect(perPixel(panel) / perPixel(PHONE)).toBeLessThan(1.15);
  });

  it('keeps every star in the sky, within the sizes and the brightness of the design', () => {
    for (const star of stars) {
      expect(star.x).toBeGreaterThanOrEqual(0);
      expect(star.x).toBeLessThan(PHONE.width);
      expect(star.y).toBeGreaterThanOrEqual(0);
      expect(star.y).toBeLessThan(PHONE.horizon);
      expect(star.r).toBeGreaterThanOrEqual(0.6);
      expect(star.r).toBeLessThanOrEqual(1.6);
      expect(star.alpha).toBeGreaterThanOrEqual(0.25);
      expect(star.alpha).toBeLessThanOrEqual(0.8);
    }
  });

  it('leaves the moon clear by four of its radii, and has fewer and dimmer stars toward the horizon', () => {
    for (const star of stars) expect(Math.hypot(star.x - PHONE.moon.x, star.y - PHONE.moon.y)).toBeGreaterThanOrEqual(4 * PHONE.moon.r);
    const high = stars.filter((star) => star.y < PHONE.horizon / 2);
    const low = stars.filter((star) => star.y >= PHONE.horizon / 2);
    expect(high.length).toBeGreaterThan(low.length);
    const mean = (list: typeof stars): number => list.reduce((sum, star) => sum + star.alpha, 0) / list.length;
    expect(mean(high)).toBeGreaterThan(mean(low));
  });
});

describe('the twinkles and the glints (H1)', () => {
  it.each(STAGES)('twinkle over painted stars, clear of the tower ($name)', (stage) => {
    const frame = skyFrame({ width: stage.width, height: stage.height });
    const stars = starsFor(frame);
    const twinkles = twinkleStars(frame, stars);
    expect(twinkles).toHaveLength(TWINKLES);
    for (const star of twinkles) {
      expect(stars).toContainEqual(star);
      expect(star.y).toBeLessThan(frame.horizon);
      const nearTower = Math.abs(star.x - frame.tower.x) <= frame.tower.height * 0.36 && star.y >= frame.tower.y - frame.tower.height * 1.05;
      expect(nearTower).toBe(false);
    }
    // The brightest of those left: no star outside the tower's box outshines the dimmest twinkle.
    const dimmest = Math.min(...twinkles.map((star) => star.alpha * star.r));
    const others = stars.filter((star) => !twinkles.includes(star) && !(Math.abs(star.x - frame.tower.x) <= frame.tower.height * 0.36 && star.y >= frame.tower.y - frame.tower.height * 1.05));
    for (const star of others) expect(star.alpha * star.r).toBeLessThanOrEqual(dimmest);
  });

  it('glint on the moon path, under the moon and on the sea', () => {
    for (const stage of STAGES) {
      const frame = skyFrame({ width: stage.width, height: stage.height });
      const spots = glintSpots(frame);
      expect(spots).toHaveLength(GLINTS);
      for (const spot of spots) {
        expect(spot.y).toBeGreaterThan(frame.horizon);
        expect(spot.y).toBeLessThan(frame.height);
        expect(Math.abs(spot.x - frame.moon.x)).toBeLessThan(frame.height * 0.2);
      }
    }
  });
});

describe('paintBackdrop', () => {
  const paint = (frame: SkyFrame, highContrast: boolean, dpr = 2): Op[] => {
    const { ctx, ops } = recordingContext(frame.width * dpr, frame.height * dpr);
    paintBackdrop(ctx, frame, { highContrast, dpr });
    return ops;
  };

  it('paints the same picture every time (recorded draw calls)', () => {
    expect(fingerprint(paint(PHONE, false))).toEqual(fingerprint(paint(skyFrame({ width: 390, height: 569 }), false)));
    expect(fingerprint(paint(PHONE, true))).toEqual(fingerprint(paint(PHONE, true)));
    expect(fingerprint(paint(PHONE, true)).hash).not.toBe(fingerprint(paint(PHONE, false)).hash);
  });

  it('paints in CSS pixels on a canvas of the stage times the pixel ratio, from a cleared canvas', () => {
    const ops = paint(PHONE, false, 2);
    expect(ops[0]).toEqual({ op: 'call', name: 'setTransform', args: [2, 0, 0, 2, 0, 0] });
    expect(ops[1]).toEqual({ op: 'call', name: 'clearRect', args: [0, 0, 390, 569] });
  });

  it('paints the sky from the zenith to the haze at the horizon, then the sea from its top to the deep', () => {
    const ops = paint(PHONE, false);
    const gradients = ops.filter((op): op is Extract<Op, { op: 'set' }> => op.op === 'set' && op.name === 'fillStyle' && typeof op.value === 'object' && op.value !== null);
    const stops = gradients.map((op) => (op.value as { stops: [number, string][] }).stops);
    expect(stops[0]).toEqual([
      [0, 'rgba(4, 8, 15, 1)'],
      [0.7, 'rgba(11, 23, 41, 1)'],
      [1, 'rgba(28, 48, 80, 1)'],
    ]);
    const sea = stops.find((list) => list[0][1] === 'rgba(19, 37, 61, 1)')!;
    expect(sea[sea.length - 1]).toEqual([1, 'rgba(6, 13, 24, 1)']);
    // Sea at 45% of the stage height.
    expect(sea[1][0]).toBeCloseTo((0.45 * 569 - 108) / (569 - 108), 6);
  });

  it('outlines the moon in high contrast, 1.5 px of #e1e8ee, and uses the high-contrast night', () => {
    const ops = paint(PHONE, true);
    const sets = ops.filter((op) => op.op === 'set');
    expect(sets).toContainEqual({ op: 'set', name: 'lineWidth', value: 1.5 });
    expect(sets).toContainEqual({ op: 'set', name: 'strokeStyle', value: 'rgba(225, 232, 238, 1)' });
    const sky = sets.find((op) => op.op === 'set' && op.name === 'fillStyle' && typeof op.value === 'object')!;
    expect((sky as { value: { stops: [number, string][] } }).value.stops[0]).toEqual([0, 'rgba(0, 0, 0, 1)']);
  });

  /** Each row of swell as painted: its first arc's height, its alpha, its line width and how many arcs it has. */
  const swellRows = (ops: Op[]): { y: number; alpha: number; width: number; arcs: number }[] => {
    const swell = 'rgba(42, 69, 104, ';
    const rows: { y: number; alpha: number; width: number; arcs: number }[] = [];
    let width = 1;
    ops.forEach((op, i) => {
      if (op.op === 'set' && op.name === 'lineWidth') width = op.value as number;
      if (op.op !== 'set' || op.name !== 'strokeStyle' || !String(op.value).startsWith(swell)) return;
      const end = ops.findIndex((next, j) => j > i && next.op === 'call' && next.name === 'stroke');
      const path = ops.slice(i + 1, end);
      const first = path.find((next) => next.op === 'call' && next.name === 'moveTo') as Extract<Op, { op: 'call' }>;
      const arcs = path.filter((next) => next.op === 'call' && next.name === 'quadraticCurveTo').length;
      rows.push({ y: first.args[1] as number, alpha: Number(String(op.value).slice(swell.length, -1)), width, arcs });
    });
    return rows;
  };

  it('lays the swell in rows as the mock does: 2.6 px under the horizon, each gap 1.085 times the last, one stroke a row', () => {
    const rows = swellRows(paint(PHONE, false));
    expect(rows).toHaveLength(34);
    expect(rows[0].y).toBe(PHONE.horizon + 3);
    for (let i = 1; i < rows.length; i++) expect(rows[i].y - rows[i - 1].y).toBeCloseTo(2.6 * 1.085 ** (i - 1), 6);
    for (const row of rows) {
      // Finer near the horizon, wider toward the viewer; a few arcs a row, each row its own brightness.
      const depth = (row.y - PHONE.horizon) / (PHONE.height - PHONE.horizon);
      expect(row.width).toBeCloseTo(0.8 + 1.2 * depth, 6);
      expect(row.alpha).toBeGreaterThanOrEqual(0.28);
      expect(row.alpha).toBeLessThanOrEqual(0.7);
      expect(row.arcs).toBeGreaterThanOrEqual(3);
      expect(row.arcs).toBeLessThanOrEqual(7);
    }
    // High contrast keeps the rows and quiets every one of them to 0.2.
    expect(swellRows(paint(PHONE, true)).map((row) => row.alpha)).toEqual(rows.map(() => 0.2));
  });

  it('paints the far tower in muted colours of its own, so the board stays the brightest thing on the stage', () => {
    const tower = (highContrast: boolean): unknown[] => {
      const ops = paint(PHONE, highContrast);
      // The island's tower painter starts at the rock under the tower, an ellipse.
      const from = ops.findIndex((op) => op.op === 'call' && op.name === 'ellipse');
      return ops
        .slice(from - 3)
        .filter((op) => op.op === 'set' && (op.name === 'fillStyle' || op.name === 'strokeStyle'))
        .slice(0, 7)
        .map((op) => (op as { value: unknown }).value);
    };
    // Rock, edge, body, bands, door, gallery, the dark lamp room.
    expect(tower(false)).toEqual([
      'rgba(18,31,51,1)',
      'rgba(88,117,154,0.9)',
      'rgba(45,68,98,1)',
      'rgba(16,28,46,1)',
      'rgba(25,38,55,1)',
      'rgba(16,28,46,1)',
      'rgba(66,95,132,1)',
    ]);
    // High contrast outlines it in the moon's colour.
    expect(tower(true)[1]).toBe('rgba(225,232,238,1)');
  });

  it('paints the lamp room as dark glass over the one the tower painter drew: the unlit lamp reads dark (H4)', () => {
    for (const highContrast of [false, true]) {
      const ops = paint(PHONE, highContrast);
      const rects = ops.flatMap((op, i) => (op.op === 'call' && op.name === 'rect' ? [i] : []));
      // The tower painter's lamp room is its last box; the dark glass is the next one, the same box.
      const [drawn, dark] = rects.slice(-2).map((i) => (ops[i] as Extract<Op, { op: 'call' }>).args as number[]);
      const box = lampRoomBox(PHONE.tower);
      [box.x, box.y, box.w, box.h].forEach((value, i) => {
        expect(drawn![i]).toBeCloseTo(value, 9);
        expect(dark![i]).toBe(value);
      });
      const after = ops.slice(rects[rects.length - 1]);
      const fill = after.find((op) => op.op === 'set' && op.name === 'fillStyle') as { value: unknown };
      // The grooves' dark blue (the mock's lamp glass), black in high contrast; then the outline and the glazing bar.
      expect(fill.value).toBe(highContrast ? 'rgba(0, 0, 0, 1)' : 'rgba(21, 35, 58, 1)');
      expect(after.filter((op) => op.op === 'call' && op.name === 'fill')).toHaveLength(1);
      expect(after.filter((op) => op.op === 'call' && op.name === 'stroke')).toHaveLength(2);
      const stroke = after.find((op) => op.op === 'set' && op.name === 'strokeStyle') as { value: unknown };
      // The far tower's outline: #e1e8ee in high contrast, as the tower painter draws it.
      expect(stroke.value).toBe(highContrast ? 'rgba(225, 232, 238, 1)' : 'rgba(88, 117, 154, 0.9)');
    }
  });

  it('is cheap: a few hundred draw calls at most, whatever the stage', () => {
    for (const stage of STAGES) {
      const ops = paint(skyFrame({ width: stage.width, height: stage.height }), false);
      const draws = ops.filter((op) => op.op === 'call' && (op.name === 'fill' || op.name === 'stroke' || op.name === 'fillRect')).length;
      expect(draws).toBeLessThan(300);
    }
  });
});

describe('NightSchedule: when the night is painted', () => {
  /** A schedule with a hand-run animation frame and a list of what it painted. */
  function schedule(): { night: NightSchedule; painted: NightKey[]; frames: (() => void)[]; runFrame: () => void } {
    const painted: NightKey[] = [];
    const frames: (() => void)[] = [];
    const night = new NightSchedule(
      (run) => frames.push(run),
      (key) => painted.push(key),
    );
    return { night, painted, frames, runFrame: () => frames.splice(0).forEach((run) => run()) };
  }
  const PHONE_KEY: NightKey = { width: 390, height: 569, dpr: 2, highContrast: false };

  it('paints nothing before the first board takes input, then once, on the next animation frame', () => {
    const { night, painted, frames, runFrame } = schedule();
    night.want(PHONE_KEY);
    runFrame();
    expect(painted).toEqual([]);
    expect(night.shown).toBe(false);
    night.allow();
    expect(painted).toEqual([]);
    expect(frames).toHaveLength(1);
    runFrame();
    expect(painted).toEqual([PHONE_KEY]);
    expect(night.shown).toBe(true);
  });

  it('paints once per animation frame in a storm of resizes, the last size', () => {
    const { night, painted, frames, runFrame } = schedule();
    night.allow();
    for (let i = 0; i < 30; i++) night.want({ ...PHONE_KEY, width: 380 + i });
    expect(frames).toHaveLength(1);
    runFrame();
    expect(painted).toEqual([{ ...PHONE_KEY, width: 409 }]);
    for (let i = 0; i < 30; i++) night.want({ ...PHONE_KEY, height: 500 + i });
    runFrame();
    expect(painted).toHaveLength(2);
    expect(painted[1]).toEqual({ ...PHONE_KEY, height: 529 });
  });

  it('does not paint again for the night it has: a restart, a new board or a tab change asks for nothing new', () => {
    const { night, painted, frames, runFrame } = schedule();
    night.allow();
    night.want(PHONE_KEY);
    runFrame();
    for (let i = 0; i < 10; i++) night.want({ ...PHONE_KEY });
    night.allow();
    expect(frames).toHaveLength(0);
    runFrame();
    expect(painted).toHaveLength(1);
  });

  it('paints again for high contrast and for a new pixel ratio', () => {
    const { night, painted, runFrame } = schedule();
    night.allow();
    night.want(PHONE_KEY);
    runFrame();
    night.want({ ...PHONE_KEY, highContrast: true });
    runFrame();
    night.want({ ...PHONE_KEY, highContrast: true, dpr: 1 });
    runFrame();
    expect(painted.map((key) => [key.highContrast, key.dpr])).toEqual([
      [false, 2],
      [true, 2],
      [true, 1],
    ]);
  });

  it('skips a frame whose size went back to the night already painted, and paints nothing once stopped', () => {
    const { night, painted, frames, runFrame } = schedule();
    night.allow();
    night.want(PHONE_KEY);
    runFrame();
    night.want({ ...PHONE_KEY, width: 400 });
    night.want(PHONE_KEY);
    runFrame();
    expect(painted).toHaveLength(1);
    night.want({ ...PHONE_KEY, width: 400 });
    night.stop();
    runFrame();
    night.want({ ...PHONE_KEY, width: 410 });
    expect(frames).toHaveLength(0);
    expect(painted).toHaveLength(1);
  });
});
