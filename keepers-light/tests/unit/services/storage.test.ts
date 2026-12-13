import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { createClock } from '../../../src/services/clock';
import { STORED_KEYS, createMemoryStore, createStore, createStoreOver, storageWorks } from '../../../src/services/storage';
import type { StorageLike } from '../../../src/services/storage';

function fakeStorage(): StorageLike & { values: Map<string, string>; failWrites: boolean } {
  const values = new Map<string, string>();
  return {
    values,
    failWrites: false,
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      if (this.failWrites) throw new DOMException('full', 'QuotaExceededError');
      values.set(key, value);
    },
    removeItem: (key) => void values.delete(key),
  };
}

describe('createMemoryStore', () => {
  it('keeps values for the visit and reports that they are not persisted', () => {
    const store = createMemoryStore();
    expect(store.persistent).toBe(false);
    expect(store.get('a')).toBeNull();
    expect(store.set('a', '1')).toBe(false);
    expect(store.get('a')).toBe('1');
    store.remove('a');
    expect(store.get('a')).toBeNull();
  });
});

describe('createStoreOver', () => {
  it('uses working storage and reports it as persistent', () => {
    const storage = fakeStorage();
    const store = createStoreOver(() => storage);
    expect(store.persistent).toBe(true);
    expect(store.set('k', 'v')).toBe(true);
    expect(storage.values.get('k')).toBe('v');
    expect(store.get('k')).toBe('v');
    store.remove('k');
    expect(storage.values.has('k')).toBe(false);
    // The probe leaves nothing behind.
    expect(storage.values.size).toBe(0);
  });

  it('falls back to memory when reading the storage object itself throws', () => {
    const store = createStoreOver(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(store.persistent).toBe(false);
    expect(store.set('k', 'v')).toBe(false);
    expect(store.get('k')).toBe('v');
  });

  it('falls back to memory when storage is missing', () => {
    expect(createStoreOver(() => undefined).persistent).toBe(false);
    expect(createStoreOver(() => null).persistent).toBe(false);
  });

  it('falls back to memory when every write throws', () => {
    const storage = fakeStorage();
    storage.failWrites = true;
    const store = createStoreOver(() => storage);
    expect(store.persistent).toBe(false);
    expect(store.set('k', 'v')).toBe(false);
    expect(store.get('k')).toBe('v');
    store.remove('k');
    expect(store.get('k')).toBeNull();
  });

  it('falls back to memory when storage accepts writes but does not keep them', () => {
    const forgetful: StorageLike = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
    expect(storageWorks(forgetful)).toBe(false);
    expect(createStoreOver(() => forgetful).persistent).toBe(false);
  });

  it('keeps a value in memory when a later write is refused, and reports the failure', () => {
    const storage = fakeStorage();
    const store = createStoreOver(() => storage);
    expect(store.set('save', 'old')).toBe(true);
    storage.failWrites = true;
    expect(store.set('save', 'new')).toBe(false);
    expect(store.get('save')).toBe('new');
    expect(storage.values.get('save')).toBe('old');
    // Once storage accepts writes again the newest value lands on disk.
    storage.failWrites = false;
    expect(store.set('save', 'newer')).toBe(true);
    expect(storage.values.get('save')).toBe('newer');
    expect(store.get('save')).toBe('newer');
  });

  it('forgets an unsaved value on remove', () => {
    const storage = fakeStorage();
    const store = createStoreOver(() => storage);
    store.set('k', 'disk');
    storage.failWrites = true;
    store.set('k', 'memory');
    store.remove('k');
    expect(store.get('k')).toBeNull();
  });

  it('never throws when reads and removes fail after the probe', () => {
    const storage = fakeStorage();
    const store = createStoreOver(() => storage);
    storage.getItem = () => {
      throw new Error('gone');
    };
    storage.removeItem = () => {
      throw new Error('gone');
    };
    expect(store.get('k')).toBeNull();
    expect(() => store.remove('k')).not.toThrow();
  });
});

describe('a storage that can be read but not written', () => {
  const futureKey = `${GAME.storage.save}.future`;

  function readOnly(): ReturnType<typeof fakeStorage> {
    const storage = fakeStorage();
    storage.values.set(GAME.storage.save, '{"version":1,"streak":9}');
    storage.values.set(futureKey, '{"version":9}');
    storage.values.set(GAME.storage.eventLog, '[]');
    storage.values.set(GAME.storage.remoteConfig, '{"tunables":{}}');
    storage.values.set(GAME.storage.debug, '{"dayOffset":2}');
    storage.values.set('someone.elses.key', 'not ours');
    storage.failWrites = true;
    return storage;
  }

  it('knows every key the game keeps', () => {
    expect([...STORED_KEYS].sort()).toEqual([...Object.values(GAME.storage), futureKey].sort());
  });

  it('starts the visit from the real save, and says that nothing new will be kept', () => {
    const storage = readOnly();
    const store = createStoreOver(() => storage);
    expect(store.persistent).toBe(false);
    expect(store.get(GAME.storage.save)).toBe('{"version":1,"streak":9}');
    expect(store.get(futureKey)).toBe('{"version":9}');
    expect(store.get(GAME.storage.eventLog)).toBe('[]');
    expect(store.get(GAME.storage.remoteConfig)).toBe('{"tunables":{}}');
    expect(store.get(GAME.storage.debug)).toBe('{"dayOffset":2}');
    // Only the game's own keys are carried over.
    expect(store.get('someone.elses.key')).toBeNull();
  });

  it('keeps the visit\'s changes in memory and leaves what is on disk alone', () => {
    const storage = readOnly();
    const store = createStoreOver(() => storage);
    expect(store.set(GAME.storage.save, '{"version":1,"streak":10}')).toBe(false);
    expect(store.get(GAME.storage.save)).toBe('{"version":1,"streak":10}');
    store.remove(GAME.storage.eventLog);
    expect(store.get(GAME.storage.eventLog)).toBeNull();
    expect(storage.values.get(GAME.storage.save)).toBe('{"version":1,"streak":9}');
    expect(storage.values.get(GAME.storage.eventLog)).toBe('[]');
  });

  it('carries over what can be read when some keys cannot', () => {
    const storage = readOnly();
    const read = storage.getItem.bind(storage);
    storage.getItem = (key) => {
      if (key === GAME.storage.eventLog) throw new DOMException('denied', 'SecurityError');
      return read(key);
    };
    const store = createStoreOver(() => storage);
    expect(store.persistent).toBe(false);
    expect(store.get(GAME.storage.save)).toBe('{"version":1,"streak":9}');
    expect(store.get(GAME.storage.eventLog)).toBeNull();
  });

  it('starts empty when nothing can be read either', () => {
    const blocked: StorageLike = {
      getItem() {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem() {
        throw new DOMException('denied', 'SecurityError');
      },
      removeItem() {
        throw new DOMException('denied', 'SecurityError');
      },
    };
    const store = createStoreOver(() => blocked);
    expect(store.persistent).toBe(false);
    expect(store.get(GAME.storage.save)).toBeNull();
  });

  it('lets the clock continue from the stored day offset', () => {
    const store = createStoreOver(readOnly);
    expect(createClock(store).dayOffset()).toBe(2);
  });
});

describe('createStore', () => {
  it('gives a working in-memory store where there is no window', () => {
    const store = createStore();
    expect(store.persistent).toBe(false);
    store.set('k', 'v');
    expect(store.get('k')).toBe('v');
  });
});

describe('createClock', () => {
  it('reads real time when no offset is stored', () => {
    const clock = createClock(createMemoryStore(), () => 1_000);
    expect(clock.now()).toBe(1_000);
    expect(clock.dayOffset()).toBe(0);
  });

  it('shifts by whole days and survives a reload', () => {
    const store = createMemoryStore();
    const clock = createClock(store, () => 5_000);
    clock.setDayOffset(3);
    expect(clock.now()).toBe(5_000 + 3 * MS_PER_DAY);
    expect(clock.dayOffset()).toBe(3);

    const reloaded = createClock(store, () => 6_000);
    expect(reloaded.dayOffset()).toBe(3);
    expect(reloaded.now()).toBe(6_000 + 3 * MS_PER_DAY);

    reloaded.setDayOffset(-2);
    expect(createClock(store, () => 0).now()).toBe(-2 * MS_PER_DAY);
  });

  it('keeps only whole, finite days', () => {
    const clock = createClock(createMemoryStore(), () => 0);
    clock.setDayOffset(2.9);
    expect(clock.dayOffset()).toBe(2);
    clock.setDayOffset(Number.NaN);
    expect(clock.dayOffset()).toBe(0);
    clock.setDayOffset(Number.POSITIVE_INFINITY);
    expect(clock.dayOffset()).toBe(0);
  });

  it('removes the debug record when the offset returns to zero', () => {
    const store = createMemoryStore();
    const clock = createClock(store, () => 0);
    clock.setDayOffset(1);
    expect(store.get(GAME.storage.debug)).toBe('{"dayOffset":1}');
    clock.setDayOffset(0);
    expect(store.get(GAME.storage.debug)).toBeNull();
  });

  it('leaves other fields of the debug record alone', () => {
    const store = createMemoryStore();
    store.set(GAME.storage.debug, JSON.stringify({ panel: true, dayOffset: 4 }));
    const clock = createClock(store, () => 0);
    expect(clock.dayOffset()).toBe(4);
    clock.setDayOffset(0);
    expect(JSON.parse(store.get(GAME.storage.debug) ?? '')).toEqual({ panel: true });
    clock.setDayOffset(7);
    expect(JSON.parse(store.get(GAME.storage.debug) ?? '')).toEqual({ panel: true, dayOffset: 7 });
  });

  it('ignores an unreadable debug record', () => {
    for (const stored of ['not json', '[1,2]', '"text"', '{"dayOffset":"3"}', 'null']) {
      const store = createMemoryStore();
      store.set(GAME.storage.debug, stored);
      expect(createClock(store, () => 9).now()).toBe(9);
    }
  });
});
