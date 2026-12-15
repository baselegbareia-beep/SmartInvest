import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IslandModel } from '../../../src/game/contract';
import { IslandScene } from '../../../src/game/island/IslandScene';
import { computeIslandLayout } from '../../../src/game/island/layout';
import { recordingContext, type Op } from './recordingContext';

/**
 * When the island scene reports tonight's house lit (onHouseLit, forwarded by the game view as
 * `house_lit`): the done sheet of the daily rises 1.6 s after it (DESIGN-HOOK H16), so it must
 * come once, when the window is lit, and never be lost. And what the island points at while it
 * lights the house (STR3-1). The scene runs here on a stand-in for the few parts of Phaser it uses
 * (textures, images, tweens, the stage size and the step counter), painting into recording
 * contexts; its clock is performance.now(), which the tests set.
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
  /** Everything painted into the texture, oldest first. */
  readonly ops: Op[];
  /** Where in `ops` each painting of the whole texture begins, and its size: a stage-sized one is sized first. */
  readonly paints: { start: number; width: number; height: number }[] = [];
  constructor(
    public width: number,
    public height: number,
  ) {
    const recording = recordingContext(width, height);
    this.context = recording.ctx;
    this.ops = recording.ops;
  }
  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.paints.push({ start: this.ops.length, width, height });
  }
  refresh(): void {}
}

/**
 * The houses marked "next" in each painting of a stage-sized picture of `total` houses, oldest
 * first. The mark is a circle drawn with a dotted line round a house, a little above its centre
 * (paint.ts, paintNextMark); the path's dotted stretch is a line, not a circle.
 */
function marksIn(texture: FakeCanvasTexture, total: number): number[][] {
  const near = (a: unknown, b: number): boolean => typeof a === 'number' && Math.abs(a - b) < 1e-6;
  return texture.paints.map(({ start, width, height }, i) => {
    const { houses } = computeIslandLayout(width, height, total);
    const marked: number[] = [];
    // The line dash belongs to the context's state: save() and restore() keep and bring it back.
    const dotted = [false];
    for (const op of texture.ops.slice(start, texture.paints[i + 1]?.start ?? texture.ops.length)) {
      if (op.op !== 'call') continue;
      if (op.name === 'save') dotted.push(dotted[dotted.length - 1]!);
      if (op.name === 'restore' && dotted.length > 1) dotted.pop();
      if (op.name === 'setLineDash') {
        const dash = op.args[0] as number[];
        dotted[dotted.length - 1] = dash.length === 2 && dash[0] === 0;
      }
      if (op.name !== 'arc' || !dotted[dotted.length - 1]) continue;
      const [x, y, radius] = op.args;
      const house = houses.findIndex((spot) => near(x, spot.x) && near(y, spot.y - spot.size * 0.03) && near(radius, spot.size * 0.98));
      if (house >= 0) marked.push(house + 1);
    }
    return marked;
  });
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
    /** The houses marked "next" in each painting of the island's picture so far, oldest first. */
    marks: (): number[][] => marksIn(textures.get('island:picture')!, model.total),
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

  it('for the same house lit again after a model with none, even when the next model comes before a repaint', () => {
    const island = stage({ ...MODEL, lit: 1, justLit: 1 });
    island.at(10_000);
    island.scene.create();
    island.frames(10_000, 11_000);
    expect(island.told).toEqual([{ house: 1, at: 10_656 }]);

    // Progress erased where no reload follows: the cleared island is sent, and the new player's
    // first daily lights house 1 again before the scene has painted the cleared one.
    island.scene.setModel({ ...MODEL, lit: 0, justLit: null });
    island.scene.setModel({ ...MODEL, lit: 1, justLit: 1 });
    // The lighting is played again: begun at 11,016, its clock starts on the next step.
    island.frames(11_016, 13_000);
    expect(island.told).toEqual([
      { house: 1, at: 10_656 },
      { house: 1, at: 11_672 },
    ]);
  });
});

describe("during the interlude the island points at tonight's house only (STR3-1)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("marks no house next while tonight's window lights, and tomorrow's house once it is lit", () => {
    const island = stage(MODEL);
    island.at(10_000);
    island.scene.create();
    // The picture under the lighting of house 3 marks no house.
    expect(island.marks()).toEqual([[]]);
    island.frames(10_000, 10_848);
    expect(island.marks()).toEqual([[]]);
    // The lighting ends 840 ms after its clock started (10,016): the picture is painted again.
    island.frame(10_864);
    expect(island.marks()).toEqual([[], [4]]);
    island.frames(10_880, 12_000);
    expect(island.marks()).toEqual([[], [4]]);
  });

  it('marks the next house at once when no lighting plays, and none when every house is lit', () => {
    const still = stage({ ...MODEL, reduceMotion: true });
    still.at(10_000);
    still.scene.create();
    expect(still.marks()).toEqual([[4]]);

    // A lighting cut short (a new stage size) leaves the house lit, and the mark on the next one.
    const cut = stage(MODEL);
    cut.at(10_000);
    cut.scene.create();
    cut.frames(10_000, 10_300);
    cut.size.width = 420;
    cut.frame(10_316);
    expect(cut.marks()).toEqual([[], [4]]);

    const done = stage({ ...MODEL, lit: 28, justLit: null, towerLit: true });
    done.at(10_000);
    done.scene.create();
    expect(done.marks()).toEqual([[]]);
  });
});
