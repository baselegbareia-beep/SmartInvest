import type { KeyValueStore } from '../../contracts/services';

/**
 * What "Erase progress" owes the next page load.
 *
 * A statistics SDK may keep entries of its own in the browser's storage, under its own names:
 * GameAnalytics does (`GA::<game key>::...`: its session count, the events it has not sent yet).
 * They belong to the erased player. Removing them at the moment of the erase is not enough: the
 * SDK of the page that erased is still running (forget() switches it off, but its file may still
 * write its store while that page closes). So the erase leaves a mark in the game's own storage,
 * and the page load that follows removes the entries before it can start any SDK, then takes the
 * mark away. The same mark tells that page load that it is the one after an erase, which is how
 * the game can still say so.
 *
 * PostHog keeps nothing in the browser: it is configured with `persistence: 'memory'` (see
 * ./posthog), which keeps its properties in a plain object and makes its session-id manager
 * leave sessionStorage alone, and its own opt-out marker is never used. Should that change, its
 * prefix belongs in sdkKeyPrefixes.
 */

/** A key of the game's own, beside the ones in GAME.storage. Its value says nothing; being there is the mark. */
export const ERASED_MARK_KEY = 'kl.erased.v1';

/**
 * How the names this build's statistics SDK stores under begin. GameAnalytics names its entries
 * `GA::<game key>::<name>` (its GAStore.KeyFormat), so only this build's game key is named: on a
 * host that serves several games from one origin (itch.io does), another game's entries stay.
 * A build without a game key has no GameAnalytics and nothing of the kind to remove. The game's
 * own keys (`kl.`) never match.
 */
export function sdkKeyPrefixes(gaGameKey: string | undefined): string[] {
  return gaGameKey ? [`GA::${gaGameKey}::`] : [];
}

/** The slice of the Web Storage API needed to find and remove entries, so tests can pass a fake. */
export type SdkStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>;

/**
 * Remove every entry whose name begins with one of `prefixes` (sdkKeyPrefixes), and nothing else.
 * `open` is a function because merely reading `window.localStorage` throws in a sandboxed frame.
 * Where storage is missing or refuses, nothing is removed and nothing is thrown: an SDK could not
 * have kept anything there.
 */
export function removeSdkEntries(open: (() => SdkStorage | null | undefined) | undefined, prefixes: readonly string[]): void {
  if (prefixes.length === 0) return;
  try {
    const storage = open?.();
    if (!storage) return;
    // Collected first: removing an entry moves the ones after it up.
    const doomed: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key !== null && prefixes.some((prefix) => key.startsWith(prefix))) doomed.push(key);
    }
    for (const key of doomed) storage.removeItem(key);
  } catch {
    /* storage went away under the loop: what could not be reached cannot be read by an SDK either */
  }
}

/** Progress was erased just now: the next page load has the SDK entries to remove. */
export function markErased(store: KeyValueStore): void {
  store.set(ERASED_MARK_KEY, '1');
}

/**
 * Is this the page load that follows "Erase progress"? True from the erase until the statistics
 * are created (createAnalyticsCore settles the mark), so it is asked before they are.
 */
export function erasedMarkSet(store: KeyValueStore): boolean {
  return store.get(ERASED_MARK_KEY) !== null;
}

/**
 * Finish an erase: if the mark is there, remove the SDK entries and take the mark away. Called
 * when the statistics are created, which is before any SDK can be started.
 */
export function settleErase(store: KeyValueStore, open: (() => SdkStorage | null | undefined) | undefined, prefixes: readonly string[]): void {
  if (!erasedMarkSet(store)) return;
  removeSdkEntries(open, prefixes);
  store.remove(ERASED_MARK_KEY);
}
