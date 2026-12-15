import { describe, expect, it } from 'vitest';
import { skyFrame } from '../../../src/game/board/backdrop';
import {
  BEAM_TILT,
  DIM_MS,
  HALO_PX,
  LampState,
  SETTLED_HAZE,
  SETTLED_PATH,
  SETTLED_PATH_HIGH_CONTRAST,
  glintTiming,
  haloAlpha,
  haloRadius,
  haloScale,
  lampAlpha,
  lampLook,
  lampRoomSize,
  lightPlan,
  litShare,
  paintGlint,
  paintHalo,
  paintHaze,
  paintLampRing,
  paintLampRoom,
  paintPath,
  paintTwinkle,
  twinkleTiming,
} from '../../../src/game/board/lamp';
import { PALETTE } from '../../../src/game/palette';
import { fingerprint, recordingContext } from '../game-island/recordingContext';
import type { Op } from '../game-island/recordingContext';

/**
 * The far lighthouse (H4) without the engine: the lamp's maths, the rule of a new board's dimming,
 * where its sprites stand and the pictures of its six textures. lighthouse.ts only shows these;
 * wiring.test.ts checks that the scene feeds it every step, undo and new board.
 */

const close = (value: number, expected: number): void => expect(value).toBeCloseTo(expected, 6);

describe('the lamp for the lanterns lit (H4)', () => {
  it('counts the share of lanterns lit, a board without lanterns as dark', () => {
    expect(litShare(0, 2)).toBe(0);
    expect(litShare(1, 2)).toBe(0.5);
    expect(litShare(2, 2)).toBe(1);
    expect(litShare(0, 0)).toBe(0);
    expect(litShare(3, 2)).toBe(1);
  });

  it('glows dim when dark and full when every lantern is lit', () => {
    close(lampAlpha(0), 0.15);
    close(lampAlpha(0.5), 0.575);
    close(lampAlpha(1), 1);
  });

  it('grows its halo from 0.6 to 1 of 0.35 tower heights, with no halo at all while dark', () => {
    close(haloRadius(99, 0), 20.79);
    close(haloRadius(99, 0.5), 27.72);
    close(haloRadius(99, 1), 34.65);
    expect(haloAlpha(0, false)).toBe(0);
    expect(haloAlpha(0, true)).toBe(0);
    close(haloAlpha(0.5, false), 0.525);
    close(haloAlpha(1, false), 0.8);
    close(haloAlpha(1, true), 0.9);
  });

  it('scales the 64 px halo frame to that radius at the pixel ratio', () => {
    expect(HALO_PX).toBe(64);
    close(haloScale(99, 2, 1), (2 * 34.65 * 2) / 64);
    close(haloScale(99, 1, 0), (2 * 20.79) / 64);
  });

  it('in high contrast shows a dark lamp room as its outline alone, so lit and dark differ by shape', () => {
    expect(lampLook(0, true, false).lamp).toBe(0);
    close(lampLook(0, false, false).lamp, 0.15);
    close(lampLook(0.5, true, false).lamp, 0.575);
  });

  it('hides the haze and the path unless the lamp burns for a lit board looked back on', () => {
    expect(lampLook(1, false, false)).toMatchObject({ haze: 0, path: 0, hazeShown: false, pathShown: false });
    expect(lampLook(1, false, true)).toMatchObject({ haze: SETTLED_HAZE, path: SETTLED_PATH, hazeShown: true, pathShown: true });
    // High contrast keeps the path a little brighter and has no haze.
    expect(lampLook(1, true, true)).toMatchObject({ haze: 0, path: SETTLED_PATH_HIGH_CONTRAST, hazeShown: false, pathShown: true });
    expect([SETTLED_HAZE, SETTLED_PATH, SETTLED_PATH_HIGH_CONTRAST]).toEqual([0.12, 0.2, 0.25]);
  });
});

describe("LampState: a new board's dimming and its cancel rule (H4)", () => {
  /** Board 1 won at R: its lamp is full, and the beam is in the sky until R + 1400. */
  const R = 10_000;
  function afterWin(): LampState {
    const lamp = new LampState();
    lamp.jump(1);
    lamp.dim(0, R + 1400);
    return lamp;
  }

  it('keeps the lamp full while the beam is out, then dims it to the new board over DIM_MS', () => {
    const lamp = afterWin();
    expect(DIM_MS).toBe(600);
    expect(lamp.at(R)).toBe(1);
    expect(lamp.at(R + 1400)).toBe(1);
    close(lamp.at(R + 1700), 0.5);
    expect(lamp.at(R + 2000)).toBe(0);
    expect(lamp.dimmingAt(R + 1999)).toBe(true);
    expect(lamp.dimmingAt(R + 2000)).toBe(false);
  });

  it('a lantern lit at R + 1500 on board 2 leaves the lamp at 1/2, with no dimming afterwards', () => {
    const lamp = afterWin();
    expect(lamp.dimmingAt(R + 1500)).toBe(true);
    expect(lamp.play(litShare(1, 2))).toBe(true);
    for (const t of [R + 1500, R + 1700, R + 2000, R + 5000]) expect(lamp.at(t)).toBe(0.5);
    expect(lamp.dimmingAt(R + 1600)).toBe(false);
    expect(lamp.dimmingLeft(R + 1600)).toBe(0);
  });

  it('a step or an undo before the dimming starts cancels it, and the lamp follows the board from then on', () => {
    const lamp = afterWin();
    expect(lamp.play(0)).toBe(true);
    expect(lamp.dimmingAt(R + 1400)).toBe(false);
    expect(lamp.at(R + 1450)).toBe(0);
    // A later play finds no dimming to cancel.
    expect(lamp.play(0.5)).toBe(false);
    expect(lamp.at(R + 1450)).toBe(0.5);
  });

  it('tells how much of a running dimming is left, and nothing of one still waiting', () => {
    const lamp = afterWin();
    expect(lamp.dimmingLeft(R + 1000)).toBe(0);
    expect(lamp.dimmingLeft(R + 1400)).toBe(600);
    expect(lamp.dimmingLeft(R + 1850)).toBe(150);
    expect(lamp.dimmingLeft(R + 2400)).toBe(0);
  });

  it('a restored or looked-back board jumps: no dimming at all', () => {
    const lamp = afterWin();
    lamp.jump(0.25);
    expect(lamp.dimmingAt(R + 1500)).toBe(false);
    expect(lamp.at(R)).toBe(0.25);
  });
});

describe('where the light stands (H4, H14)', () => {
  const frame = skyFrame({ width: 390, height: 569 });

  it('roots the lamp, the halo and the beams in the lamp room, in device pixels', () => {
    const plan = lightPlan(frame, { width: 780, height: 1138, dpr: 2 });
    expect(plan.lamp).toEqual({ x: 624, y: 62 });
    expect(plan.beam).toMatchObject({ x: 624, y: 62, h: 99 });
    close(plan.beam.w, 1.1 * 780);
    close(plan.beam.tilt, (2 * Math.PI) / 180);
    expect(BEAM_TILT).toBeGreaterThan(0);
  });

  it('lays the haze along the horizon and hangs the path from it under the lamp', () => {
    const plan = lightPlan(frame, { width: 780, height: 1138, dpr: 2 });
    expect(plan.haze).toEqual({ x: 390, y: 216, w: 780, h: 0.3 * 216 });
    expect(plan.path.x).toBe(624);
    expect(plan.path.y).toBe(216);
    close(plan.path.w, 99);
    close(plan.path.h, 0.55 * (569 - 108) * 2);
  });

  it('sizes the lamp room from the tower, painted at the size it is shown', () => {
    expect(lampRoomSize(99, 2)).toEqual({ w: 36, h: 24 });
    expect(lampRoomSize(99, 1)).toEqual({ w: 18, h: 12 });
    expect(lampRoomSize(10, 1)).toEqual({ w: 4, h: 3 });
  });
});

describe("the light's pictures", () => {
  function record(paint: (ctx: CanvasRenderingContext2D) => void): Op[] {
    const { ctx, ops } = recordingContext(256, 128);
    paint(ctx);
    return ops;
  }
  const strokes = (ops: Op[]): string[] => ops.filter((op): op is Extract<Op, { op: 'set' }> => op.op === 'set' && op.name === 'strokeStyle').map((op) => String(op.value));

  it('are the same every time', () => {
    const painters: ((ctx: CanvasRenderingContext2D) => void)[] = [
      (ctx) => paintHalo(ctx, 0, 0, 64, PALETTE.amber),
      (ctx) => paintLampRoom(ctx, 66, 0, 36, 24, PALETTE.light),
      (ctx) => paintLampRing(ctx, 104, 0, 36, 24, 3, PALETTE.moon),
      (ctx) => paintHaze(ctx, 64, 16, PALETTE.ember),
      (ctx) => paintPath(ctx, 32, 128, PALETTE.amber),
      (ctx) => paintTwinkle(ctx, 16, PALETTE.moon),
      (ctx) => paintGlint(ctx, 32, 8, PALETTE.moon),
    ];
    for (const paint of painters) expect(fingerprint(record(paint))).toEqual(fingerprint(record(paint)));
  });

  it('paint the lamp room in #ffd58f and its high-contrast outline 1.5 CSS px of #e1e8ee', () => {
    const room = record((ctx) => paintLampRoom(ctx, 0, 0, 36, 24, PALETTE.light));
    expect(room).toContainEqual({ op: 'set', name: 'fillStyle', value: 'rgba(255, 213, 143, 1)' });
    const ring = record((ctx) => paintLampRing(ctx, 0, 0, 36, 24, 3, PALETTE.moon));
    expect(ring).toContainEqual({ op: 'set', name: 'lineWidth', value: 3 });
    expect(strokes(ring)).toEqual(['rgba(225, 232, 238, 1)']);
    // The stroke lies inside the frame, so no half of it is cut off at the frame's edge.
    expect(ring).toContainEqual({ op: 'call', name: 'strokeRect', args: [1.5, 1.5, 33, 21] });
  });

  it('fade the light path toward the viewer', () => {
    const alphas = strokes(record((ctx) => paintPath(ctx, 32, 128, PALETTE.amber))).map((style) => Number(/, ([\d.]+)\)$/.exec(style)?.[1]));
    expect(alphas.length).toBeGreaterThan(20);
    for (let i = 1; i < alphas.length; i++) expect(alphas[i]).toBeLessThan(alphas[i - 1] ?? 1);
    expect(alphas[alphas.length - 1]).toBeLessThan(0.1);
  });

  it('clear their own canvas before a stretched texture is painted', () => {
    for (const paint of [(ctx: CanvasRenderingContext2D) => paintHaze(ctx, 64, 16, PALETTE.ember), (ctx: CanvasRenderingContext2D) => paintGlint(ctx, 16, 4, PALETTE.moon)]) {
      expect(record(paint)[0]).toEqual({ op: 'call', name: 'clearRect', args: expect.any(Array) as unknown });
    }
  });
});

describe('what moves in the night (H1)', () => {
  it('seven twinkles, each breathing over its own period between 2.3 and 4.1 s, none in step', () => {
    const timings = Array.from({ length: 7 }, (_, i) => twinkleTiming(i));
    for (const { duration, delay } of timings) {
      expect(2 * duration).toBeGreaterThanOrEqual(2300);
      expect(2 * duration).toBeLessThanOrEqual(4100);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThan(1700);
    }
    expect(new Set(timings.map((t) => t.duration)).size).toBe(7);
    expect(new Set(timings.map((t) => t.delay)).size).toBe(7);
  });

  it('three glints, each with its own period and pause', () => {
    const timings = [0, 1, 2].map(glintTiming);
    expect(new Set(timings.map((t) => t.duration)).size).toBe(3);
    expect(new Set(timings.map((t) => t.repeatDelay)).size).toBe(3);
    expect(new Set(timings.map((t) => t.delay)).size).toBe(3);
  });
});
