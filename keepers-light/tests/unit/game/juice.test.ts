import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LevelRun } from '../../../src/core/run';
import {
  BEAM_FROM,
  BEAM_SWEEP_MS,
  BEAM_UNTIL,
  HAZE_FROM,
  HAZE_PEAK,
  HAZE_UNTIL,
  PATH_FROM,
  PATH_PEAK,
  PATH_UNTIL,
  QUIET_BEAM_UNTIL,
  QUIET_FADE_MS,
  SETTLED_HAZE,
  SETTLED_PATH,
  winLight,
} from '../../../src/game/board/lamp';
import {
  BOARD_BREATH,
  BOARD_BREATH_MS,
  BURST_EACH,
  CELEBRATE_AFTER,
  CELEBRATE_QUIET_MS,
  CHORD_AFTER_MS,
  COMET_ALPHAS,
  CORE_IN_MS,
  EMBER,
  FLARE_ALPHA,
  FLARE_FADE_MS,
  FLARE_FROM,
  FLARE_GROW_MS,
  FLARE_TO,
  GROW_MS,
  HEAD_SETTLE_FROM,
  HEAD_SETTLE_MS,
  HEAD_SWELL,
  HOLD_MS,
  LANTERN_EMBERS,
  LAST_WARM,
  MAX_PARTICLES,
  NUDGE_GAP_MS,
  NUDGE_GLOW,
  NUDGE_MS,
  NUDGE_PULSE,
  POOL_PASS_MS,
  POOL_SWELL,
  POOL_SWELL_MS,
  RESTART_GAP_MS,
  RESTART_NOTES,
  RETRACT_MS,
  RIPPLE_FROM,
  RIPPLE_MS,
  RIPPLE_TO,
  STAGGER_MAX_MS,
  STAGGER_MS,
  STRANDED_AFTER_MS,
  SWEEP_MAX_MS,
  SWEEP_TILE_MS,
  TILE_FLASH,
  TILE_FLASH_MS,
  TILE_POP_BACK,
  TILE_POP_FROM,
  TILE_POP_MS,
  TILE_QUIET_MS,
  TILE_SETTLE_MS,
  UNDO_FADE_MS,
  WASH_MS,
  burstShare,
  cueTime,
  nudgeAllowed,
  restartFigure,
  sweepMs,
  undoProgress,
  washTween,
  winPlan,
  winVoicing,
} from '../../../src/game/board/juice';
import type { Celebration } from '../../../src/game/contract';
import { openLevel } from './helpers';

type Interpolation = (values: number[], k: number) => number;

/**
 * Phaser's own rule for a tween whose values are a list: the function its TweenBuilder calls with
 * the config's `interpolation` (null when the config names none). With null the builder walks no
 * list: the tween runs from the first value straight to the last. Loaded by path, because the
 * engine as a whole needs a browser and this one file does not.
 */
const interpolationFor = createRequire(import.meta.url)(
  fileURLToPath(new URL('../../../node_modules/phaser/src/tweens/builders/GetInterpolationFunction.js', import.meta.url)),
) as (name: string | null) => Interpolation | null;

/** 'Sine.easeOut', as Phaser defines it. */
const sineOut = (progress: number): number => Math.sin((progress * Math.PI) / 2);

/** The value Phaser gives a tweened property at `progress` (0..1) of the tween, for a config from washTween. */
function played(values: number[], interpolation: string | null, progress: number): number {
  const walk = interpolationFor(interpolation);
  const eased = sineOut(progress);
  return walk ? walk(values, eased) : values[0] + (values[values.length - 1] - values[0]) * eased;
}

describe('burstShare', () => {
  it('gives every source the same share and never exceeds the cap in total', () => {
    for (let points = 1; points <= 30; points++) {
      for (const alive of [0, 5, 12, 40, 79, 80, 200]) {
        const each = burstShare(points, alive);
        expect(each).toBeGreaterThanOrEqual(0);
        expect(each).toBeLessThanOrEqual(BURST_EACH);
        expect(Number.isInteger(each)).toBe(true);
        if (each > 0) expect(alive + each * points).toBeLessThanOrEqual(MAX_PARTICLES);
      }
    }
  });

  it('caps a small board at the per-source limit', () => {
    expect(burstShare(2, 0)).toBe(BURST_EACH);
  });

  it('shares the cap out on a board with many lanterns', () => {
    expect(burstShare(9, 0)).toBe(8);
    expect(burstShare(9, 12)).toBe(7);
  });

  it('throws nothing when the air is full or there are no sources', () => {
    expect(burstShare(6, MAX_PARTICLES)).toBe(0);
    expect(burstShare(6, MAX_PARTICLES + 30)).toBe(0);
    expect(burstShare(0, 0)).toBe(0);
  });
});

describe('cueTime', () => {
  it('plays the first tile of a sample at once when nothing is waiting', () => {
    expect(cueTime(1000, 0, null)).toBe(1000);
  });

  it('spreads the later tiles of one sample out', () => {
    expect(cueTime(1000, 1, null)).toBe(1000 + STAGGER_MS);
    expect(cueTime(1000, 2, 1000 + STAGGER_MS)).toBe(1000 + 2 * STAGGER_MS);
  });

  it('never plays before a cue that was queued earlier', () => {
    const last = 1000 + 3 * STAGGER_MS;
    expect(cueTime(1010, 0, last)).toBe(last + STAGGER_MS);
  });

  it('never trails its step by more than the cap', () => {
    expect(cueTime(1000, 20, null)).toBe(1000 + STAGGER_MAX_MS);
    expect(cueTime(1000, 0, 1000 + STAGGER_MAX_MS)).toBe(1000 + STAGGER_MAX_MS);
  });

  it('keeps a whole fast swipe in order', () => {
    let last: number | null = null;
    const times: number[] = [];
    for (let batch = 0; batch < 8; batch++) {
      const at = cueTime(500, batch, last);
      times.push(at);
      if (at > 500) last = at;
    }
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThanOrEqual(times[i - 1]);
    expect(times[times.length - 1]).toBeLessThanOrEqual(500 + STAGGER_MAX_MS);
  });
});

describe('washTween (board-2)', () => {
  // Thirds are among the samples: with this ease the middle value is reached a third of the way in.
  const samples = Array.from({ length: 301 }, (_, i) => i / 300);

  it('names an interpolation, without which Phaser would skip the flash and the swell', () => {
    const wash = washTween(0.05, 0.06);
    expect(wash.interpolation).toBe('linear');
    expect(interpolationFor(wash.interpolation)).not.toBeNull();
    // The trap itself: the same lists with no interpolation never rise above where they end.
    expect(Math.max(...samples.map((p) => played(wash.alpha, null, p)))).toBeCloseTo(0.06, 6);
    expect(Math.max(...samples.map((p) => played(wash.scale, null, p)))).toBe(1);
  });

  it('flashes to the peak and settles at the target, as Phaser plays it', () => {
    // The warmth while drawing and when all is lit (H3): 0.05 and 0.06.
    const wash = washTween(0.05, 0.06);
    const alphas = samples.map((p) => played(wash.alpha, wash.interpolation, p));
    expect(alphas[0]).toBeCloseTo(0.05, 6);
    expect(Math.max(...alphas)).toBeCloseTo(0.28, 3);
    expect(alphas[alphas.length - 1]).toBeCloseTo(0.06, 6);
    const scales = samples.map((p) => played(wash.scale, wash.interpolation, p));
    expect(scales[0]).toBe(1);
    expect(Math.max(...scales)).toBeCloseTo(1.06, 3);
    expect(scales[scales.length - 1]).toBeCloseTo(1, 6);
  });

  it('is one soft swell: up once, a third of the way in, then down once', () => {
    for (const [from, target] of [[0.05, 0.06], [0, 0.06], [0.08, 0.1], [0.02, 0.1]] as const) {
      const wash = washTween(from, target);
      for (const values of [wash.alpha, wash.scale]) {
        const curve = samples.map((p) => played(values, wash.interpolation, p));
        const top = curve.indexOf(Math.max(...curve));
        expect(samples[top]).toBeCloseTo(1 / 3, 1);
        for (let i = 1; i <= top; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1] - 1e-9);
        for (let i = top + 1; i < curve.length; i++) expect(curve[i]).toBeLessThanOrEqual(curve[i - 1] + 1e-9);
      }
    }
  });

  it('never flashes past the cap, in either look, and never dips under where it starts or ends', () => {
    // The cap keeps the stone's texture showing through the flash (H3: WASH_FLASH 0.22, WASH_CAP 0.30).
    expect(washTween(0.08, 0.1).alpha).toEqual([0.08, 0.3, 0.1]);
    expect(washTween(0.05, 0.06).alpha[1]).toBeCloseTo(0.28, 9);
    expect(washTween(0.9, 0.06).alpha[1]).toBe(0.9);
    expect(washTween(0.1, 0.8).alpha[1]).toBe(0.8);
  });

  it('lasts as long as it always did', () => {
    expect(washTween(0.17, 0.36).duration).toBe(WASH_MS);
    expect(WASH_MS).toBe(460);
    expect(washTween(0.17, 0.36).ease).toBe('Sine.easeOut');
  });
});

/** Every way a win is played out (H15). */
const MODES: readonly Celebration[] = ['brief', 'watch', 'daily'];

describe('the win, moment by moment, from the last step (H14, H15, design Appendix C)', () => {
  it('gives the comet 28 ms a tile, keeper included, and never more than 600 ms', () => {
    expect([SWEEP_TILE_MS, SWEEP_MAX_MS]).toEqual([28, 600]);
    expect([9, 15, 16, 21, 22, 42].map(sweepMs)).toEqual([252, 420, 448, 588, 600, 600]);
    expect(sweepMs(1)).toBe(28);
    expect(sweepMs(0)).toBe(28);
  });

  it('holds once the line has arrived, 90 ms after the last step, for 120 ms: the head swells to 1.25, the last tile warms to 0.2', () => {
    expect([GROW_MS, HOLD_MS, HEAD_SWELL, LAST_WARM]).toEqual([90, 120, 1.25, 0.2]);
    for (const mode of MODES) {
      for (const cells of [2, 9, 42]) expect(winPlan(cells, mode, false)).toMatchObject({ hold: 90, sweep: 210 });
    }
  });

  it('plays the first board (nine tiles) as Appendix C does: R at 462, celebrated at 1562', () => {
    expect(winPlan(9, 'brief', false)).toEqual({ hold: 90, sweep: 210, tileMs: 28, resolve: 462, chord: null, swell: null, celebrated: 1562 });
  });

  it('plays a night of 16 tiles as Appendix C does: R at 658, every lantern together at 958, celebrated at 1958', () => {
    expect(winPlan(16, 'daily', false)).toEqual({ hold: 90, sweep: 210, tileMs: 28, resolve: 658, chord: 958, swell: 958, celebrated: 1958 });
  });

  it('plays a Night Watch board of 15 tiles as Appendix C does: R at 630, celebrated at 1030', () => {
    expect(winPlan(15, 'watch', false)).toEqual({ hold: 90, sweep: 210, tileMs: 28, resolve: 630, chord: null, swell: null, celebrated: 1030 });
  });

  it('caps a long line: the 42 tiles of a 6 x 7 night take 600 ms, the comet faster on each', () => {
    const plan = winPlan(42, 'daily', false);
    expect(plan.resolve).toBe(810);
    expect(plan.tileMs).toBeCloseTo(600 / 42, 9);
    expect(plan.chord).toBe(1110);
    expect(plan.celebrated).toBe(2110);
  });

  it('brings the comet to the end of the line exactly at R, whatever its length', () => {
    for (let cells = 2; cells <= 49; cells++) {
      const plan = winPlan(cells, 'brief', false);
      expect(plan.resolve).toBe(GROW_MS + HOLD_MS + Math.min(SWEEP_MAX_MS, SWEEP_TILE_MS * cells));
      expect((plan.sweep ?? -1) + plan.tileMs * cells).toBeCloseTo(plan.resolve, 9);
    }
  });

  it('sends celebrated R + 1100 after a brief win, R + 400 after a watch and R + 1300 after tonight, whatever the length', () => {
    expect(CELEBRATE_AFTER).toEqual({ brief: 1100, watch: 400, daily: 1300 });
    for (const cells of [2, 9, 15, 16, 21, 22, 30, 42, 49]) {
      const resolve = 210 + Math.min(600, 28 * cells);
      expect(MODES.map((mode) => winPlan(cells, mode, false).celebrated)).toEqual([resolve + 1100, resolve + 400, resolve + 1300]);
    }
  });

  it("rings every lantern together and swells every pool 300 ms after R, on tonight's puzzle only", () => {
    expect(CHORD_AFTER_MS).toBe(300);
    for (const cells of [9, 16, 42]) {
      const daily = winPlan(cells, 'daily', false);
      expect([daily.chord, daily.swell]).toEqual([daily.resolve + 300, daily.resolve + 300]);
      for (const mode of ['brief', 'watch'] as const) expect(winPlan(cells, mode, false)).toMatchObject({ chord: null, swell: null });
    }
  });

  it('sweeps the beam from R + 50 to R + 1400, warms the horizon from R + 100 to R + 700 and rolls the path down from R + 200 to R + 1000', () => {
    expect([BEAM_FROM, BEAM_UNTIL, BEAM_SWEEP_MS]).toEqual([50, 1400, 1350]);
    expect([HAZE_FROM, HAZE_UNTIL, HAZE_PEAK, SETTLED_HAZE]).toEqual([100, 700, 0.22, 0.12]);
    expect([PATH_FROM, PATH_UNTIL, PATH_PEAK, SETTLED_PATH]).toEqual([200, 1000, 0.4, 0.2]);
    // On the lamp's clock, which starts at R.
    for (const t of [0, 25, 50, 1400, 1500]) expect(winLight(t, false).front).toBe(0);
    for (const t of [51, 725, 1399]) expect(winLight(t, false).front).toBeGreaterThan(0);
    expect([winLight(100, false).haze, winLight(700, false).haze, winLight(5000, false).haze]).toEqual([0, SETTLED_HAZE, SETTLED_HAZE]);
    expect(winLight(101, false).haze).toBeGreaterThan(0);
    expect([winLight(200, false).path, winLight(1000, false).path, winLight(5000, false).path]).toEqual([0, SETTLED_PATH, SETTLED_PATH]);
    expect(winLight(201, false).path).toBeGreaterThan(0);
  });

  it('puts them on the clock of the last step of the first board: beam 512 to 1862, haze 562 to 1162, path 662 to 1462', () => {
    const r = winPlan(9, 'brief', false).resolve;
    expect([r + BEAM_FROM, r + BEAM_UNTIL]).toEqual([512, 1862]);
    expect([r + HAZE_FROM, r + HAZE_UNTIL]).toEqual([562, 1162]);
    expect([r + PATH_FROM, r + PATH_UNTIL]).toEqual([662, 1462]);
  });

  it('with reduced motion or minimal juice lights it all at once: no hold, no comet, the chord at the last step, celebrated after 250 ms in every mode', () => {
    expect(CELEBRATE_QUIET_MS).toBe(250);
    for (const mode of MODES) {
      for (const cells of [2, 9, 16, 42]) {
        const plan = winPlan(cells, mode, true);
        expect(plan).toEqual({ hold: null, sweep: null, tileMs: 0, resolve: 0, chord: mode === 'daily' ? 300 : null, swell: null, celebrated: 250 });
      }
    }
    // The lamp, the haze and the path come up over 300 ms; the beam rests toward the island until 1400 ms.
    expect([QUIET_FADE_MS, QUIET_BEAM_UNTIL]).toEqual([300, 1400]);
  });

  it('breathes the board out to 1.025 and back over 240 ms at R, and swells a pool to 1.25 as the comet passes it (200 ms) and on tonight (600 ms)', () => {
    expect([BOARD_BREATH, BOARD_BREATH_MS]).toEqual([1.025, 240]);
    expect([POOL_SWELL, POOL_PASS_MS, POOL_SWELL_MS]).toEqual([1.25, 200, 600]);
    expect(COMET_ALPHAS).toEqual([0.9, 0.5, 0.25]);
  });
});

describe('winVoicing (H15)', () => {
  it('alternates the Night Watch wins of a page, major first, so that a run of them never ends alike twice', () => {
    expect([0, 1, 2, 3, 4].map((wins) => winVoicing('watch', wins))).toEqual(['major', 'minor', 'major', 'minor', 'major']);
  });

  it('keeps every other win major', () => {
    for (const wins of [0, 1, 2, 5]) expect([winVoicing('brief', wins), winVoicing('daily', wins)]).toEqual(['major', 'major']);
  });
});

describe('embers (H8, H14)', () => {
  it('rise in a narrow cone and pull up as they climb: nothing falls back into the hand', () => {
    expect(EMBER).toEqual({
      gravity: -0.9,
      angle: { min: 240, max: 300 },
      speed: { min: 0.6, max: 1.6 },
      life: { min: 700, max: 1400 },
      scale: { start: 0.9, end: 0.2 },
      alpha: { start: 1, end: 0 },
    });
    // Phaser's angles: 0 points right and 90 down the canvas. Every angle of the cone points well up.
    for (let angle = EMBER.angle.min; angle <= EMBER.angle.max; angle += 5) expect(Math.sin((angle * Math.PI) / 180)).toBeLessThan(-0.85);
    expect(EMBER.gravity).toBeLessThan(0);
  });

  it('sends six up from a lantern, at most ten from each lantern and the last tile at the win, and never more than the cap', () => {
    expect([LANTERN_EMBERS, BURST_EACH, MAX_PARTICLES]).toEqual([6, 10, 80]);
    for (const lanterns of [1, 4, 8, 12]) {
      // The lanterns' own embers may still be in the air when the win's go up.
      for (const alive of [0, LANTERN_EMBERS * Math.min(lanterns, 3)]) {
        expect(alive + burstShare(lanterns + 1, alive) * (lanterns + 1)).toBeLessThanOrEqual(MAX_PARTICLES);
      }
    }
  });
});

describe('a tile takes the light, a lantern lights (H8, H9, H10)', () => {
  it('flashes a tile up to 0.3 in 70 ms and settles it over 220 ms while it pops from 0.92 to whole over 160 ms', () => {
    expect([TILE_FLASH, TILE_FLASH_MS, TILE_SETTLE_MS]).toEqual([0.3, 70, 220]);
    expect([TILE_POP_FROM, TILE_POP_MS, TILE_POP_BACK]).toEqual([0.92, 160, 1.6]);
    // Reduced motion: no pop, no flash, the tint straight to where it settles. The core comes up behind the finger.
    expect([TILE_QUIET_MS, CORE_IN_MS]).toEqual([200, 160]);
  });

  it('runs a ripple out to 3.4 of its frame over 640 ms, and a flare from 0.4 to 2 tiles in 260 ms that is gone by 420 ms', () => {
    expect([RIPPLE_FROM, RIPPLE_TO, RIPPLE_MS]).toEqual([0.5, 3.4, 640]);
    expect([FLARE_FROM, FLARE_TO, FLARE_GROW_MS, FLARE_ALPHA, FLARE_FADE_MS]).toEqual([0.4, 2, 260, 0.85, 420]);
  });

  it('lets the sigh of a lantern lit into a dead end follow its muted note by 120 ms', () => {
    expect(STRANDED_AFTER_MS).toBe(120);
  });

  it('draws the line on in 90 ms a tile and back in 55 ms', () => {
    expect([GROW_MS, RETRACT_MS]).toEqual([90, 55]);
  });
});

describe('an undo exhales (H7, H12)', () => {
  it('fades the core of a stretch taken off over 120 ms and settles the head from 0.9 over 140 ms', () => {
    expect([UNDO_FADE_MS, HEAD_SETTLE_FROM, HEAD_SETTLE_MS]).toEqual([120, 0.9, 140]);
  });

  it('plays the undo note at the share of the island covered before the undo', () => {
    // Nine land tiles: eight to cover besides the keeper's.
    expect([undoProgress(9, 8), undoProgress(5, 8), undoProgress(2, 8)]).toEqual([1, 0.5, 0.125]);
    expect(undoProgress(1, 8)).toBe(0);
    expect(undoProgress(3, 0)).toBe(1);
  });

  it("plays it where the step onto the tile taken off was played, on a real run (H7)", () => {
    const run = new LevelRun(openLevel());
    const spaces = run.board.landCount - 1;
    const stepNotes: number[] = [];
    for (const cell of run.level.solution.slice(1, -1)) {
      expect(run.step(cell).ok).toBe(true);
      stepNotes.push(run.progress);
    }
    while (stepNotes.length > 0) {
      expect(undoProgress(run.line.length, spaces)).toBeCloseTo(stepNotes.pop() ?? -1, 12);
      expect(run.undo('button')).not.toBeNull();
    }
  });

  it("plays Restart's figure: the last four tiles' notes, falling, 35 ms apart, the first at once", () => {
    expect([RESTART_NOTES, RESTART_GAP_MS]).toEqual([4, 35]);
    expect(restartFigure(9, 8)).toEqual([
      { at: 0, progress: 1 },
      { at: 35, progress: 7 / 8 },
      { at: 70, progress: 6 / 8 },
      { at: 105, progress: 5 / 8 },
    ]);
    expect(restartFigure(3, 8)).toEqual([
      { at: 0, progress: 2 / 8 },
      { at: 35, progress: 1 / 8 },
    ]);
    expect(restartFigure(2, 8)).toEqual([{ at: 0, progress: 1 / 8 }]);
    expect(restartFigure(1, 8)).toEqual([]);
  });

  it('never plays more than four notes, nor any later than 105 ms, however long the line', () => {
    for (const length of [5, 16, 42, 49]) {
      const figure = restartFigure(length, 48);
      expect(figure).toHaveLength(4);
      expect(figure.map((note) => note.at)).toEqual([0, 35, 70, 105]);
      for (let i = 1; i < figure.length; i++) expect(figure[i].progress).toBeLessThan(figure[i - 1].progress);
    }
  });
});

describe('a tap that changes nothing is answered (H13)', () => {
  it('pulses the head to 1.15 and back over 180 ms, or brightens a glow to 0.5 with reduced motion', () => {
    expect([NUDGE_PULSE, NUDGE_MS, NUDGE_GLOW]).toEqual([1.15, 180, 0.5]);
  });

  it('answers the first tap, and then at most one in 400 ms', () => {
    expect(NUDGE_GAP_MS).toBe(400);
    expect(nudgeAllowed(1000, null)).toBe(true);
    expect(nudgeAllowed(1000, 700)).toBe(false);
    expect(nudgeAllowed(1099, 700)).toBe(false);
    expect(nudgeAllowed(1100, 700)).toBe(true);
  });

  it('answers a drumming finger on every tap that comes 400 ms after the last answered one, and on no other', () => {
    let last: number | null = null;
    const answered: number[] = [];
    for (let now = 0; now <= 1000; now += 100) {
      if (!nudgeAllowed(now, last)) continue;
      last = now;
      answered.push(now);
    }
    expect(answered).toEqual([0, 400, 800]);
  });
});
