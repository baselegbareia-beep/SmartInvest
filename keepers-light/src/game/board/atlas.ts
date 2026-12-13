import type Phaser from 'phaser';
import { paletteFor } from '../palette';
import { mix } from '../shared/color';
import { addPaintedCanvas } from '../shared/texture';
import type { Metrics } from './layout';
import { metricsFor } from './layout';
import type { PaintLook, Painter } from './paint';
import {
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
  mirrorPainter,
  puffPainter,
  rarePainter,
  ringPainter,
  sparkPainter,
  stripPainter,
  warmPainter,
} from './paint';

/**
 * The sprite atlas of the board: every small shape the scene moves around, painted into ONE
 * canvas texture so that a whole board is drawn in a handful of draw calls.
 *
 * An atlas is painted for one tile size and one look, at exactly the size it is shown, so nothing
 * is resampled and edges stay crisp on any screen. It is rebuilt only when the tile size, the
 * device pixel ratio or the look changes, and shared by every board that needs the same one.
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
  /** High contrast only: a dark rim under the line. */
  segEdge: 'segEdge',
  jointEdge: 'jointEdge',
  keeper: 'keeper',
  lantern: 'lantern',
  mirror: 'mirror',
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

export interface AtlasSpec {
  tile: number;
  dpr: number;
  glass: number;
  highContrast: boolean;
  /** Colour of the rare lantern on this board, or null when there is none. */
  rare: number | null;
}

export function atlasKey(spec: AtlasSpec): string {
  return `board:atlas:${spec.tile}:${spec.dpr}:${spec.glass.toString(16)}:${spec.highContrast ? 'hc' : 'n'}:${spec.rare === null ? '-' : spec.rare.toString(16)}`;
}

/** Width of the dark rim drawn around the line in high contrast. */
export function edgeWidth(m: Metrics): number {
  return Math.max(2, Math.round(m.tile * 0.035));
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

function plan(spec: AtlasSpec): FramePlan[] {
  const m = metricsFor(spec.tile, spec.dpr, spec.highContrast);
  const palette = paletteFor(spec.highContrast);
  const look: PaintLook = { palette, glass: spec.glass, highContrast: spec.highContrast, m };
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
    { name: FRAME.keeper, w: even(t * 0.53 + 2 * spec.dpr + 4), h: even(t * 0.53 + 2 * spec.dpr + 4), paint: keeperPainter(look) },
    { name: FRAME.lantern, w: t, h: t, paint: lanternPainter(look) },
    { name: FRAME.mirror, w: t, h: t, paint: mirrorPainter(look) },
    { name: FRAME.head, w: headSize(m), h: headSize(m), paint: headPainter(look) },
    { name: FRAME.chevron, w: even(t * 0.4), h: even(t * 0.4), paint: chevronPainter(look) },
    { name: FRAME.bed, w: t, h: t, paint: bedPainter(look) },
    { name: FRAME.cutOff, w: t, h: t, paint: cutOffPainter(look) },
    { name: FRAME.fog, w: t, h: t, paint: fogPainter(look) },
    { name: FRAME.puff, w: PUFF_PX, h: PUFF_PX, paint: puffPainter(palette.fog, spec.highContrast ? 0.3 : 0.55) },
    { name: FRAME.fogLantern, w: t, h: t, paint: fogLanternPainter(look, null) },
    { name: FRAME.spark, w: even(Math.max(8, t * 0.2)), h: even(Math.max(8, t * 0.2)), paint: sparkPainter(spec.glass) },
    { name: FRAME.ghost, w: even(t * 0.66 + 6), h: even(t * 0.66 + 6), paint: ghostPainter(look) },
    { name: FRAME.trail, w: 32, h: 32, paint: puffPainter(palette.fog, 0.9) },
    { name: FRAME.backRing, w: t, h: t, paint: circlePainter(look, palette.fog, 0.4, true) },
    { name: FRAME.ripple, w: t, h: t, paint: circlePainter(look, spec.glass, RIPPLE_RADIUS, false) },
  ];
  if (spec.highContrast) {
    const rim = m.line + 2 * edgeWidth(m);
    frames.push(
      { name: FRAME.segEdge, w: STRIP_LENGTH, h: rim, paint: stripPainter(0x000000) },
      { name: FRAME.jointEdge, w: rim, h: rim, paint: discPainter(0x000000) },
    );
  }
  if (spec.rare !== null) {
    frames.push(
      { name: FRAME.rare, w: t, h: t, paint: rarePainter(look, spec.rare) },
      { name: FRAME.glint, w: even(Math.max(10, t * 0.26)), h: even(Math.max(10, t * 0.26)), paint: glintPainter(spec.rare) },
      { name: FRAME.fogRare, w: t, h: t, paint: fogLanternPainter(look, spec.rare) },
    );
  }
  return frames;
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

function buildAtlas(textures: Phaser.Textures.TextureManager, key: string, spec: AtlasSpec): void {
  const { placed, width, height } = packFrames(plan(spec), SHEET_WIDTH, PAD);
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

/** Atlases in use, counted, so that two boards of the same size and look share one texture. */
export class AtlasCache {
  private readonly textures: Phaser.Textures.TextureManager;
  private readonly users = new Map<string, number>();

  constructor(textures: Phaser.Textures.TextureManager) {
    this.textures = textures;
  }

  /** The key of an atlas for `spec`, painted now if no board is using one. Pair every call with release(). */
  acquire(spec: AtlasSpec): string {
    const key = atlasKey(spec);
    const users = this.users.get(key) ?? 0;
    if (users === 0) {
      if (this.textures.exists(key)) this.textures.remove(key);
      buildAtlas(this.textures, key, spec);
    }
    this.users.set(key, users + 1);
    return key;
  }

  /** Gives an atlas back. Its texture is freed when the last user has gone; destroy the sprites that show it first. */
  release(key: string): void {
    const users = this.users.get(key);
    if (users === undefined) return;
    if (users > 1) {
      this.users.set(key, users - 1);
      return;
    }
    this.users.delete(key);
    if (this.textures.exists(key)) this.textures.remove(key);
  }

  destroy(): void {
    for (const key of Array.from(this.users.keys())) {
      if (this.textures.exists(key)) this.textures.remove(key);
    }
    this.users.clear();
  }
}
