import { describe, expect, it } from 'vitest';
import { lampRoomBox, skyFrame } from '../../../src/game/board/backdrop';
import {
  BEAM_ALPHA,
  BEAM_ALPHA_HIGH_CONTRAST,
  BEAM_FACING,
  BEAM_IN_MS,
  BEAM_OUT_MS,
  BEAM_REST,
  BEAM_REST_HIGH_CONTRAST,
  BEAM_TILT,
  DIM_MS,
  HALO_FLARE,
  HALO_PX,
  IGNITE_COOL_MS,
  IGNITE_HALO_MS,
  IGNITE_HOT_MS,
  LampState,
  PATH_PEAK_HIGH_CONTRAST,
  RISE_SHARE,
  SETTLED_HAZE,
  SETTLED_PATH,
  SETTLED_PATH_HIGH_CONTRAST,
  beamRotation,
  beamStrength,
  beamTurn,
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
  haloFlare,
  restingBeam,
  riseAndSettle,
  twinkleTiming,
  winLight,
} from '../../../src/game/board/lamp';
import { PALETTE } from '../../../src/game/palette';
import { fingerprint, recordingContext } from '../game-island/recordingContext';
import type { Op } from '../game-island/recordingContext';

/**
 * The far lighthouse (H4) without the engine: the lamp's maths, the rule of a new board's dimming,
 * where its sprites stand, the pictures of its six textures and the win's light on its clock (H14). lighthouse.ts only shows these;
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

  it('sizes the lamp room from the tower, painted at the size it is shown: the room the night paints dark, to the nearest pixel (LOOK-4)', () => {
    // lampRoomBox: 0.156 x 0.165 of the tower's height.
    expect(lampRoomSize(99, 2)).toEqual({ w: 31, h: 33 });
    expect(lampRoomSize(99, 1)).toEqual({ w: 15, h: 16 });
    expect(lampRoomSize(112, 3)).toEqual({ w: 52, h: 55 });
    expect(lampRoomSize(10, 1)).toEqual({ w: 3, h: 3 });
  });

  it('fills the lamp room the night paints dark with the full lamp: centred on it, every edge within half a device pixel of its edge (LOOK-4)', () => {
    const stages = [
      { css: { width: 390, height: 569 }, dpr: 2 },
      { css: { width: 390, height: 569 }, dpr: 1 },
      { css: { width: 390, height: 844 }, dpr: 3 },
      { css: { width: 760, height: 545 }, dpr: 2 },
      { css: { width: 844, height: 390 }, dpr: 2.625 },
    ];
    for (const { css, dpr } of stages) {
      const night = skyFrame(css);
      const box = lampRoomBox(night.tower);
      const { room, lamp } = lightPlan(night, { width: css.width * dpr, height: css.height * dpr, dpr });
      expect(room).toMatchObject(lampRoomSize(night.tower.height, dpr));
      expect(Math.abs(room.x - room.w / 2 - box.x * dpr)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(room.x + room.w / 2 - (box.x + box.w) * dpr)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(room.y - room.h / 2 - box.y * dpr)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(room.y + room.h / 2 - (box.y + box.h) * dpr)).toBeLessThanOrEqual(0.5);
      // The lamp, the halo's centre and the beams' root, stays in the room it fills.
      close(lamp.x, room.x);
      expect(lamp.y).toBeGreaterThan(room.y - room.h / 2);
      expect(lamp.y).toBeLessThan(room.y + room.h / 2);
    }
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

describe("the win's light, on the lamp's clock from R (H14, design Appendix C)", () => {
  /** Times through a window, 1 ms apart. */
  const through = (from: number, until: number): number[] => Array.from({ length: until - from + 1 }, (_, i) => from + i);

  it('ignites the lamp white for 120 ms, cools it over 200 ms, and brings the halo to full in 200 ms', () => {
    expect([IGNITE_HOT_MS, IGNITE_COOL_MS, IGNITE_HALO_MS]).toEqual([120, 200, 200]);
    expect([0, 60, 119].map((t) => winLight(t, false).hot)).toEqual([1, 1, 1]);
    close(winLight(220, false).hot, 0.5);
    expect([320, 1000].map((t) => winLight(t, false).hot)).toEqual([0, 0]);
    expect(winLight(0, false).grown).toBe(0);
    close(winLight(100, false).grown, Math.SQRT1_2);
    expect([200, 1400].map((t) => winLight(t, false).grown)).toEqual([1, 1]);
  });

  it('turns the beam from pointing right to pointing left, slowly at both ends, facing the player half way', () => {
    expect(beamTurn(0)).toBe(1);
    close(beamTurn(675), 0);
    close(beamTurn(1350), -1);
    const turns = through(0, 1350).map(beamTurn);
    for (let i = 1; i < turns.length; i++) expect(turns[i]).toBeLessThanOrEqual(turns[i - 1] + 1e-12);
    // Its first and last 50 ms move it less than one hundredth of the way.
    expect(1 - beamTurn(50)).toBeLessThan(0.01);
    expect(beamTurn(1300) + 1).toBeLessThan(0.01);
  });

  it('brings the beam in over 150 ms and takes it out over the last 300, nothing outside its sweep', () => {
    expect([BEAM_IN_MS, BEAM_OUT_MS]).toEqual([150, 300]);
    expect([-10, 0, Number.NaN, 1350, 2000].map(beamStrength)).toEqual([0, 0, 0, 0, 0]);
    close(beamStrength(75), 0.5);
    expect([150, 600, 1050].map(beamStrength)).toEqual([1, 1, 1]);
    close(beamStrength(1200), 0.5);
  });

  it('shows the front beam at 0.55 and the back at 0.25 at their brightest, 0.7 and 0.35 in high contrast', () => {
    expect(BEAM_ALPHA).toEqual({ front: 0.55, back: 0.25 });
    expect(BEAM_ALPHA_HIGH_CONTRAST).toEqual({ front: 0.7, back: 0.35 });
    const mid = winLight(600, false);
    expect([mid.front, mid.back]).toEqual([0.55, 0.25]);
    const high = winLight(600, true);
    expect([high.front, high.back]).toEqual([0.7, 0.35]);
    // R + 125: half way in.
    close(winLight(125, false).front, 0.275);
  });

  it('flares the halo to 1.3 while the beam faces the player, one smooth rise and fall', () => {
    expect([BEAM_FACING, HALO_FLARE]).toEqual([0.2, 1.3]);
    expect([1, 0.5, 0.2, -0.2, -1].map(haloFlare)).toEqual([1, 1, 1, 1, 1]);
    expect(haloFlare(0)).toBe(1.3);
    close(haloFlare(0.1), haloFlare(-0.1));
    const flares = through(0, 1400).map((t) => winLight(t, false).flare);
    const top = flares.indexOf(Math.max(...flares));
    close(flares[top], 1.3);
    // Facing the player at R + 50 + 675.
    expect(Math.abs(top - 725)).toBeLessThanOrEqual(1);
    for (let i = 1; i <= top; i++) expect(flares[i]).toBeGreaterThanOrEqual(flares[i - 1] - 1e-12);
    for (let i = top + 1; i < flares.length; i++) expect(flares[i]).toBeLessThanOrEqual(flares[i - 1] + 1e-12);
    expect([flares[0], flares[1400]]).toEqual([1, 1]);
  });

  it('never points a beam above the lamp: its far end is level with it or lower, whichever way it points', () => {
    close(BEAM_TILT, (2 * Math.PI) / 180);
    for (const turn of [1, 0.5, 0.01, 0, -0.01, -0.5, -1]) {
      // A beam shown at scaleX `turn` (origin at the lamp) has its far end at y = turn * sin(rotation) times its length.
      expect(turn * Math.sin(beamRotation(turn))).toBeGreaterThanOrEqual(0);
      expect(Math.abs(beamRotation(turn))).toBe(BEAM_TILT);
    }
    // The back beam points the other way, at -turn.
    for (const t of through(50, 1400)) {
      const turn = winLight(t, false).turn;
      expect(-turn * Math.sin(beamRotation(-turn))).toBeGreaterThanOrEqual(0);
    }
  });

  it('rises once and settles once: up over the first 40 % of a window, down to where it rests by its end', () => {
    expect(RISE_SHARE).toBe(0.4);
    expect([riseAndSettle(100, 100, 700, 0.22, 0.12), riseAndSettle(Number.NaN, 100, 700, 0.22, 0.12)]).toEqual([0, 0]);
    close(riseAndSettle(340, 100, 700, 0.22, 0.12), 0.22);
    expect([riseAndSettle(700, 100, 700, 0.22, 0.12), riseAndSettle(3000, 100, 700, 0.22, 0.12)]).toEqual([0.12, 0.12]);
    const curve = through(100, 700).map((t) => riseAndSettle(t, 100, 700, 0.22, 0.12));
    const top = curve.indexOf(Math.max(...curve));
    expect(top).toBe(240);
    for (let i = 1; i <= top; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
    for (let i = top + 1; i < curve.length; i++) expect(curve[i]).toBeLessThanOrEqual(curve[i - 1] + 1e-12);
  });

  it('warms the horizon to 0.22 at R + 340 and leaves it at 0.12; none in high contrast', () => {
    close(winLight(340, false).haze, 0.22);
    expect(winLight(700, false).haze).toBe(SETTLED_HAZE);
    for (const t of [0, 340, 700, 1400]) expect(winLight(t, true).haze).toBe(0);
  });

  it('rolls the path down the sea as it rises to 0.4 at R + 520 and leaves it at 0.2; 0.45 and 0.25 in high contrast', () => {
    close(winLight(520, false).path, 0.4);
    expect(winLight(1000, false).path).toBe(SETTLED_PATH);
    expect(PATH_PEAK_HIGH_CONTRAST).toBe(0.45);
    close(winLight(520, true).path, 0.45);
    expect(winLight(1000, true).path).toBe(SETTLED_PATH_HIGH_CONTRAST);
    expect(winLight(200, false).reach).toBe(0);
    close(winLight(360, false).reach, Math.SQRT1_2);
    expect([520, 1400].map((t) => winLight(t, false).reach)).toEqual([1, 1]);
  });

  it('ends as a burning lamp is kept: no beam, the haze and the path at rest', () => {
    const end = winLight(1400, false);
    expect([end.hot, end.grown, end.flare, end.front, end.back]).toEqual([0, 1, 1, 0, 0]);
    const look = lampLook(1, false, true);
    expect([end.haze, end.path]).toEqual([look.haze, look.path]);
    const high = winLight(1400, true);
    expect([high.haze, high.path]).toEqual([lampLook(1, true, true).haze, lampLook(1, true, true).path]);
  });

  it('with reduced motion rests the beam toward the island: in over 300 ms, out by 1400 ms, 0.35 (0.45 in high contrast)', () => {
    expect([BEAM_REST, BEAM_REST_HIGH_CONTRAST]).toEqual([0.35, 0.45]);
    expect([0, 1400, 2000, Number.NaN].map((t) => restingBeam(t, false))).toEqual([0, 0, 0, 0]);
    close(restingBeam(150, false), 0.175);
    expect([300, 700, 1100].map((t) => restingBeam(t, false))).toEqual([0.35, 0.35, 0.35]);
    close(restingBeam(1250, false), 0.175);
    expect(restingBeam(700, true)).toBe(0.45);
  });
});
