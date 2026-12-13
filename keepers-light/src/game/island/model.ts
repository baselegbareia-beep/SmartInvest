import type { IslandModel } from '../contract';

/**
 * What a new model asks of the island map. The picture of the island is as large as the stage, so
 * painting it again is the most expensive thing the map does: it happens only when something that
 * is painted has changed. Pure, so it is unit-tested without a browser.
 */

/**
 * Every part of the model that the picture, its lighting animation or its moving decorations are
 * made from. `selected` is not among them: it only says which house wears the ring, and the ring is
 * a sprite that is moved.
 */
const PAINTED = ['lit', 'total', 'glass', 'justLit', 'towerLit', 'highContrast', 'reduceMotion'] as const satisfies readonly (keyof IslandModel)[];

/**
 * True when the map has to be painted again to show `next`: nothing was shown before (`shown` is
 * null), or a painted part differs. False when the two differ in `selected` only, or not at all.
 */
export function needsRepaint(shown: IslandModel | null, next: IslandModel): boolean {
  if (shown === null) return true;
  return PAINTED.some((key) => shown[key] !== next[key]);
}
