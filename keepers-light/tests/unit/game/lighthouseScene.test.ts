import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { glintSpots, lampRoomBox, skyFrame, starsFor, twinkleStars } from '../../../src/game/board/backdrop';
import {
  BEAM_UNTIL,
  BREATH_MS,
  DIM_MS,
  HALO_FLARE,
  HALO_PULSE,
  HALO_PULSE_MS,
  LAMP_DOWN_MS,
  LAMP_UP_MS,
  QUIET_BEAM_UNTIL,
  QUIET_FADE_MS,
  SETTLED_HAZE,
  SETTLED_PATH,
  SETTLED_PATH_HIGH_CONTRAST,
  haloAlpha,
  haloScale,
  lampAlpha,
  lightPlan,
} from '../../../src/game/board/lamp';
import type { LightStage } from '../../../src/game/board/lamp';
import { Lighthouse } from '../../../src/game/board/lighthouse';
import type { LightLook } from '../../../src/game/board/lighthouse';

/**
 * The Lighthouse itself (H4), on a stand-in for the few parts of Phaser it uses: images, tweens,
 * a delayed call, the scene's clock and the texture manager. The rules it follows are LampState's
 * and lampLook's (lighthouse.test.ts); these check that the class keeps them: the dimming timer
 * dropped by the first play, the beam waited for, nothing moving with reduced motion, the haze and
 * the path only for a lit board, the six textures painted once per tower (the win's three only
 * once the night is shown, or at the first win), and the win's light on its one clock (H14).
 */

vi.mock('phaser', () => {
  class Image {
    alpha = 1;
    visible = true;
    scale = 1;
    scaleX = 1;
    scaleY = 1;
    rotation = 0;
    blendMode = 0;
    destroyed = false;
    constructor(
      readonly scene: unknown,
      public x: number,
      public y: number,
      readonly texture: string,
      readonly frame?: string,
    ) {}
    setAlpha(alpha: number): this {
      this.alpha = alpha;
      return this;
    }
    setVisible(visible: boolean): this {
      this.visible = visible;
      return this;
    }
    setScale(x: number, y: number = x): this {
      this.scale = x;
      this.scaleX = x;
      this.scaleY = y;
      return this;
    }
    setBlendMode(mode: number): this {
      this.blendMode = mode;
      return this;
    }
    setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    setDepth(): this {
      return this;
    }
    setOrigin(): this {
      return this;
    }
    setDisplaySize(): this {
      return this;
    }
    setRotation(rotation: number): this {
      this.rotation = rotation;
      return this;
    }
    destroy(): void {
      this.destroyed = true;
    }
  }
  return { default: { GameObjects: { Image }, BlendModes: { ADD: 1 } } };
});

/** The stand-in's image: what the class set on it. */
interface Shown {
  x: number;
  y: number;
  alpha: number;
  visible: boolean;
  scale: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  blendMode: number;
  destroyed: boolean;
  texture: string;
  frame?: string;
}

interface Tween {
  config: Record<string, unknown> & { targets: Shown };
  stopped: boolean;
}

interface Timer {
  delay: number;
  run: () => void;
  removed: boolean;
}

/** A scene that writes down what it is asked, with a clock the test sets. */
function sceneStandIn() {
  const tweens: Tween[] = [];
  const timers: Timer[] = [];
  const images: Shown[] = [];
  const made: string[] = [];
  const removed: string[] = [];
  const live = new Set<string>();
  /** The size of every frame added to a texture, by `texture:frame`. */
  const frames = new Map<string, { w: number; h: number }>();
  const time = {
    now: 0,
    delayedCall: (delay: number, run: () => void) => {
      const timer: Timer = { delay, run, removed: false };
      timers.push(timer);
      return {
        remove: () => {
          timer.removed = true;
        },
      };
    },
  };
  const scene = {
    time,
    add: { existing: (image: Shown) => images.push(image) },
    tweens: {
      add: (config: Tween['config']) => {
        const tween: Tween = { config, stopped: false };
        tweens.push(tween);
        return {
          stop: () => {
            tween.stopped = true;
          },
        };
      },
    },
    textures: {
      exists: (key: string) => live.has(key),
      remove: (key: string) => {
        live.delete(key);
        removed.push(key);
      },
      create: (key: string) => {
        if (live.has(key)) return null;
        live.add(key);
        made.push(key);
        return {
          add: (name: string, _source: number, _x: number, _y: number, w: number, h: number) => {
            frames.set(`${key}:${name}`, { w, h });
          },
        };
      },
    },
  };
  return { scene: scene as unknown as Phaser.Scene, time, tweens, timers, images, made, removed, live, frames };
}

/** Phone and panel stages, device px at a pixel ratio of 2 (Appendix A: towers of 99 and 96 CSS px). */
const PHONE: LightStage = { width: 780, height: 1138, dpr: 2 };
const PANEL: LightStage = { width: 1520, height: 1090, dpr: 2 };
const SIX = ['light:sheet', 'light:beam', 'light:haze', 'light:path', 'light:twinkle', 'light:glint'];
/** Painted with the stage: what the first board needs. */
const FIRST = ['light:sheet', 'light:twinkle', 'light:glint'];
/** The win's, painted once the night is shown. */
const WIN = ['light:beam', 'light:haze', 'light:path'];

const STILL: LightLook = { highContrast: false, reduceMotion: false, motion: false };
const MOVING: LightLook = { highContrast: false, reduceMotion: false, motion: true };

type WinShown = { beams: [Shown, Shown]; haze: Shown; path: Shown };

/** A Lighthouse on a stage; `night`: the night behind it has been painted, as it is once the first board takes input. */
function lighthouse(look: LightLook = STILL, stage: LightStage = PHONE, night = true) {
  const stand = sceneStandIn();
  const light = new Lighthouse(stand.scene, { sky: 1, light: 2 });
  light.setLook(look);
  light.setStage(stage);
  if (night) light.setNightShown(true);
  const parts = (): Record<'lamp' | 'hot' | 'ring' | 'halo', Shown> & { win: WinShown | null } => {
    const now = light.parts;
    if (!now) throw new Error('the light has no sprites');
    return now as unknown as Record<'lamp' | 'hot' | 'ring' | 'halo', Shown> & { win: WinShown | null };
  };
  const win = (): WinShown => {
    const now = parts().win;
    if (!now) throw new Error("the light has no win's sprites");
    return now;
  };
  /** The tweens still running on a sprite, newest last. */
  const on = (sprite: Shown): Tween[] => stand.tweens.filter((tween) => tween.config.targets === sprite && !tween.stopped);
  /** The win's clock: the one tween on a plain counter `t`, still running. */
  const clock = (): Tween => {
    const found = stand.tweens.filter((tween) => !tween.stopped && 't' in tween.config);
    if (found.length !== 1) throw new Error(`expected one clock, found ${found.length}`);
    return found[0];
  };
  /** Puts the win's clock at `t` ms, as Phaser would on a frame. */
  const at = (t: number): void => {
    const tween = clock();
    (tween.config.targets as unknown as { t: number }).t = t;
    (tween.config.onUpdate as () => void)();
  };
  return { ...stand, light, parts, win, on, clock, at };
}

/** Ends a tween as Phaser would: its onComplete runs. */
function complete(tween: Tween | undefined): void {
  const done = tween?.config.onComplete;
  if (typeof done !== 'function') throw new Error('the tween has no onComplete');
  (done as () => void)();
}

const towerOf = (stage: LightStage): number => skyFrame({ width: stage.width / stage.dpr, height: stage.height / stage.dpr }).tower.height;

beforeEach(() => {
  // Anything asked of a canvas context answers with the same stand-in: painters only draw.
  const anything: unknown = new Proxy(function () {}, { get: () => anything, apply: () => anything, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => anything }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('the Lighthouse paints its six textures (H4, H14)', () => {
  it("paints three with the stage and the win's three once the night is shown, and none again for the same tower and pixel ratio or another look", () => {
    const { light, made, removed, parts } = lighthouse(STILL, PHONE, false);
    expect(made).toEqual(FIRST);
    expect(parts().win).toBeNull();
    light.setNightShown(true);
    expect(made).toEqual([...FIRST, ...WIN]);
    expect(parts().win).not.toBeNull();
    light.setNightShown(true);
    light.setStage({ ...PHONE });
    light.setLook({ highContrast: true, reduceMotion: false, motion: true });
    expect(made).toEqual([...FIRST, ...WIN]);
    expect(removed).toEqual([]);
  });

  it("makes the win's light at the first win when that comes before the night is shown", () => {
    const { light, made, win } = lighthouse(STILL, PHONE, false);
    light.ignite();
    expect(made).toEqual([...FIRST, ...WIN]);
    expect(win().beams).toHaveLength(2);
  });

  it('paints them again, in place of the old ones, for another tower height', () => {
    expect(towerOf(PANEL)).not.toBe(towerOf(PHONE));
    const { light, made, removed, live } = lighthouse();
    light.setStage(PANEL);
    expect(removed).toEqual(SIX);
    expect(made).toEqual([...FIRST, ...WIN, ...SIX]);
    expect([...live].sort()).toEqual([...SIX].sort());
  });

  it('takes its textures and its sprites away when destroyed', () => {
    const { light, images, live } = lighthouse(MOVING);
    light.destroy();
    expect(live.size).toBe(0);
    expect(images.length).toBeGreaterThan(0);
    expect(images.every((image) => image.destroyed)).toBe(true);
  });

  it('makes no sprite before the stage has a size', () => {
    const stand = sceneStandIn();
    const light = new Lighthouse(stand.scene, { sky: 1, light: 2 });
    light.jumpTo(1, 2);
    expect(light.parts).toBeNull();
    expect(stand.images).toEqual([]);
    expect(stand.made).toEqual([]);
  });
});

describe('the lamp follows the board (H4)', () => {
  it('shows a first or restored board at once: the lamp at 0.15 + 0.85 of the share, the halo for it, nothing moving', () => {
    const { light, parts, win, tweens } = lighthouse();
    light.jumpTo(1, 2);
    const { lamp, halo } = parts();
    const { haze, path } = win();
    expect(lamp.alpha).toBeCloseTo(lampAlpha(0.5), 9);
    expect(lamp.alpha).toBeCloseTo(0.575, 9);
    expect(halo.alpha).toBeCloseTo(haloAlpha(0.5, false), 9);
    expect(halo.scale).toBeCloseTo(haloScale(towerOf(PHONE), PHONE.dpr, 0.5), 9);
    expect(halo.blendMode).toBe(1);
    expect([haze.visible, path.visible]).toEqual([false, false]);
    expect(tweens).toEqual([]);
  });

  it('fills over LAMP_UP_MS with a pulse of the halo for a lantern lit, and dims over LAMP_DOWN_MS for one put out', () => {
    const { light, parts, on } = lighthouse();
    light.jumpTo(0, 2);
    light.setLevel(1, 2, true);
    const { lamp, halo } = parts();
    const scale = haloScale(towerOf(PHONE), PHONE.dpr, 0.5);
    expect(on(lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0.5), LAMP_UP_MS]]);
    expect(halo.scale).toBeCloseTo(scale * HALO_PULSE, 9);
    expect(on(halo).find((tween) => 'scale' in tween.config)?.config).toMatchObject({ scale, duration: HALO_PULSE_MS });
    light.setLevel(0, 2, true);
    expect(on(lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0), LAMP_DOWN_MS]]);
  });

  it('does nothing for a play that leaves the lanterns as they were', () => {
    const { light, tweens } = lighthouse();
    light.jumpTo(1, 3);
    light.setLevel(1, 3, true);
    expect(tweens).toEqual([]);
  });

  it("waits for the previous win's beam, then dims a new board's lamp over DIM_MS", () => {
    const { light, parts, on, time, timers } = lighthouse();
    time.now = 1000;
    light.ignite();
    time.now = 1500;
    light.newBoard(0, 3);
    expect(timers.map((timer) => timer.delay)).toEqual([1000 + BEAM_UNTIL - 1500]);
    expect(on(parts().lamp)).toEqual([]);
    expect(parts().lamp.alpha).toBe(1);
    time.now = 1000 + BEAM_UNTIL;
    timers[0]?.run();
    expect(on(parts().lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0), DIM_MS]]);
  });

  it('waits as long for the beam at rest of a quiet win', () => {
    const { light, time, timers } = lighthouse();
    time.now = 1000;
    light.settle();
    light.newBoard(0, 3);
    expect(timers.map((timer) => timer.delay)).toEqual([QUIET_BEAM_UNTIL]);
  });

  it('starts the dimming at once when the beam is over already', () => {
    const { light, time, timers } = lighthouse();
    light.ignite();
    time.now = BEAM_UNTIL + 600;
    light.newBoard(0, 3);
    expect(timers.map((timer) => timer.delay)).toEqual([0]);
  });

  it("drops a waiting dimming at the new board's first step, even one that lights nothing", () => {
    const { light, parts, on, time, timers } = lighthouse();
    light.ignite();
    light.newBoard(0, 3);
    time.now = 1200;
    light.setLevel(0, 3, true);
    expect(timers[0]?.removed).toBe(true);
    expect(on(parts().lamp).map((tween) => tween.config.alpha)).toEqual([lampAlpha(0)]);
  });

  it('drops a running dimming at a lantern lit, and the lamp follows the board from then on', () => {
    const { light, parts, on, time, timers } = lighthouse();
    light.burn();
    light.newBoard(0, 2);
    timers[0]?.run();
    time.now = 200;
    light.setLevel(1, 2, true);
    expect(on(parts().lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0.5), LAMP_UP_MS]]);
    light.newBoard(0, 2);
    light.jumpTo(1, 2);
    expect(timers.map((timer) => timer.removed)).toEqual([false, true]);
  });

  it('carries the rest of a running dimming over to the new sprites when the stage changes size', () => {
    const { light, parts, on, time, timers } = lighthouse();
    light.burn();
    light.newBoard(0, 2);
    timers[0]?.run();
    time.now = 200;
    light.setStage(PANEL);
    const lamp = parts().lamp;
    expect(lamp.alpha).toBeCloseTo(lampAlpha(1 - 200 / DIM_MS), 9);
    expect(on(lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0), DIM_MS - 200]]);
  });
});

describe('a lit board looked back on, reduced motion and high contrast (H4)', () => {
  it('burns a lit board looked back on at once: lamp full, haze and path at rest, the halo breathing with motion', () => {
    const { light, parts, win, on } = lighthouse(MOVING);
    light.burn();
    const { lamp, halo } = parts();
    const { haze, path } = win();
    expect(lamp.alpha).toBe(1);
    expect([haze.visible, haze.alpha]).toEqual([true, SETTLED_HAZE]);
    expect([path.visible, path.alpha]).toEqual([true, SETTLED_PATH]);
    expect(on(halo).map((tween) => [tween.config.repeat, tween.config.yoyo, tween.config.duration])).toEqual([[-1, true, BREATH_MS]]);
  });

  it("fades the haze and the path out with the lamp's dimming when the next board comes, then hides them", () => {
    const { light, win, on, timers } = lighthouse();
    light.burn();
    light.newBoard(0, 3);
    timers[0]?.run();
    const { haze, path } = win();
    for (const sprite of [haze, path]) {
      expect(on(sprite).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[0, DIM_MS]]);
      expect(sprite.visible).toBe(true);
      complete(on(sprite)[0]);
      expect(sprite.visible).toBe(false);
    }
  });

  it('takes them away as the next board is played, before its dimming', () => {
    const { light, win, on } = lighthouse();
    light.burn();
    light.newBoard(0, 3);
    light.setLevel(1, 3, true);
    const { haze, path } = win();
    for (const sprite of [haze, path]) {
      expect(on(sprite).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[0, LAMP_UP_MS]]);
      complete(on(sprite)[0]);
    }
    expect([haze.visible, path.visible]).toEqual([false, false]);
  });

  it('sets them at once with reduced motion', () => {
    const { light, win, timers } = lighthouse({ highContrast: false, reduceMotion: true, motion: false });
    light.burn();
    light.newBoard(0, 3);
    timers[0]?.run();
    expect([win().haze.visible, win().path.visible]).toEqual([false, false]);
  });

  it('moves nothing with reduced motion: no tween for a lantern, a dimming or a lit board, and no twinkle', () => {
    const { light, parts, tweens, timers, images } = lighthouse({ highContrast: false, reduceMotion: true, motion: false });
    light.jumpTo(0, 2);
    light.setLevel(1, 2, true);
    expect(parts().lamp.alpha).toBeCloseTo(lampAlpha(0.5), 9);
    light.newBoard(0, 2);
    timers[0]?.run();
    expect(parts().lamp.alpha).toBeCloseTo(lampAlpha(0), 9);
    light.burn();
    expect(tweens).toEqual([]);
    expect(images.filter((image) => image.texture === 'light:twinkle' || image.texture === 'light:glint')).toEqual([]);
  });

  it('in high contrast shows the outline, leaves a dark lamp room empty and has no haze', () => {
    const { light, parts } = lighthouse({ highContrast: true, reduceMotion: false, motion: false });
    light.jumpTo(0, 2);
    expect(parts().ring.visible).toBe(true);
    expect(parts().lamp.alpha).toBe(0);
    light.burn();
    const shown = light.parts?.win;
    expect([shown?.haze.visible, shown?.path.alpha]).toEqual([false, SETTLED_PATH_HIGH_CONTRAST]);
    light.setLook(STILL);
    expect(parts().ring.visible).toBe(false);
  });
});

describe('what moves in the night (H1)', () => {
  it('makes seven twinkles and three glints with motion, hidden until the night under them is painted', () => {
    const { light, images } = lighthouse(MOVING, PHONE, false);
    const sky = (): Shown[] => images.filter((image) => !image.destroyed && (image.texture === 'light:twinkle' || image.texture === 'light:glint'));
    expect(sky().map((image) => image.texture).sort()).toEqual([...Array(3).fill('light:glint'), ...Array(7).fill('light:twinkle')]);
    expect(sky().every((image) => !image.visible)).toBe(true);
    light.setNightShown(true);
    expect(sky().every((image) => image.visible)).toBe(true);
    light.setStage(PANEL);
    expect(sky()).toHaveLength(10);
    expect(sky().every((image) => image.visible)).toBe(true);
  });

  it('makes none without motion (the 2D renderer)', () => {
    const { images } = lighthouse();
    expect(images.filter((image) => image.texture === 'light:twinkle' || image.texture === 'light:glint')).toEqual([]);
  });
});

describe('the win lights the lamp (H14, design Appendix C)', () => {
  /** The beams' scale at full length, from where the light stands on the phone. */
  const beamScale = lightPlan(skyFrame({ width: PHONE.width / PHONE.dpr, height: PHONE.height / PHONE.dpr }), PHONE).beam.w / 256;

  it('runs it all on one clock from R that ends with the beam, 1400 ms later', () => {
    const { light, clock } = lighthouse(MOVING);
    light.jumpTo(1, 3);
    light.ignite();
    expect(clock().config).toMatchObject({ t: BEAM_UNTIL, duration: BEAM_UNTIL, ease: 'Linear' });
  });

  it('ignites the lamp room white for 120 ms, cooling over 200, and brings the halo to its full size and alpha in 200 ms', () => {
    const { light, parts, at } = lighthouse(MOVING);
    light.jumpTo(1, 3);
    const before = { scale: parts().halo.scale, alpha: parts().halo.alpha };
    light.ignite();
    const { lamp, hot, halo } = parts();
    expect(lamp.alpha).toBe(1);
    at(0);
    expect([hot.alpha, halo.scale, halo.alpha]).toEqual([1, before.scale, before.alpha]);
    at(119);
    expect(hot.alpha).toBe(1);
    at(220);
    expect(hot.alpha).toBeCloseTo(0.5, 9);
    at(200);
    expect(halo.scale).toBeCloseTo(haloScale(towerOf(PHONE), PHONE.dpr, 1), 9);
    expect(halo.alpha).toBeCloseTo(haloAlpha(1, false), 9);
    at(320);
    expect(hot.alpha).toBe(0);
  });

  it('sweeps the front beam once from pointing right to pointing left and the back beam the other way, never upward', () => {
    const { light, win, at } = lighthouse(MOVING);
    light.ignite();
    const [front, back] = win().beams;
    for (let t = 0; t <= BEAM_UNTIL; t += 25) {
      at(t);
      for (const beam of [front, back]) {
        expect(beam.visible).toBe(beam.alpha > 0);
        // The far end of a beam (origin at the lamp) is level with the lamp or below it.
        expect(beam.scaleX * Math.sin(beam.rotation)).toBeGreaterThanOrEqual(0);
      }
      expect(back.scaleX).toBeCloseTo(-front.scaleX, 9);
    }
    at(60);
    expect(front.scaleX).toBeCloseTo(beamScale, 3);
    at(725);
    expect(front.scaleX).toBeCloseTo(0, 9);
    at(1390);
    expect(front.scaleX).toBeCloseTo(-beamScale, 3);
  });

  it('shows the beams only from R + 50 to R + 1400, at 0.55 and 0.25 at their brightest', () => {
    const { light, win, at } = lighthouse(MOVING);
    light.ignite();
    const [front, back] = win().beams;
    for (const t of [0, 50, BEAM_UNTIL]) {
      at(t);
      expect([front.visible, back.visible]).toEqual([false, false]);
    }
    at(600);
    expect([front.alpha, back.alpha]).toEqual([0.55, 0.25]);
    expect([front.visible, back.visible]).toEqual([true, true]);
  });

  it('flares the halo to 1.3 of its full size as the beam faces the player', () => {
    const { light, parts, at } = lighthouse(MOVING);
    light.ignite();
    at(725);
    expect(parts().halo.scale).toBeCloseTo(haloScale(towerOf(PHONE), PHONE.dpr, 1) * HALO_FLARE, 6);
  });

  it('warms the horizon to 0.22 and rolls the light path down the sea to 0.4, each from nothing', () => {
    const { light, win, at } = lighthouse(MOVING);
    light.ignite();
    const { haze, path } = win();
    at(100);
    expect([haze.visible, path.visible]).toEqual([false, false]);
    at(340);
    expect([haze.visible, haze.alpha]).toEqual([true, expect.closeTo(0.22, 9)]);
    at(520);
    const length = path.scaleY;
    expect([path.visible, path.alpha]).toEqual([true, expect.closeTo(0.4, 9)]);
    at(360);
    expect(path.scaleY).toBeCloseTo(length * Math.SQRT1_2, 9);
  });

  it('ends as a burning lamp is kept: the beams put away, the haze at 0.12 and the path at 0.2, the halo breathing', () => {
    const { light, parts, win, on, at, clock } = lighthouse(MOVING);
    light.ignite();
    at(BEAM_UNTIL);
    complete(clock());
    const { haze, path, beams } = win();
    expect([haze.visible, haze.alpha, path.visible, path.alpha]).toEqual([true, SETTLED_HAZE, true, SETTLED_PATH]);
    expect(beams.map((beam) => beam.visible)).toEqual([false, false]);
    expect(on(parts().halo).map((tween) => [tween.config.repeat, tween.config.yoyo, tween.config.duration])).toEqual([[-1, true, BREATH_MS]]);
  });

  it('in high contrast sweeps brighter beams, warms no horizon and leaves a brighter path', () => {
    const { light, win, at, clock } = lighthouse({ highContrast: true, reduceMotion: false, motion: true });
    light.ignite();
    const { beams, haze, path } = win();
    at(600);
    expect([beams[0].alpha, beams[1].alpha, haze.visible]).toEqual([0.7, 0.35, false]);
    at(520);
    expect(path.alpha).toBeCloseTo(0.45, 9);
    at(BEAM_UNTIL);
    complete(clock());
    expect([haze.visible, path.alpha]).toEqual([false, SETTLED_PATH_HIGH_CONTRAST]);
  });

  it('with reduced motion fades the lamp, the haze and the path up over 300 ms and rests the beam toward the island for a moment', () => {
    const { light, parts, win, on, at, clock } = lighthouse({ highContrast: false, reduceMotion: true, motion: false });
    light.jumpTo(1, 3);
    light.settle();
    const { lamp, halo } = parts();
    const { beams, haze, path } = win();
    expect(on(lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[1, QUIET_FADE_MS]]);
    expect(on(haze).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[SETTLED_HAZE, QUIET_FADE_MS]]);
    expect(on(path).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[SETTLED_PATH, QUIET_FADE_MS]]);
    // Still: no flash of the lamp room, no pulse or breath of the halo.
    expect(parts().hot.alpha).toBe(0);
    expect(on(halo).some((tween) => tween.config.repeat === -1)).toBe(false);
    expect(clock().config).toMatchObject({ t: QUIET_BEAM_UNTIL, duration: QUIET_BEAM_UNTIL });
    const [front, back] = beams;
    // Toward the island: pointing left, its far end below the lamp.
    expect(front.scaleX).toBeCloseTo(-beamScale, 6);
    expect(front.scaleX * Math.sin(front.rotation)).toBeGreaterThan(0);
    at(0);
    expect(front.visible).toBe(false);
    at(150);
    expect([front.visible, front.alpha]).toEqual([true, expect.closeTo(0.175, 9)]);
    at(700);
    expect(front.alpha).toBeCloseTo(0.35, 9);
    expect(front.scaleX).toBeCloseTo(-beamScale, 6);
    at(QUIET_BEAM_UNTIL);
    expect(front.visible).toBe(false);
    expect(back.visible).toBe(false);
  });

  it('puts a beam still in the sky away at once when the next board is played', () => {
    const { light, win, at, time } = lighthouse(MOVING);
    light.ignite();
    at(600);
    time.now = 600;
    light.newBoard(0, 3);
    light.setLevel(1, 3, true);
    expect(win().beams.map((beam) => beam.visible)).toEqual([false, false]);
  });
});

describe('where the light stands on the night (LOOK-3, LOOK-4)', () => {
  for (const [dpr, look] of [
    [1, MOVING],
    [2, MOVING],
    [2, { highContrast: true, reduceMotion: false, motion: true }],
  ] as const) {
    it(`puts every sprite over what the night paints under it, at a pixel ratio of ${dpr}${look.highContrast ? ' in high contrast' : ''}`, () => {
      const stage: LightStage = { width: 390 * dpr, height: 569 * dpr, dpr };
      const { images, parts, win, frames } = lighthouse(look, stage);
      const frame = skyFrame({ width: 390, height: 569 });
      const plan = lightPlan(frame, stage);
      const room = lampRoomBox(frame.tower);
      const { lamp, hot, ring, halo } = parts();
      // The halo glows round the lamp, in the lamp room the night paints dark.
      expect([halo.x, halo.y]).toEqual([frame.lamp.x * dpr, frame.lamp.y * dpr]);
      expect(halo.x).toBeGreaterThan(room.x * dpr);
      expect(halo.x).toBeLessThan((room.x + room.w) * dpr);
      expect(halo.y).toBeGreaterThan(room.y * dpr);
      expect(halo.y).toBeLessThan((room.y + room.h) * dpr);
      // The lit glass covers that room, every edge within half a device pixel: a full lamp fills it (LOOK-4).
      for (const sprite of [lamp, hot, ring]) {
        const size = frames.get(`light:sheet:${sprite.frame ?? ''}`);
        if (!size) throw new Error(`no frame ${sprite.frame ?? ''} on the sheet`);
        expect([sprite.x, sprite.y]).toEqual([plan.room.x, plan.room.y]);
        expect(Math.abs(sprite.x - size.w / 2 - room.x * dpr)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(sprite.x + size.w / 2 - (room.x + room.w) * dpr)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(sprite.y - size.h / 2 - room.y * dpr)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(sprite.y + size.h / 2 - (room.y + room.h) * dpr)).toBeLessThanOrEqual(0.5);
      }
      expect([lamp.frame, ring.visible]).toEqual(look.highContrast ? ['hot', true] : ['lamp', false]);
      // The beams turn about the lamp; the path runs down the sea from the horizon under it; the haze lies along the horizon.
      for (const beam of win().beams) expect([beam.x, beam.y]).toEqual([frame.lamp.x * dpr, frame.lamp.y * dpr]);
      expect([win().path.x, win().path.y]).toEqual([frame.lamp.x * dpr, frame.horizon * dpr]);
      expect([win().haze.x, win().haze.y]).toEqual([plan.haze.x, frame.horizon * dpr]);
      const live = images.filter((image) => !image.destroyed);
      const placed = (texture: string): number[][] => live.filter((image) => image.texture === texture).map((image) => [image.x, image.y]);
      expect(placed('light:twinkle')).toEqual(twinkleStars(frame, starsFor(frame)).map((star) => [star.x * dpr, star.y * dpr]));
      expect(placed('light:glint')).toEqual(glintSpots(frame).map((spot) => [spot.x * dpr, spot.y * dpr]));
    });
  }
});
