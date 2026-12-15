import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { skyFrame } from '../../../src/game/board/backdrop';
import {
  BREATH_MS,
  DIM_MS,
  HALO_PULSE,
  HALO_PULSE_MS,
  LAMP_DOWN_MS,
  LAMP_UP_MS,
  SETTLED_HAZE,
  SETTLED_PATH,
  SETTLED_PATH_HIGH_CONTRAST,
  haloAlpha,
  haloScale,
  lampAlpha,
} from '../../../src/game/board/lamp';
import type { LightStage } from '../../../src/game/board/lamp';
import { Lighthouse } from '../../../src/game/board/lighthouse';
import type { LightLook } from '../../../src/game/board/lighthouse';

/**
 * The Lighthouse itself (H4), on a stand-in for the few parts of Phaser it uses: images, tweens,
 * a delayed call, the scene's clock and the texture manager. The rules it follows are LampState's
 * and lampLook's (lighthouse.test.ts); these check that the class keeps them: the dimming timer
 * dropped by the first play, the beam waited for, nothing moving with reduced motion, the haze and
 * the path only for a lit board looked back on, the six textures painted once per tower.
 */

vi.mock('phaser', () => {
  class Image {
    alpha = 1;
    visible = true;
    scale = 1;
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
    setScale(scale: number): this {
      this.scale = scale;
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
    setRotation(): this {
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
  alpha: number;
  visible: boolean;
  scale: number;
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
        return { add: () => undefined };
      },
    },
  };
  return { scene: scene as unknown as Phaser.Scene, time, tweens, timers, images, made, removed, live };
}

/** Phone and panel stages, device px at a pixel ratio of 2 (Appendix A: towers of 99 and 96 CSS px). */
const PHONE: LightStage = { width: 780, height: 1138, dpr: 2 };
const PANEL: LightStage = { width: 1520, height: 1090, dpr: 2 };
const SIX = ['light:sheet', 'light:beam', 'light:haze', 'light:path', 'light:twinkle', 'light:glint'];

const STILL: LightLook = { highContrast: false, reduceMotion: false, motion: false };

function lighthouse(look: LightLook = STILL, stage: LightStage = PHONE) {
  const stand = sceneStandIn();
  const light = new Lighthouse(stand.scene, { sky: 1, light: 2 });
  light.setLook(look);
  light.setStage(stage);
  const parts = (): Record<'lamp' | 'hot' | 'ring' | 'halo' | 'haze' | 'path', Shown> & { beams: Shown[] } => {
    const now = light.parts;
    if (!now) throw new Error('the light has no sprites');
    return now as unknown as Record<'lamp' | 'hot' | 'ring' | 'halo' | 'haze' | 'path', Shown> & { beams: Shown[] };
  };
  /** The tweens still running on a sprite, newest last. */
  const on = (sprite: Shown): Tween[] => stand.tweens.filter((tween) => tween.config.targets === sprite && !tween.stopped);
  return { ...stand, light, parts, on };
}

const towerOf = (stage: LightStage): number => skyFrame({ width: stage.width / stage.dpr, height: stage.height / stage.dpr }).tower.height;

beforeEach(() => {
  // Anything asked of a canvas context answers with the same stand-in: painters only draw.
  const anything: unknown = new Proxy(function () {}, { get: () => anything, apply: () => anything, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => anything }) });
});
afterEach(() => vi.unstubAllGlobals());

describe('the Lighthouse paints its six textures (H4)', () => {
  it('paints them once for a stage, and not again for the same tower and pixel ratio or another look', () => {
    const { light, made, removed } = lighthouse();
    expect(made).toEqual(SIX);
    light.setStage({ ...PHONE });
    light.setLook({ highContrast: true, reduceMotion: false, motion: true });
    expect(made).toEqual(SIX);
    expect(removed).toEqual([]);
  });

  it('paints them again, in place of the old ones, for another tower height', () => {
    expect(towerOf(PANEL)).not.toBe(towerOf(PHONE));
    const { light, made, removed, live } = lighthouse();
    light.setStage(PANEL);
    expect(removed).toEqual(SIX);
    expect(made).toEqual([...SIX, ...SIX]);
    expect([...live].sort()).toEqual([...SIX].sort());
  });

  it('takes its textures and its sprites away when destroyed', () => {
    const { light, images, live } = lighthouse({ highContrast: false, reduceMotion: false, motion: true });
    light.setNightShown(true);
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
    const { light, parts, tweens } = lighthouse();
    light.jumpTo(1, 2);
    const { lamp, halo, haze, path } = parts();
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
    light.burn();
    time.now = 1000;
    light.beamUntil(2500);
    light.newBoard(0, 3);
    expect(timers.map((timer) => timer.delay)).toEqual([1500]);
    expect(on(parts().lamp)).toEqual([]);
    expect(parts().lamp.alpha).toBe(1);
    time.now = 2500;
    timers[0]?.run();
    expect(on(parts().lamp).map((tween) => [tween.config.alpha, tween.config.duration])).toEqual([[lampAlpha(0), DIM_MS]]);
  });

  it('starts the dimming at once when the beam is over already', () => {
    const { light, time, timers } = lighthouse();
    light.beamUntil(500);
    time.now = 1000;
    light.newBoard(0, 3);
    expect(timers.map((timer) => timer.delay)).toEqual([0]);
  });

  it("drops a waiting dimming at the new board's first step, even one that lights nothing", () => {
    const { light, parts, on, time, timers } = lighthouse();
    light.burn();
    light.beamUntil(2500);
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
    const { light, parts, on } = lighthouse({ highContrast: false, reduceMotion: false, motion: true });
    light.burn();
    const { lamp, halo, haze, path } = parts();
    expect(lamp.alpha).toBe(1);
    expect([haze.visible, haze.alpha]).toEqual([true, SETTLED_HAZE]);
    expect([path.visible, path.alpha]).toEqual([true, SETTLED_PATH]);
    expect(on(halo).map((tween) => [tween.config.repeat, tween.config.yoyo, tween.config.duration])).toEqual([[-1, true, BREATH_MS]]);
  });

  it('leaves the haze and the path at rest again once that board is played or left', () => {
    const { light, parts } = lighthouse();
    light.burn();
    light.newBoard(0, 3);
    light.setLevel(1, 3, true);
    expect([parts().haze.visible, parts().path.visible]).toEqual([false, false]);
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
    expect([parts().haze.visible, parts().path.alpha]).toEqual([false, SETTLED_PATH_HIGH_CONTRAST]);
    light.setLook(STILL);
    expect(parts().ring.visible).toBe(false);
  });
});

describe('what moves in the night (H1)', () => {
  it('makes seven twinkles and three glints with motion, hidden until the night under them is painted', () => {
    const { light, images } = lighthouse({ highContrast: false, reduceMotion: false, motion: true });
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
    const { light, images } = lighthouse();
    light.setNightShown(true);
    expect(images.filter((image) => image.texture === 'light:twinkle' || image.texture === 'light:glint')).toEqual([]);
  });
});
