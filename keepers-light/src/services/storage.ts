import { GAME } from '../config/game';
import type { KeyValueStore } from '../contracts/services';

/**
 * Progress lives on this device only. `localStorage` is used when the browser really accepts a
 * write; sandboxed frames, private modes and full disks get an in-memory store instead, and the
 * game says so in More ("Progress lasts for this visit only"). Where such a browser still lets
 * the game read (a full disk, storage made read-only), the memory store starts from what an
 * earlier visit saved, so the visit continues from the real save. Nothing here ever throws.
 */

const PROBE_KEY = '__kl_probe__';

/** Every key the game keeps: what a memory store is started from when storage can only be read. */
export const STORED_KEYS: readonly string[] = [...Object.values(GAME.storage), `${GAME.storage.save}.future`];

/** The slice of the Web Storage API the store needs, so tests can pass a fake. */
export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createMemoryStore(initial?: Iterable<readonly [string, string]>): KeyValueStore {
  const values = new Map<string, string>(initial);
  return {
    persistent: false,
    get: (key) => values.get(key) ?? null,
    set(key, value): boolean {
      values.set(key, value);
      return false;
    },
    remove(key): void {
      values.delete(key);
    },
  };
}

/** True only when a value can be written, read back and removed. */
export function storageWorks(storage: StorageLike | null | undefined): storage is StorageLike {
  if (!storage) return false;
  try {
    storage.setItem(PROBE_KEY, '1');
    const readBack = storage.getItem(PROBE_KEY);
    storage.removeItem(PROBE_KEY);
    return readBack === '1';
  } catch {
    return false;
  }
}

/** What can still be read of the game's own keys from a storage that refuses writes. */
function readable(storage: StorageLike): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  for (const key of STORED_KEYS) {
    try {
      const value = storage.getItem(key);
      if (typeof value === 'string') found.push([key, value]);
    } catch {
      /* this key cannot be read: the visit starts without it */
    }
  }
  return found;
}

/**
 * A store over a Web Storage object, or over memory when `open` throws, returns nothing or fails
 * the write probe. `open` is a function because merely reading `window.localStorage` throws a
 * SecurityError in sandboxed frames. A storage that exists but refuses the write is still read
 * once, so the memory store begins with the saved values (and `persistent` stays false).
 */
export function createStoreOver(open: () => StorageLike | null | undefined): KeyValueStore {
  let storage: StorageLike | null | undefined;
  try {
    storage = open();
  } catch {
    storage = null;
  }
  if (!storageWorks(storage)) return createMemoryStore(storage ? readable(storage) : undefined);
  const backing = storage;

  // Values whose last write was refused (quota, storage revoked mid-visit). They win over what is
  // on disk, so the game keeps working with the newest value until the visit ends.
  const unsaved = new Map<string, string>();

  return {
    persistent: true,
    get(key): string | null {
      const pending = unsaved.get(key);
      if (pending !== undefined) return pending;
      try {
        return backing.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value): boolean {
      try {
        backing.setItem(key, value);
        unsaved.delete(key);
        return true;
      } catch {
        unsaved.set(key, value);
        return false;
      }
    },
    remove(key): void {
      unsaved.delete(key);
      try {
        backing.removeItem(key);
      } catch {
        /* nothing on disk to remove, or storage is gone: either way the key is unset */
      }
    },
  };
}

export function createStore(): KeyValueStore {
  return createStoreOver(() => (typeof window === 'undefined' ? null : window.localStorage));
}
