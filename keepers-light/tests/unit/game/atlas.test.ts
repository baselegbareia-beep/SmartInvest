import type Phaser from 'phaser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AtlasCache, AtlasLedger, FRAME, PREVIEW_SIZE, SPARE_ATLASES, rareKey, rimWidth, sheetKey } from '../../../src/game/board/atlas';
import { metricsFor } from '../../../src/game/board/layout';
import type { AtlasSpec } from '../../../src/game/board/atlas';
import { addPaintedCanvas, repainted } from '../../../src/game/shared/texture';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Review finding quality-1 (results/review-quality.md): putting up a new board held the main
 * thread 70 to 120 ms at a quarter of the processor's speed. Three parts of that are tested here:
 * the copy of every pixel the engine made of each canvas texture, the sheet of sprites that was
 * painted again whenever a board with a rare lantern followed one without (or the other way
 * round), and the sheet thrown away the moment its last board had gone. The fourth, the painting
 * of the island itself, is in ./island.test.ts.
 */

const SPEC: AtlasSpec = { tile: 120, dpr: 2, glass: 0xffc56b, highContrast: false, rare: null };

describe('AtlasLedger: who uses an atlas, and which unused ones are kept', () => {
  function ledger(keep: number) {
    const thrown: string[] = [];
    return { thrown, book: new AtlasLedger(keep, (key) => thrown.push(key)) };
  }

  it('says "make it" once, however many boards take the same atlas', () => {
    const { book, thrown } = ledger(2);
    expect(book.take('a')).toBe(true);
    expect(book.take('a')).toBe(false);
    expect(book.take('b')).toBe(true);
    expect(book.take('a')).toBe(false);
    expect(thrown).toEqual([]);
  });

  it('keeps an atlas while any board uses it', () => {
    const { book, thrown } = ledger(0);
    book.take('a');
    book.take('a');
    book.give('a');
    expect(thrown).toEqual([]);
    expect(book.take('a')).toBe(false);
    book.give('a');
    book.give('a');
    // Nothing is kept with room for none: the last user gone, the atlas goes.
    expect(thrown).toEqual(['a']);
    expect(book.take('a')).toBe(true);
  });

  it('keeps the atlas of the last board that used it, so the way back costs nothing', () => {
    const { book, thrown } = ledger(2);
    book.take('six');
    book.give('six');
    expect(thrown).toEqual([]);
    expect(book.take('six')).toBe(false);
    book.give('six');
    expect(thrown).toEqual([]);
  });

  it('throws away the one given back longest ago when more are kept than there is room for', () => {
    const { book, thrown } = ledger(2);
    for (const key of ['a', 'b', 'c']) book.take(key);
    book.give('a');
    book.give('b');
    expect(thrown).toEqual([]);
    book.give('c');
    expect(thrown).toEqual(['a']);
    // Taking one out of keeping makes room again, and giving it back makes it the newest.
    expect(book.take('b')).toBe(false);
    book.give('b');
    expect(thrown).toEqual(['a']);
    book.take('d');
    book.give('d');
    expect(thrown).toEqual(['a', 'c']);
  });

  it('ignores a give for an atlas nobody took', () => {
    const { book, thrown } = ledger(1);
    book.give('ghost');
    book.take('a');
    book.give('a');
    book.give('a');
    expect(thrown).toEqual([]);
    expect(book.take('a')).toBe(false);
  });

  it('throws everything away when cleared, used or kept, and starts again', () => {
    const { book, thrown } = ledger(3);
    book.take('used');
    book.take('kept');
    book.give('kept');
    book.clear();
    expect(thrown.sort()).toEqual(['kept', 'used']);
    expect(book.take('used')).toBe(true);
    expect(book.take('kept')).toBe(true);
  });

  it('keeps a few megabytes at most', () => {
    expect(SPARE_ATLASES).toBeGreaterThanOrEqual(2);
    expect(SPARE_ATLASES).toBeLessThanOrEqual(6);
  });
});

describe('the keys of the two textures a board draws from', () => {
  it('the sheet is the same for a board with a rare lantern and for one without', () => {
    expect(sheetKey({ ...SPEC, rare: 0x7fe0d0 })).toBe(sheetKey(SPEC));
    expect(sheetKey({ ...SPEC, rare: 0xff0000 })).toBe(sheetKey(SPEC));
  });

  it('the sheet differs with everything it is painted from', () => {
    const keys = [SPEC, { ...SPEC, tile: 136 }, { ...SPEC, dpr: 1 }, { ...SPEC, glass: 0x7fe0d0 }, { ...SPEC, highContrast: true }].map(sheetKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('the rare frames have a key of their own for every colour and every sheet', () => {
    const keys = [rareKey(SPEC, 0x7fe0d0), rareKey(SPEC, 0xff0000), rareKey({ ...SPEC, tile: 136 }, 0x7fe0d0), sheetKey(SPEC)];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

/** A texture manager that writes down what it is asked, and a document whose canvases draw nothing. */
function stage() {
  const made: { key: string; width: number; height: number; frames: string[]; sizes: Map<string, [number, number]> }[] = [];
  const live = new Map<string, { frames: string[] }>();
  const removed: string[] = [];
  const textures = {
    exists: (key: string) => live.has(key),
    remove: (key: string) => {
      live.delete(key);
      removed.push(key);
    },
    create: (key: string, canvas: { width: number; height: number }, width: number, height: number) => {
      if (live.has(key)) return null;
      const frames: string[] = [];
      const sizes = new Map<string, [number, number]>();
      made.push({ key, width, height, frames, sizes });
      live.set(key, { frames });
      expect([canvas.width, canvas.height]).toEqual([width, height]);
      return {
        add: (name: string, _source: number, _x: number, _y: number, w: number, h: number) => {
          frames.push(name);
          sizes.set(name, [w, h]);
        },
      };
    },
    addCanvas: () => {
      throw new Error('addCanvas copies every pixel of the canvas out again');
    },
  };
  // Anything asked of a canvas context answers with the same stand-in: painters only draw.
  const anything: unknown = new Proxy(function () {}, { get: () => anything, apply: () => anything, set: () => true });
  const canvases: { width: number; height: number }[] = [];
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => anything };
      canvases.push(canvas);
      return canvas;
    },
  });
  return { made, live, removed, canvases, cache: new AtlasCache(textures as unknown as Phaser.Textures.TextureManager) };
}

describe('AtlasCache: what a board change paints', () => {
  afterEach(() => vi.unstubAllGlobals());

  const RARE = [FRAME.rare, FRAME.glint, FRAME.fogRare];

  it('paints one sheet for a board without a rare lantern, with every common frame and none of the rare ones', () => {
    const { cache, made } = stage();
    const atlas = cache.acquire(SPEC);
    expect(atlas).toEqual({ sheet: sheetKey(SPEC), rare: null });
    expect(made.map((texture) => texture.key)).toEqual([sheetKey(SPEC)]);
    const frames = made[0]?.frames ?? [];
    expect(frames[0]).toBe('__BASE');
    for (const name of [FRAME.warm, FRAME.seg, FRAME.keeper, FRAME.lantern, FRAME.mirror, FRAME.head, FRAME.fog, FRAME.spark, FRAME.ghost, FRAME.backRing]) expect(frames, name).toContain(name);
    for (const name of RARE) expect(frames, name).not.toContain(name);
    expect(frames).not.toContain(FRAME.segEdge);
  });

  it('a board with a rare lantern after one without paints three frames, not the sheet again', () => {
    const { cache, made } = stage();
    const plain = cache.acquire(SPEC);
    const withRare = cache.acquire({ ...SPEC, rare: 0x7fe0d0 });
    expect(withRare.sheet).toBe(plain.sheet);
    expect(withRare.rare).toBe(rareKey(SPEC, 0x7fe0d0));
    expect(made.map((texture) => texture.key)).toEqual([sheetKey(SPEC), rareKey(SPEC, 0x7fe0d0)]);
    expect((made[1]?.frames ?? []).slice().sort()).toEqual(['__BASE', ...RARE].sort());
    // And the board without one that follows paints nothing at all, while the old one is still gliding out.
    cache.acquire(SPEC);
    expect(made).toHaveLength(2);
  });

  it('the rare frames are a small picture: one row, as wide as the three of them', () => {
    const { cache, made } = stage();
    cache.acquire({ ...SPEC, rare: 0x7fe0d0 });
    const [sheet, rare] = made;
    expect(sheet?.width).toBe(1024);
    expect(rare?.width).toBeLessThan(3 * SPEC.tile);
    expect(rare?.height).toBeLessThan(SPEC.tile + 8);
    expect((rare?.width ?? 0) * (rare?.height ?? 0)).toBeLessThan(((sheet?.width ?? 0) * (sheet?.height ?? 0)) / 4);
  });

  it('high contrast has its two rim frames on the sheet, and no dark rim: its black edge is the stronger one', () => {
    const { cache, made } = stage();
    cache.acquire({ ...SPEC, highContrast: true });
    expect(made[0]?.frames).toContain(FRAME.segEdge);
    expect(made[0]?.frames).toContain(FRAME.jointEdge);
    expect(made[0]?.frames).not.toContain(FRAME.segRim);
    expect(made[0]?.frames).not.toContain(FRAME.jointRim);
  });

  it('the line has a dark rim 4 CSS px wider than itself, 2 on each side (H3)', () => {
    const { cache, made } = stage();
    cache.acquire(SPEC);
    const sizes = made[0]!.sizes;
    const m = metricsFor(SPEC.tile, SPEC.dpr, false);
    expect(rimWidth(m)).toBe(m.line + 4 * SPEC.dpr);
    expect(sizes.get(FRAME.segRim)).toEqual([16, m.line + 8]);
    expect(sizes.get(FRAME.jointRim)).toEqual([m.line + 8, m.line + 8]);
    expect(sizes.get(FRAME.seg)).toEqual([16, m.line]);
  });

  it('the standing marks and the frames of the ghost have the sizes they are painted for (H3, H5)', () => {
    const { cache, made } = stage();
    cache.acquire(SPEC);
    const sizes = made[0]!.sizes;
    const t = SPEC.tile;
    // The cottage, the lantern (standing 0.68 of a tile tall inside its tile) and both mirrors fill a tile each.
    for (const name of [FRAME.keeper, FRAME.lantern, FRAME.mirror, FRAME.mirrorBack]) expect(sizes.get(name), name).toEqual([t, t]);
    // The lamp orb 0.26 of a tile round with room for its glow, the warm trail, and the preview glow 0.55 of a tile.
    expect(sizes.get(FRAME.ghost)).toEqual([68, 68]);
    expect(sizes.get(FRAME.trail)).toEqual([36, 36]);
    expect(PREVIEW_SIZE).toBe(0.55);
    expect(sizes.get(FRAME.preview)).toEqual([66, 66]);
  });

  it('a sheet whose last board has gone is kept: coming back to that board size paints nothing', () => {
    const { cache, made, removed } = stage();
    const six = cache.acquire(SPEC);
    const five = cache.acquire({ ...SPEC, tile: 136 });
    cache.release(six);
    expect(removed).toEqual([]);
    const again = cache.acquire(SPEC);
    cache.release(five);
    expect(again).toEqual(six);
    expect(made.map((texture) => texture.key)).toEqual([sheetKey(SPEC), sheetKey({ ...SPEC, tile: 136 })]);
    expect(removed).toEqual([]);
  });

  it('no more unused textures are kept than SPARE_ATLASES; the oldest go first', () => {
    const { cache, removed, live } = stage();
    const tiles = Array.from({ length: SPARE_ATLASES + 2 }, (_, i) => 100 + 2 * i);
    const atlases = tiles.map((tile) => cache.acquire({ ...SPEC, tile }));
    for (const atlas of atlases) cache.release(atlas);
    expect(removed).toEqual(tiles.slice(0, 2).map((tile) => sheetKey({ ...SPEC, tile })));
    expect(live.size).toBe(SPARE_ATLASES);
  });

  it('releasing a board with a rare lantern gives both textures back', () => {
    const { cache, made } = stage();
    const atlas = cache.acquire({ ...SPEC, rare: 0x7fe0d0 });
    cache.release(atlas);
    cache.acquire({ ...SPEC, rare: 0x7fe0d0 });
    expect(made).toHaveLength(2);
  });

  it('destroy frees everything, used and kept', () => {
    const { cache, live } = stage();
    cache.release(cache.acquire({ ...SPEC, tile: 136 }));
    cache.acquire({ ...SPEC, rare: 0x7fe0d0 });
    expect(live.size).toBe(3);
    cache.destroy();
    expect(live.size).toBe(0);
  });

  it('a texture left under the key by somebody else is replaced, not drawn from', () => {
    const { cache, live, made, removed } = stage();
    live.set(sheetKey(SPEC), { frames: [] });
    cache.acquire(SPEC);
    expect(removed).toEqual([sheetKey(SPEC)]);
    expect(made).toHaveLength(1);
  });
});

describe('addPaintedCanvas: a canvas as a texture, without the copy of its pixels', () => {
  function manager(taken: string[] = []) {
    const calls: unknown[][] = [];
    const frames: unknown[][] = [];
    const texture = { add: (...args: unknown[]) => frames.push(args) };
    const textures = {
      create: (...args: unknown[]) => {
        calls.push(args);
        return taken.includes(String(args[0])) ? null : texture;
      },
      addCanvas: () => {
        throw new Error('addCanvas copies every pixel of the canvas out again');
      },
    };
    return { calls, frames, texture, textures: textures as unknown as Phaser.Textures.TextureManager };
  }
  /** A canvas that fails the test if anybody asks for its drawing context: reading pixels starts there. */
  const canvas = (width: number, height: number): HTMLCanvasElement =>
    ({
      width,
      height,
      getContext: () => {
        throw new Error('the canvas must not be read');
      },
    }) as unknown as HTMLCanvasElement;

  it('makes a plain texture over the canvas, with the one frame every texture has, at the size of the canvas', () => {
    const { textures, calls, frames, texture } = manager();
    const source = canvas(792, 808);
    expect(addPaintedCanvas(textures, 'board:island:7', source)).toBe(texture);
    expect(calls).toEqual([['board:island:7', source, 792, 808]]);
    expect(frames).toEqual([['__BASE', 0, 0, 0, 792, 808]]);
  });

  it('answers null for a key that is taken, and adds no frame', () => {
    const { textures, frames } = manager(['board:island:7']);
    expect(addPaintedCanvas(textures, 'board:island:7', canvas(10, 10))).toBeNull();
    expect(frames).toEqual([]);
  });

  it('repainted sends the canvas to the renderer again, once', () => {
    let updates = 0;
    repainted({ source: [{ update: () => updates++ }] } as unknown as Phaser.Textures.Texture);
    expect(updates).toBe(1);
    expect(() => repainted({ source: [] } as unknown as Phaser.Textures.Texture)).not.toThrow();
  });
});

/**
 * The scene and the layer cannot run without the engine, so the statements that make them use
 * the pieces above are read as text (see ./source.ts).
 */
describe('where the cheaper board build is wired in (quality-1)', () => {
  const layer = sourceOf('src/game/board/BoardLayer.ts');
  const layerCode = codeOf(layer);
  const atlasCode = codeOf(sourceOf('src/game/board/atlas.ts'));

  it('no texture of a board is made the way that copies its pixels out again', () => {
    expect(layerCode).not.toMatch(/\.addCanvas\(|createCanvas\(|CanvasTexture/);
    expect(atlasCode).not.toMatch(/\.addCanvas\(|createCanvas\(|CanvasTexture/);
    expect(countOf(layerCode, /addPaintedCanvas\(scene\.textures, this\.(baseKey|lightKey|glowKey), /g)).toBe(3);
    expect(countOf(atlasCode, /addPaintedCanvas\(textures, key, canvas\)/g)).toBe(1);
  });

  it('a canvas that is painted on again is sent again: the line glow on every change, the lantern glows when the board moves', () => {
    expect(layerCode).not.toMatch(/\.refresh\(\)/);
    const drawGlow = codeOf(bodyOf(layer, /\n  private drawGlow\(\): void \{/));
    expect(drawGlow).toMatch(/paintLineGlow\([\s\S]*\);\s*repainted\(this\.glowTexture\);\s*$/);
    const paintLights = codeOf(bodyOf(layer, /\n  private paintLights\(\): void \{/));
    expect(paintLights).toMatch(/this\.drawLights\(\);\s*repainted\(this\.lightTexture\);/);
    const shift = codeOf(bodyOf(layer, /\n  shift\(layout: BoardLayout, stage: StageArea\): void \{/));
    expect(shift).toMatch(/this\.paintLights\(\);/);
  });

  it('the lantern glows are painted before their canvas becomes a texture: one upload, not two', () => {
    const build = codeOf(bodyOf(layer, /\n  constructor\(scene: Phaser\.Scene, atlases: AtlasCache, config: LayerConfig\) \{/));
    const drawn = build.indexOf('this.drawLights();');
    expect(drawn).toBeGreaterThan(-1);
    expect(drawn).toBeLessThan(build.indexOf('addPaintedCanvas(scene.textures, this.lightKey, this.lightCanvas)'));
    expect(build).not.toMatch(/this\.paintLights\(\);/);
  });

  it('sprites in the colour of the rare lantern come from the rare texture, everything else from the sheet', () => {
    expect(countOf(layerCode, /this\.rareSprite\([a-z.]+, FRAME\.(rare|fogRare)\)/g)).toBe(2);
    expect(layerCode).not.toMatch(/this\.sprite\([^)]*FRAME\.(rare|fogRare|glint)/);
    expect(layerCode).toMatch(/new Phaser\.GameObjects\.Particles\.ParticleEmitter\(this\.scene, 0, 0, rare \? this\.rareSheet\(\) : this\.atlas\.sheet, \{\s*frame: rare \? FRAME\.glint : FRAME\.spark,/);
    const sprite = codeOf(bodyOf(layer, /\n  private sprite\(parent: Container, frame: string\): Image \{/));
    expect(sprite).toMatch(/new Phaser\.GameObjects\.Image\(this\.scene, 0, 0, this\.atlas\.sheet, frame\)/);
    const rareSprite = codeOf(bodyOf(layer, /\n  private rareSprite\(parent: Container, frame: string\): Image \{/));
    expect(rareSprite).toMatch(/new Phaser\.GameObjects\.Image\(this\.scene, 0, 0, this\.rareSheet\(\), frame\)/);
  });

  it('the layer asks for the rare texture exactly when it draws a rare lantern, and gives back what it took', () => {
    const build = codeOf(bodyOf(layer, /\n  constructor\(scene: Phaser\.Scene, atlases: AtlasCache, config: LayerConfig\) \{/));
    expect(build).toMatch(/this\.atlas = atlases\.acquire\(\{[\s\S]*?rare: this\.rare \? this\.rare\.color & 0xffffff : null,\s*\}\);/);
    const isRare = codeOf(bodyOf(layer, /\n  private isRare\(cell: number\): boolean \{/));
    expect(isRare).toMatch(/return this\.rare !== null && this\.rare\.cell === cell;/);
    const destroy = codeOf(bodyOf(layer, /\n  destroy\(\): void \{/));
    expect(destroy).toMatch(/this\.atlases\.release\(this\.atlas\);/);
  });
});
