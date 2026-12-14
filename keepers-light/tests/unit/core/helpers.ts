import { unpackLevel } from '../../../src/core/codec';
import type { Level } from '../../../src/core/types';

/**
 * A level drawn as text, for tests: one string per row with the tiles of the packed format
 * ('~' sea, '.' land, 'K' keeper, 'o' lantern, '/' and '\\' mirrors, '=' and '|' bridges).
 * `sol` is optional; without it the level's solution is just the keeper's tile.
 */
export function drawn(rows: string[], options: { fog?: number[]; sol?: string; seed?: number; id?: string } = {}): Level {
  return unpackLevel({
    id: options.id ?? 'test',
    w: rows[0]!.length,
    h: rows.length,
    rows,
    ...(options.fog ? { fog: options.fog } : {}),
    sol: options.sol ?? '',
    seed: options.seed ?? 1,
    grade: [0, 0, 0, 0, 0, 0, 0, 0, 0],
  });
}

/** Cell index of column x, row y. */
export function at(level: Level, x: number, y: number): number {
  return y * level.w + x;
}

/** FNV-1a over a string: a short fingerprint for pinning generated boards. */
export function fingerprint(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
