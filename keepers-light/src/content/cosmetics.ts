/**
 * The collection: lamp glass. Purely cosmetic. A glass changes the colour of the line and of lit
 * lanterns and nothing else; no rule ever depends on colour. Nothing here can be bought.
 *
 *  - 'start'      you have it from the first night.
 *  - 'rare'       found on a rare lantern in Night Watch (the one variable reward in the game).
 *  - 'milestone'  a fixed, known-in-advance reward. Milestones count nights lit in total, never
 *                 nights in a row, so they never punish a missed day.
 */

export type GlassSource =
  | { kind: 'start' }
  | { kind: 'rare' }
  | { kind: 'milestone'; pages: number };

export interface Glass {
  id: string;
  name: string;
  /** 0xRRGGBB. Every glass keeps at least 7:1 contrast against the night-sea background. */
  color: number;
  source: GlassSource;
  /** Shown under the swatch while it is still to be found. */
  hint: string;
}

export const GLASSES: Glass[] = [
  { id: 'amber', name: 'Amber', color: 0xffbf5e, source: { kind: 'start' }, hint: 'The glass the Board issues.' },
  { id: 'seaglass', name: 'Sea glass', color: 0x7ed6c4, source: { kind: 'rare' }, hint: 'Carried by a rare lantern in Night Watch.' },
  { id: 'rose', name: 'Rose', color: 0xff98a4, source: { kind: 'rare' }, hint: 'Carried by a rare lantern in Night Watch.' },
  { id: 'heather', name: 'Heather', color: 0xbaa0ff, source: { kind: 'rare' }, hint: 'Carried by a rare lantern in Night Watch.' },
  { id: 'ember', name: 'Ember', color: 0xff8a5c, source: { kind: 'rare' }, hint: 'Carried by a rare lantern in Night Watch.' },
  { id: 'moon', name: 'Moon', color: 0xeceff6, source: { kind: 'rare' }, hint: 'Carried by a rare lantern in Night Watch.' },
  { id: 'harbour', name: 'Harbour green', color: 0x96e08c, source: { kind: 'milestone', pages: 7 }, hint: 'Yours after seven nights lit.' },
  { id: 'blue', name: 'Blue glass', color: 0x7dacff, source: { kind: 'milestone', pages: 12 }, hint: 'Yours when the journal reaches page 12.' },
];

export const DEFAULT_GLASS_ID = 'amber';

export function glassById(id: string): Glass {
  return GLASSES.find((g) => g.id === id) ?? GLASSES[0]!;
}

/** Glasses a rare lantern can still carry for this player, in collection order. */
export function rareGlassesLeft(owned: readonly string[]): Glass[] {
  return GLASSES.filter((g) => g.source.kind === 'rare' && !owned.includes(g.id));
}

/** Milestone glasses newly earned at `pages` journal pages that the player does not own yet. */
export function milestoneGlassesEarned(pages: number, owned: readonly string[]): Glass[] {
  return GLASSES.filter((g) => g.source.kind === 'milestone' && g.source.pages <= pages && !owned.includes(g.id));
}
