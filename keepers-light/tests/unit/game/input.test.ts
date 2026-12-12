import { describe, expect, it } from 'vitest';
import { packFrames } from '../../../src/game/board/atlas';
import { keyDir } from '../../../src/game/board/input';
import { mix, rgba } from '../../../src/game/shared/color';

describe('keyDir', () => {
  it('maps the arrow keys: 0 north, 1 east, 2 south, 3 west', () => {
    expect(keyDir('ArrowUp')).toBe(0);
    expect(keyDir('ArrowRight')).toBe(1);
    expect(keyDir('ArrowDown')).toBe(2);
    expect(keyDir('ArrowLeft')).toBe(3);
  });

  it('maps W, A, S, D in either case', () => {
    expect(keyDir('w')).toBe(0);
    expect(keyDir('D')).toBe(1);
    expect(keyDir('s')).toBe(2);
    expect(keyDir('A')).toBe(3);
  });

  it('leaves every other key alone, the app shortcuts included', () => {
    for (const key of ['z', 'Z', 'r', 'h', 'Backspace', 'Enter', ' ', 'Tab', 'Escape', 'arrowup', 'W ', 'constructor', 'toString']) {
      expect(keyDir(key)).toBeNull();
    }
  });
});

describe('packFrames', () => {
  const frames = [
    { name: 'a', w: 100, h: 40 },
    { name: 'b', w: 60, h: 90 },
    { name: 'c', w: 200, h: 10 },
    { name: 'd', w: 30, h: 30 },
    { name: 'e', w: 120, h: 64 },
  ];

  it('places every frame inside the sheet with the padding kept clear around it', () => {
    const pad = 3;
    const { placed, width, height } = packFrames(frames, 256, pad);
    expect(placed).toHaveLength(frames.length);
    for (const frame of placed) {
      expect(frame.x).toBeGreaterThanOrEqual(pad);
      expect(frame.y).toBeGreaterThanOrEqual(pad);
      expect(frame.x + frame.w + pad).toBeLessThanOrEqual(width);
      expect(frame.y + frame.h + pad).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const apart = a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it('keeps each frame with its own data', () => {
    const { placed } = packFrames(frames, 256, 2);
    expect(placed.map((f) => f.name).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(placed.find((f) => f.name === 'b')?.h).toBe(90);
  });

  it('widens the sheet for a frame that is wider than it', () => {
    const { placed, width } = packFrames([{ w: 500, h: 10 }], 256, 3);
    expect(width).toBe(506);
    expect(placed[0].x).toBe(3);
  });
});

describe('colour helpers', () => {
  it('mixes two colours channel by channel', () => {
    expect(mix(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mix(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mix(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
  });

  it('clamps the blend factor', () => {
    expect(mix(0x102030, 0xa0b0c0, -1)).toBe(0x102030);
    expect(mix(0x102030, 0xa0b0c0, 2)).toBe(0xa0b0c0);
  });

  it('writes a colour for Canvas 2D', () => {
    expect(rgba(0xffbf5e)).toBe('rgba(255, 191, 94, 1)');
    expect(rgba(0x0b1420, 0.5)).toBe('rgba(11, 20, 32, 0.5)');
    expect(rgba(0x000000, 3)).toBe('rgba(0, 0, 0, 1)');
  });
});
