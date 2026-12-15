import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Level } from '../../../src/core/types';
import { AtlasCache, FRAME } from '../../../src/game/board/atlas';
import { BoardLayer } from '../../../src/game/board/BoardLayer';
import { EMBER, NUDGE_GLOW, NUDGE_MS, NUDGE_PULSE, SWEEP_TILE_MS, UNDO_FADE_MS } from '../../../src/game/board/juice';
import type { BoardLook } from '../../../src/game/contract';
import { gridLayout, makeLevel, openLevel, runOf } from './helpers';
import { StandInContainer, StandInScene, canvasDocument } from './phaserStandIn';
import type { StandInImage } from './phaserStandIn';

/**
 * BoardLayer's answers to the player, on the stand-in for Phaser (phaserStandIn.ts): what each
 * one sets moving, and where. The embers rise (H8, H14), the comet runs the line at its pace and
 * rings each lantern as it reaches it (H14), a tap that changed nothing is answered where the line
 * is (H13), and a stretch of line drawn again while its core fades is whole at once (H12). And a
 * won board put away before its win is over rests where the win would have left it (DESIGN 9).
 */

vi.mock('phaser', async () => ({ default: (await import('./phaserStandIn')).Phaser }));

const LOOK: BoardLook = { glass: 0xffbf5e, highContrast: false, reduceMotion: false, juice: 'full' };
/** gridLayout's tile, pixels: the centre of cell (x, y) is (100x + 50, 100y + 50). */
const TILE = 100;
/** openLevel's snake: every tile of its 4 x 4 island, row by row. */
const SNAKE = [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12];
/** The snake's lanterns, on path indices 2, 5, 9 and 15. */
const LANTERNS = [2, 6, 9, 12];

function lanternLevel(): Level {
  return makeLevel({ w: 4, h: 4, start: 0, solution: SNAKE, lanterns: LANTERNS });
}

/** A layer on a stand-in scene, showing a run of `level` drawn along `path` (the keeper's tile alone by default). */
function layerOf(level: Level, look: Partial<BoardLook> = {}, path?: number[]) {
  const scene = new StandInScene('board');
  const run = runOf(level, path);
  const layer = new BoardLayer(scene as unknown as Phaser.Scene, new AtlasCache(scene.textures as unknown as Phaser.Textures.TextureManager), {
    run,
    look: { ...LOOK, ...look },
    rare: null,
    layout: gridLayout(level.w, level.h),
    stage: { width: 1200, height: 1200 },
    interactive: true,
  });
  const sprites = (frame: string): StandInImage[] => scene.images().filter((image) => image.frame === frame);
  const one = (frame: string): StandInImage => {
    const found = sprites(frame);
    if (found.length !== 1) throw new Error(`expected one ${frame}, found ${found.length}`);
    return found[0];
  };
  /** One frame of `ms`, in Phaser's order: the tweens move on, then the scene's update moves the layer. */
  const frame = (ms = 16): void => {
    scene.tweens.advance(ms);
    layer.update(ms);
  };
  return { scene, run, layer, sprites, one, frame };
}

beforeEach(() => {
  vi.stubGlobal('document', canvasDocument());
});
afterEach(() => vi.unstubAllGlobals());

describe('the embers rise (H8, H14)', () => {
  it('from an emitter pulled up at the tile size times EMBER.gravity, thrown between 240 and 300 degrees (straight up is 270)', () => {
    const { layer, scene } = layerOf(lanternLevel(), {}, SNAKE);
    layer.resolve();
    expect(scene.emitters).toHaveLength(1);
    const { config, emitted } = scene.emitters[0];
    expect(EMBER.gravity).toBeLessThan(0);
    expect(config.gravityY).toBe(TILE * EMBER.gravity);
    expect(config.gravityY as number).toBeLessThan(0);
    expect(config.angle).toEqual({ min: 240, max: 300 });
    // From every lantern and from the last tile.
    expect(emitted.map(({ x, y }) => [x, y])).toEqual([...LANTERNS, 12].map((cell) => [(cell % 4) * TILE + 50, Math.floor(cell / 4) * TILE + 50]));
  });

  it('as a lantern lights under the line, from the same emitter', () => {
    const { layer, scene, run } = layerOf(lanternLevel(), {}, [0, 1]);
    run.step(2);
    layer.follow();
    for (let i = 0; i < 10; i++) layer.update(16);
    expect(scene.emitters).toHaveLength(1);
    expect(scene.emitters[0].config.gravityY).toBe(TILE * EMBER.gravity);
    expect(scene.emitters[0].emitted.map(({ x, y }) => [x, y])).toEqual([[250, 50]]);
  });
});

describe("the win's comet (H14)", () => {
  it('runs the whole line in one tween of tileMs a tile, ringing each lantern in line order as it reaches it, all before it ends', () => {
    const { layer, scene } = layerOf(lanternLevel(), {}, SNAKE);
    const tileMs = SWEEP_TILE_MS;
    let now = 0;
    const rung: { passed: number; at: number }[] = [];
    const before = scene.tweens.made.length;
    layer.sweep(tileMs, (passed) => rung.push({ passed, at: now }));
    // The comet's own clock (the chevron's bob, paused on a board won, has one too).
    const comet = scene.tweens.made.slice(before).filter((tween) => tween.config.v !== undefined);
    expect(comet).toHaveLength(1);
    expect(comet[0].config.duration).toBe(tileMs * SNAKE.length);

    // Up to the comet's last step: every lantern has rung, each when the comet reached its tile.
    while (now < tileMs * SNAKE.length - 4) {
      now += 4;
      scene.tweens.advance(4);
    }
    expect(comet[0].completed).toBe(false);
    expect(rung).toEqual([2, 5, 9, 15].map((index, i) => ({ passed: i + 1, at: index * tileMs })));

    now += 4;
    scene.tweens.advance(4);
    expect(comet[0].completed).toBe(true);
    expect(rung).toHaveLength(4);
    // The comet's three sprites have gone into the last tile.
    expect(scene.images().filter((image) => image.frame === FRAME.trail && image.visible)).toEqual([]);
  });
});

describe('a tap that changed nothing is answered where the line is (H13)', () => {
  it("on the keeper's tile the cottage pulses to NUDGE_PULSE and back over NUDGE_MS; after a step, the head", () => {
    const { layer, scene, run, one, frame } = layerOf(openLevel());
    const keeper = one(FRAME.keeper);
    const head = one(FRAME.head);
    layer.answerTap();
    expect(scene.tweens.on(head)).toEqual([]);
    const [pulse] = scene.tweens.on(keeper);
    expect(pulse?.config).toMatchObject({ scale: NUDGE_PULSE, duration: NUDGE_MS / 2, yoyo: true });
    frame(NUDGE_MS / 2);
    expect(keeper.scale).toBeCloseTo(NUDGE_PULSE, 6);
    frame(NUDGE_MS / 2);
    expect(keeper.scale).toBe(1);

    run.step(1);
    layer.follow();
    // The head comes out of the door and settles from its step's swell.
    for (let i = 0; i < 20; i++) frame();
    expect(scene.tweens.on(head)).toEqual([]);
    layer.answerTap();
    expect(scene.tweens.on(keeper)).toEqual([]);
    const [headPulse] = scene.tweens.on(head);
    expect(headPulse?.config).toMatchObject({ scale: NUDGE_PULSE, duration: NUDGE_MS / 2, yoyo: true });
    frame(NUDGE_MS / 2);
    expect(head.scale).toBeCloseTo(NUDGE_PULSE, 6);
  });

  it('with reduced motion nothing moves: a glow over the mark brightens to NUDGE_GLOW and fades, at the cottage and then at the head', () => {
    const { layer, scene, run, one, sprites } = layerOf(openLevel(), { reduceMotion: true });
    const keeper = one(FRAME.keeper);
    const head = one(FRAME.head);
    // The two flares of the lanterns, over everything: the first is the answer's glow.
    const glow = sprites(FRAME.preview)[0];
    layer.answerTap();
    expect([glow.x, glow.y, glow.visible]).toEqual([keeper.x, keeper.y, true]);
    expect(scene.tweens.on(glow)[0]?.config).toMatchObject({ alpha: NUDGE_GLOW, duration: NUDGE_MS / 2, yoyo: true });
    expect([...scene.tweens.on(keeper), ...scene.tweens.on(head)]).toEqual([]);

    run.step(1);
    layer.follow();
    layer.answerTap();
    expect([glow.x, glow.y]).toEqual([150, 50]);
    expect([head.x, head.y]).toEqual([150, 50]);
    expect([...scene.tweens.on(keeper), ...scene.tweens.on(head)]).toEqual([]);
  });
});

describe('a stretch of line taken off fades, and drawn again it is whole at once (H12)', () => {
  it("its bright core keeps fading where it lay until the line comes back over it: then it shows at alpha 1 in that frame", () => {
    const { layer, scene, run, sprites, frame } = layerOf(openLevel(), {}, [0, 1, 2]);
    // The cores of the stretches, by path index (index 0 is the keeper's tile and has none drawn).
    const core = sprites(FRAME.segCore)[2];
    const joint = sprites(FRAME.jointCore)[2];
    expect([core.visible, core.alpha, joint.visible, joint.alpha]).toEqual([true, 1, true, 1]);

    run.undo('button', 1000);
    layer.follow();
    for (let i = 0; i < 5; i++) frame();
    const fading = scene.tweens.on(core);
    expect(fading).toHaveLength(1);
    expect(fading[0].config).toMatchObject({ alpha: 0, duration: UNDO_FADE_MS });
    expect(core.alpha).toBeGreaterThan(0);
    expect(core.alpha).toBeLessThan(1);

    run.step(2, 2000);
    layer.follow();
    frame();
    expect([core.visible, core.alpha, joint.visible, joint.alpha]).toEqual([true, 1, false, 1]);
    expect(fading[0].stopped).toBe(true);
    for (let i = 0; i < 10; i++) frame();
    expect([core.visible, core.alpha, joint.visible, joint.alpha]).toEqual([true, 1, true, 1]);
  });
});

describe('a won board put away before its win is over (settleWin, DESIGN 9)', () => {
  /** What is on show: every visible image's frame, place, alpha, scale and turn, in a stable order. */
  function picture(scene: StandInScene): string[] {
    return scene
      .images()
      .filter((image) => image.visible && image.alpha > 0)
      .map((image) => [image.frame, image.x, image.y, image.alpha, image.scaleX, image.scaleY, image.rotation].map((v) => (typeof v === 'number' ? v.toFixed(4) : v)).join(' '))
      .sort();
  }
  const root = (scene: StandInScene): StandInContainer => scene.displayList.find((child) => child instanceof StandInContainer) as StandInContainer;

  it('rests where a won board shown again starts: the line whole and lit, no comet, no embers, no breath, the head faded', () => {
    const won = layerOf(lanternLevel(), {}, SNAKE.slice(0, -1));
    won.run.step(SNAKE[SNAKE.length - 1]);
    won.layer.follow();
    for (let i = 0; i < 3; i++) won.frame();
    won.layer.setInteractive(false);
    won.layer.hold();
    won.layer.sweep(SWEEP_TILE_MS, () => undefined);
    for (let i = 0; i < 12; i++) won.frame();
    won.layer.resolve();
    won.frame();
    expect(won.scene.emitters[0].alive).toBeGreaterThan(0);
    expect(won.sprites(FRAME.trail).some((sprite) => sprite.visible)).toBe(true);

    won.layer.settleWin();

    const shown = layerOf(lanternLevel(), {}, SNAKE);
    shown.layer.setInteractive(false);
    shown.layer.setAllLit(false);
    expect(picture(won.scene)).toEqual(picture(shown.scene));
    expect([root(won.scene).x, root(won.scene).y, root(won.scene).scaleX, root(won.scene).alpha]).toEqual([0, 0, 1, 1]);
    expect(won.scene.emitters[0].alive).toBe(0);
    // Only the lit pools' breath goes on: nothing else of the win moves when the board comes back.
    const moving = won.scene.tweens.live().filter((tween) => !tween.paused);
    expect(moving.map((tween) => [(tween.targets[0] as StandInImage).frame, tween.config.repeat])).toEqual(LANTERNS.map((_, li) => [`light${li}`, -1]));
  });
});
