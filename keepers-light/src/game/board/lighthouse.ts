import Phaser from 'phaser';
import { paintBeamSprite } from '../island/paint';
import { PALETTE } from '../palette';
import { addPaintedCanvas } from '../shared/texture';
import type { SkyFrame } from './backdrop';
import { glintSpots, skyFrame, starsFor, twinkleStars } from './backdrop';
import type { LightStage } from './lamp';
import {
  BREATH,
  BREATH_MS,
  DIM_MS,
  HALO_PULSE,
  HALO_PULSE_MS,
  HALO_PX,
  LAMP_DOWN_MS,
  LAMP_UP_MS,
  LIGHT_FRAME,
  LampState,
  glintTiming,
  haloScale,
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
  twinkleTiming,
} from './lamp';

/**
 * The far lighthouse's light, and the little that moves in the night: the board scene owns one
 * Lighthouse, in stage coordinates (a board's glide does not move it). The rules and the pictures
 * are in lamp.ts; this shows them.
 *
 * Each lantern lit sends light to the lighthouse: its lamp room fills one step (lit / total) and
 * its halo pulses; an undo that puts a lantern out dims it again. A new board starts with a dark
 * lamp, dimmed over DIM_MS once the previous win's beam has finished, unless the new board is
 * played first. A lit board looked back on burns at once, settled.
 *
 * The lighthouse burns in its own amber ramp whatever the player's lamp glass, and every colour is
 * painted into its textures (the 2D renderer does not tint). The six textures are painted once per
 * tower height and pixel ratio: the sheet (halo, lamp room, the lamp room hot, the high-contrast
 * outline), the beam, the horizon haze, the light path on the sea, the twinkle and the glint.
 *
 * The win's ignition, sweep and settle (H14) build on `parts`: every sprite is made here, placed
 * and at rest (beams, haze and path hidden), and `beamUntil` tells a new board's dimming to wait.
 *
 * Over the night's brightest stars seven twinkles breathe and three glints drift on the moon path,
 * with WebGL and motion on only, and only once the night is painted under them.
 */

const KEYS = {
  sheet: 'light:sheet',
  beam: 'light:beam',
  haze: 'light:haze',
  path: 'light:path',
  twinkle: 'light:twinkle',
  glint: 'light:glint',
} as const;

/** Every texture the light paints; none other. */
const LIGHT_TEXTURES: readonly string[] = Object.values(KEYS);

/** Sizes of the stretched textures, pixels: the beam, the haze and the path are always shown scaled. */
const BEAM_W = 256;
const BEAM_H = 64;
const HAZE_W = 64;
const HAZE_H = 16;
const PATH_W = 32;
const PATH_H = 128;
/** The twinkle's side and the glint's size, CSS px (painted at the pixel ratio). */
const TWINKLE_CSS = 8;
const GLINT_CSS = { w: 16, h: 4 };

function canvasOf(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width));
  canvas.height = Math.max(1, Math.ceil(height));
  const ctx = canvas.getContext('2d');
  return ctx ? { canvas, ctx } : null;
}

// --- The lighthouse ----------------------------------------------------------------------------------

type Image = Phaser.GameObjects.Image;
type Tween = Phaser.Tweens.Tween;

export interface LightLook {
  highContrast: boolean;
  reduceMotion: boolean;
  /** Twinkles, glints and the halo's breath move: WebGL, and motion on. */
  motion: boolean;
}

/** The sprites of the light, for the win (H14). Null until the stage has a size. */
export interface LightParts {
  /** The lamp room's glass, `#ffd58f` (in high contrast `#fff4de`, with `ring` over it). */
  lamp: Image;
  /** The same in `#fff4de`, at alpha 0: the ignition's flash. */
  hot: Image;
  /** The high-contrast outline of the lamp room; hidden otherwise. */
  ring: Image;
  /** The halo round the lamp (ADD). Its scale is set from haloRadius; `haloScale` gives it for a share. */
  halo: Image;
  /** Front and back beam, anchored at the lamp (origin 0, 0.5), hidden. */
  beams: [Image, Image];
  /** The horizon's warm haze (ADD), hidden. */
  haze: Image;
  /** The light path from under the lamp down the sea (ADD, origin 0.5, 0), hidden. */
  path: Image;
}

export class Lighthouse {
  private readonly scene: Phaser.Scene;
  private readonly depthSky: number;
  private readonly depthLight: number;
  private readonly state = new LampState();
  private look: LightLook = { highContrast: false, reduceMotion: false, motion: false };
  private stage: LightStage | null = null;
  private frame: SkyFrame | null = null;
  /** What the textures were painted for: the tower's height and the pixel ratio. */
  private painted = '';
  private parts_: LightParts | null = null;
  private twinkles: Image[] = [];
  private glints: Image[] = [];
  private skyTweens: Tween[] = [];
  private tweens: Tween[] = [];
  private dimTimer: Phaser.Time.TimerEvent | null = null;
  /** The lamp is burning for a lit board looked back on: haze and path at rest, the halo breathing. */
  private burning = false;
  private nightShown = false;
  /** Scene time at which the previous win's beam has finished; a new board's dimming waits for it. */
  private beamEnds = 0;

  constructor(scene: Phaser.Scene, depths: { sky: number; light: number }) {
    this.scene = scene;
    this.depthSky = depths.sky;
    this.depthLight = depths.light;
  }

  /** The sprites of the light, for the win's ignition, sweep and settle (H14). */
  get parts(): LightParts | null {
    return this.parts_;
  }

  /** The frame of the night the light stands in, CSS px. */
  get sky(): SkyFrame | null {
    return this.frame;
  }

  /** The halo's scale for a share of lanterns lit. */
  haloScale(share: number): number {
    const { stage, frame } = this;
    return stage && frame ? haloScale(frame.tower.height, stage.dpr, share) : 1;
  }

  /** The previous win's beam is in the sky until scene time `ms`: a new board's lamp dims after it. */
  beamUntil(ms: number): void {
    this.beamEnds = ms;
  }

  /** The stage has this size now (device px), or none. Textures are painted again only for a new tower height or pixel ratio. */
  setStage(stage: LightStage | null): void {
    this.stage = stage;
    this.frame = stage ? skyFrame({ width: stage.width / stage.dpr, height: stage.height / stage.dpr }) : null;
    this.build();
  }

  setLook(look: LightLook): void {
    const changed = look.highContrast !== this.look.highContrast || look.reduceMotion !== this.look.reduceMotion || look.motion !== this.look.motion;
    this.look = { ...look };
    if (changed) this.build();
  }

  /** The night behind is painted (or not yet): the twinkles show over its stars only once it is. */
  setNightShown(shown: boolean): void {
    this.nightShown = shown;
    for (const sprite of [...this.twinkles, ...this.glints]) sprite.setVisible(shown);
  }

  /**
   * The board was played: a lantern lit or went out, a tile was stepped on or taken off. A new
   * board's dimming that has not finished is dropped, and the lamp follows the board. `animate`
   * fills it over LAMP_UP_MS with a pulse of the halo, or dims it over LAMP_DOWN_MS.
   */
  setLevel(lit: number, total: number, animate: boolean): void {
    const before = this.state.share;
    const share = litShare(lit, total);
    const cancelled = this.state.play(share);
    if (cancelled) this.stopDimming();
    if (!cancelled && share === before) return;
    this.burning = false;
    this.show(share, animate && !this.look.reduceMotion ? (share >= before ? LAMP_UP_MS : LAMP_DOWN_MS) : 0, share > before);
  }

  /** A new board glides in, `lit` of its `total` lanterns lit: the lamp dims to that over DIM_MS once the previous beam is over. */
  newBoard(lit: number, total: number): void {
    const share = litShare(lit, total);
    this.stopDimming();
    const now = this.scene.time.now;
    const start = Math.max(now, this.beamEnds);
    this.state.dim(share, start);
    // With reduced motion the lamp is set at once, at the moment it would have begun to dim.
    const ms = this.look.reduceMotion ? 0 : DIM_MS;
    this.dimTimer = this.scene.time.delayedCall(start - now, () => {
      this.dimTimer = null;
      this.burning = false;
      this.show(share, ms, false);
    });
  }

  /** A board appears as it is (the first board, a restored one): the lamp shows its lanterns at once. */
  jumpTo(lit: number, total: number): void {
    this.stopDimming();
    this.state.jump(litShare(lit, total));
    this.burning = false;
    this.show(this.state.share, 0, false);
  }

  /** A lit board looked back on: the lamp full and burning, haze and path at rest, at once. */
  burn(): void {
    this.stopDimming();
    this.state.jump(1);
    this.burning = true;
    this.show(1, 0, false);
  }

  destroy(): void {
    this.stopDimming();
    this.clearSprites();
    for (const key of LIGHT_TEXTURES) {
      if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    }
    this.painted = '';
  }

  // --- Building -----------------------------------------------------------------------------------

  /** Paints the textures if the stage needs new ones, and makes and places every sprite for the stage and look. */
  private build(): void {
    this.clearSprites();
    const { stage, frame } = this;
    if (!stage || !frame) return;
    this.paint(frame, stage.dpr);
    const scene = this.scene;
    const image = (key: string, frameName?: string): Image => {
      const sprite = new Phaser.GameObjects.Image(scene, 0, 0, key, frameName);
      scene.add.existing(sprite);
      return sprite.setDepth(this.depthLight);
    };
    const plan = lightPlan(frame, stage);
    const { lamp: at, beam } = plan;
    const hc = this.look.highContrast;
    const add = Phaser.BlendModes.ADD;
    // Made back to front: the light on the sea and the sky, the beams, then the lamp in its halo.
    const beamOf = (): Image =>
      image(KEYS.beam).setOrigin(0, 0.5).setPosition(beam.x, beam.y).setDisplaySize(beam.w, beam.h).setRotation(beam.tilt).setBlendMode(add).setAlpha(0).setVisible(false);
    const beams: [Image, Image] = [beamOf(), beamOf()];
    const haze = image(KEYS.haze).setOrigin(0.5, 0.62).setPosition(plan.haze.x, plan.haze.y).setDisplaySize(plan.haze.w, plan.haze.h).setBlendMode(add).setAlpha(0).setVisible(false);
    const path = image(KEYS.path).setOrigin(0.5, 0).setPosition(plan.path.x, plan.path.y).setDisplaySize(plan.path.w, plan.path.h).setBlendMode(add).setAlpha(0).setVisible(false);
    const halo = image(KEYS.sheet, LIGHT_FRAME.halo).setPosition(at.x, at.y).setBlendMode(add);
    const lamp = image(KEYS.sheet, hc ? LIGHT_FRAME.hot : LIGHT_FRAME.lamp).setPosition(at.x, at.y);
    const hot = image(KEYS.sheet, LIGHT_FRAME.hot).setPosition(at.x, at.y).setAlpha(0);
    const ring = image(KEYS.sheet, LIGHT_FRAME.ring).setPosition(at.x, at.y).setVisible(hc);
    this.parts_ = { lamp, hot, ring, halo, beams, haze, path };
    const now = this.scene.time.now;
    this.show(this.state.at(now), 0, false);
    // A resize in the middle of a dimming: the rest of it plays on the new sprites (one still waiting has its timer).
    const left = this.state.dimmingLeft(now);
    if (left > 0) this.show(this.state.share, this.look.reduceMotion ? 0 : left, false);
    this.buildSky(frame, stage.dpr);
  }

  /** The twinkles over the brightest stars and the glints on the moon path. Only with motion. */
  private buildSky(frame: SkyFrame, dpr: number): void {
    if (!this.look.motion || this.look.reduceMotion) return;
    const scene = this.scene;
    const make = (key: string, x: number, y: number): Image => {
      const sprite = new Phaser.GameObjects.Image(scene, x * dpr, y * dpr, key).setDepth(this.depthSky).setVisible(this.nightShown);
      scene.add.existing(sprite);
      return sprite;
    };
    twinkleStars(frame, starsFor(frame)).forEach((star, i) => {
      const sprite = make(KEYS.twinkle, star.x, star.y).setAlpha(0.25);
      this.twinkles.push(sprite);
      this.skyTweens.push(scene.tweens.add({ targets: sprite, alpha: 0.9, ...twinkleTiming(i), yoyo: true, repeat: -1, ease: 'Sine.easeInOut' }));
    });
    glintSpots(frame).forEach((spot, i) => {
      const sprite = make(KEYS.glint, spot.x, spot.y).setAlpha(0);
      this.glints.push(sprite);
      this.skyTweens.push(scene.tweens.add({ targets: sprite, alpha: 0.5, ...glintTiming(i), yoyo: true, repeat: -1, ease: 'Sine.easeInOut' }));
    });
  }

  /** The six textures, painted for this tower height and pixel ratio unless they already are. */
  private paint(frame: SkyFrame, dpr: number): void {
    const key = `${frame.tower.height}:${dpr}`;
    const textures = this.scene.textures;
    if (key === this.painted && LIGHT_TEXTURES.every((name) => textures.exists(name))) return;
    for (const name of LIGHT_TEXTURES) {
      if (textures.exists(name)) textures.remove(name);
    }
    const room = lampRoomSize(frame.tower.height, dpr);
    const sheet = canvasOf(HALO_PX + 3 * (room.w + 2) + 2, Math.max(HALO_PX, room.h));
    if (sheet) {
      paintHalo(sheet.ctx, 0, 0, HALO_PX, PALETTE.amber);
      const x = (i: number): number => HALO_PX + 2 + i * (room.w + 2);
      paintLampRoom(sheet.ctx, x(0), 0, room.w, room.h, PALETTE.light);
      paintLampRoom(sheet.ctx, x(1), 0, room.w, room.h, PALETTE.hot);
      paintLampRing(sheet.ctx, x(2), 0, room.w, room.h, Math.max(1, Math.round(1.5 * dpr)), PALETTE.moon);
      const texture = addPaintedCanvas(textures, KEYS.sheet, sheet.canvas);
      texture?.add(LIGHT_FRAME.halo, 0, 0, 0, HALO_PX, HALO_PX);
      texture?.add(LIGHT_FRAME.lamp, 0, x(0), 0, room.w, room.h);
      texture?.add(LIGHT_FRAME.hot, 0, x(1), 0, room.w, room.h);
      texture?.add(LIGHT_FRAME.ring, 0, x(2), 0, room.w, room.h);
    }
    const one = (name: string, width: number, height: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): void => {
      const made = canvasOf(width, height);
      if (!made) return;
      draw(made.ctx, made.canvas.width, made.canvas.height);
      addPaintedCanvas(textures, name, made.canvas);
    };
    one(KEYS.beam, BEAM_W, BEAM_H, (ctx, w, h) => paintBeamSprite(ctx, w, h, PALETTE.amber));
    one(KEYS.haze, HAZE_W, HAZE_H, (ctx, w, h) => paintHaze(ctx, w, h, PALETTE.ember));
    one(KEYS.path, PATH_W, PATH_H, (ctx, w, h) => paintPath(ctx, w, h, PALETTE.amber));
    one(KEYS.twinkle, Math.round(TWINKLE_CSS * dpr), Math.round(TWINKLE_CSS * dpr), (ctx, w) => paintTwinkle(ctx, w, PALETTE.moon));
    one(KEYS.glint, Math.round(GLINT_CSS.w * dpr), Math.round(GLINT_CSS.h * dpr), (ctx, w, h) => paintGlint(ctx, w, h, PALETTE.moon));
    this.painted = key;
  }

  // --- Showing a level ------------------------------------------------------------------------------

  /** Brings every sprite to the lamp at `share`: at once (ms 0) or over `ms`, with the halo's pulse when it fills. */
  private show(share: number, ms: number, pulse: boolean): void {
    const parts = this.parts_;
    if (!parts) return;
    this.stopTweens();
    const look = lampLook(share, this.look.highContrast, this.burning);
    const scale = this.haloScale(share);
    parts.haze.setVisible(look.hazeShown);
    parts.path.setVisible(look.pathShown);
    if (ms === 0) {
      parts.lamp.setAlpha(look.lamp);
      parts.halo.setAlpha(look.halo).setScale(scale);
      parts.haze.setAlpha(look.haze);
      parts.path.setAlpha(look.path);
    } else {
      const ease = 'Sine.easeOut';
      this.tween({ targets: parts.lamp, alpha: look.lamp, duration: ms, ease });
      this.tween({ targets: parts.halo, alpha: look.halo, duration: ms, ease });
      if (pulse) parts.halo.setScale(scale * HALO_PULSE);
      this.tween({ targets: parts.halo, scale, duration: pulse ? HALO_PULSE_MS : ms, ease });
      this.tween({ targets: parts.haze, alpha: look.haze, duration: ms, ease });
      this.tween({ targets: parts.path, alpha: look.path, duration: ms, ease });
    }
    if (this.burning && this.look.motion && !this.look.reduceMotion) {
      // The lamp of a lit board breathes, very slightly.
      this.tween({ targets: parts.halo, scale: scale * BREATH, alpha: Math.min(1, look.halo * 1.08), duration: BREATH_MS, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
    }
  }

  private tween(config: Phaser.Types.Tweens.TweenBuilderConfig): void {
    this.tweens.push(this.scene.tweens.add(config));
  }

  private stopTweens(): void {
    for (const tween of this.tweens) tween.stop();
    this.tweens = [];
  }

  private stopDimming(): void {
    this.dimTimer?.remove();
    this.dimTimer = null;
  }

  private clearSprites(): void {
    this.stopTweens();
    for (const tween of this.skyTweens) tween.stop();
    this.skyTweens = [];
    const parts = this.parts_;
    if (parts) {
      for (const sprite of [parts.lamp, parts.hot, parts.ring, parts.halo, ...parts.beams, parts.haze, parts.path]) sprite.destroy();
    }
    this.parts_ = null;
    for (const sprite of [...this.twinkles, ...this.glints]) sprite.destroy();
    this.twinkles = [];
    this.glints = [];
  }
}
