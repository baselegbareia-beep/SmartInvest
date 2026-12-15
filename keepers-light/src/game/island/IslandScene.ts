import Phaser from 'phaser';
import { GAME } from '../../config/game';
import type { IslandModel } from '../contract';
import { PALETTE, paletteFor } from '../palette';
import { mix } from './color';
import { computeIslandLayout, litPathLength, pickHouse, sliceAlong } from './layout';
import type { HouseSpot, IslandLayout } from './layout';
import { needsRepaint } from './model';
import {
  lampPoint,
  litPathReach,
  paintBeamSprite,
  paintGlowSprite,
  paintHouse,
  paintHousePool,
  paintIsland,
  paintLitPath,
  paintRingSprite,
  paintSwell,
  windowPoint,
} from './paint';
import type { IslandLook } from './paint';

/** Texture keys. They are global to the game, so they carry the scene's name. */
const TEX = {
  swell: 'island:swell',
  picture: 'island:picture',
  glow: 'island:glow',
  spark: 'island:spark',
  beam: 'island:beam',
  ring: 'island:ring',
  lighting: 'island:lighting',
  growth: 'island:growth',
} as const;

const DEPTH = { swell: 0, picture: 1, growth: 2, lighting: 3, flicker: 4, beam: 5, sparks: 6, ring: 7 } as const;

/** Pixel sizes of the small textures for the moving parts. */
const GLOW_SIDE = 64;
const BEAM_WIDTH = 256;
const BEAM_HEIGHT = 96;
/** The largest canvas side the painters use. A larger stage is painted at this size and stretched. */
const MAX_TEXTURE_SIDE = 2048;
/**
 * The lighting of a house, start to finish, in milliseconds of real time (it is timed by the
 * clock, not by frames, so a slow device cannot stretch it). The brief allows 900; the margin
 * covers the last frame.
 */
const LIGHTING_MS = 840;
/**
 * The house's window warms from WINDOW_WARM_FROM_MS into its lighting and is fully lit
 * WINDOW_WARM_MS later, at WINDOW_LIT_MS: the moment the scene reports the house lit (onHouseLit).
 */
const WINDOW_WARM_FROM_MS = 230;
const WINDOW_WARM_MS = 410;
const WINDOW_LIT_MS = WINDOW_WARM_FROM_MS + WINDOW_WARM_MS;
/** One full turn of the tower's beam, milliseconds. */
const BEAM_TURN_MS = 18000;
/** A tap may wander this far between press and release, CSS pixels; further is a drag and picks nothing. */
const TAP_SLOP_CSS = 12;
/** A tap picks the nearest house within this distance, CSS pixels: an effective target of 52 or more. */
const PICK_RADIUS_CSS = 26;
/** At most this many lit windows flicker at once. */
const MAX_FLICKERS = 5;
/** Directions the sparks fly in (unit vectors, mostly upwards). */
const SPARKS: readonly (readonly [number, number])[] = [
  [-0.86, -0.5],
  [-0.45, -0.89],
  [0.08, -1],
  [0.56, -0.83],
  [0.92, -0.39],
  [-0.2, -0.98],
];

interface Lighting {
  house: number;
  /**
   * The game's frame (Phaser's step counter) in which the lighting began. That frame paints and
   * uploads the whole picture, which takes a while on a slow device, so the lighting's clock
   * starts on a later one: timed from inside it, the path's growth would be over before it is seen.
   */
  frame: number;
  /** performance.now() at the lighting's first update after that frame (its time zero), or null before it. */
  startedAt: number | null;
  /** Whether onHouseLit has been called for this lighting: once, whether it runs to its end or is cut short. */
  told: boolean;
  image: Phaser.GameObjects.Image;
  halo: Phaser.GameObjects.Image;
  sparks: Phaser.GameObjects.Image[];
  /**
   * The stretch of path that lights up on the way to the house (distances along the path), with
   * the image it is painted into and that image's corner on the stage; null when the path does
   * not change.
   */
  growth: { from: number; to: number; image: Phaser.GameObjects.Image; x: number; y: number; done: boolean } | null;
  /** The tower is lit by this same step: it stays dark until the house is lit, then its lamp kindles. */
  kindle: boolean;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * The island map of Skerry Wick: one house for every daily puzzle lit in this chapter, and the
 * tower. The picture is painted into a texture when the stage size changes or the model changes
 * in something that is painted (see model.ts); only a few small things move (the swell, a handful
 * of windows, the tower's beam), and none of them with reduced motion. Picking a house paints
 * nothing: the ring is one sprite, painted with the picture and moved to the house.
 *
 * src/game/index.ts relies on:
 *   - static KEY
 *   - setModel(model): may be called before create(), and again whenever anything changes
 *   - onHouse: set by the game view; called with a 1-based house number, or null for the background
 *   - onHouseLit: set by the game view, which forwards it as its `house_lit` event
 */
export class IslandScene extends Phaser.Scene {
  static readonly KEY = 'island';

  onHouse: ((house: number | null) => void) | null = null;
  /**
   * Called once for each house the scene lights (IslandModel.justLit), with its 1-based number,
   * when its window is fully lit: WINDOW_LIT_MS into the lighting; at once when the house is
   * painted lit without one (reduced motion); or when a lighting is cut short before then (a new
   * size or model), since the picture then shows the house lit.
   */
  onHouseLit: ((house: number) => void) | null = null;

  private model: IslandModel = {
    lit: 0,
    total: GAME.chapterLength,
    glass: PALETTE.amber,
    justLit: null,
    towerLit: false,
    highContrast: false,
    reduceMotion: false,
  };

  private layout: IslandLayout | null = null;
  /** Canvas pixels per CSS pixel when the picture was last painted. */
  private cssPx = 1;
  private stale = true;
  /** False until the game view has given a model: the default one must not count as something the player saw. */
  private modelGiven = false;
  /** Whether the tower was lit in the picture last painted from a given model; null before the first. */
  private towerShown: boolean | null = null;
  /** What the swell texture was last painted for. */
  private swellKey = '';
  /** How far the swell drifts to either side, in pixels (0: it is still), or null before it has been set going. */
  private swellDrift: number | null = null;
  private swellTween: Phaser.Tweens.Tween | null = null;
  /** What the ring texture was last painted for, and the size of the house it was painted to fit. */
  private ringKey = '';
  private ringHouse = 1;
  /** The picked house (it wears the ring), or null. */
  private selected: number | null = null;
  /** The `justLit` whose animation has already started, so that the same model set twice does not replay it. */
  private animated: number | null = null;
  private lighting: Lighting | null = null;

  private swell: Phaser.GameObjects.Image | null = null;
  private picture: Phaser.GameObjects.Image | null = null;
  private ring: Phaser.GameObjects.Image | null = null;
  /** The moving decorations on the land (flickering windows, beams) and their tweens, rebuilt with the picture. */
  private dressing: Phaser.GameObjects.Image[] = [];
  private beams: Phaser.GameObjects.Image[] = [];
  private dressingTweens: Phaser.Tweens.Tween[] = [];

  constructor() {
    super(IslandScene.KEY);
  }

  setModel(model: IslandModel): void {
    // A model that differs only in the picked house (every tap on a house sends one) moves the ring and paints nothing.
    if (needsRepaint(this.modelGiven ? this.model : null, model)) this.stale = true;
    // No house just lit: the house played is forgotten now, even if the next model comes before a
    // repaint, so that house lit again (progress erased in this page) plays again.
    if (model.justLit === null) this.animated = null;
    this.model = { ...model };
    this.modelGiven = true;
    // The interface owns the selection when it says so: closing a house's details there must
    // take the ring off the map as well.
    if (model.selected !== undefined && model.selected !== this.selected) this.setSelected(model.selected);
  }

  /**
   * Moves the ring without calling onHouse. For a caller that keeps its own record of the picked
   * house and wants the map to follow it (for instance after closing the house's details).
   */
  setSelected(house: number | null): void {
    this.selected = house;
    this.placeRing(false);
  }

  /** Centre of a house in canvas coordinates, or null before the first layout. For tests and tools. */
  housePoint(house: number): { x: number; y: number } | null {
    const spot = this.layout?.houses[house - 1];
    return spot ? { x: spot.x, y: spot.y } : null;
  }

  create(): void {
    for (const key of Object.values(TEX)) {
      if (this.textures.exists(key)) this.textures.remove(key);
    }
    this.textures.createCanvas(TEX.glow, GLOW_SIDE, GLOW_SIDE);
    this.textures.createCanvas(TEX.spark, GLOW_SIDE, GLOW_SIDE);
    this.textures.createCanvas(TEX.beam, BEAM_WIDTH, BEAM_HEIGHT);
    this.textures.createCanvas(TEX.swell, 2, 2);
    this.textures.createCanvas(TEX.picture, 2, 2);
    this.textures.createCanvas(TEX.ring, 2, 2);

    this.swell = this.add.image(0, 0, TEX.swell).setOrigin(0, 0).setDepth(DEPTH.swell);
    this.picture = this.add.image(0, 0, TEX.picture).setOrigin(0, 0).setDepth(DEPTH.picture);
    this.ring = this.add.image(0, 0, TEX.ring).setDepth(DEPTH.ring).setVisible(false);

    this.input.on(Phaser.Input.Events.POINTER_UP, this.handleTap, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.teardown, this);

    this.layout = null;
    this.swellKey = '';
    this.swellDrift = null;
    this.swellTween = null;
    this.ringKey = '';
    this.refresh();
  }

  override update(): void {
    const size = this.scale.gameSize;
    const resized = this.layout === null || this.layout.width !== size.width || this.layout.height !== size.height;
    if (this.stale || resized || this.measureCssPx() !== this.cssPx) this.refresh();
    const lighting = this.lighting;
    if (!lighting) return;
    if (lighting.startedAt === null) {
      // The frame that began it has not been drawn yet: see Lighting.frame.
      if (this.game.loop.frame <= lighting.frame) return;
      lighting.startedAt = performance.now();
    }
    this.stepLighting(performance.now() - lighting.startedAt);
  }

  // --- Building the picture -----------------------------------------------------------------------

  /** Canvas pixels per CSS pixel. Falls back to the last good value while the canvas has no size on the page. */
  private measureCssPx(): number {
    const ratio = this.scale.displayScale.x;
    // Rounded, so that a sub-pixel change in the page layout does not repaint the picture.
    return Number.isFinite(ratio) && ratio > 0 ? Math.min(4, Math.max(0.5, Math.round(ratio * 20) / 20)) : this.cssPx;
  }

  private look(): IslandLook {
    return {
      palette: paletteFor(this.model.highContrast),
      glass: this.model.glass & 0xffffff,
      highContrast: this.model.highContrast,
      px: this.cssPx,
    };
  }

  private total(): number {
    return Math.max(0, Math.floor(this.model.total));
  }

  private litCount(): number {
    return Math.min(Math.max(0, Math.floor(this.model.lit)), this.total());
  }

  /** Brings everything on screen in line with the stage size and the model. */
  private refresh(): void {
    if (!this.picture || !this.swell) return;
    this.stale = false;
    this.endLighting(false);

    const size = this.scale.gameSize;
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    this.cssPx = this.measureCssPx();
    this.layout = computeIslandLayout(width, height, this.total());
    const layout = this.layout;
    const look = this.look();
    this.cameras.main.setBackgroundColor(look.palette.sea);
    if (this.selected !== null && !layout.houses[this.selected - 1]) this.selected = null;

    // The swell does not depend on progress: repaint it only when the stage or the contrast changes.
    const swellKey = `${width}x${height}@${this.cssPx}${look.highContrast ? '+' : '-'}`;
    if (swellKey !== this.swellKey) {
      this.swellKey = swellKey;
      this.paintFullSize(TEX.swell, this.swell, (ctx) => paintSwell(ctx, layout, look));
    }
    this.paintSprite(TEX.glow, (ctx) => paintGlowSprite(ctx, GLOW_SIDE, look.glass));
    this.paintSprite(TEX.spark, (ctx) => paintGlowSprite(ctx, GLOW_SIDE, mix(look.glass, 0xffffff, 0.35)));
    this.paintSprite(TEX.beam, (ctx) => paintBeamSprite(ctx, BEAM_WIDTH, BEAM_HEIGHT, look.glass));

    // The tower was dark when the player last saw it and is lit now: its lamp kindles in view.
    const kindle = this.model.towerLit && this.towerShown === false && !this.model.reduceMotion;

    // Decide whether the house lit a moment ago still has its animation to play.
    const just = this.model.justLit;
    let litAtOnce: number | null = null;
    if (just === null) {
      this.animated = null;
    } else if (just !== this.animated) {
      this.animated = just;
      const valid = Number.isInteger(just) && just >= 1 && just <= this.litCount();
      if (valid && !this.model.reduceMotion) this.beginLighting(just, kindle);
      else if (valid) litAtOnce = just;
    }

    this.paintPicture();
    this.paintRing();
    this.driftSwell();
    this.dress();
    if (kindle && !this.lighting) this.kindleTower();
    this.placeRing(false);
    // Without its animation the house is painted lit at once: it is lit now that it is on the picture.
    if (litAtOnce !== null) this.onHouseLit?.(litAtOnce);
  }

  /**
   * Paints one stage-sized texture and fits its image to the stage. Above MAX_TEXTURE_SIDE the
   * canvas is smaller than the stage and the image is stretched over it.
   */
  private paintFullSize(key: string, image: Phaser.GameObjects.Image, paint: (ctx: CanvasRenderingContext2D) => void): void {
    const layout = this.layout!;
    const texture = this.textures.get(key) as Phaser.Textures.CanvasTexture;
    const fit = Math.min(1, MAX_TEXTURE_SIDE / Math.max(layout.width, layout.height));
    texture.setSize(Math.max(1, Math.ceil(layout.width * fit)), Math.max(1, Math.ceil(layout.height * fit)));
    const ctx = texture.context;
    ctx.save();
    ctx.setTransform(fit, 0, 0, fit, 0, 0);
    paint(ctx);
    ctx.restore();
    texture.refresh();
    image.setTexture(key).setDisplaySize(layout.width, layout.height);
  }

  private paintSprite(key: string, paint: (ctx: CanvasRenderingContext2D) => void): void {
    const texture = this.textures.get(key) as Phaser.Textures.CanvasTexture;
    paint(texture.context);
    texture.refresh();
  }

  private paintPicture(): void {
    const layout = this.layout!;
    const look = this.look();
    const lit = this.litCount();
    const growth = this.lighting?.growth ?? null;
    const towerLit = this.towerIsLit();
    this.paintFullSize(TEX.picture, this.picture!, (ctx) =>
      paintIsland(ctx, layout, look, {
        lit,
        // While a house lights the island points at it alone: tomorrow's house is marked once
        // tonight's window is lit (endLighting repaints).
        next: this.lighting || lit >= layout.houses.length ? null : lit + 1,
        towerLit,
        pathLit: growth ? growth.from : litPathLength(layout, lit, towerLit),
        held: this.lighting?.house ?? null,
      }),
    );
    if (this.modelGiven) this.towerShown = towerLit;
  }

  /** The tower as it is drawn right now: lit by the model, unless it waits for a house to finish lighting. */
  private towerIsLit(): boolean {
    return this.model.towerLit && !this.lighting?.kindle;
  }

  /**
   * The ring a picked house wears, painted once for the stage and the look, to fit the largest
   * house; placeRing() scales it to the house it is put on (houses differ in size by a few percent).
   */
  private paintRing(): void {
    const houses = this.layout!.houses;
    if (houses.length === 0) return;
    const look = this.look();
    const size = Math.max(...houses.map((house) => house.size));
    const line = Math.max(look.px * 1.5, size * 0.09) * (look.highContrast ? 1.4 : 1);
    const side = Math.ceil(size * 2.5 + line * 2);
    const key = `${side}:${line}:${look.palette.fog}`;
    this.ringHouse = size;
    if (key === this.ringKey) return;
    this.ringKey = key;
    const texture = this.textures.get(TEX.ring) as Phaser.Textures.CanvasTexture;
    texture.setSize(side, side);
    paintRingSprite(texture.context, side, line, look.palette.fog);
    texture.refresh();
    this.ring!.setTexture(TEX.ring);
  }

  /**
   * The sea's slow drift from side to side. It depends on the stage only, so it is set going once
   * and left alone when the picture is painted again: the sea must not jump because a house was lit.
   */
  private driftSwell(): void {
    const drift = this.model.reduceMotion ? 0 : this.layout!.unit * 2.5;
    if (drift === this.swellDrift) return;
    this.swellDrift = drift;
    this.swellTween?.remove();
    this.swellTween = null;
    const swell = this.swell!;
    swell.setPosition(0, 0).setAlpha(1);
    if (drift === 0) return;
    this.swellTween = this.tweens.add({
      targets: swell,
      x: { from: -drift, to: drift },
      alpha: { from: 0.65, to: 1 },
      duration: 5600,
      ease: 'Sine.easeInOut',
      yoyo: true,
      repeat: -1,
    });
  }

  /** The few things on the land that move: some lit windows, the tower's beam. None with reduced motion. */
  private dress(): void {
    for (const tween of this.dressingTweens) tween.remove();
    for (const object of this.dressing) object.destroy();
    this.dressingTweens = [];
    this.dressing = [];
    this.beams = [];
    const layout = this.layout!;
    if (this.model.reduceMotion) return;

    this.flickerHouses().forEach((house, i) => {
      const at = windowPoint(house);
      const light = this.add
        .image(at.x, at.y, TEX.glow)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(DEPTH.flicker)
        .setDisplaySize(house.size * 2.4, house.size * 2.4)
        .setAlpha(0.14);
      this.dressing.push(light);
      this.dressingTweens.push(
        this.tweens.add({
          targets: light,
          alpha: 0.46,
          duration: 1500 + i * 370,
          delay: i * 290,
          ease: 'Sine.easeInOut',
          yoyo: true,
          repeat: -1,
        }),
      );
    });

    if (this.towerIsLit()) {
      const lamp = lampPoint(layout);
      const reach = layout.unit * 150;
      const beams = [0, Math.PI].map((offset) =>
        this.add
          .image(lamp.x, lamp.y, TEX.beam)
          .setOrigin(0, 0.5)
          .setBlendMode(Phaser.BlendModes.ADD)
          .setDepth(DEPTH.beam)
          .setDisplaySize(reach, reach * 0.34)
          .setAlpha(0.5)
          .setRotation(offset),
      );
      this.beams = beams;
      this.dressing.push(...beams);
      this.dressingTweens.push(
        this.tweens.addCounter({
          from: 0,
          to: Math.PI * 2,
          duration: BEAM_TURN_MS,
          repeat: -1,
          onUpdate: (tween) => {
            const angle = tween.getValue() ?? 0;
            beams[0]!.setRotation(angle);
            beams[1]!.setRotation(angle + Math.PI);
          },
        }),
      );
    }
  }

  /** The moment the tower is lit: a flare swells from the lamp and fades, and the beam comes up slowly. */
  private kindleTower(): void {
    const layout = this.layout!;
    const lamp = lampPoint(layout);
    const h = layout.tower.height;
    const flare = this.add
      .image(lamp.x, lamp.y, TEX.glow)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(DEPTH.sparks)
      .setDisplaySize(h * 0.6, h * 0.6)
      .setAlpha(0.9);
    this.dressing.push(flare);
    this.dressingTweens.push(
      this.tweens.add({ targets: flare, displayWidth: h * 2.4, displayHeight: h * 2.4, alpha: 0, duration: 800, ease: 'Quad.easeOut' }),
    );
    for (const beam of this.beams) {
      beam.setAlpha(0);
      this.dressingTweens.push(this.tweens.add({ targets: beam, alpha: 0.5, duration: 1200, ease: 'Sine.easeInOut' }));
    }
  }

  /** The newest lit house and a few others spread down the island: their windows flicker. */
  private flickerHouses(): HouseSpot[] {
    const layout = this.layout!;
    const lit = this.litCount();
    const held = this.lighting?.house ?? null;
    const picked: HouseSpot[] = [];
    const stride = Math.max(1, Math.ceil(lit / MAX_FLICKERS));
    for (let n = lit; n >= 1 && picked.length < MAX_FLICKERS; n -= stride) {
      if (n !== held) picked.push(layout.houses[n - 1]!);
    }
    return picked;
  }

  // --- Lighting a house -----------------------------------------------------------------------------

  /**
   * Starts the short lighting of house `n`: light runs up the path to it, its window warms, a
   * glow swells and fades, a few sparks rise. The picture is painted with the house still dark
   * and the lit house fades in over it; endLighting() then repaints the picture fully lit.
   * With `kindle` the light runs on past the house to the tower, which is lit when the house is.
   */
  private beginLighting(n: number, kindle: boolean): void {
    const layout = this.layout!;
    const look = this.look();
    const house = layout.houses[n - 1]!;

    const half = Math.ceil(house.size * 2.2);
    if (this.textures.exists(TEX.lighting)) this.textures.remove(TEX.lighting);
    const texture = this.textures.createCanvas(TEX.lighting, half * 2, half * 2)!;
    const ctx = texture.context;
    ctx.save();
    ctx.translate(half - house.x, half - house.y);
    paintHousePool(ctx, house, look);
    paintHouse(ctx, house, look, true);
    ctx.restore();
    texture.refresh();

    const at = windowPoint(house);
    const image = this.add.image(house.x, house.y, TEX.lighting).setDepth(DEPTH.lighting).setAlpha(0);
    const halo = this.add
      .image(at.x, at.y, TEX.glow)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(DEPTH.sparks)
      .setAlpha(0);
    const sparks = SPARKS.map(() =>
      this.add
        .image(at.x, at.y, TEX.spark)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setDepth(DEPTH.sparks)
        .setDisplaySize(house.size * 0.34, house.size * 0.34)
        .setAlpha(0),
    );

    // The path grows only when this house is the newest: otherwise the line already runs past it.
    const frontier = n === this.litCount() && (kindle || !this.model.towerLit);
    const growth = frontier
      ? this.prepareGrowth(
          n > 1 ? layout.houses[n - 2]!.station : 0,
          kindle ? layout.pathLen[layout.pathLen.length - 1]! : house.station,
        )
      : null;

    this.lighting = { house: n, frame: this.game.loop.frame, startedAt: null, told: false, image, halo, sparks, growth, kindle };
  }

  /**
   * A texture just large enough for the stretch of path between two distances, and its image. The
   * growing line is painted into it frame by frame with the same painter as the finished picture.
   */
  private prepareGrowth(from: number, to: number): Lighting['growth'] {
    const layout = this.layout!;
    const stretch = sliceAlong(layout.path, layout.pathLen, from, to);
    if (stretch.length < 2) return null;
    const pad = Math.ceil(litPathReach(this.look(), layout.unit)) + 2;
    const xs = stretch.map((p) => p.x);
    const ys = stretch.map((p) => p.y);
    const x = Math.floor(Math.min(...xs)) - pad;
    const y = Math.floor(Math.min(...ys)) - pad;
    const right = Math.ceil(Math.max(...xs)) + pad;
    const bottom = Math.ceil(Math.max(...ys)) + pad;
    if (this.textures.exists(TEX.growth)) this.textures.remove(TEX.growth);
    this.textures.createCanvas(TEX.growth, Math.max(1, right - x), Math.max(1, bottom - y));
    const image = this.add.image(x, y, TEX.growth).setOrigin(0, 0).setDepth(DEPTH.growth);
    return { from, to, image, x, y, done: false };
  }

  /** One frame of the lighting, `ms` after its start. Reports the house lit once its window is, and ends the lighting when its time is up. */
  private stepLighting(ms: number): void {
    const lighting = this.lighting;
    const layout = this.layout;
    if (!lighting || !layout) return;
    if (ms >= WINDOW_LIT_MS) this.tellLit(lighting);
    if (ms >= LIGHTING_MS) {
      this.endLighting(true);
      return;
    }
    const house = layout.houses[lighting.house - 1]!;
    const at = windowPoint(house);
    const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);

    const growth = lighting.growth;
    if (growth && !growth.done) {
      const reach = easeOut(clamp01(ms / 330));
      const texture = this.textures.get(TEX.growth) as Phaser.Textures.CanvasTexture;
      const ctx = texture.context;
      ctx.save();
      ctx.clearRect(0, 0, texture.width, texture.height);
      ctx.translate(-growth.x, -growth.y);
      const end = growth.from + (growth.to - growth.from) * reach;
      paintLitPath(ctx, sliceAlong(layout.path, layout.pathLen, growth.from, end), this.look(), layout.unit);
      ctx.restore();
      texture.refresh();
      growth.done = reach >= 1;
    }

    const warm = easeOut(clamp01((ms - WINDOW_WARM_FROM_MS) / WINDOW_WARM_MS));
    lighting.image.setAlpha(warm);

    const swell = clamp01((ms - 230) / 610);
    const haloSize = house.size * (1.2 + 3.4 * easeOut(swell));
    lighting.halo.setDisplaySize(haloSize, haloSize).setAlpha(0.75 * Math.sin(Math.PI * swell));

    const flight = clamp01((ms - 350) / 490);
    const travelled = easeOut(flight);
    lighting.sparks.forEach((spark, i) => {
      const [dx, dy] = SPARKS[i]!;
      const distance = house.size * (0.35 + (1.1 + 0.25 * (i % 3)) * travelled);
      spark.setPosition(at.x + dx * distance, at.y + dy * distance - house.size * 0.5 * travelled);
      spark.setAlpha(flight > 0 ? 0.95 * (1 - flight) : 0);
    });
  }

  /**
   * Ends a lighting, finished or not. `repaint` redraws the picture with the house lit; without it
   * the caller repaints (refresh). Either way the house is lit in the picture now, so a lighting cut
   * short before its window was lit reports the house here.
   */
  private endLighting(repaint: boolean): void {
    const lighting = this.lighting;
    if (!lighting) return;
    this.lighting = null;
    lighting.image.destroy();
    lighting.halo.destroy();
    for (const spark of lighting.sparks) spark.destroy();
    lighting.growth?.image.destroy();
    for (const key of [TEX.lighting, TEX.growth]) {
      if (this.textures.exists(key)) this.textures.remove(key);
    }
    if (repaint) {
      this.paintPicture();
      this.dress();
      if (lighting.kindle) this.kindleTower();
    }
    this.tellLit(lighting);
  }

  /** Calls onHouseLit for the lighting's house, the first time only. */
  private tellLit(lighting: Lighting): void {
    if (lighting.told) return;
    lighting.told = true;
    this.onHouseLit?.(lighting.house);
  }

  // --- Picking --------------------------------------------------------------------------------------

  private handleTap(pointer: Phaser.Input.Pointer): void {
    const layout = this.layout;
    // A touch the system took away (a gesture from the screen's edge) ends like a tap, and is none.
    if (!layout || pointer.wasCanceled) return;
    const dx = pointer.upX - pointer.downX;
    const dy = pointer.upY - pointer.downY;
    if (Math.sqrt(dx * dx + dy * dy) > TAP_SLOP_CSS * this.cssPx) return;
    const houseSize = layout.houses[0]?.size ?? 0;
    const radius = Math.max(PICK_RADIUS_CSS * this.cssPx, houseSize * 1.2);
    const house = pickHouse(layout, pointer.upX, pointer.upY, radius);
    const changed = house !== this.selected;
    this.selected = house;
    this.placeRing(changed);
    this.onHouse?.(house);
  }

  /** Puts the quiet ring on the picked house, or hides it. `arrive` lets it settle in with a short motion. */
  private placeRing(arrive: boolean): void {
    const ring = this.ring;
    const layout = this.layout;
    if (!ring || !layout) return;
    this.tweens.killTweensOf(ring);
    const house = this.selected === null ? undefined : layout.houses[this.selected - 1];
    if (!house) {
      ring.setVisible(false);
      return;
    }
    const scale = house.size / this.ringHouse;
    const alpha = this.model.highContrast ? 1 : 0.9;
    ring
      .setPosition(house.x, house.y - house.size * 0.03)
      .setScale(scale)
      .setAlpha(alpha)
      .setVisible(true);
    if (arrive && !this.model.reduceMotion) {
      ring.setScale(scale * 1.3).setAlpha(0);
      this.tweens.add({ targets: ring, scale, alpha, duration: 180, ease: 'Quad.easeOut' });
    }
  }

  // --- Leaving --------------------------------------------------------------------------------------

  /** The scene is stopping: its objects and tweens go with it, so only the textures and references are ours to drop. */
  private teardown(): void {
    this.lighting = null;
    this.dressing = [];
    this.dressingTweens = [];
    this.beams = [];
    this.swell = null;
    this.swellTween = null;
    this.swellDrift = null;
    this.picture = null;
    this.ring = null;
    this.ringKey = '';
    this.layout = null;
    this.stale = true;
    for (const key of Object.values(TEX)) {
      if (this.textures.exists(key)) this.textures.remove(key);
    }
  }
}
