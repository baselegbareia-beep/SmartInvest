import { describe, expect, it } from 'vitest';
import type { IslandModel } from '../../../src/game/contract';
import { needsRepaint } from '../../../src/game/island/model';

const shown: IslandModel = {
  lit: 9,
  total: 28,
  glass: 0xffbf5e,
  justLit: null,
  towerLit: false,
  selected: null,
  highContrast: false,
  reduceMotion: false,
};

describe('needsRepaint (board-4)', () => {
  it('paints the first model there is', () => {
    expect(needsRepaint(null, shown)).toBe(true);
  });

  it('paints nothing for the same model again', () => {
    expect(needsRepaint(shown, { ...shown })).toBe(false);
  });

  it('paints nothing when only the picked house differs: a tap moves the ring', () => {
    expect(needsRepaint(shown, { ...shown, selected: 4 })).toBe(false);
    expect(needsRepaint({ ...shown, selected: 4 }, { ...shown, selected: 5 })).toBe(false);
    expect(needsRepaint({ ...shown, selected: 4 }, { ...shown, selected: null })).toBe(false);
    const { selected: _left, ...keepsRing } = shown;
    expect(needsRepaint(shown, keepsRing)).toBe(false);
    expect(needsRepaint(keepsRing, { ...shown, selected: 12 })).toBe(false);
  });

  it('paints again when anything in the picture changes', () => {
    const changes: Partial<IslandModel>[] = [
      { lit: 10 },
      { total: 14 },
      { glass: 0x7ed6c4 },
      { justLit: 9 },
      { towerLit: true },
      { highContrast: true },
      { reduceMotion: true },
    ];
    for (const change of changes) {
      expect(needsRepaint(shown, { ...shown, ...change }), JSON.stringify(change)).toBe(true);
      // Also when the tap that changed it picked a house in the same breath.
      expect(needsRepaint(shown, { ...shown, ...change, selected: 3 }), JSON.stringify(change)).toBe(true);
    }
  });

  it('paints again when the lighting of a house is over and the visit is a plain one', () => {
    expect(needsRepaint({ ...shown, justLit: 9 }, { ...shown, justLit: null })).toBe(true);
    expect(needsRepaint({ ...shown, justLit: 9 }, { ...shown, justLit: 9, selected: 9 })).toBe(false);
  });

  it('covers every part of the model: a part added to the contract must be put on one side or the other', () => {
    const parts: Record<keyof IslandModel, 'painted' | 'ring'> = {
      lit: 'painted',
      total: 'painted',
      glass: 'painted',
      justLit: 'painted',
      towerLit: 'painted',
      selected: 'ring',
      highContrast: 'painted',
      reduceMotion: 'painted',
    };
    const other: IslandModel = { lit: 10, total: 14, glass: 0x7ed6c4, justLit: 10, towerLit: true, selected: 7, highContrast: true, reduceMotion: true };
    for (const key of Object.keys(parts) as (keyof IslandModel)[]) {
      expect(needsRepaint(shown, { ...shown, [key]: other[key] }), key).toBe(parts[key] === 'painted');
    }
  });
});
