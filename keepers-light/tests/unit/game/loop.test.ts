import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loopTiming } from '../../../src/game/shared/loop';
import { codeOf, sourceOf } from './source';

/**
 * The game loop's count of time (BF-2): Phaser's own TimeStep, given the game's `fps` config and
 * frames handed to it by hand in place of the browser's. A scene's timers and what it moves by the
 * frame's delta advance by that count (tweens keep the wall clock), so this is how fast the win's
 * beats, the line's growth and the ghost's replay run after the game starts, the window regains
 * focus, or the page is shown again.
 */

/** The part of Phaser 4.2.1's TimeStep these tests drive. */
interface Loop {
  start(callback: (time: number, delta: number) => void): void;
  step(time: number): void;
  focus(): void;
  resume(): void;
  lastTime: number;
}
type LoopClass = new (game: object, config: Phaser.Types.Core.FPSConfig | undefined) => Loop;

// The engine's own source file: the package exports only its bundle, which needs a browser.
const TimeStep: LoopClass = createRequire(import.meta.url)(fileURLToPath(new URL('../../../node_modules/phaser/src/core/TimeStep.js', import.meta.url)));

/** A loop started with `config`, and what it counts each frame. */
function loopWith(config: Phaser.Types.Core.FPSConfig | undefined) {
  const loop = new TimeStep({}, config);
  const counted: number[] = [];
  loop.start((_time, delta) => counted.push(delta));
  let time = loop.lastTime;
  /** `count` frames of `ms` each; the milliseconds the loop counted for them. */
  const frames = (count: number, ms: number): number => {
    const from = counted.length;
    for (let i = 0; i < count; i++) loop.step((time += ms));
    return counted.slice(from).reduce((sum, delta) => sum + delta, 0);
  };
  return { loop, frames, counted };
}

/** Two seconds at 30 frames a second. */
const FRAMES = 60;
const FRAME_MS = 1000 / 30;

beforeEach(() => {
  // The loop asks the browser for frames as it starts; these tests hand it each frame themselves.
  vi.stubGlobal('window', { performance, requestAnimationFrame: () => 0, cancelAnimationFrame: () => undefined });
});
afterEach(() => vi.unstubAllGlobals());

describe('the scenes count each frame at its real length (BF-2)', () => {
  it('from the first frame, and after the window regains focus or the page is shown again', () => {
    const { loop, frames } = loopWith(loopTiming());
    // The first frames only make up for the loop's running average, which starts at a sixtieth of a second.
    expect(frames(FRAMES, FRAME_MS)).toBeGreaterThan(0.95 * FRAMES * FRAME_MS);
    loop.focus();
    expect(frames(FRAMES, FRAME_MS)).toBeGreaterThan(0.95 * FRAMES * FRAME_MS);
    loop.resume();
    expect(frames(FRAMES, FRAME_MS)).toBeGreaterThan(0.95 * FRAMES * FRAME_MS);
    expect(frames(10, FRAME_MS)).toBeCloseTo(10 * FRAME_MS, 6);
  });

  it("is what Phaser's own count would not do: half speed for 120 frames at 30 frames a second", () => {
    const { loop, frames } = loopWith(undefined);
    expect(frames(FRAMES, FRAME_MS)).toBeCloseTo((FRAMES * 1000) / 60, 6);
    loop.focus();
    expect(frames(FRAMES, FRAME_MS)).toBeCloseTo((FRAMES * 1000) / 60, 6);
  });

  it('still counts a frame longer than 200 ms (a stall, a page coming back) as an ordinary one', () => {
    const { frames } = loopWith(loopTiming());
    frames(FRAMES, FRAME_MS);
    expect(frames(1, 500)).toBeCloseTo(FRAME_MS, 6);
    expect(frames(1, 199)).toBeGreaterThan(FRAME_MS);
  });

  it('is the loop the game is made with', () => {
    const index = codeOf(sourceOf('src/game/index.ts'));
    expect(index).toMatch(/new Phaser\.Game\(\{[^}]*\bfps: loopTiming\(\),/);
  });
});
