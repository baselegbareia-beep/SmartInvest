import Phaser from 'phaser';
import type { LevelRun } from '../../core/run';
import type { Dir, Hint } from '../../core/types';
import { DIR_DX, DIR_DY } from '../../core/types';
import type { BoardLook } from '../contract';
import { paletteFor } from '../palette';
import { addPaintedCanvas, repainted } from '../shared/texture';
import type { AtlasCache, BoardAtlas } from './atlas';
import { FRAME, PUFF_PX, RIPPLE_RADIUS, STRIP_LENGTH } from './atlas';
import { edgeBands, fadeSpan } from './edge';
import { GHOST_ALPHA, enteredAgo, ghostLoopMs, ghostPlace, previewAlpha, previewScale, trailAlpha } from './ghost';
import {
  BOARD_BREATH,
  BOARD_BREATH_MS,
  COMET_ALPHAS,
  CORE_IN_MS,
  EMBER,
  FLARE_ALPHA,
  FLARE_FADE_MS,
  FLARE_FROM,
  FLARE_GROW_MS,
  FLARE_TO,
  GROW_MS,
  HEAD_SETTLE_FROM,
  HEAD_SETTLE_MS,
  HEAD_SWELL,
  HOLD_MS,
  LANTERN_EMBERS,
  LAST_WARM,
  MAX_PARTICLES,
  NUDGE_GLOW,
  NUDGE_MS,
  NUDGE_PULSE,
  POOL_PASS_MS,
  POOL_SWELL,
  POOL_SWELL_MS,
  RETRACT_MS,
  RIPPLE_FROM,
  RIPPLE_MS,
  RIPPLE_TO,
  TILE_FLASH,
  TILE_FLASH_MS,
  TILE_POP_BACK,
  TILE_POP_FROM,
  TILE_POP_MS,
  TILE_QUIET_MS,
  TILE_SETTLE_MS,
  UNDO_FADE_MS,
  burstShare,
  washTween,
} from './juice';
import { BASE_PAD, paintIsland } from './land';
import type { BoardLayout, Metrics } from './layout';
import { metricsFor } from './layout';
import type { PaintLook } from './paint';
import { GLOW_BREATH, GLOW_PX, GLOW_SPAN, LINE_GLOW_REACH, PANE_RISE, paintLineGlow, paintPool } from './paint';
import { STRANDED_DIM_MS, shiverDelay, shiverOffset, shiverReach } from './stranded';

/**
 * Everything that is drawn for ONE board: the picture of the island, the line, the marks on the
 * tiles, the fog, the head, hints and the ghost finger. During a board change two layers exist for
 * a moment (the old one gliding out, the new one gliding in), each with its own textures.
 *
 * The layer does not decide anything. It reads the LevelRun and shows it:
 *  - follow() is called after the run has changed. The line then GROWS toward the run's line (or
 *    draws back to it) over the next frames, and the tiles answer as the visible tip reaches them:
 *    a tile warms, a lantern lights, fog lifts. Undo plays the same things backwards.
 *  - A new layer shows the run's state at once, with no animation (first frame, restore, a new
 *    tile size or look).
 *  - setStranded() is told which tiles the line has cut off. Those tiles dim and shiver (or, with
 *    reduced motion or minimal juice, dim and wear a dashed outline) until they are told otherwise.
 *
 * Cost per frame: nothing is redrawn. The island is one textured quad, every other shape is a
 * sprite, and update() returns immediately unless the tip of the line is moving, the ghost is out
 * or cut-off tiles are shivering (one shared clock moves their sprites; nothing is allocated).
 * The only texture touched during play is the small, low-resolution glow under the line, and only
 * on frames in which the line's length changes.
 *
 * Light never reaches the stage's edges: each lantern's glow is painted for the place the lantern
 * has in the stage (see edge.ts), again whenever the board moves in it.
 */

/** The ghost's trail: this many dots (its pace and loop are in ghost.ts). */
const GHOST_TRAIL = 9;
/** Spacing of the ghost's trail dots, in tiles: close enough that they run together into one tail. */
const GHOST_TRAIL_GAP = 0.15;
/** Glints thrown by the rare lantern as it lights, in place of a lantern's embers. */
const RARE_SPARKLE = 12;
/** The win's comet: its three sprites, head first, at these sizes of the trail frame and this far apart along the line (tiles). */
const COMET_SCALES = [1.7, 1.35, 1] as const;
const COMET_GAP = 0.3;
/** The pictures of the lanterns' glows sit in rows of this many in their sheet, this many clear pixels apart. */
const LIGHTS_PER_ROW = 8;
const LIGHT_GAP = 2;
/**
 * The tweens of the layer that are not the board's light: a hint's marks, the spotlight and the
 * chevron's bob. A won board put at rest (settleWin) stops every other tween and keeps these.
 */
const NOT_THE_WIN = /^(bob|backRing|hint\d+|spot\d+)$/;
/** A cut-off tile keeps this share of its own colour; the rest is the groove colour under it. */
const STRANDED_FACE = 0.58;
/** A mirror on a cut-off tile dims with it, less, so that it stays plain to read. */
const STRANDED_MIRROR = 0.7;

/** The size of the stage (the canvas) in device pixels. */
export interface StageArea {
  width: number;
  height: number;
}

export interface LayerConfig {
  run: LevelRun;
  look: BoardLook;
  rare: { cell: number; color: number } | null;
  layout: BoardLayout;
  /** The stage the board stands in: light fades out before its edges. */
  stage: StageArea;
  /** False for a board that only shows a finished line. */
  interactive: boolean;
}

type Image = Phaser.GameObjects.Image;
type Sparks = Phaser.GameObjects.Particles.ParticleEmitter;
type Container = Phaser.GameObjects.Container;
type Tween = Phaser.Tweens.Tween;
type TweenConfig = Phaser.Types.Tweens.TweenBuilderConfig;

/** The sprites of one cut-off tile, and what else on that tile moves and dims with it. */
interface Strand {
  cell: number;
  /** Hides the tile in the island picture. */
  bed: Image;
  /** The tile's own piece of the island picture, shown dimmed on the bed. This is what shivers. */
  face: Image;
  /** The dashed outline: the mark that needs neither motion nor colour. */
  mark: Image;
  mirror: Image | null;
  fog: Container | null;
  /** The mark of a lantern under this tile's fog. It lies in a box at the tile's centre and, like the fog, moves with the tile and does not dim. */
  fogMark: Image | null;
  /** Centre of the tile, where everything rests. */
  x: number;
  /** The shiver clock when the tile was cut off, and how long after that its shivers begin. */
  born: number;
  delay: number;
  /** True once the tile is as dim as it gets. */
  dimmed: boolean;
}

let nextLayerId = 1;

/** A small repeatable random source, so mist sits in the same place after a resize. */
function seeded(seed: number): () => number {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class BoardLayer {
  readonly run: LevelRun;
  private readonly scene: Phaser.Scene;
  private readonly atlases: AtlasCache;
  private readonly look: BoardLook;
  private readonly rare: { cell: number; color: number } | null;
  private layout: BoardLayout;
  private stage: StageArea;
  private readonly m: Metrics;
  private readonly atlas: BoardAtlas;
  private readonly baseKey: string;
  private readonly glowKey: string;
  private readonly lightKey: string;
  private interactive: boolean;

  private readonly root: Container;
  private readonly baseTexture: Phaser.Textures.Texture;
  /** Clear space around the grid in the island picture, in pixels. */
  private readonly basePad: number;
  private readonly hintBox: Container;
  private readonly topBox: Container;
  private glideX = 0;
  /** The board's scale as it breathes out at the win (1 at rest), about its centre. */
  private readonly breath = { s: 1 };
  /**
   * The embers: particle emitters made the first time they are needed (the glints only for a rare
   * lantern). Each recycles its own particles, and together they never hold more than MAX_PARTICLES.
   */
  private sparks: Sparks | null = null;
  private glints: Sparks | null = null;

  // The line. Index i of these arrays belongs to the i-th tile of the path.
  private readonly warm: Image[] = [];
  private readonly seg: Image[] = [];
  private readonly joint: Image[] = [];
  private readonly segCore: Image[] = [];
  private readonly jointCore: Image[] = [];
  private readonly segEdge: Image[] = [];
  private readonly jointEdge: Image[] = [];
  private readonly segRim: Image[] = [];
  private readonly jointRim: Image[] = [];
  private readonly glowCanvas: HTMLCanvasElement;
  private readonly glowCtx: CanvasRenderingContext2D;
  private readonly glowTexture: Phaser.Textures.Texture;
  /** Glow-canvas pixels per device pixel. */
  private readonly glowScale: number;
  private readonly glowPad: number;
  private readonly glowPoints: number[] = [];
  /** One picture per lantern of its pool of light, shaped to where the lantern stands in the stage. */
  private readonly lightCanvas: HTMLCanvasElement;
  private readonly lightCtx: CanvasRenderingContext2D;
  private readonly lightTexture: Phaser.Textures.Texture;

  // Marks on tiles.
  private readonly lit: Image[] = [];
  private readonly glow: Image[] = [];
  private readonly ripples: Image[] = [];
  /** Two flares, taken in turn by the lanterns as they light; the first also brightens over a still head that answers a tap. */
  private readonly flares: Image[] = [];
  /** The win's comet, made at the win. */
  private readonly comet: Image[] = [];
  private readonly mirrors = new Map<number, Image>();
  private readonly fog = new Map<number, Container>();
  /**
   * Per fogged tile that carries a lantern: the unlit lantern's mark once more, above the fog. The
   * one in the island picture lies under the veil and the mist and is faint there. The box shows
   * and fades with the tile's fog; the mark inside it moves with a cut-off tile.
   */
  private readonly fogMarks = new Map<number, { box: Container; mark: Image }>();
  private readonly head: Image;
  /** The keeper's cottage, where the line starts. It answers a tap while the line has not left it. */
  private readonly keeper: Image;
  private readonly chevron: Image;
  private readonly backRing: Image;
  private readonly flash: Image;
  private readonly hintSprites: Image[] = [];
  private readonly spotSprites: Image[] = [];
  private readonly ghost: Image;
  private readonly ghostTrail: Image[] = [];

  /**
   * The line as it is drawn. `cells` is the path on screen: the run's path, plus, while the line
   * is drawing back, the tiles that are still on their way out. `tip` is how far along it the
   * drawn line reaches (2.4 = four tenths of the way from the third tile to the fourth) and
   * `goal` is where it is heading: the last index of the run's path.
   */
  private cells: number[] = [];
  private tip = 0;
  private goal = 0;
  /** Index of the last tile that has answered the line (warm, lantern lit). */
  private shown = 0;
  /** Per lantern: 1 when it is drawn lit. */
  private readonly litNow: Uint8Array;
  /** Per cell: how many lanterns that are drawn lit reach it. Fog shows where this is zero. */
  private readonly lightNow: Uint8Array;
  /** Indices from here on are drawn dim (a hint says this tail cannot be finished). */
  private dimFrom = Number.POSITIVE_INFINITY;
  /** True once the board is lit: every tile wears the full warm wash. */
  private allLit = false;
  /**
   * Path indices whose stretch of line has been taken off and whose bright core still fades where
   * it lay (UNDO_FADE_MS), and those whose fade was cut short because the line came back over them:
   * their core shows at once when they are revealed again.
   */
  private readonly fading = new Set<number>();
  private readonly relit = new Set<number>();
  /** Tiles whose lantern is to light quietly when the line reaches them: lit into a dead end (H10). */
  private readonly quiet = new Set<number>();

  private readonly nudge = { v: 0, dx: 0, dy: 0 };
  private readonly bob = { v: 0 };
  private ghostRoute: number[] | null = null;
  private ghostTime = 0;
  /** Per lantern cell, the glow that rises over it as the ghost passes; made the first time it is needed. */
  private readonly previews = new Map<number, Image>();

  // Tiles the line has cut off. Their sprites are grouped by texture, so they cost three batches however many there are.
  private readonly strandBeds: Container;
  private readonly strandFaces: Container;
  private readonly strandMarks: Container;
  private readonly strands: Strand[] = [];
  private readonly spareStrands: Strand[] = [];
  /** Cut-off tiles shiver (full juice, motion allowed) or stand still. */
  private readonly shivers: boolean;
  /** Cut-off tiles wear the dashed outline: whenever they stand still, and in high contrast. */
  private readonly outlined: boolean;
  /** Milliseconds for which cut-off tiles have been shivering; it only runs while there are any. */
  private shiverClock = 0;

  private readonly tweens = new Set<Tween>();
  private readonly slots = new Map<string, Tween>();
  private destroyed = false;

  constructor(scene: Phaser.Scene, atlases: AtlasCache, config: LayerConfig) {
    this.scene = scene;
    this.atlases = atlases;
    this.run = config.run;
    this.look = config.look;
    this.rare = config.rare && config.run.board.lanternIndex[config.rare.cell] >= 0 ? config.rare : null;
    this.layout = config.layout;
    this.stage = config.stage;
    this.interactive = config.interactive;
    this.m = metricsFor(config.layout.tile, config.layout.dpr, config.look.highContrast);
    this.shivers = !config.look.reduceMotion && config.look.juice === 'full';
    this.outlined = !this.shivers || config.look.highContrast;

    const { board } = this.run;
    const m = this.m;
    const t = m.tile;
    const id = nextLayerId++;
    this.baseKey = `board:island:${id}`;
    this.glowKey = `board:lineglow:${id}`;
    this.lightKey = `board:lights:${id}`;
    this.atlas = atlases.acquire({
      tile: t,
      dpr: m.dpr,
      glass: config.look.glass & 0xffffff,
      highContrast: config.look.highContrast,
      rare: this.rare ? this.rare.color & 0xffffff : null,
    });

    this.root = new Phaser.GameObjects.Container(scene, this.layout.x, this.layout.y);
    scene.add.existing(this.root);

    // 1. The picture of the island.
    const pad = Math.ceil(t * BASE_PAD);
    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = board.w * t + 2 * pad;
    baseCanvas.height = board.h * t + 2 * pad;
    const baseCtx = baseCanvas.getContext('2d');
    if (!baseCtx) throw new Error('Canvas 2D is not available: the board cannot be drawn');
    baseCtx.translate(pad, pad);
    paintIsland(baseCtx, board, this.paintLook(), this.rare);
    const baseTexture = addPaintedCanvas(scene.textures, this.baseKey, baseCanvas);
    if (!baseTexture) throw new Error('The island texture could not be created');
    this.baseTexture = baseTexture;
    this.basePad = pad;
    this.root.add(new Phaser.GameObjects.Image(scene, -pad, -pad, this.baseKey).setOrigin(0, 0));

    // 2. Tiles the line has cut off, straight above the picture they are lifted from; made as they are needed.
    this.strandBeds = new Phaser.GameObjects.Container(scene, 0, 0);
    this.strandFaces = new Phaser.GameObjects.Container(scene, 0, 0);
    this.strandMarks = new Phaser.GameObjects.Container(scene, 0, 0);
    this.root.add([this.strandBeds, this.strandFaces, this.strandMarks]);

    // 3. The warm wash of covered tiles.
    const count = board.landCount;
    for (let i = 0; i < count; i++) this.warm.push(this.sprite(this.root, FRAME.warm));

    // 4. Tile outlines for hints and the spotlight; created as they are needed.
    this.hintBox = new Phaser.GameObjects.Container(scene, 0, 0);
    this.root.add(this.hintBox);
    this.flash = this.sprite(this.hintBox, FRAME.ring);

    // 5. The pools of light of lit lanterns, each from its own picture, and the glow under the line.
    const lanterns = board.level.lanterns;
    const pitch = GLOW_PX + LIGHT_GAP;
    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = Math.max(1, Math.min(lanterns.length, LIGHTS_PER_ROW)) * pitch;
    this.lightCanvas.height = Math.max(1, Math.ceil(lanterns.length / LIGHTS_PER_ROW)) * pitch;
    const lightCtx = this.lightCanvas.getContext('2d');
    if (!lightCtx) throw new Error('Canvas 2D is not available: the board cannot be drawn');
    this.lightCtx = lightCtx;
    // Painted before it becomes a texture, so that it is sent to the renderer once and not twice.
    this.drawLights();
    const lightTexture = addPaintedCanvas(scene.textures, this.lightKey, this.lightCanvas);
    if (!lightTexture) throw new Error('The lantern glow texture could not be created');
    this.lightTexture = lightTexture;
    lanterns.forEach((cell, li) => {
      lightTexture.add(`light${li}`, 0, (li % LIGHTS_PER_ROW) * pitch, Math.floor(li / LIGHTS_PER_ROW) * pitch, GLOW_PX, GLOW_PX);
      const glow = new Phaser.GameObjects.Image(scene, this.cx(cell), this.cy(cell), this.lightKey, `light${li}`);
      this.root.add(glow.setVisible(false).setBlendMode(Phaser.BlendModes.ADD));
      this.glow.push(glow);
    });
    this.glowScale = Math.min(0.5, Math.max(0.1, 7 / m.line));
    this.glowPad = Math.ceil(m.line * (LINE_GLOW_REACH + 0.3));
    this.glowCanvas = document.createElement('canvas');
    this.glowCanvas.width = Math.ceil((board.w * t + 2 * this.glowPad) * this.glowScale);
    this.glowCanvas.height = Math.ceil((board.h * t + 2 * this.glowPad) * this.glowScale);
    const glowCtx = this.glowCanvas.getContext('2d');
    if (!glowCtx) throw new Error('Canvas 2D is not available: the board cannot be drawn');
    this.glowCtx = glowCtx;
    const glowTexture = addPaintedCanvas(scene.textures, this.glowKey, this.glowCanvas);
    if (!glowTexture) throw new Error('The glow texture could not be created');
    this.glowTexture = glowTexture;
    this.root.add(
      new Phaser.GameObjects.Image(scene, -this.glowPad, -this.glowPad, this.glowKey)
        .setOrigin(0, 0)
        .setScale(1 / this.glowScale)
        .setBlendMode(Phaser.BlendModes.ADD),
    );

    // 6. The line: a dark rim (in high contrast a black edge), the line itself, then its bright core.
    if (config.look.highContrast) {
      for (let i = 0; i < count; i++) this.segEdge.push(this.sprite(this.root, FRAME.segEdge).setOrigin(0, 0.5));
      for (let i = 0; i < count; i++) this.jointEdge.push(this.sprite(this.root, FRAME.jointEdge));
    } else {
      for (let i = 0; i < count; i++) this.segRim.push(this.sprite(this.root, FRAME.segRim).setOrigin(0, 0.5));
      for (let i = 0; i < count; i++) this.jointRim.push(this.sprite(this.root, FRAME.jointRim));
    }
    for (let i = 0; i < count; i++) this.seg.push(this.sprite(this.root, FRAME.seg).setOrigin(0, 0.5));
    for (let i = 0; i < count; i++) this.joint.push(this.sprite(this.root, FRAME.joint));
    for (let i = 0; i < count; i++) this.segCore.push(this.sprite(this.root, FRAME.segCore).setOrigin(0, 0.5));
    for (let i = 0; i < count; i++) this.jointCore.push(this.sprite(this.root, FRAME.jointCore));

    // 7. Marks that stay readable on top of the line: mirrors, the keeper, lit lanterns.
    for (const mirror of board.level.mirrors) {
      const bar = this.sprite(this.root, mirror.kind === '\\' ? FRAME.mirrorBack : FRAME.mirror)
        .setPosition(this.cx(mirror.cell), this.cy(mirror.cell))
        .setVisible(true);
      this.mirrors.set(mirror.cell, bar);
    }
    this.keeper = this.sprite(this.root, FRAME.keeper).setPosition(this.cx(board.start), this.cy(board.start)).setVisible(true);
    for (let i = 0; i < 2; i++) this.ripples.push(this.sprite(this.root, FRAME.ripple));
    const underFog = (cell: number): boolean => board.land[cell] > 0 && board.fog[cell] === 1;
    const litSprite = (cell: number): Image => (this.isRare(cell) ? this.rareSprite(this.root, FRAME.rare) : this.sprite(this.root, FRAME.lantern)).setPosition(this.cx(cell), this.cy(cell));
    board.level.lanterns.forEach((cell, li) => {
      if (!underFog(cell)) this.lit[li] = litSprite(cell);
    });

    // 8. Fog: a veil with the fog sign, and two blobs of mist that drift.
    for (const cell of board.level.fog) {
      if (!underFog(cell) || this.fog.has(cell)) continue;
      this.fog.set(cell, this.buildFog(cell));
    }
    // A lantern under fog is marked above all of the fog, unlit and lit: mist drifts over its tile from the tiles around it too.
    board.level.lanterns.forEach((cell, li) => {
      if (!underFog(cell)) return;
      const box = new Phaser.GameObjects.Container(scene, this.cx(cell), this.cy(cell));
      this.root.add(box);
      this.fogMarks.set(cell, { box, mark: (this.isRare(cell) ? this.rareSprite(box, FRAME.fogRare) : this.sprite(box, FRAME.fogLantern)).setVisible(true) });
      this.lit[li] = litSprite(cell);
    });

    // 9. The head of the line and the chevron that shows a forced way out.
    this.head = this.sprite(this.root, FRAME.head).setVisible(true);
    this.chevron = this.sprite(this.root, FRAME.chevron);

    // 10. On top of everything: a lantern's flare, the hint's "step back to here" ring and the ghost finger.
    this.topBox = new Phaser.GameObjects.Container(scene, 0, 0);
    this.root.add(this.topBox);
    for (let i = 0; i < 2; i++) this.flares.push(this.sprite(this.topBox, FRAME.preview).setBlendMode(Phaser.BlendModes.ADD));
    this.backRing = this.sprite(this.topBox, FRAME.backRing);
    for (let i = 0; i < GHOST_TRAIL; i++) this.ghostTrail.push(this.sprite(this.topBox, FRAME.trail));
    this.ghost = this.sprite(this.topBox, FRAME.ghost);

    this.litNow = new Uint8Array(board.level.lanterns.length);
    this.lightNow = new Uint8Array(board.size);

    if (!config.look.reduceMotion) {
      // The chevron breathes toward the way out. One endless tween, alive only while it shows.
      this.slot('bob', { targets: this.bob, v: 1, duration: 620, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', paused: true, onUpdate: () => this.placeHead() });
    }
    this.snap();
  }

  // --- Reading the layer ---------------------------------------------------------------------------

  get ghostShowing(): boolean {
    return this.ghostRoute !== null;
  }

  // --- Following the run ---------------------------------------------------------------------------

  /**
   * The run's line has changed: head for it. `quietCell`: the step onto that tile lit its lantern
   * but cut tiles off, so the lantern lights without its ripple, flare and embers (H10); -1 for
   * none.
   */
  follow(quietCell = -1): void {
    if (quietCell >= 0) this.quiet.add(quietCell);
    // A tile taken off again before the line reached it keeps no mark for a later step onto it.
    for (const cell of this.quiet) if (!this.run.line.visited[cell]) this.quiet.delete(cell);
    const path = this.run.line.path;
    let same = 0;
    while (same < this.cells.length && same < path.length && this.cells[same] === path[same]) same++;
    if (same < this.cells.length && same < path.length) {
      // The line turned off a tail that was still drawing back: that tail goes at once.
      this.cutTo(same);
    }
    if (path.length >= this.cells.length) this.cells = path.slice();
    this.goal = path.length - 1;
    // With reduced motion the line does not grow or draw back: it is simply there, or gone.
    if (this.look.reduceMotion) this.moveTip(this.goal);
    else this.refreshChevron();
  }

  /** Shows the run's state at once: the first picture of a new layer. */
  private snap(): void {
    const { board, line } = this.run;
    this.cells = line.path.slice();
    this.goal = this.cells.length - 1;
    this.tip = this.goal;
    this.shown = this.goal;

    const total = board.landCount;
    for (let i = 0; i < total; i++) {
      const on = i <= this.goal;
      const cell = on ? this.cells[i] : -1;
      this.warm[i].setVisible(on);
      if (on) this.warm[i].setPosition(this.cx(cell), this.cy(cell)).setAlpha(this.warmAlpha());
    }
    this.drawSegments(1, total - 1, false);
    this.applyDim();

    board.level.lanterns.forEach((cell, li) => {
      const on = line.isLit(cell);
      this.litNow[li] = on ? 1 : 0;
      this.lit[li].setVisible(on);
      this.glow[li].setVisible(on).setAlpha(1).setScale(this.glowSize());
      if (on) {
        for (const reached of board.glow[li]) this.lightNow[reached]++;
        this.breathe(li);
      }
    });
    for (const [cell, group] of this.fog) {
      const up = this.lightNow[cell] === 0;
      group.setVisible(up);
      this.fogMarks.get(cell)?.box.setVisible(up && !line.isLit(cell));
    }
    this.drawGlow();
    this.placeHead();
    this.refreshChevron();
  }

  /** Advances the line toward its goal, the ghost along its route and the shiver of cut-off tiles. `dt` is frame time in milliseconds. */
  update(dt: number): void {
    if (this.tip < this.goal) {
      // A backlog (a fast swipe) is caught up with faster, so the line never trails the finger for long.
      this.moveTip(Math.min(this.goal, this.tip + (Math.max(1, this.goal - this.tip) / GROW_MS) * dt));
    } else if (this.tip > this.goal) {
      this.moveTip(Math.max(this.goal, this.tip - (Math.max(1, (this.tip - this.goal) * 1.6) / RETRACT_MS) * dt));
    }
    if (this.ghostRoute) this.advanceGhost(dt);
    if (this.shivers && this.strands.length > 0) this.shiver(dt);
  }

  /** Puts the tip of the drawn line at `to` and brings everything that depends on it up to date. */
  private moveTip(to: number): void {
    const from = this.tip;
    this.tip = to;
    this.drawSegments(Math.floor(Math.min(from, to)) + 1, Math.ceil(Math.max(from, to)), to < from);
    this.settle();
  }

  /** The stage moved the board without changing its size: the lanterns now stand elsewhere between its edges. */
  shift(layout: BoardLayout, stage: StageArea): void {
    this.layout = layout;
    this.stage = stage;
    this.placeRoot();
    this.paintLights();
  }

  /** Offsets and fades the whole board: the glide of a board change. */
  setGlide(dx: number, alpha: number): void {
    this.glideX = dx;
    this.placeRoot();
    this.root.setAlpha(alpha);
  }

  /** Puts the board where its layout and glide say, scaled by its breath about its own centre. */
  private placeRoot(): void {
    const s = this.breath.s;
    const { board } = this.run;
    const t = this.m.tile;
    this.root.setScale(s).setPosition(this.layout.x + this.glideX + ((1 - s) * board.w * t) / 2, this.layout.y + ((1 - s) * board.h * t) / 2);
  }

  setDepth(depth: number): void {
    this.root.setDepth(depth);
  }

  setInteractive(interactive: boolean): void {
    this.interactive = interactive;
    this.refreshChevron();
  }

  // --- Answers to the player -------------------------------------------------------------------------

  /** A refused step: the head leans toward the tile it may not enter, and comes back. */
  bump(toCell: number, flashWayOut: boolean): void {
    const { board, line } = this.run;
    const dir = board.dirBetween(line.head, toCell);
    if (this.look.reduceMotion || dir === -1) {
      // Shown for the answer even on the keeper's tile, where it rests unseen (see placeHead).
      this.head.setScale(1.22).setVisible(true);
      this.slot('head', { targets: this.head, scale: 1, duration: 200, ease: 'Sine.easeOut', onComplete: () => this.placeHead() });
    } else {
      this.nudge.dx = DIR_DX[dir];
      this.nudge.dy = DIR_DY[dir];
      this.nudge.v = 0;
      this.slot('nudge', {
        targets: this.nudge,
        v: 1,
        duration: 75,
        yoyo: true,
        ease: 'Sine.easeOut',
        onUpdate: () => this.placeHead(),
        onComplete: () => {
          this.nudge.v = 0;
          this.placeHead();
        },
      });
    }

    if (flashWayOut && this.chevron.visible) {
      this.chevron.setScale(1.8);
      this.slot('chevron', { targets: this.chevron, scale: 1, duration: 360, ease: 'Back.easeOut' });
    } else if (!flashWayOut) {
      // Point at the tile that said no; fog on it stirs.
      this.flash.setPosition(this.cx(toCell), this.cy(toCell)).setVisible(true).setAlpha(1);
      this.slot('flash', { targets: this.flash, alpha: 0, duration: 420, ease: 'Sine.easeIn', onComplete: () => this.flash.setVisible(false) });
      // Only fog that is up stirs: this tween takes the place of the one that brings fog back or lifts it.
      const mist = this.fog.get(toCell);
      if (mist && this.lightNow[toCell] === 0 && !this.look.reduceMotion) {
        this.slot(`fog${toCell}`, { targets: mist, alpha: 1, scale: { from: 1.1, to: 1 }, duration: 300, ease: 'Sine.easeOut' });
      }
    }
  }

  /** After an undo the head settles into its new place (H12). Not with reduced motion. */
  settleHead(): void {
    if (this.look.reduceMotion) return;
    this.head.setScale(HEAD_SETTLE_FROM);
    this.slot('head', { targets: this.head, scale: 1, duration: HEAD_SETTLE_MS, ease: 'Sine.easeOut' });
  }

  /**
   * A tap that changed nothing is answered where the line is (H13): the head pulses, or the
   * cottage while the line has not left it. With reduced motion nothing moves: a glow over it
   * brightens and fades instead.
   */
  answerTap(): void {
    const home = this.goal === 0 && this.tip === 0;
    const mark = home ? this.keeper : this.head;
    if (this.look.reduceMotion) {
      const glow = this.flares[0];
      glow.setPosition(mark.x, mark.y).setScale(this.flareScale(1)).setAlpha(0).setVisible(true);
      this.slot('flare0', { targets: glow, alpha: NUDGE_GLOW, duration: NUDGE_MS / 2, yoyo: true, ease: 'Sine.easeInOut', onComplete: () => glow.setVisible(false) });
      return;
    }
    mark.setScale(1);
    this.slot(home ? 'keeper' : 'head', { targets: mark, scale: NUDGE_PULSE, duration: NUDGE_MS / 2, yoyo: true, ease: 'Sine.easeInOut' });
  }

  showHint(hint: Hint): void {
    this.clearHint();
    const path = this.run.line.path;
    if (hint.kind === 'step_back') {
      const keep = Math.min(path.length, Math.max(1, Math.floor(hint.keepLength)));
      this.dimFrom = keep;
      this.applyDim();
      this.drawGlow();
      const cell = path[keep - 1];
      this.backRing.setPosition(this.cx(cell), this.cy(cell)).setVisible(true).setAlpha(1).setScale(1);
      if (!this.look.reduceMotion) {
        this.slot('backRing', { targets: this.backRing, scale: { from: 0.86, to: 1.08 }, duration: 620, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      }
      this.pulse(hint.cells, 0.5);
    } else {
      this.pulse(hint.cells, 1);
    }
  }

  clearHint(): void {
    for (let i = 0; i < this.hintSprites.length; i++) {
      this.drop(`hint${i}`);
      this.hintSprites[i].setVisible(false);
    }
    this.drop('backRing');
    this.backRing.setVisible(false);
    if (this.dimFrom !== Number.POSITIVE_INFINITY) {
      this.dimFrom = Number.POSITIVE_INFINITY;
      this.applyDim();
      this.drawGlow();
    }
  }

  /** Tiles the player is meeting for the first time pulse gently. An empty list turns it off. */
  setSpotlight(cells: readonly number[]): void {
    for (let i = 0; i < this.spotSprites.length; i++) {
      this.drop(`spot${i}`);
      this.spotSprites[i].setVisible(false);
    }
    cells.forEach((cell, i) => {
      if (!this.spotSprites[i]) this.spotSprites.push(this.sprite(this.hintBox, FRAME.ring));
      const sprite = this.spotSprites[i].setPosition(this.cx(cell), this.cy(cell)).setVisible(true);
      if (this.look.reduceMotion) {
        sprite.setAlpha(0.8);
      } else {
        sprite.setAlpha(0.2);
        this.slot(`spot${i}`, { targets: sprite, alpha: 0.95, duration: 900, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });
      }
    });
  }

  /**
   * The tiles the line has cut off, all of them. Tiles new to the list dim and begin to shiver
   * (softly when `animate` is true, at once when the layer is only catching up with a line that
   * was already drawn); tiles that have left it are themselves again at once.
   */
  setStranded(cells: readonly number[], animate: boolean): void {
    for (let i = this.strands.length - 1; i >= 0; i--) {
      if (!cells.includes(this.strands[i].cell)) this.settleStrand(i);
    }
    for (const cell of cells) {
      if (this.run.board.land[cell] && !this.strands.some((strand) => strand.cell === cell)) this.strand(cell, animate);
    }
  }

  /**
   * The ghost finger traces `route` (tiles, the head first) at a calm pace, rests, and starts
   * again. Null puts it away.
   */
  setGhost(route: number[] | null): void {
    const showing = route !== null && route.length > 1;
    if (!showing) {
      if (this.ghostRoute) {
        this.ghostRoute = null;
        this.ghost.setVisible(false);
        for (const dot of this.ghostTrail) dot.setVisible(false);
        this.hidePreviews();
      }
      return;
    }
    // A new route starts a new loop: a glow from the old one must not linger over a lantern it leaves out.
    this.hidePreviews();
    this.ghostRoute = route;
    this.ghostTime = 0;
    this.advanceGhost(0);
  }

  // --- The end of a board -----------------------------------------------------------------------------

  /** Every tile takes the full warm wash at once (a finished board, or a win without the beat). */
  setAllLit(fade: boolean): void {
    this.allLit = true;
    const target = this.warmAlpha();
    for (let i = 0; i <= this.shown && i < this.warm.length; i++) {
      const warm = this.warm[i];
      if (!warm.visible) continue;
      if (fade) this.slot(`warm${i}`, { targets: warm, alpha: target, duration: 240, ease: 'Sine.easeOut' });
      else warm.setAlpha(target);
    }
    this.restHead(fade, 120);
  }

  /**
   * The board was won and leaves the screen before its win is over (DESIGN 9): it is put now where
   * the win would have left it, still and without a sound, so that nothing of the win plays on
   * when it comes back. The line is whole, every tile wears the lit warmth, the head has faded and
   * the board is at its size; the comet, the embers, the ripples and the flares are gone and fog
   * has finished moving; each lit lantern stands lit, its pool breathing (at rest with reduced
   * motion). Marks that are not the board's light (a hint, the spotlight) keep their own rules.
   */
  settleWin(): void {
    if (this.tip !== this.goal) this.moveTip(this.goal);
    for (const key of [...this.slots.keys()]) if (!NOT_THE_WIN.test(key)) this.drop(key);
    for (const emitter of [this.sparks, this.glints]) emitter?.killAll();
    for (const sprite of [...this.comet, ...this.ripples, ...this.flares, this.flash]) sprite.setVisible(false);
    this.nudge.v = 0;
    this.breath.s = 1;
    this.placeRoot();
    this.fading.clear();
    this.relit.clear();
    this.applyDim();
    this.drawSegments(1, this.seg.length - 1, false);
    for (let i = 0; i <= this.shown && i < this.warm.length; i++) this.warm[i].setScale(1);
    const size = this.glowSize();
    this.litNow.forEach((on, lantern) => {
      if (!on) return;
      this.lit[lantern].setVisible(true).setAlpha(1).setScale(1);
      this.glow[lantern].setVisible(true).setScale(size).setAlpha(1);
      this.breathe(lantern);
    });
    for (const cell of this.fog.keys()) this.moveFog(cell, this.lightNow[cell] === 0, false);
    this.head.setScale(1);
    this.placeHead();
    this.setAllLit(false);
  }

  /** The winning line has arrived and holds for a breath (HOLD_MS): the head swells and the last tile warms. */
  hold(): void {
    this.slot('head', { targets: this.head, scale: HEAD_SWELL, duration: HOLD_MS, ease: 'Sine.easeOut' });
    const last = this.cells.length - 1;
    const warm = this.warm[last];
    if (warm?.visible) this.slot(`warm${last}`, { targets: warm, alpha: LAST_WARM, duration: HOLD_MS, ease: 'Sine.easeOut' });
  }

  /**
   * The win's comet: a warm light runs the player's own line from the keeper, `tileMs` a tile,
   * and fades into the last tile during its last `tileMs` (juice.ts winPlan). Each tile it reaches
   * takes the lit board's warmth (the wash), and each lantern it passes rings again (`onLantern`,
   * with how many it has passed, that one included) while its pool swells for a moment.
   */
  sweep(tileMs: number, onLantern: (passed: number) => void): void {
    this.allLit = true;
    const { board } = this.run;
    const path = this.cells.slice();
    const last = path.length - 1;
    const target = this.warmAlpha();
    const comet = this.cometSprites();
    let washed = -1;
    let passed = 0;
    const reach = (upTo: number): void => {
      while (washed < upTo) {
        washed++;
        const cell = path[washed];
        const warm = this.warm[washed].setPosition(this.cx(cell), this.cy(cell)).setVisible(true);
        this.slot(`warm${washed}`, { targets: warm, ...washTween(warm.alpha, target) });
        const lantern = board.lanternIndex[cell];
        if (lantern >= 0) {
          passed++;
          onLantern(passed);
          this.swellPool(lantern, POOL_PASS_MS);
        }
      }
    };
    const at = { v: 0 };
    const place = (): void => {
      const fade = Math.min(1, Math.max(0, last + 1 - at.v));
      comet.forEach((sprite, i) => {
        const behind = Math.min(last, at.v) - i * COMET_GAP;
        sprite.setVisible(behind >= 0 && fade > 0).setAlpha(COMET_ALPHAS[i] * fade);
        if (behind >= 0) this.placeOnRoute(sprite, path, behind);
      });
      reach(Math.min(last, Math.floor(at.v)));
    };
    place();
    this.slot('comet', {
      targets: at,
      v: last + 1,
      duration: tileMs * (last + 1),
      ease: 'Linear',
      onUpdate: place,
      onComplete: () => {
        reach(last);
        for (const sprite of comet) sprite.setVisible(false);
      },
    });
  }

  /**
   * The win's resolution (R): embers rise from every lantern and from the last tile, the board
   * breathes out once, and the head, its work done, fades.
   */
  resolve(): void {
    const cells = this.run.level.lanterns.concat(this.run.line.head);
    const each = burstShare(cells.length, this.aliveParticles());
    if (each > 0) cells.forEach((cell, i) => this.burst(cell, each, i < cells.length - 1 && this.isRare(cell)));
    this.slot('breath', {
      targets: this.breath,
      s: BOARD_BREATH,
      duration: BOARD_BREATH_MS / 2,
      yoyo: true,
      ease: 'Sine.easeInOut',
      onUpdate: () => this.placeRoot(),
      onComplete: () => {
        this.breath.s = 1;
        this.placeRoot();
      },
    });
    this.restHead(true, 0);
  }

  /** Tonight's puzzle, after its chord: every lit lantern's pool swells together, once (POOL_SWELL_MS). */
  swellPools(): void {
    for (let li = 0; li < this.litNow.length; li++) {
      if (this.litNow[li]) this.swellPool(li, POOL_SWELL_MS);
    }
  }

  /** A lit lantern's pool swells to POOL_SWELL and back over `ms`, then breathes on. Not with reduced motion. */
  private swellPool(lantern: number, ms: number): void {
    if (this.look.reduceMotion || !this.litNow[lantern]) return;
    const glow = this.glow[lantern];
    const size = this.glowSize();
    glow.setScale(size).setAlpha(1);
    this.slot(`glow${lantern}`, { targets: glow, scale: size * POOL_SWELL, duration: ms / 2, yoyo: true, ease: 'Sine.easeInOut', onComplete: () => this.breathe(lantern) });
  }

  /** The comet's sprites, head first: made the first time a board is won, from the trail's frame, additive. */
  private cometSprites(): Image[] {
    if (this.comet.length === 0) {
      COMET_SCALES.forEach((scale) => {
        const sprite = new Phaser.GameObjects.Image(this.scene, 0, 0, this.atlas.sheet, FRAME.trail).setScale(scale).setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
        this.topBox.addAt(sprite, 0);
        this.comet.push(sprite);
      });
    }
    return this.comet;
  }

  /**
   * A finished line needs no head: it fades, and the last tile shows what stands on it (often a
   * lantern, which the head would hide). The line keeps its round end.
   */
  private restHead(fade: boolean, delay: number): void {
    if (fade) this.slot('headOut', { targets: this.head, alpha: 0, duration: 260, delay, ease: 'Sine.easeIn' });
    else this.head.setAlpha(0);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopAll();
    this.root.destroy(true);
    const textures = this.scene.textures;
    if (textures.exists(this.baseKey)) textures.remove(this.baseKey);
    if (textures.exists(this.glowKey)) textures.remove(this.glowKey);
    if (textures.exists(this.lightKey)) textures.remove(this.lightKey);
    this.atlases.release(this.atlas);
  }

  // --- Building blocks ---------------------------------------------------------------------------------

  private paintLook(): PaintLook {
    return { palette: paletteFor(this.look.highContrast), glass: this.look.glass & 0xffffff, highContrast: this.look.highContrast, m: this.m };
  }

  private sprite(parent: Container, frame: string): Image {
    const image = new Phaser.GameObjects.Image(this.scene, 0, 0, this.atlas.sheet, frame).setVisible(false);
    parent.add(image);
    return image;
  }

  /** A sprite in the colour of the rare lantern. Only a board that has one asks (see isRare). */
  private rareSprite(parent: Container, frame: string): Image {
    const image = new Phaser.GameObjects.Image(this.scene, 0, 0, this.rareSheet(), frame).setVisible(false);
    parent.add(image);
    return image;
  }

  private rareSheet(): string {
    if (this.atlas.rare === null) throw new Error('This board has no rare lantern to draw');
    return this.atlas.rare;
  }

  private buildFog(cell: number): Container {
    const t = this.m.tile;
    const group = new Phaser.GameObjects.Container(this.scene, this.cx(cell), this.cy(cell));
    this.root.add(group);
    const random = seeded(cell + 1);
    for (let i = 0; i < 2; i++) {
      const size = t * (1.05 + random() * 0.35);
      const puff = this.sprite(group, FRAME.puff)
        .setVisible(true)
        .setScale(size / PUFF_PX)
        .setAlpha(this.look.highContrast ? 0.5 : 0.7)
        .setPosition((random() - 0.5) * t * 0.36, (i === 0 ? -1 : 1) * t * (0.08 + random() * 0.12));
      if (!this.look.reduceMotion) {
        this.tween({
          targets: puff,
          x: puff.x + (i === 0 ? 1 : -1) * t * (0.14 + random() * 0.1),
          duration: 4200 + random() * 2600,
          delay: random() * 800,
          yoyo: true,
          repeat: -1,
          ease: 'Sine.easeInOut',
        });
      }
    }
    this.sprite(group, FRAME.fog).setVisible(true);
    return group;
  }

  /** Sends `count` embers up from the centre of a tile (glints in the rare lantern's colour for `rare`). */
  private burst(cell: number, count: number, rare: boolean): void {
    let emitter = rare ? this.glints : this.sparks;
    if (!emitter) {
      const t = this.m.tile;
      emitter = new Phaser.GameObjects.Particles.ParticleEmitter(this.scene, 0, 0, rare ? this.rareSheet() : this.atlas.sheet, {
        frame: rare ? FRAME.glint : FRAME.spark,
        lifespan: { min: EMBER.life.min, max: EMBER.life.max },
        speed: { min: t * EMBER.speed.min, max: t * EMBER.speed.max },
        angle: { min: EMBER.angle.min, max: EMBER.angle.max },
        scale: { start: EMBER.scale.start, end: EMBER.scale.end },
        alpha: { start: EMBER.alpha.start, end: EMBER.alpha.end, ease: 'Quad.easeIn' },
        gravityY: t * EMBER.gravity,
        blendMode: Phaser.BlendModes.ADD,
        emitting: false,
        maxAliveParticles: MAX_PARTICLES,
      });
      this.root.add(emitter);
      if (rare) this.glints = emitter;
      else this.sparks = emitter;
    }
    emitter.emitParticleAt(this.cx(cell), this.cy(cell), count);
  }

  private aliveParticles(): number {
    return (this.sparks?.getAliveParticleCount() ?? 0) + (this.glints?.getAliveParticleCount() ?? 0);
  }

  private isRare(cell: number): boolean {
    return this.rare !== null && this.rare.cell === cell;
  }

  /** Centre of a tile, relative to the top-left corner of cell 0. */
  private cx(cell: number): number {
    return (cell % this.layout.w) * this.m.tile + this.m.tile / 2;
  }

  private cy(cell: number): number {
    return Math.floor(cell / this.layout.w) * this.m.tile + this.m.tile / 2;
  }

  /**
   * The warm wash of a covered tile: a breath of the glass, so that the lit island stays blue-grey
   * stone with pools of light on it instead of turning tan. A little more once the board is lit.
   */
  private warmAlpha(): number {
    if (this.allLit) return this.look.highContrast ? 0.1 : 0.06;
    return this.look.highContrast ? 0.08 : 0.05;
  }

  private glowSize(): number {
    return (GLOW_SPAN * this.m.tile) / GLOW_PX;
  }

  // --- The line ----------------------------------------------------------------------------------------

  /**
   * Places segment and joint sprites for path indices `from`..`to` according to the tip.
   * `retracting`: the tip is drawing back. A stretch it leaves keeps its bright core where it lay,
   * fading (H12, fadeCore); a stretch drawn again while its core still fades shows at once.
   */
  private drawSegments(from: number, to: number, retracting: boolean): void {
    const t = this.m.tile;
    const last = Math.min(to, this.seg.length - 1);
    for (let i = Math.max(1, from); i <= last; i++) {
      const drawn = i < this.cells.length ? Math.min(1, Math.max(0, this.tip - (i - 1))) : 0;
      const on = drawn > 0;
      const whole = drawn >= 1;
      if (retracting && !whole) this.fadeCore(i);
      else if (!retracting && this.fading.has(i)) this.keepCore(i, on);
      const fading = this.fading.has(i);
      this.seg[i].setVisible(on);
      if (!fading) this.segCore[i].setVisible(on);
      this.joint[i].setVisible(whole);
      if (!fading) this.jointCore[i].setVisible(whole);
      if (this.segEdge.length) {
        this.segEdge[i].setVisible(on);
        this.jointEdge[i].setVisible(whole);
      }
      if (this.segRim.length) {
        this.segRim[i].setVisible(on);
        this.jointRim[i].setVisible(whole);
      }
      if (!on) continue;
      const a = this.cells[i - 1];
      const b = this.cells[i];
      const ax = this.cx(a);
      const ay = this.cy(a);
      const rotation = Math.atan2(this.cy(b) - ay, this.cx(b) - ax);
      const stretch = (drawn * t) / STRIP_LENGTH;
      this.seg[i].setPosition(ax, ay).setRotation(rotation).setScale(stretch, 1);
      this.joint[i].setPosition(this.cx(b), this.cy(b));
      if (!fading) {
        this.segCore[i].setPosition(ax, ay).setRotation(rotation).setScale(stretch, 1);
        this.jointCore[i].setPosition(this.cx(b), this.cy(b));
      }
      if (this.segEdge.length) {
        this.segEdge[i].setPosition(ax, ay).setRotation(rotation).setScale(stretch, 1);
        this.jointEdge[i].setPosition(this.cx(b), this.cy(b));
      }
      if (this.segRim.length) {
        this.segRim[i].setPosition(ax, ay).setRotation(rotation).setScale(stretch, 1);
        this.jointRim[i].setPosition(this.cx(b), this.cy(b));
      }
    }
  }

  /**
   * The stretch of line at path index `i` is being taken off: its bright core stays where it lies
   * and fades over UNDO_FADE_MS instead of being cut (H12). Not with reduced motion, and not for a
   * core that is not lit (a dimmed tail) or already fading.
   */
  private fadeCore(i: number): void {
    const core = this.segCore[i];
    if (this.look.reduceMotion || this.fading.has(i) || !core.visible || core.alpha <= 0) return;
    this.relit.delete(i);
    this.fading.add(i);
    const sprites = [core, this.jointCore[i]];
    this.slot(`core${i}`, {
      targets: sprites,
      alpha: 0,
      duration: UNDO_FADE_MS,
      ease: 'Sine.easeIn',
      onComplete: () => {
        this.fading.delete(i);
        for (const sprite of sprites) sprite.setVisible(false).setAlpha(1);
      },
    });
  }

  /**
   * The line came back over a stretch whose core was fading: the fade ends and the core is whole
   * again at once. When the stretch is drawn (`on`), its reveal leaves the core as it is.
   */
  private keepCore(i: number, on: boolean): void {
    this.drop(`core${i}`);
    this.fading.delete(i);
    this.segCore[i].setAlpha(1);
    this.jointCore[i].setAlpha(1);
    if (on) this.relit.add(i);
  }

  /** After the tip has moved: let tiles answer, redraw the glow, place the head. */
  private settle(): void {
    const reach = Math.min(this.cells.length - 1, Math.floor(this.tip + 0.5));
    while (this.shown < reach) this.reveal(++this.shown, true);
    while (this.shown > reach) this.conceal(this.shown--, true);
    if (this.tip === this.goal && this.cells.length > this.goal + 1) this.cells.length = this.goal + 1;
    this.drawGlow();
    this.placeHead();
    if (this.tip === this.goal) this.refreshChevron();
  }

  /** Drops everything drawn past path index `keep - 1` at once. */
  private cutTo(keep: number): void {
    while (this.shown >= keep) this.conceal(this.shown--, false);
    this.tip = Math.min(this.tip, keep - 1);
    const until = this.cells.length - 1;
    this.cells.length = keep;
    this.drawSegments(keep, until, false);
  }

  /**
   * The line has reached the tile at path index `index`: it takes the light (H9). Its warm overlay
   * flashes up and settles to the covered tint while it pops to its size, the new stretch of line
   * brightens behind the finger, and a lantern on it lights.
   */
  private reveal(index: number, animate: boolean): void {
    const cell = this.cells[index];
    const warm = this.warm[index].setPosition(this.cx(cell), this.cy(cell)).setVisible(true).setScale(1);
    const dim = index >= this.dimFrom;
    const relit = this.relit.delete(index);
    this.drop(`pop${index}`);
    if (animate && this.look.reduceMotion) {
      warm.setAlpha(0);
      this.slot(`warm${index}`, { targets: warm, alpha: this.warmAlpha(), duration: TILE_QUIET_MS, ease: 'Sine.easeOut' });
    } else if (animate) {
      // One rise and one fall, never a strobe: the flash settles from where it got to.
      warm.setAlpha(0).setScale(TILE_POP_FROM);
      this.slot(`warm${index}`, {
        targets: warm,
        alpha: TILE_FLASH,
        duration: TILE_FLASH_MS,
        ease: 'Sine.easeOut',
        onComplete: () => this.slot(`warm${index}`, { targets: warm, alpha: this.warmAlpha(), duration: TILE_SETTLE_MS, ease: 'Sine.easeOut' }),
      });
      this.slot(`pop${index}`, { targets: warm, scale: 1, duration: TILE_POP_MS, ease: 'Back.easeOut', easeParams: [TILE_POP_BACK] });
    } else {
      this.drop(`warm${index}`);
      warm.setAlpha(this.warmAlpha());
    }
    if (animate) {
      if (!dim && !relit) {
        // The new stretch of line brightens: its core comes up quickly once the line has arrived.
        const core = [this.segCore[index], this.jointCore[index]];
        for (const sprite of core) sprite.setAlpha(0);
        this.slot(`core${index}`, { targets: core, alpha: 1, duration: CORE_IN_MS, ease: 'Sine.easeOut' });
      }
      if (!this.look.reduceMotion) {
        this.head.setScale(1.16);
        this.slot('head', { targets: this.head, scale: 1, duration: 180, ease: 'Sine.easeOut' });
      }
    }
    const lantern = this.run.board.lanternIndex[cell];
    if (lantern >= 0) this.light(lantern, animate, this.quiet.delete(cell));
  }

  private conceal(index: number, animate: boolean): void {
    const warm = this.warm[index];
    this.relit.delete(index);
    this.quiet.delete(this.cells[index]);
    this.drop(`pop${index}`);
    warm.setScale(1);
    if (!this.fading.has(index)) {
      this.drop(`core${index}`);
      // A tail a hint has dimmed stays dim while it draws back: the mark outlives the tiles that come off.
      const core = index >= this.dimFrom ? 0 : 1;
      this.segCore[index].setAlpha(core);
      this.jointCore[index].setAlpha(core);
    }
    if (animate) {
      this.slot(`warm${index}`, { targets: warm, alpha: 0, duration: 140, ease: 'Sine.easeIn', onComplete: () => warm.setVisible(false) });
    } else {
      this.drop(`warm${index}`);
      warm.setVisible(false);
    }
    const lantern = this.run.board.lanternIndex[this.cells[index]];
    if (lantern >= 0) this.unlight(lantern, animate);
  }

  /** Shows the tail from `dimFrom` on in a dull colour and without its bright core, the rest as usual. */
  private applyDim(): void {
    for (let i = 1; i < this.seg.length; i++) {
      const dim = i >= this.dimFrom;
      this.seg[i].setFrame(dim ? FRAME.segDim : FRAME.seg);
      this.joint[i].setFrame(dim ? FRAME.jointDim : FRAME.joint);
      if (dim) {
        // A dimmed tail has no core to fade: a fade still running there ends with the core hidden.
        this.drop(`core${i}`);
        this.fading.delete(i);
      }
      this.segCore[i].setAlpha(dim ? 0 : 1);
      this.jointCore[i].setAlpha(dim ? 0 : 1);
    }
  }

  private drawGlow(): void {
    const scale = this.glowScale;
    const points = this.glowPoints;
    const whole = Math.min(Math.floor(this.tip), this.cells.length - 1);
    let count = 0;
    for (let i = 0; i <= whole; i++) {
      points[count * 2] = (this.cx(this.cells[i]) + this.glowPad) * scale;
      points[count * 2 + 1] = (this.cy(this.cells[i]) + this.glowPad) * scale;
      count++;
    }
    const part = this.tip - whole;
    if (part > 0 && whole + 1 < this.cells.length) {
      const a = this.cells[whole];
      const b = this.cells[whole + 1];
      points[count * 2] = (this.cx(a) + (this.cx(b) - this.cx(a)) * part + this.glowPad) * scale;
      points[count * 2 + 1] = (this.cy(a) + (this.cy(b) - this.cy(a)) * part + this.glowPad) * scale;
      count++;
    }
    this.glowCtx.clearRect(0, 0, this.glowCanvas.width, this.glowCanvas.height);
    paintLineGlow(this.glowCtx, points, count, this.m.line * scale, this.look.glass & 0xffffff, this.look.highContrast ? 0.5 : 1, this.dimFrom);
    repainted(this.glowTexture);
  }

  private placeHead(): void {
    const t = this.m.tile;
    const whole = Math.min(Math.floor(this.tip), this.cells.length - 1);
    const a = this.cells[whole];
    const b = this.cells[Math.min(whole + 1, this.cells.length - 1)];
    const part = this.tip - whole;
    const lean = this.nudge.v * t * 0.17;
    const x = this.cx(a) + (this.cx(b) - this.cx(a)) * part + this.nudge.dx * lean;
    const y = this.cy(a) + (this.cy(b) - this.cy(a)) * part + this.nudge.dy * lean;
    // While the line is only the keeper's tile the cottage, its door lit, shows where it starts, and
    // the head would hide it: the head comes out of the door with the line's first step.
    this.head.setPosition(x, y).setVisible(this.tip > 0 || this.nudge.v > 0);
    if (this.chevron.visible) {
      const out = this.run.line.requiredExit();
      if (out !== null) this.placeChevron(out, x, y);
    }
  }

  private placeChevron(out: Dir, headX: number, headY: number): void {
    const reach = this.m.tile * (0.46 + 0.05 * this.bob.v);
    this.chevron.setPosition(headX + DIR_DX[out] * reach, headY + DIR_DY[out] * reach).setRotation(Math.atan2(DIR_DY[out], DIR_DX[out]));
  }

  /** The chevron shows while the head rests on a mirror or a bridge of a board that can still be played. */
  private refreshChevron(): void {
    const out = this.interactive && !this.run.complete && this.tip === this.goal ? this.run.line.requiredExit() : null;
    const show = out !== null;
    const bob = this.slots.get('bob');
    if (show !== this.chevron.visible) {
      this.chevron.setVisible(show).setScale(1);
      if (bob) {
        if (show) bob.resume();
        else bob.pause();
      }
    }
    if (out !== null) this.placeChevron(out, this.head.x, this.head.y);
  }

  // --- Lanterns and fog ----------------------------------------------------------------------------------

  /**
   * A lantern lights: it pops alight and its pool spreads over the tiles around it. With motion a
   * ripple runs out from it, and with full juice a flare reaches past the thumb and a few embers
   * rise (a rare lantern throws its glints instead); a lantern lit into a dead end (`quiet`) has
   * none of these (H8, H10).
   */
  private light(lantern: number, animate: boolean, quiet = false): void {
    if (this.litNow[lantern]) return;
    this.litNow[lantern] = 1;
    const { board } = this.run;
    const cell = board.level.lanterns[lantern];
    const lit = this.lit[lantern].setVisible(true);
    const glow = this.glow[lantern].setVisible(true);
    const size = this.glowSize();
    // Fog that covered this lantern may still be lifting: its unlit mark goes at once, the lit one is above it.
    const fogMark = this.fogMarks.get(cell);
    if (fogMark) {
      this.drop(`fogMark${cell}`);
      fogMark.box.setVisible(false);
    }
    if (animate && !this.look.reduceMotion) {
      // The lantern pops alight and its glow spreads out over the tiles around it.
      lit.setAlpha(1).setScale(0.35);
      this.slot(`lit${lantern}`, { targets: lit, scale: 1, duration: 340, ease: 'Back.easeOut', easeParams: [2.6] });
      glow.setAlpha(0).setScale(size * 0.3);
      this.slot(`glow${lantern}`, {
        targets: glow,
        alpha: 1,
        scale: size,
        duration: 460,
        ease: 'Cubic.easeOut',
        onComplete: () => this.breathe(lantern),
      });
      if (!quiet) this.rippleFrom(lantern, cell);
      if (!quiet && this.look.juice === 'full') {
        this.flareFrom(lantern, cell);
        const room = MAX_PARTICLES - this.aliveParticles();
        const rare = this.isRare(cell);
        if (room > 0) this.burst(cell, Math.min(rare ? RARE_SPARKLE : LANTERN_EMBERS, room), rare);
      }
    } else if (animate) {
      lit.setScale(1).setAlpha(0);
      glow.setScale(size).setAlpha(0);
      this.slot(`lit${lantern}`, { targets: lit, alpha: 1, duration: 200 });
      this.slot(`glow${lantern}`, { targets: glow, alpha: 1, duration: 240 });
    } else {
      lit.setScale(1).setAlpha(1);
      glow.setScale(size).setAlpha(1);
      this.breathe(lantern);
    }
    for (const reached of board.glow[lantern]) {
      if (++this.lightNow[reached] === 1) this.moveFog(reached, false, animate);
    }
  }

  private unlight(lantern: number, animate: boolean): void {
    if (!this.litNow[lantern]) return;
    this.litNow[lantern] = 0;
    const lit = this.lit[lantern];
    const glow = this.glow[lantern];
    if (animate) {
      this.slot(`lit${lantern}`, { targets: lit, alpha: 0, duration: 140, onComplete: () => lit.setVisible(false) });
      this.slot(`glow${lantern}`, { targets: glow, alpha: 0, duration: 220, onComplete: () => glow.setVisible(false) });
    } else {
      this.drop(`lit${lantern}`);
      this.drop(`glow${lantern}`);
      lit.setVisible(false);
      glow.setVisible(false);
    }
    for (const reached of this.run.board.glow[lantern]) {
      if (--this.lightNow[reached] === 0) this.moveFog(reached, true, animate);
    }
  }

  /** A ring runs out from a lantern as it lights, and fades as it goes. */
  private rippleFrom(lantern: number, cell: number): void {
    const ripple = this.ripples[lantern % this.ripples.length];
    ripple.setPosition(this.cx(cell), this.cy(cell)).setVisible(true).setAlpha(0.9).setScale(RIPPLE_FROM);
    this.slot(`ripple${lantern % this.ripples.length}`, {
      targets: ripple,
      scale: { value: this.rippleReach(cell), ease: 'Cubic.easeOut' },
      alpha: { value: 0, ease: 'Quad.easeIn' },
      duration: RIPPLE_MS,
      onComplete: () => ripple.setVisible(false),
    });
  }

  /** A soft additive flare spreads from a lantern as it lights and is gone within FLARE_FADE_MS: light that reaches past the thumb. */
  private flareFrom(lantern: number, cell: number): void {
    const index = lantern % this.flares.length;
    const flare = this.flares[index];
    const x = this.cx(cell);
    const y = this.cy(cell);
    // Across at most twice the room to the stage's nearest edge, so that it ends inside the stage.
    const reach = Math.max(FLARE_FROM, Math.min(FLARE_TO, (2 * this.stageRoom(x, y)) / this.m.tile));
    flare.setPosition(x, y).setVisible(true).setAlpha(FLARE_ALPHA).setScale(this.flareScale(FLARE_FROM));
    this.slot(`flare${index}`, {
      targets: flare,
      scale: { value: this.flareScale(reach), duration: FLARE_GROW_MS, ease: 'Cubic.easeOut' },
      alpha: { value: 0, duration: FLARE_FADE_MS, ease: 'Quad.easeIn' },
      onComplete: () => flare.setVisible(false),
    });
  }

  /** The flare's scale for a glow `tiles` tiles across. */
  private flareScale(tiles: number): number {
    return (tiles * this.m.tile) / Math.max(1, this.flares[0].width);
  }

  /** Pixels from a point of the board (x, y from the corner of cell 0) to the stage's nearest edge. */
  private stageRoom(x: number, y: number): number {
    const sx = this.layout.x + x;
    const sy = this.layout.y + y;
    return Math.max(0, Math.min(sx, sy, this.stage.width - sx, this.stage.height - sy));
  }

  /** How far a lantern's ripple may spread, as a scale of its frame: it ends inside the stage. */
  private rippleReach(cell: number): number {
    const room = this.stageRoom(this.cx(cell), this.cy(cell));
    return Math.max(RIPPLE_FROM, Math.min(RIPPLE_TO, room / (RIPPLE_RADIUS * this.m.tile + this.m.stroke)));
  }

  /**
   * Paints every lantern's glow for the place the lantern has in the stage: whole where there is
   * room for it, fading out toward a stage edge that is near (see edge.ts). The fade is worked out
   * for the glow at its largest, so a glow that is still spreading only ends sooner.
   */
  private paintLights(): void {
    this.drawLights();
    repainted(this.lightTexture);
  }

  private drawLights(): void {
    const { board } = this.run;
    const { layout, stage } = this;
    const bands = edgeBands(layout, stage.width, stage.height, board);
    // The largest a pool gets: breathing, or swelling as the win's comet passes it.
    const largest = this.glowSize() * Math.max(GLOW_BREATH, POOL_SWELL);
    const pitch = GLOW_PX + LIGHT_GAP;
    board.level.lanterns.forEach((cell, li) => {
      const x = layout.x + this.cx(cell);
      const y = layout.y + this.cy(cell);
      const color = this.rare !== null && this.rare.cell === cell ? this.rare.color : this.look.glass;
      paintPool(this.lightCtx, (li % LIGHTS_PER_ROW) * pitch, Math.floor(li / LIGHTS_PER_ROW) * pitch, color & 0xffffff, this.look.highContrast, {
        left: fadeSpan(x, bands.left, largest, GLOW_PX),
        top: fadeSpan(y, bands.top, largest, GLOW_PX),
        right: fadeSpan(stage.width - x, bands.right, largest, GLOW_PX),
        bottom: fadeSpan(stage.height - y, bands.bottom, largest, GLOW_PX),
      });
    });
  }

  /** A lit lantern's glow breathes, very slightly. Not with reduced motion. */
  private breathe(lantern: number): void {
    if (this.look.reduceMotion || !this.litNow[lantern]) return;
    const glow = this.glow[lantern];
    const size = this.glowSize();
    glow.setScale(size).setAlpha(1);
    this.slot(`glow${lantern}`, {
      targets: glow,
      scale: size * GLOW_BREATH,
      alpha: 0.86,
      duration: 1900 + (lantern % 3) * 260,
      yoyo: true,
      repeat: -1,
      ease: 'Sine.easeInOut',
    });
  }

  /** Fog rolls back over a tile (`up`) or dissolves from it. The mark of an unlit lantern under it comes and goes with it. */
  private moveFog(cell: number, up: boolean, animate: boolean): void {
    const group = this.fog.get(cell);
    if (!group) return;
    const key = `fog${cell}`;
    const markKey = `fogMark${cell}`;
    const box = this.fogMarks.get(cell)?.box ?? null;
    const lanternLit = this.litNow[this.run.board.lanternIndex[cell]] === 1;
    if (!animate) {
      this.drop(key);
      this.drop(markKey);
      group.setVisible(up).setAlpha(1).setScale(1);
      box?.setVisible(up && !lanternLit).setAlpha(1);
      return;
    }
    const still = this.look.reduceMotion;
    if (up) {
      group.setVisible(true).setScale(still ? 1 : 1.14);
      this.slot(key, { targets: group, alpha: 1, scale: 1, duration: 340, ease: 'Sine.easeOut' });
      if (box && !lanternLit) {
        box.setVisible(true);
        this.slot(markKey, { targets: box, alpha: 1, duration: 340, ease: 'Sine.easeOut' });
      }
    } else {
      this.slot(key, {
        targets: group,
        alpha: 0,
        scale: still ? 1 : 1.2,
        duration: 400,
        ease: 'Sine.easeOut',
        onComplete: () => group.setVisible(false),
      });
      // The mark fades without swelling: the lantern in the island picture, which it stands over, comes clear under it.
      if (box) this.slot(markKey, { targets: box, alpha: 0, duration: 400, ease: 'Sine.easeOut', onComplete: () => box.setVisible(false) });
    }
  }

  // --- Tiles the line has cut off ---------------------------------------------------------------------------

  /** Lifts a tile out of the island picture: a patch hides it there, and a dimmed copy of it lies on the patch. */
  private strand(cell: number, animate: boolean): void {
    const { board } = this.run;
    const strand = this.spareStrands.pop() ?? this.newStrand();
    const x = this.cx(cell);
    const y = this.cy(cell);
    const gradual = animate && this.shivers;
    strand.cell = cell;
    strand.x = x;
    strand.born = this.shiverClock;
    strand.delay = shiverDelay(board.x(cell), board.y(cell));
    strand.dimmed = !gradual;
    strand.mirror = this.mirrors.get(cell) ?? null;
    strand.fog = this.fog.get(cell) ?? null;
    strand.fogMark = this.fogMarks.get(cell)?.mark ?? null;
    strand.bed.setPosition(x, y).setVisible(true);
    strand.face.setFrame(this.tileFrame(cell)).setPosition(x, y).setVisible(true);
    strand.mark.setPosition(x, y).setVisible(this.outlined);
    this.dimStrand(strand, gradual ? 0 : 1);
    this.strands.push(strand);
  }

  private newStrand(): Strand {
    const face = new Phaser.GameObjects.Image(this.scene, 0, 0, this.baseKey).setAlpha(STRANDED_FACE).setVisible(false);
    this.strandFaces.add(face);
    return {
      cell: -1,
      bed: this.sprite(this.strandBeds, FRAME.bed),
      face,
      mark: this.sprite(this.strandMarks, FRAME.cutOff),
      mirror: null,
      fog: null,
      fogMark: null,
      x: 0,
      born: 0,
      delay: 0,
      dimmed: true,
    };
  }

  /**
   * The name of the frame that holds one tile's face in the island picture, added the first time
   * it is asked for. The gap between tiles is left out: what reaches across it, the ends of a
   * bridge's deck, belongs to two tiles that may shiver apart.
   */
  private tileFrame(cell: number): string {
    const name = `tile${cell}`;
    if (!this.baseTexture.has(name)) {
      const { tile, gap, face } = this.m;
      const x = this.basePad + (cell % this.layout.w) * tile + gap / 2;
      const y = this.basePad + Math.floor(cell / this.layout.w) * tile + gap / 2;
      this.baseTexture.add(name, 0, x, y, face, face);
    }
    return name;
  }

  /** How dim a cut-off tile is: 0 not at all (the island picture shows through), 1 fully. */
  private dimStrand(strand: Strand, amount: number): void {
    strand.bed.setAlpha(amount);
    strand.mark.setAlpha(amount);
    strand.mirror?.setAlpha(1 - (1 - STRANDED_MIRROR) * amount);
  }

  /** Puts everything on the tile `x` pixels from the left of the board. */
  private placeStrand(strand: Strand, x: number): void {
    strand.face.x = x;
    strand.mark.x = x;
    if (strand.mirror) strand.mirror.x = x;
    if (strand.fog) strand.fog.x = x;
    // The mark's box stays at the tile's centre (it is the fog's to show and fade), so the mark moves inside it.
    if (strand.fogMark) strand.fogMark.x = x - strand.x;
  }

  /** The tile is no longer cut off: it is itself again at once, and its sprites wait for the next one. */
  private settleStrand(index: number): void {
    const strand = this.strands[index];
    this.strands.splice(index, 1);
    this.dimStrand(strand, 0);
    this.placeStrand(strand, strand.x);
    strand.bed.setVisible(false);
    strand.face.setVisible(false);
    strand.mark.setVisible(false);
    strand.mirror = null;
    strand.fog = null;
    strand.fogMark = null;
    this.spareStrands.push(strand);
  }

  /** One frame of the shared shiver: every cut-off tile takes its place for this moment. */
  private shiver(dt: number): void {
    this.shiverClock += dt;
    const reach = shiverReach(this.m.tile, this.m.dpr);
    for (let i = 0; i < this.strands.length; i++) {
      const strand = this.strands[i];
      const age = this.shiverClock - strand.born;
      if (!strand.dimmed) {
        const amount = Math.min(1, age / STRANDED_DIM_MS);
        this.dimStrand(strand, amount);
        strand.dimmed = amount === 1;
      }
      const x = strand.x + shiverOffset(age - strand.delay) * reach;
      if (x !== strand.face.x) this.placeStrand(strand, x);
    }
  }

  // --- Hints and the ghost ---------------------------------------------------------------------------------

  private pulse(cells: readonly number[], strength: number): void {
    cells.forEach((cell, i) => {
      if (!this.run.board.land[cell]) return;
      if (!this.hintSprites[i]) this.hintSprites.push(this.sprite(this.hintBox, FRAME.hint));
      const sprite = this.hintSprites[i].setPosition(this.cx(cell), this.cy(cell)).setVisible(true);
      if (this.look.reduceMotion) {
        sprite.setAlpha(0.9 * strength);
        return;
      }
      // One after another, outward from the head, again and again.
      sprite.setAlpha(0.14 * strength);
      this.slot(`hint${i}`, {
        targets: sprite,
        alpha: strength,
        duration: 420,
        delay: i * 190,
        yoyo: true,
        repeat: -1,
        repeatDelay: Math.max(0, cells.length - 1) * 190 + 160,
        ease: 'Sine.easeInOut',
      });
    });
  }

  private advanceGhost(dt: number): void {
    const route = this.ghostRoute;
    if (!route) return;
    // With reduced motion the ghost does not glide: it shows on one tile after another, without a trail.
    const stepped = this.look.reduceMotion;
    this.ghostTime = (this.ghostTime + dt) % ghostLoopMs(route.length);
    const { at, alpha } = ghostPlace(route.length, this.ghostTime, stepped);
    this.ghost.setVisible(alpha > 0).setAlpha(GHOST_ALPHA * alpha);
    this.placeOnRoute(this.ghost, route, at);
    for (let i = 0; i < this.ghostTrail.length; i++) {
      const dot = this.ghostTrail[i];
      const behind = at - (i + 1) * GHOST_TRAIL_GAP;
      const show = !stepped && behind >= 0 && alpha > 0;
      dot.setVisible(show);
      if (!show) continue;
      dot.setAlpha(alpha * trailAlpha(i, this.ghostTrail.length));
      this.placeOnRoute(dot, route, behind);
    }
    this.showPreviews(route, stepped);
  }

  /**
   * A soft glow rises over each dark lantern the ghost has just entered, once a loop (H5). It is
   * a glow only: the lantern keeps its hollow pane, and nothing else on the board changes.
   */
  private showPreviews(route: number[], stepped: boolean): void {
    for (let i = 1; i < route.length; i++) {
      const cell = route[i];
      const lantern = this.run.board.lanternIndex[cell];
      if (lantern < 0) continue;
      const age = enteredAgo(i, this.ghostTime, stepped);
      const alpha = this.litNow[lantern] ? 0 : previewAlpha(age);
      const glow = this.previews.get(cell) ?? (alpha > 0 ? this.addPreview(cell) : null);
      glow?.setVisible(alpha > 0).setAlpha(alpha).setScale(previewScale(age, stepped));
    }
  }

  /** The preview glow over a lantern's pane, under the ghost and its trail. */
  private addPreview(cell: number): Image {
    const glow = new Phaser.GameObjects.Image(this.scene, this.cx(cell), this.cy(cell) - PANE_RISE * this.m.tile, this.atlas.sheet, FRAME.preview);
    glow.setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
    this.topBox.addAt(glow, 0);
    this.previews.set(cell, glow);
    return glow;
  }

  private hidePreviews(): void {
    for (const glow of this.previews.values()) glow.setVisible(false);
  }

  private placeOnRoute(sprite: Image, route: number[], at: number): void {
    const whole = Math.min(route.length - 1, Math.floor(at));
    const a = route[whole];
    const b = route[Math.min(route.length - 1, whole + 1)];
    const part = at - whole;
    sprite.setPosition(this.cx(a) + (this.cx(b) - this.cx(a)) * part, this.cy(a) + (this.cy(b) - this.cy(a)) * part);
  }

  // --- Tweens ------------------------------------------------------------------------------------------------

  /** Starts a tween that this layer owns and stops when it is destroyed. */
  private tween(config: TweenConfig): Tween {
    const done = config.onComplete;
    const tween: Tween = this.scene.tweens.add({
      ...config,
      onComplete: (...args) => {
        this.tweens.delete(tween);
        if (typeof done === 'function') done(...args);
      },
    });
    this.tweens.add(tween);
    return tween;
  }

  /** Starts a tween in a named slot, replacing whatever was playing there. */
  private slot(key: string, config: TweenConfig): void {
    this.drop(key);
    const tween = this.tween({
      ...config,
      onComplete: (...args) => {
        if (this.slots.get(key) === tween) this.slots.delete(key);
        if (typeof config.onComplete === 'function') config.onComplete(...args);
      },
    });
    this.slots.set(key, tween);
  }

  private drop(key: string): void {
    const tween = this.slots.get(key);
    if (!tween) return;
    this.slots.delete(key);
    this.tweens.delete(tween);
    tween.stop();
  }

  private stopAll(): void {
    for (const tween of this.tweens) tween.stop();
    this.tweens.clear();
    this.slots.clear();
  }
}
