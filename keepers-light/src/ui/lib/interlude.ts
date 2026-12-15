/**
 * The keys while tonight's house lights on the island, before the done sheet (design H16), kept
 * apart from the DOM so they can be tested.
 *
 * `skip`: go on to the sheet now (Enter, Space, Escape: what a player presses to go on or away).
 * `stay`: Tab keeps to the layer that skips, the one thing there is to reach.
 * `swallow`: a repeat of the key that skipped, still held: it must not press the sheet's first button.
 * `pass`: none of this concerns the key.
 */
export type InterludeKey = 'skip' | 'stay' | 'swallow' | 'pass';

const SKIP_KEYS: ReadonlySet<string> = new Set(['Enter', ' ', 'Escape']);

/**
 * `held`: the key that skipped, until it is let go (null otherwise). `open`: the island is on screen
 * with no sheet over it.
 */
export function interludeKey(key: string, repeat: boolean, held: string | null, open: boolean): InterludeKey {
  if (held !== null && repeat && key === held) return 'swallow';
  if (!open) return 'pass';
  if (SKIP_KEYS.has(key)) return 'skip';
  return key === 'Tab' ? 'stay' : 'pass';
}
