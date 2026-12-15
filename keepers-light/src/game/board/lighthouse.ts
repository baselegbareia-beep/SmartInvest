import Phaser from 'phaser';
import { paintBeamSprite } from '../island/paint';
import { PALETTE } from '../palette';
import { addPaintedCanvas } from '../shared/texture';
import type { SkyFrame } from './backdrop';
import { glintSpots, skyFrame, starsFor, twinkleStars } from './backdrop';
import type { LightPlan, LightStage, WinLight } from './lamp';
import {
  BEAM_UNTIL,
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
  QUIET_BEAM_UNTIL,
  QUIET_FADE_MS,
  beamRotation,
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
  restingBeam,
  twinkleTiming,
  winLight,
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
 * outline), the twinkle and the glint with the stage; the win's three (the beam, the horizon haze,
 * the light path on the sea) once the night is shown, which is after the first board has taken
 * input, so that they never delay it.
 *
 * At a win the lamp ignites, its beam sweeps the sky once, the horizon warms and a path of light
 * rolls down the sea (ignite, H14), or, with reduced motion or minimal juice, all of it simply
 * comes up and the beam rests toward the island for a moment (settle). Then the lamp burns on with
 * the haze and the path at rest, until the next board's dimming, which waits for the beam.
 *
 * The win's light lives in the sky: a next board played before the beam is over takes the lamp
 * and the halo at once, and the beams, the haze and the path play on to the beam's end on the
 * win's own clock; then the haze and the path fade out over DIM_MS. Only a new win, a board shown
 * as it is (burn, jumpTo) or new sprites (a new stage or look) take the win's light away at once.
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
/** The win's textures, painted once the night is shown. */
const WIN_TEXTURES: readonly string[] = [KEYS.beam, KEYS.haze, KEYS.path];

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

/** The sprites of the light. Null until the stage has a size. */
export interface LightParts {
  /** The lamp room's glass, `#ffd58f` (in high contrast `#fff4de`, with `ring` over it). */
  lamp: Image;
  /** The same in `#fff4de`, at alpha 0 but for the ignition's flash. */
  hot: Image;
  /** The high-contrast outline of the lamp room; hidden otherwise. */
  ring: Image;
  /** The halo round the lamp (ADD). Its scale is set from haloRadius; `haloScale` gives it for a share. */
  halo: Image;
  /** The win's light: made once the night is shown, or at the first win if that comes first; null before. */
  win: WinParts | null;
}

/** The sprites of the win's light (H14), under the lamp. */
export interface WinParts {
  /** Front and back beam, anchored at the lamp (origin 0, 0.5): hidden but while a win's beam sweeps or rests. */
  beams: [Image, Image];
  /** The horizon's warm haze (ADD): shown only while the lamp burns (never in high contrast). */
  haze: Image;
  /** The light path from under the lamp down the sea (ADD, origin 0.5, 0): shown only while the lamp burns. */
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
  /** The lamp's and the halo's tweens, and the haze's and the path's while no win's light is in the sky: show() stops them all. */
  private tweens: Tween[] = [];
  /**
   * The win's light in the sky: its clock, and then, if the lamp has gone to the next board
   * meanwhile, the haze and the path fading out. While any is running the beams, the haze and the
   * path are the win's, and show() leaves them alone.
   */
  private winTweens: Tween[] = [];
  private dimTimer: Phaser.Time.TimerEvent | null = null;
  /** The lamp is burning for a lit board: haze and path at rest, the halo breathing. */
  private burning = false;
  private nightShown = false;
  /** The win's sprites and textures are wanted: the night has been shown, or a board was won. */
  private winWanted = false;
  /** Where the sprites stand on the stage as it is. */
  private plan: LightPlan | null = null;
  /** Scene time at which the previous win's beam has finished; a new board's dimming waits for it. */
  private beamEnds = 0;

  constructor(scene: Phaser.Scene, depths: { sky: number; light: number }) {
    this.scene = scene;
    this.depthSky = depths.sky;
    this.depthLight = depths.light;
  }

  /** The sprites of the light. */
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

  /**
   * The night behind is painted (or not yet): the twinkles show over its stars only once it is.
   * The first board is on the stage by then and takes input: the win's light is made now.
   */
  setNightShown(shown: boolean): void {
    this.nightShown = shown;
    if (shown && !this.winWanted) {
      this.winWanted = true;
      this.build();
      return;
    }
    for (const sprite of [...this.twinkles, ...this.glints]) sprite.setVisible(shown);
  }

  /**
   * The board was played: a lantern lit or went out, a tile was stepped on or taken off. A new
   * board's dimming that has not finished is dropped, and the lamp follows the board. `animate`
   * fills it over LAMP_UP_MS with a pulse of the halo, or dims it over LAMP_DOWN_MS. A win's light
   * still in the sky is not the lamp's: it plays on.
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
    this.endWin();
    this.state.jump(litShare(lit, total));
    this.burning = false;
    this.show(this.state.share, 0, false);
  }

  /** A lit board looked back on, or left before its light was over: the lamp full and burning, haze and path at rest, at once. */
  burn(): void {
    this.stopDimming();
    this.endWin();
    this.state.jump(1);
    this.burning = true;
    this.show(1, 0, false);
  }

  /**
   * The win's resolution (R, H14): the lamp ignites, white and cooling; the halo comes to its
   * full size; the beam sweeps the sky once from right to left, the halo flaring as it faces the
   * player; the horizon warms and the light path rolls down the sea. All of it runs on one clock
   * (winLight, lamp.ts) and settles where a burning lamp keeps it; the halo breathes once the
   * beam is over (motion on). Once the lamp has gone to the next board the clock moves only the
   * beams, the haze and the path.
   */
  ignite(): void {
    this.lightUp(BEAM_UNTIL);
    const parts = this.parts_;
    if (!parts) return;
    const hc = this.look.highContrast;
    const look = lampLook(1, hc, true);
    const full = this.haloScale(1);
    const from = { scale: parts.halo.scale, alpha: parts.halo.alpha };
    parts.lamp.setAlpha(look.lamp);
    const clock = { t: 0 };
    const frame = (): void => {
      const now = winLight(clock.t, hc);
      // Burning: the lamp is still the won board's. Once it has gone to the next board, it and the halo are that board's.
      if (this.burning) {
        parts.hot.setAlpha(now.hot);
        parts.halo.setAlpha(from.alpha + (look.halo - from.alpha) * now.grown).setScale((from.scale + (full - from.scale) * now.grown) * now.flare);
      }
      if (parts.win) this.placeWin(parts.win, now);
    };
    frame();
    this.runWin(BEAM_UNTIL, clock, frame, () => this.breathe(full, look.halo, 0));
  }

  /**
   * The win with reduced motion or minimal juice: the lamp, the haze and the path come to the
   * lit look over QUIET_FADE_MS, and the beam rests toward the island for a moment, fading in and
   * out (restingBeam). Nothing sweeps and nothing flashes.
   */
  settle(): void {
    this.lightUp(QUIET_BEAM_UNTIL);
    this.show(1, QUIET_FADE_MS, false);
    const win = this.parts_?.win;
    const plan = this.plan;
    if (!win || !plan) return;
    const front = win.beams[0];
    front.setScale(-plan.beam.w / BEAM_W, plan.beam.h / BEAM_H).setRotation(beamRotation(-1));
    const clock = { t: 0 };
    const rest = (): void => {
      const alpha = restingBeam(clock.t, this.look.highContrast);
      front.setAlpha(alpha).setVisible(alpha > 0);
    };
    rest();
    this.runWin(QUIET_BEAM_UNTIL, clock, rest);
  }

  destroy(): void {
    this.stopDimming();
    this.clearSprites();
    for (const key of LIGHT_TEXTURES) {
      if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    }
    this.painted = '';
  }

  /** The lamp is lit by a win: full and burning from now, the next board's dimming waits `until` ms, and the win's sprites exist. */
  private lightUp(until: number): void {
    if (!this.winWanted) {
      this.winWanted = true;
      this.build();
    }
    this.stopDimming();
    this.endWin();
    this.state.jump(1);
    this.burning = true;
    this.beamEnds = this.scene.time.now + until;
    this.stopTweens();
  }

  /**
   * Runs the win's light on its clock (`t` from 0 to `until` ms), `frame` drawing each moment.
   * When it is over, a lamp that still burns for the won board comes to rest (`atRest`); a lamp
   * that has gone to the next board meanwhile leaves the haze and the path to fade out (fadeWin).
   */
  private runWin(until: number, clock: { t: number }, frame: () => void, atRest?: () => void): void {
    this.winTweens.push(
      this.scene.tweens.add({
        targets: clock,
        t: until,
        duration: until,
        ease: 'Linear',
        onUpdate: frame,
        onComplete: () => {
          frame();
          this.winTweens = [];
          if (this.burning) atRest?.();
          else this.fadeWin();
        },
      }),
    );
  }

  /**
   * The win's beam is over and the lamp is the next board's: the haze and the path fade out over
   * DIM_MS, as they would have with the dimming, and hide. With reduced motion they go at once.
   */
  private fadeWin(): void {
    const win = this.parts_?.win;
    if (!win) return;
    this.rest(win);
    const ms = this.look.reduceMotion ? 0 : DIM_MS;
    for (const sprite of [win.haze, win.path]) {
      if (ms === 0 || !sprite.visible) {
        sprite.setAlpha(0).setVisible(false);
        continue;
      }
      const fading = this.scene.tweens.add({
        targets: sprite,
        alpha: 0,
        duration: ms,
        ease: 'Sine.easeOut',
        onComplete: () => {
          sprite.setVisible(false);
          this.winTweens = this.winTweens.filter((tween) => tween !== fading);
        },
      });
      this.winTweens.push(fading);
    }
  }

  /** The win's light leaves the sky at once, whatever is left of it: show() has the beams, the haze and the path again, and no dimming waits for a beam. */
  private endWin(): void {
    for (const tween of this.winTweens) tween.stop();
    this.winTweens = [];
    this.beamEnds = 0;
  }

  /** The win's sprites as winLight has them at one moment. */
  private placeWin(win: WinParts, at: WinLight): void {
    const plan = this.plan;
    if (!plan) return;
    const sx = plan.beam.w / BEAM_W;
    const sy = plan.beam.h / BEAM_H;
    const [front, back] = win.beams;
    front.setScale(sx * at.turn, sy).setRotation(beamRotation(at.turn)).setAlpha(at.front).setVisible(at.front > 0);
    back.setScale(-sx * at.turn, sy).setRotation(beamRotation(-at.turn)).setAlpha(at.back).setVisible(at.back > 0);
    win.haze.setAlpha(at.haze).setVisible(at.haze > 0);
    win.path.setScale(plan.path.w / PATH_W, (plan.path.h / PATH_H) * at.reach).setAlpha(at.path).setVisible(at.path > 0 && at.reach > 0);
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
    this.plan = plan;
    const { lamp: at, room, beam } = plan;
    const hc = this.look.highContrast;
    const add = Phaser.BlendModes.ADD;
    // Made back to front: the light on the sea and the sky, the beams, then the lamp in its halo.
    let win: WinParts | null = null;
    if (this.winWanted) {
      const beamOf = (): Image =>
        image(KEYS.beam).setOrigin(0, 0.5).setPosition(beam.x, beam.y).setDisplaySize(beam.w, beam.h).setRotation(beam.tilt).setBlendMode(add).setAlpha(0).setVisible(false);
      win = {
        beams: [beamOf(), beamOf()],
        haze: image(KEYS.haze).setOrigin(0.5, 0.62).setPosition(plan.haze.x, plan.haze.y).setDisplaySize(plan.haze.w, plan.haze.h).setBlendMode(add).setAlpha(0).setVisible(false),
        path: image(KEYS.path).setOrigin(0.5, 0).setPosition(plan.path.x, plan.path.y).setDisplaySize(plan.path.w, plan.path.h).setBlendMode(add).setAlpha(0).setVisible(false),
      };
    }
    const halo = image(KEYS.sheet, LIGHT_FRAME.halo).setPosition(at.x, at.y).setBlendMode(add);
    const lamp = image(KEYS.sheet, hc ? LIGHT_FRAME.hot : LIGHT_FRAME.lamp).setPosition(room.x, room.y);
    const hot = image(KEYS.sheet, LIGHT_FRAME.hot).setPosition(room.x, room.y).setAlpha(0);
    const ring = image(KEYS.sheet, LIGHT_FRAME.ring).setPosition(room.x, room.y).setVisible(hc);
    this.parts_ = { lamp, hot, ring, halo, win };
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

  /**
   * The textures, painted for this tower height and pixel ratio unless they already are: the
   * sheet, the twinkle and the glint always, the win's three once they are wanted.
   */
  private paint(frame: SkyFrame, dpr: number): void {
    const key = `${frame.tower.height}:${dpr}`;
    const textures = this.scene.textures;
    if (key !== this.painted) {
      for (const name of LIGHT_TEXTURES) {
        if (textures.exists(name)) textures.remove(name);
      }
      this.painted = key;
    }
    const wanted = (name: string): boolean => !textures.exists(name) && (this.winWanted || !WIN_TEXTURES.includes(name));
    const room = lampRoomSize(frame.tower.height, dpr);
    const sheet = wanted(KEYS.sheet) ? canvasOf(HALO_PX + 3 * (room.w + 2) + 2, Math.max(HALO_PX, room.h)) : null;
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
      if (!wanted(name)) return;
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
  }

  // --- Showing a level ------------------------------------------------------------------------------

  /**
   * Brings every sprite to the lamp at `share`: at once (ms 0) or over `ms`, with the halo's pulse
   * when it fills. The beams are put away; the haze and the path fade out before they hide. A win's
   * light still in the sky keeps its beams, haze and path (winTweens): only the lamp and the halo
   * follow the board.
   */
  private show(share: number, ms: number, pulse: boolean): void {
    const parts = this.parts_;
    if (!parts) return;
    this.stopTweens();
    const look = lampLook(share, this.look.highContrast, this.burning);
    const scale = this.haloScale(share);
    const win = this.winTweens.length > 0 ? null : parts.win;
    parts.hot.setAlpha(0);
    if (win) this.rest(win);
    if (ms === 0) {
      parts.lamp.setAlpha(look.lamp);
      parts.halo.setAlpha(look.halo).setScale(scale);
      win?.haze.setAlpha(look.haze).setVisible(look.hazeShown);
      win?.path.setAlpha(look.path).setVisible(look.pathShown);
    } else {
      const ease = 'Sine.easeOut';
      this.tween({ targets: parts.lamp, alpha: look.lamp, duration: ms, ease });
      this.tween({ targets: parts.halo, alpha: look.halo, duration: ms, ease });
      if (pulse) parts.halo.setScale(scale * HALO_PULSE);
      this.tween({ targets: parts.halo, scale, duration: pulse ? HALO_PULSE_MS : ms, ease });
      if (win) {
        this.fade(win.haze, look.haze, look.hazeShown, ms);
        this.fade(win.path, look.path, look.pathShown, ms);
      }
    }
    if (this.burning) this.breathe(scale, look.halo, ms);
  }

  /** The halo of a burning lamp breathes, very slightly, from `delay` ms on (motion on only). */
  private breathe(scale: number, alpha: number, delay: number): void {
    const halo = this.parts_?.halo;
    if (!halo || !this.look.motion || this.look.reduceMotion) return;
    this.tween({ targets: halo, scale: scale * BREATH, alpha: Math.min(1, alpha * 1.08), delay, duration: BREATH_MS, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
  }

  /** The beams put away and the path at its full length: the win's light as it is between wins. */
  private rest(win: WinParts): void {
    for (const beam of win.beams) beam.setVisible(false).setAlpha(0);
    const plan = this.plan;
    if (plan) win.path.setScale(plan.path.w / PATH_W, plan.path.h / PATH_H);
  }

  /** Fades the haze or the path to `alpha` over `ms`: shown first when it is to show, hidden once faded out when not. */
  private fade(sprite: Image, alpha: number, shown: boolean, ms: number): void {
    if (shown) sprite.setVisible(true);
    else if (!sprite.visible) return;
    const config: Phaser.Types.Tweens.TweenBuilderConfig = { targets: sprite, alpha, duration: ms, ease: 'Sine.easeOut' };
    if (!shown) config.onComplete = () => sprite.setVisible(false);
    this.tween(config);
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
    this.endWin();
    for (const tween of this.skyTweens) tween.stop();
    this.skyTweens = [];
    const parts = this.parts_;
    if (parts) {
      for (const sprite of [parts.lamp, parts.hot, parts.ring, parts.halo]) sprite.destroy();
      if (parts.win) for (const sprite of [...parts.win.beams, parts.win.haze, parts.win.path]) sprite.destroy();
    }
    this.parts_ = null;
    for (const sprite of [...this.twinkles, ...this.glints]) sprite.destroy();
    this.twinkles = [];
    this.glints = [];
  }
}
