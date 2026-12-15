import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BURST_EACH, MAX_PARTICLES, STAGGER_MAX_MS, STAGGER_MS, WASH_MS, burstShare, cueTime, washTween } from '../../../src/game/board/juice';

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
