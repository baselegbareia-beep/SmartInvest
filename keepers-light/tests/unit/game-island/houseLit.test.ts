import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IslandModel } from '../../../src/game/contract';
import { IslandScene } from '../../../src/game/island/IslandScene';
import { recordingContext } from './recordingContext';

/**
 * When the island scene reports tonight's house lit (onHouseLit, forwarded by the game view as
 * `house_lit`): the done sheet of the daily rises 1.6 s after it (DESIGN-HOOK H16), so it must
 * come once, when the window is lit, and never be lost. The scene runs here on a stand-in for the
 * few parts of Phaser it uses (textures, images, tweens, the stage size and the step counter),
 * painting into recording contexts; its clock is performance.now(), which the tests set.
 */

vi.mock('phaser', () => {
  class Scene {
    constructor(readonly sceneKey: string) {}
  }
  return {
    default: {
      Scene,
      BlendModes: { ADD: 1 },
      Input: { Events: { POINTER_UP: 'pointerup' } },
      Scenes: { Events: { SHUTDOWN: 'shutdown' } },
    },
  };
});

class FakeImage {
  alpha = 1;
  destroyed = false;
  setAlpha(alpha: number): this {
    this.alpha = alpha;
    return this;
  }
  destroy(): void {
    this.destroyed = true;
  }
  setOrigin(): this {
    return this;
  }
  setDepth(): this {
    return this;
  }
  setBlendMode(): this {
    return this;
  }
  setDisplaySize(): this {
    return this;
  }
  setPosition(): this {
    return this;
  }
  setVisible(): this {
    return this;
  }
  setRotation(): this {
    return this;
  }
  setScale(): this {
    return this;
  }
  setTexture(): this {
    return this;
  }
}

class FakeCanvasTexture {
  readonly context: CanvasRenderingContext2D;
  constructor(
    public width: number,
    public height: number,
  ) {
    this.context = recordingContext(width, height).ctx;
  }
  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }
  refresh(): void {}
}

const MODEL: IslandModel = {
  lit: 3,
  total: 28,
  glass: 0xffbf5e,
  justLit: 3,
  towerLit: false,
  selected: null,
  highContrast: false,
  reduceMotion: false,
};

/** One island scene on a 390 x 600 stage, the time it reads, and what it reported. */
function stage(model: IslandModel) {
  let now = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const textures = new Map<string, FakeCanvasTexture>();
  const images: FakeImage[] = [];
  const size = { width: 390, height: 600 };
  const loop = { frame: 0 };
  const tween = (): { remove: () => void } => ({ remove: () => undefined });
  const scene = new IslandScene();
  Object.assign(scene, {
    textures: {
      exists: (key: string) => textures.has(key),
      remove: (key: string) => textures.delete(key),
      get: (key: string) => textures.get(key),
      createCanvas: (key: string, width: number, height: number) => {
        const texture = new FakeCanvasTexture(width, height);
        textures.set(key, texture);
        return texture;
      },
    },
    add: {
      image: () => {
        const image = new FakeImage();
        images.push(image);
        return image;
      },
    },
    scale: { gameSize: size, displayScale: { x: 1, y: 1 } },
    cameras: { main: { setBackgroundColor: () => undefined } },
    tweens: { add: tween, addCounter: tween, killTweensOf: () => undefined },
    input: { on: () => undefined },
    events: { once: () => undefined },
    game: { loop },
  });
  const told: { house: number; at: number }[] = [];
  scene.onHouseLit = (house) => told.push({ house, at: now });
  scene.setModel(model);

  return {
    scene,
    told,
    size,
    /** The time, ms. */
    at: (ms: number): void => {
      now = ms;
    },
    /** One step of the game at `ms`: the scene's update, then the frame is drawn and the counter moves on. */
    frame: (ms: number): void => {
      now = ms;
      scene.update();
      loop.frame += 1;
    },
    /** Steps of 16 ms from `from` to `to`, both included. */
    frames: (from: number, to: number): void => {
      for (let ms = from; ms <= to; ms += 16) {
        now = ms;
        scene.update();
        loop.frame += 1;
      }
    },
    /** Images on the stage now: the lighting's own (its lit house, halo and sparks) go when it ends. */
    live: (): number => images.filter((image) => !image.destroyed).length,
  };
}

describe("the island reports tonight's house lit (onHouseLit, H16)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('once, when its window is lit: 640 ms into the lighting, which ends at 840', () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    island.frame(10_000);
    expect(island.told).toEqual([]);
    const during = island.live();

    // The clock starts on the next step (time zero 10,016): the window is lit at 10,656.
    island.frames(10_016, 10_640);
    expect(island.told).toEqual([]);
    island.frame(10_656);
    expect(island.told).toEqual([{ house: 3, at: 10_656 }]);

    island.frames(10_672, 12_000);
    expect(island.told).toHaveLength(1);
    // The lighting is over: its lit house, halo and six sparks are gone.
    expect(island.live()).toBe(during - 8);
  });

  it('times the lighting from the first step after the frame that began it, however long that frame took', () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    // The first frame paints and uploads the whole picture: on a slow phone the next step comes 400 ms later.
    island.frame(10_050);
    island.frame(10_450);
    island.frames(10_466, 11_074);
    expect(island.told).toEqual([]);
    island.frame(11_090);
    expect(island.told).toEqual([{ house: 3, at: 11_090 }]);
  });

  it('once even when a slow frame jumps past the end of the lighting', () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    island.frame(10_000);
    island.frame(10_016);
    island.frame(12_000);
    island.frames(12_016, 13_000);
    expect(island.told).toEqual([{ house: 3, at: 12_000 }]);
  });

  it('at once with reduced motion: the house is painted lit without a lighting', () => {
    const island = stage({ ...MODEL, reduceMotion: true });
    const before = island.live();
    island.at(10_000);
    island.scene.create();
    expect(island.told).toEqual([{ house: 3, at: 10_000 }]);
    // No lighting was begun: nothing on the stage but the sea, the picture and the ring.
    expect(island.live()).toBe(before + 3);

    island.frames(10_000, 12_000);
    island.scene.setModel({ ...MODEL, reduceMotion: true, highContrast: true });
    island.frames(12_016, 12_100);
    expect(island.told).toHaveLength(1);
  });

  it('when a lighting is cut short before its window is lit (a new stage size)', () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    island.frames(10_000, 10_300);
    expect(island.told).toEqual([]);
    island.size.width = 420;
    island.frame(10_316);
    expect(island.told).toEqual([{ house: 3, at: 10_316 }]);
    // The house is now painted lit and is not lit again.
    island.frames(10_332, 12_000);
    expect(island.told).toHaveLength(1);
  });

  it('not for a model that only repeats the house lit, or that names a house not lit', () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    island.frames(10_000, 11_000);
    island.scene.setModel({ ...MODEL, highContrast: true });
    island.frames(11_016, 12_000);
    expect(island.told).toHaveLength(1);

    const unlit = stage({ ...MODEL, justLit: 5 });
    unlit.at(10_000);
    unlit.scene.create();
    unlit.frames(10_000, 12_000);
    expect(unlit.told).toEqual([]);
  });

  it('for the next house lit, after a visit with none', () => {
    const island = stage({ ...MODEL, justLit: null });
    island.at(10_000);
    island.scene.create();
    island.frames(10_000, 10_500);
    expect(island.told).toEqual([]);
    island.scene.setModel({ ...MODEL, lit: 4, justLit: 4 });
    island.frames(10_516, 12_000);
    expect(island.told.map((entry) => entry.house)).toEqual([4]);
  });
});
