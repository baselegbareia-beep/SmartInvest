import { describe, expect, it } from 'vitest';
import { mix, rgba } from '../../../src/game/island/color';

describe('island colours', () => {
  it('mixes two colours channel by channel', () => {
    expect(mix(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mix(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mix(0x102030, 0x304050, 0.5)).toBe(0x203040);
    expect(mix(0xff0000, 0x0000ff, 0.25)).toBe(0xbf0040);
  });

  it('clamps the blend', () => {
    expect(mix(0x123456, 0xabcdef, -1)).toBe(0x123456);
    expect(mix(0x123456, 0xabcdef, 2)).toBe(0xabcdef);
  });

  it('writes a canvas colour', () => {
    expect(rgba(0xffbf5e, 1)).toBe('rgba(255,191,94,1)');
    expect(rgba(0x0b1420, 0.5)).toBe('rgba(11,20,32,0.5)');
    expect(rgba(0x000000, 0.12345)).toBe('rgba(0,0,0,0.123)');
    expect(rgba(0xffffff, 7)).toBe('rgba(255,255,255,1)');
    expect(rgba(0xffffff, -1)).toBe('rgba(255,255,255,0)');
  });
});
