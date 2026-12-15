import type Phaser from 'phaser';
import { paletteFor } from '../palette';
import { mix } from '../shared/color';
import { addPaintedCanvas } from '../shared/texture';
import type { Metrics } from './layout';
import { metricsFor } from './layout';
import type { PaintLook, Painter } from './paint';
import {
  GHOST_RADIUS,
  bedPainter,
  chevronPainter,
  circlePainter,
  coreColor,
  cutOffPainter,
  discPainter,
  fogLanternPainter,
  fogPainter,
  ghostPainter,
  glintPainter,
  headPainter,
  headSize,
  hintPainter,
  keeperPainter,
  lanternPainter,
  lineRimColor,
  mirrorPainter,
  previewPainter,
  puffPainter,
  rarePainter,
  ringPainter,
  sparkPainter,
  stripPainter,
  trailPainter,
  warmPainter,
} from './paint';

/**
 * The sprite atlas of the board: every small shape the scene moves around, painted into ONE
 * canvas texture so that a whole board is drawn in a handful of draw calls.
 *
 * An atlas is painted for one tile size and one look, at exactly the size it is shown, so nothing
 * is resampled and edges stay crisp on any screen. It is rebuilt only when the tile size, the
 * device pixel ratio or the look changes, and shared by every board that needs the same one.
 *
 * The three shapes in the colour of a rare lantern are a small texture of their own. A board with
 * a rare lantern and the board after it therefore share the big sheet, as any two boards of one
 * size do; painting a sheet is a good part of the time a new board takes to appear.
 */

export const FRAME = {
  warm: 'warm',
  ring: 'ring',
  hint: 'hint',
  seg: 'seg',
  joint: 'joint',
  segCore: 'segCore',
  jointCore: 'jointCore',
  /** The line again in a dull colour: the tail a hint says to give up. */
  segDim: 'segDim',
  jointDim: 'jointDim',
  /** The line's dark rim, under it (not in high contrast, whose black edge is a stronger rim). */
  segRim: 'segRim',
  jointRim: 'jointRim',
  /** High contrast only: a black edge under the line. */
  segEdge: 'segEdge',
  jointEdge: 'jointEdge',
  keeper: 'keeper',
  lantern: 'lantern',
  /** A '/' mirror, and a '\' one (not a flipped '/': its shadow falls the same way). */
  mirror: 'mirror',
  mirrorBack: 'mirrorBack',
  head: 'head',
  chevron: 'chevron',
  /** A tile the line has cut off: the patch that hides it in the island picture, and its dashed mark. */
  bed: 'bed',
  cutOff: 'cutOff',
  fog: 'fog',
  puff: 'puff',
  /** An unlit lantern that stands under fog: its mark again, shown above the mist. */
  fogLantern: 'fogLantern',
  spark: 'spark',
  ghost: 'ghost',
  trail: 'trail',
  /** The glow that rises over an unlit lantern as the ghost passes it. */
  preview: 'preview',
  backRing: 'backRing',
  ripple: 'ripple',
  /** Only when the board carries a rare lantern. */
  rare: 'rare',
  glint: 'glint',
  fogRare: 'fogRare',
} as const;

/** Radius of a lantern's ripple as it is painted, in tiles. */
export const RIPPLE_RADIUS = 0.44;
/** Length in pixels of the strip frames the scene stretches into line segments. */
export const STRIP_LENGTH = 16;
/** Size in pixels of the mist frame; it is always shown stretched. */
export const PUFF_PX = 96;
/** Side of the glow that rises over a lantern the ghost passes, in tiles. */
export const PREVIEW_SIZE = 0.55;

export interface AtlasSpec {
  tile: number;
  dpr: number;
  glass: number;
  highContrast: boolean;
  /** Colour of the rare lantern on this board, or null when there is none. */
  rare: number | null;
}

/** The textures one board takes its sprites from. Frames are named by FRAME in both. */
export interface BoardAtlas {
  /** Everything that looks the same on every board of one tile size and look. */
  sheet: string;
  /** FRAME.rare, FRAME.glint and FRAME.fogRare in the colour of this board's rare lantern; null when it has none. */
  rare: string | null;
}

export function sheetKey(spec: AtlasSpec): string {
  return `board:atlas:${spec.tile}:${spec.dpr}:${spec.glass.toString(16)}:${spec.highContrast ? 'hc' : 'n'}`;
}

export function rareKey(spec: AtlasSpec, rare: number): string {
  return `${sheetKey(spec)}:rare:${rare.toString(16)}`;
}

/** Width of the dark rim drawn around the line in high contrast. */
export function edgeWidth(m: Metrics): number {
  return Math.max(2, Math.round(m.tile * 0.035));
}

/** Width of the line's rim: 4 CSS px wider than the line, 2 on each side. */
export function rimWidth(m: Metrics): number {
  return m.line + 4 * m.dpr;
}

interface FramePlan {
  name: string;
  w: number;
  h: number;
  paint: Painter;
}

function even(value: number): number {
  return 2 * Math.ceil(value / 2);
}

function lookOf(spec: AtlasSpec): PaintLook {
  return { palette: paletteFor(spec.highContrast), glass: spec.glass, highContrast: spec.highContrast, m: metricsFor(spec.tile, spec.dpr, spec.highContrast) };
}

function sheetFrames(spec: AtlasSpec): FramePlan[] {
  const look = lookOf(spec);
  const { m, palette } = look;
  const t = spec.tile;
  const core = spec.highContrast ? 0xffffff : coreColor(spec.glass);
  const dim = mix(spec.glass, palette.slate, 0.62);

  const frames: FramePlan[] = [
    { name: FRAME.warm, w: m.face, h: m.face, paint: warmPainter(look) },
    { name: FRAME.ring, w: t, h: t, paint: ringPainter(look, palette.fog) },
    { name: FRAME.hint, w: t, h: t, paint: hintPainter(look) },
    { name: FRAME.seg, w: STRIP_LENGTH, h: m.line, paint: stripPainter(spec.glass) },
    { name: FRAME.joint, w: m.line, h: m.line, paint: discPainter(spec.glass) },
    { name: FRAME.segCore, w: STRIP_LENGTH, h: m.core, paint: stripPainter(core) },
    { name: FRAME.jointCore, w: m.core, h: m.core, paint: discPainter(core) },
    { name: FRAME.segDim, w: STRIP_LENGTH, h: m.line, paint: stripPainter(dim) },
    { name: FRAME.jointDim, w: m.line, h: m.line, paint: discPainter(dim) },
    { name: FRAME.keeper, w: t, h: t, paint: keeperPainter(look) },
    { name: FRAME.lantern, w: t, h: t, paint: lanternPainter(look) },
    { name: FRAME.mirror, w: t, h: t, paint: mirrorPainter(look, false) },
    { name: FRAME.mirrorBack, w: t, h: t, paint: mirrorPainter(look, true) },
    { name: FRAME.head, w: headSize(m), h: headSize(m), paint: headPainter(look) },
    { name: FRAME.chevron, w: even(t * 0.4), h: even(t * 0.4), paint: chevronPainter(look) },
    { name: FRAME.bed, w: t, h: t, paint: bedPainter(look) },
    { name: FRAME.cutOff, w: t, h: t, paint: cutOffPainter(look) },
    { name: FRAME.fog, w: t, h: t, paint: fogPainter(look) },
    { name: FRAME.puff, w: PUFF_PX, h: PUFF_PX, paint: puffPainter(palette.fog, spec.highContrast ? 0.3 : 0.55) },
    { name: FRAME.fogLantern, w: t, h: t, paint: fogLanternPainter(look, null) },
    { name: FRAME.spark, w: even(Math.max(8, t * 0.2)), h: even(Math.max(8, t * 0.2)), paint: sparkPainter(spec.glass) },
    { name: FRAME.ghost, w: even(2 * GHOST_RADIUS * t + 4), h: even(2 * GHOST_RADIUS * t + 4), paint: ghostPainter(look) },
    { name: FRAME.trail, w: even(Math.max(16, t * 0.3)), h: even(Math.max(16, t * 0.3)), paint: trailPainter(look) },
    { name: FRAME.preview, w: even(PREVIEW_SIZE * t), h: even(PREVIEW_SIZE * t), paint: previewPainter(look) },
    { name: FRAME.backRing, w: t, h: t, paint: circlePainter(look, palette.fog, 0.4, true) },
    { name: FRAME.ripple, w: t, h: t, paint: circlePainter(look, spec.glass, RIPPLE_RADIUS, false) },
  ];
  if (spec.highContrast) {
    const edge = m.line + 2 * edgeWidth(m);
    frames.push(
      { name: FRAME.segEdge, w: STRIP_LENGTH, h: edge, paint: stripPainter(0x000000) },
      { name: FRAME.jointEdge, w: edge, h: edge, paint: discPainter(0x000000) },
    );
  } else {
    const rim = rimWidth(m);
    frames.push(
      { name: FRAME.segRim, w: STRIP_LENGTH, h: rim, paint: stripPainter(lineRimColor(palette)) },
      { name: FRAME.jointRim, w: rim, h: rim, paint: discPainter(lineRimColor(palette)) },
    );
  }
  return frames;
}

function rareFrames(spec: AtlasSpec, rare: number): FramePlan[] {
  const look = lookOf(spec);
  const t = spec.tile;
  return [
    { name: FRAME.rare, w: t, h: t, paint: rarePainter(look, rare) },
    { name: FRAME.glint, w: even(Math.max(10, t * 0.26)), h: even(Math.max(10, t * 0.26)), paint: glintPainter(rare) },
    { name: FRAME.fogRare, w: t, h: t, paint: fogLanternPainter(look, rare) },
  ];
}

/** Clear pixels kept around every frame, so that a stretched or turned sprite never picks up its neighbour. */
const PAD = 3;
const SHEET_WIDTH = 1024;

interface Placed extends FramePlan {
  x: number;
  y: number;
}

/** Shelf packing: tallest frames first, left to right, a new shelf when the row is full. */
export function packFrames<T extends { w: number; h: number }>(frames: T[], sheetWidth: number, pad: number): { placed: (T & { x: number; y: number })[]; width: number; height: number } {
  const order = frames.map((frame, index) => ({ frame, index })).sort((a, b) => b.frame.h - a.frame.h || a.index - b.index);
  const width = Math.max(sheetWidth, ...frames.map((f) => f.w + 2 * pad));
  const placed: (T & { x: number; y: number })[] = [];
  let x = pad;
  let y = pad;
  let shelf = 0;
  for (const { frame } of order) {
    if (x + frame.w + pad > width) {
      x = pad;
      y += shelf + pad;
      shelf = 0;
    }
    placed.push({ ...frame, x, y });
    x += frame.w + pad;
    shelf = Math.max(shelf, frame.h);
  }
  return { placed, width, height: y + shelf + pad };
}

function buildAtlas(textures: Phaser.Textures.TextureManager, key: string, frames: FramePlan[], sheetWidth: number): void {
  const { placed, width, height } = packFrames(frames, sheetWidth, PAD);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available: the board cannot be drawn');
  for (const frame of placed as Placed[]) {
    ctx.save();
    ctx.translate(frame.x, frame.y);
    frame.paint(ctx, frame.w, frame.h);
    ctx.restore();
  }
  const texture = addPaintedCanvas(textures, key, canvas);
  if (!texture) throw new Error(`The texture ${key} could not be created`);
  for (const frame of placed) texture.add(frame.name, 0, frame.x, frame.y, frame.w, frame.h);
}

/**
 * How many atlases are kept after their last board has gone. Night Watch moves between two or
 * three board sizes, and each size has its own sheet: kept ones make the way back free. A sheet
 * is about 1.5 MB of picture at its largest, so this is a few megabytes at most.
 */
export const SPARE_ATLASES = 4;

/**
 * Who uses which atlas, and which unused ones are still kept. Pure bookkeeping: it is told how to
 * throw a texture away and says when one has to be made.
 */
export class AtlasLedger {
  private readonly users = new Map<string, number>();
  /** Atlases no board uses, the one given back longest ago first. */
  private spare: string[] = [];
  private readonly keep: number;
  private readonly discard: (key: string) => void;

  constructor(keep: number, discard: (key: string) => void) {
    this.keep = Math.max(0, Math.floor(keep));
    this.discard = discard;
  }

  /** Counts one more user of `key`. True when the atlas has to be made now: nobody uses it and it was not kept. */
  take(key: string): boolean {
    const users = this.users.get(key) ?? 0;
    this.users.set(key, users + 1);
    if (users > 0) return false;
    const kept = this.spare.indexOf(key);
    if (kept < 0) return true;
    this.spare.splice(kept, 1);
    return false;
  }

  /** One user of `key` has gone. The atlas of the last one is kept, and the oldest kept ones are thrown away. */
  give(key: string): void {
    const users = this.users.get(key);
    if (users === undefined) return;
    if (users > 1) {
      this.users.set(key, users - 1);
      return;
    }
    this.users.delete(key);
    this.spare.push(key);
    while (this.spare.length > this.keep) {
      const oldest = this.spare.shift();
      if (oldest !== undefined) this.discard(oldest);
    }
  }

  /** Throws every atlas away, used or kept. */
  clear(): void {
    for (const key of [...this.users.keys(), ...this.spare]) this.discard(key);
    this.users.clear();
    this.spare = [];
  }
}

/** Atlases in use, counted, so that two boards of the same size and look share one texture. */
export class AtlasCache {
  private readonly textures: Phaser.Textures.TextureManager;
  private readonly ledger: AtlasLedger;

  constructor(textures: Phaser.Textures.TextureManager) {
    this.textures = textures;
    this.ledger = new AtlasLedger(SPARE_ATLASES, (key) => {
      if (textures.exists(key)) textures.remove(key);
    });
  }

  /** The atlas for `spec`, painted now where no board is using it and it was not kept. Pair every call with release(). */
  acquire(spec: AtlasSpec): BoardAtlas {
    const sheet = sheetKey(spec);
    this.make(sheet, () => sheetFrames(spec), false);
    const rare = spec.rare;
    if (rare === null) return { sheet, rare: null };
    const key = rareKey(spec, rare);
    this.make(key, () => rareFrames(spec, rare), true);
    return { sheet, rare: key };
  }

  /** Gives an atlas back; destroy the sprites that show it first. Its textures are freed some boards later (see SPARE_ATLASES). */
  release(atlas: BoardAtlas): void {
    this.ledger.give(atlas.sheet);
    if (atlas.rare !== null) this.ledger.give(atlas.rare);
  }

  destroy(): void {
    this.ledger.clear();
  }

  /** `oneRow`: a sheet of a few frames, exactly as wide as they are side by side. */
  private make(key: string, frames: () => FramePlan[], oneRow: boolean): void {
    if (!this.ledger.take(key)) return;
    if (this.textures.exists(key)) this.textures.remove(key);
    const plan = frames();
    buildAtlas(this.textures, key, plan, oneRow ? plan.reduce((sum, frame) => sum + frame.w + PAD, PAD) : SHEET_WIDTH);
  }
}
