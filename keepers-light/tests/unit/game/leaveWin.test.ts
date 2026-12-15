import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Haptics, Sfx } from '../../../src/contracts/services';
import type { Dir } from '../../../src/core/types';
import { FRAME } from '../../../src/game/board/atlas';
import { BoardScene } from '../../../src/game/board/BoardScene';
import { CELEBRATE_AFTER, CELEBRATE_QUIET_MS, CHORD_AFTER_MS, winPlan } from '../../../src/game/board/juice';
import { LIGHT_FRAME, SETTLED_HAZE, SETTLED_PATH, lampAlpha } from '../../../src/game/board/lamp';
import type { BoardLook, Celebration, GameViewEvents } from '../../../src/game/contract';
import { Emitter } from '../../../src/game/shared/emitter';
import { makeLevel, runOf } from './helpers';
import { canvasDocument } from './phaserStandIn';
import type { StandInImage, StandInScene } from './phaserStandIn';

/**
 * A won board the player leaves before its win is over (BF-1, DESIGN 9: "A win the player leaves
 * before its light is over (a tab tapped, the island after tonight's puzzle) is not played on when
 * they come back: the lit board is at its burning rest"). The whole board scene runs here on the
 * stand-in for Phaser (phaserStandIn.ts): its own clock and tweens move only on the frames of a
 * scene on show, as Phaser's do (a sleeping scene is not stepped), while the wall clock (fake
 * timers) runs on whether it is shown or not.
 */

vi.mock('phaser', async () => ({ default: (await import('./phaserStandIn')).Phaser }));

const LOOK: BoardLook = { glass: 0xffbf5e, highContrast: false, reduceMotion: false, juice: 'full' };
/** A 3 x 2 island walked round from the keeper's tile, top left: its lanterns on path indices 2 and 4. */
const LINE = [0, 1, 2, 5, 4, 3];
const FRAME_MS = 16;

/** The direction of a step between two neighbouring tiles of a board `w` tiles wide. */
function dirOf(from: number, to: number, w: number): Dir {
  if (to === from - w) return 0;
  if (to === from + 1) return 1;
  if (to === from + w) return 2;
  return 3;
}

/** A board scene on a 390 x 600 stage, showing the 3 x 2 board, with every sound and event it gives written down. */
function sceneOf(celebration: Celebration, look: Partial<BoardLook> = {}) {
  // The wall clock is the fake timers' Date: inside a timer it reads the moment the timer was due.
  const start = Date.now();
  const wall = (): number => Date.now() - start;
  const heard: { what: string; at: number }[] = [];
  const said = (part: string): unknown =>
    new Proxy({}, { get: (_target, name) => () => void heard.push({ what: `${part}.${String(name)}`, at: wall() }) });
  const emitter = new Emitter<GameViewEvents>();
  const events: { what: string; at: number }[] = [];
  for (const what of ['complete', 'celebrated'] as const) emitter.on(what, () => events.push({ what, at: wall() }));

  const scene = new BoardScene({ sfx: said('sfx') as Sfx, haptics: said('haptics') as Haptics }, emitter);
  const stand = scene as unknown as StandInScene;
  const level = makeLevel({ w: 3, h: 2, start: 0, solution: LINE, lanterns: [2, 4] });
  scene.setStage({ width: 390, height: 600, dpr: 1 });
  scene.setNightShown(true);
  scene.loadBoard({ run: runOf(level), look: { ...LOOK, ...look }, rare: null, ghost: null, entrance: 'first', review: false, spotlight: [], celebration });
  scene.create();

  const images = (texture: string, frame?: string): StandInImage[] => stand.images().filter((image) => image.texture === texture && (frame === undefined || image.frame === frame));
  return {
    scene,
    stand,
    heard,
    events,
    /** The time on the wall clock, ms since the scene was made. */
    wall,
    /** Plays the whole line with the arrow keys: the board is won at this moment. */
    win(): void {
      for (let i = 1; i < LINE.length; i++) scene.key(dirOf(LINE[i - 1], LINE[i], 3), false);
    },
    /** Frames of a scene on show, for `ms`: the wall clock, then the scene's clock and tweens, then its update (Phaser's order). */
    run(ms: number): void {
      for (let done = 0; done < ms; done += FRAME_MS) {
        vi.advanceTimersByTime(FRAME_MS);
        stand.time.advance(FRAME_MS);
        stand.tweens.advance(FRAME_MS);
        scene.update(stand.time.now, FRAME_MS);
      }
    },
    /** Time on the wall clock while the scene sleeps: nothing of the scene is stepped. */
    asleep(ms: number): void {
      vi.advanceTimersByTime(ms);
    },
    /** The far light's sprites. */
    light: () => ({
      beams: images('light:beam'),
      haze: images('light:haze')[0],
      path: images('light:path')[0],
      lamp: images('light:sheet', LIGHT_FRAME.lamp)[0],
      hot: images('light:sheet', LIGHT_FRAME.hot)[0],
    }),
    /** The board's warm wash of each covered tile, and its comet's sprites (the trail's frame, made at the win). */
    warm: (): StandInImage[] => stand.images().filter((image) => image.frame === FRAME.warm),
    trails: (): StandInImage[] => stand.images().filter((image) => image.frame === FRAME.trail),
  };
}

type Scene = ReturnType<typeof sceneOf>;

/** The far light at a burning lamp's rest: no beam, the lamp full, the haze and the path settled, and nothing of the win's light still moving. */
function expectLightAtRest(at: Scene): void {
  const { beams, haze, path, lamp, hot } = at.light();
  expect(beams.map((beam) => beam.visible && beam.alpha > 0)).toEqual([false, false]);
  expect([lamp.alpha, hot.alpha]).toEqual([lampAlpha(1), 0]);
  expect([haze.visible, haze.alpha, path.visible, path.alpha]).toEqual([true, SETTLED_HAZE, true, SETTLED_PATH]);
  const moving = at.stand.tweens.live().filter((tween) => !tween.paused);
  expect(moving.filter((tween) => 't' in tween.config || [...beams, haze, path, lamp, hot].some((sprite) => tween.targets.includes(sprite)))).toEqual([]);
}

/** The board lit and still: every tile at the lit warmth, no comet, no embers in the air, the board at its size, the head faded. */
function expectBoardAtRest(at: Scene): void {
  expect(at.warm().map((warm) => [warm.visible, warm.alpha, warm.scaleX])).toEqual(LINE.map(() => [true, 0.06, 1]));
  expect(at.trails().filter((trail) => trail.visible)).toEqual([]);
  expect(at.stand.emitters.reduce((alive, emitter) => alive + emitter.alive, 0)).toBe(0);
  const head = at.stand.images().find((image) => image.frame === FRAME.head);
  expect(head?.alpha).toBe(0);
  // What still moves on the board is the breath of its lit pools, for ever: nothing that ends.
  const board = at.stand.tweens.live().filter((tween) => !tween.paused && tween.targets.some((target) => (target as StandInImage).texture?.startsWith('board:')));
  expect(board.every((tween) => tween.config.repeat === -1)).toBe(true);
}

/** The sounds and vibrations heard since `from` on the wall clock. */
const heardSince = (at: Scene, from: number): string[] => at.heard.filter((entry) => entry.at > from).map((entry) => entry.what);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', canvasDocument());
  vi.stubGlobal('window', {
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a won board left before its win is over comes back lit, burning, still and silent (BF-1)', () => {
  const plan = (celebration: Celebration) => winPlan(LINE.length, celebration, false);

  it("left during the beam of tonight's puzzle, before its chord: no chord, no swell; `celebrated` still comes on the wall clock", () => {
    const at = sceneOf('daily');
    at.win();
    const { resolve } = plan('daily');
    at.run(resolve + 100);
    expect(heardSince(at, 0)).toContain('sfx.win');
    expect(at.light().beams.some((beam) => beam.visible && beam.alpha > 0)).toBe(true);

    const left = at.wall();
    at.scene.setShown(false);
    expectLightAtRest(at);
    expectBoardAtRest(at);
    at.asleep(3000);
    at.scene.setShown(true);
    at.run(3000);

    expect(heardSince(at, left)).toEqual([]);
    expect(at.events).toEqual([
      { what: 'complete', at: 0 },
      { what: 'celebrated', at: resolve + CELEBRATE_AFTER.daily },
    ]);
    expectLightAtRest(at);
    expectBoardAtRest(at);
  });

  it("left within half a second of a Night Watch board's last tile, the comet in flight: no echoes, no chord, the lamp never lit by the win", () => {
    const at = sceneOf('watch');
    at.win();
    const { sweep, tileMs, resolve } = plan('watch');
    // The comet has rung the first lantern (path index 2) and not yet the second (index 4).
    at.run((sweep ?? 0) + 3 * tileMs);
    expect(heardSince(at, 0).filter((what) => what === 'sfx.echo')).toHaveLength(1);
    expect(at.trails().some((trail) => trail.visible)).toBe(true);

    const left = at.wall();
    at.scene.setShown(false);
    expectLightAtRest(at);
    expectBoardAtRest(at);
    at.asleep(2000);
    at.scene.setShown(true);
    at.run(3000);

    expect(heardSince(at, left)).toEqual([]);
    expect(at.events.map((event) => event.what)).toEqual(['complete', 'celebrated']);
    expect(at.events[1]?.at).toBe(resolve + CELEBRATE_AFTER.watch);
    expectLightAtRest(at);
    expectBoardAtRest(at);
  });

  it("left during a quiet win's resting beam (reduced motion): the beam is gone at once and does not come back", () => {
    const at = sceneOf('brief', { reduceMotion: true });
    at.win();
    at.run(160);
    expect(at.light().beams.some((beam) => beam.visible && beam.alpha > 0)).toBe(true);

    const left = at.wall();
    at.scene.setShown(false);
    expectLightAtRest(at);
    at.asleep(500);
    at.scene.setShown(true);
    at.run(2000);
    expectLightAtRest(at);
    expect(heardSince(at, left)).toEqual([]);
  });

  it("still rings a quiet daily's chord on the wall clock when the island has put the board away at `celebrated`", () => {
    const at = sceneOf('daily', { reduceMotion: true });
    at.win();
    expect(heardSince(at, -1)).toContain('sfx.win');
    at.run(CELEBRATE_QUIET_MS);
    expect(at.events.map((event) => event.what)).toEqual(['complete', 'celebrated']);
    expect(heardSince(at, -1)).not.toContain('sfx.chord');

    at.scene.setShown(false);
    at.asleep(1000);
    expect(at.heard.filter((entry) => entry.what === 'sfx.chord')).toEqual([{ what: 'sfx.chord', at: CHORD_AFTER_MS }]);
    expectLightAtRest(at);
    at.scene.setShown(true);
    at.run(1000);
    expect(at.heard.filter((entry) => entry.what === 'sfx.chord')).toHaveLength(1);
  });

  it('is left alone when it is not won: a board put away in play keeps its line and its lamp as they are', () => {
    const at = sceneOf('daily');
    at.scene.key(1, false);
    at.run(400);
    const before = at.light();
    const lamp = before.lamp.alpha;
    at.scene.setShown(false);
    expect(at.light().lamp.alpha).toBe(lamp);
    expect([at.light().haze.visible, at.light().path.visible]).toEqual([false, false]);
    expect(at.warm().filter((warm) => warm.visible)).toHaveLength(2);
  });
});
