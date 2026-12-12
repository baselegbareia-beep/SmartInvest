import { GAME, MS_PER_DAY } from '../config/game';
import type { Clock, KeyValueStore } from '../contracts/services';

/**
 * The game's clock: real time plus a whole-day offset that the debug panel and the tests move.
 * The offset is one field of a small JSON object under GAME.storage.debug; other fields in that
 * object (anything else the debug panel keeps there) are left alone.
 */

type DebugRecord = Record<string, unknown>;

function readDebug(store: KeyValueStore): DebugRecord {
  try {
    const parsed: unknown = JSON.parse(store.get(GAME.storage.debug) ?? 'null');
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as DebugRecord) : {};
  } catch {
    return {};
  }
}

function wholeDays(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0;
}

export function createClock(store: KeyValueStore, realNow: () => number = Date.now): Clock {
  let offsetDays = wholeDays(readDebug(store).dayOffset);

  return {
    now: () => realNow() + offsetDays * MS_PER_DAY,
    setDayOffset(days): void {
      offsetDays = wholeDays(days);
      const record = readDebug(store);
      if (offsetDays === 0) delete record.dayOffset;
      else record.dayOffset = offsetDays;
      if (Object.keys(record).length === 0) store.remove(GAME.storage.debug);
      else store.set(GAME.storage.debug, JSON.stringify(record));
    },
    dayOffset: () => offsetDays,
  };
}
