import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME } from '../../../src/config/game';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import type { SaveData } from '../../../src/contracts/save';
import { addPlayTime, discover, equipGlass, noteSessionStart, recordDaily, recordWatchSolved } from '../../../src/meta/progress';
import { recordReminderDecision, recordReminderPrompt, shouldOfferReminder } from '../../../src/meta/reminderPolicy';
import {
  createSaveStore,
  erasedSave,
  newSave,
  parseSave,
  SAVE_CAPS,
  SAVE_MIGRATIONS,
  SAVE_VERSION,
  SAVE_WRITE_INTERVAL_MS,
} from '../../../src/meta/save';
import { recordSurvey, recordSurveyShown } from '../../../src/meta/wellbeing';
import { cpuMs } from '../cpuTime';
import { DAY, HOUR, manualScheduler, memoryStore, seededRandom, type MemoryStore } from './helpers';

const NOW = Date.UTC(2026, 11, 12, 20, 0);
const KEY = GAME.storage.save;

/** A save with something in every section, built the way the game builds it. */
function busySave(): SaveData {
  const save = newSave(NOW - 20 * DAY, seededRandom(7));
  save.ftue = { boardsDone: 3, done: true, skipped: false, strandedTold: false };
  for (let night = 1; night <= 9; night++) {
    const nowMs = NOW - (10 - night) * DAY;
    noteSessionStart(save, nowMs);
    recordDaily(
      save,
      { night, stars: night % 3 === 0 ? 2 : 3, attempts: 1 + (night % 2), undos: night % 3, hints: 0, timeMs: 41_000 + night, lanterns: 3, cells: 16, path: [0, 1, 2, 5, 4, 3], nowMs },
      DEFAULT_TUNABLES.streak,
    );
    addPlayTime(save, 90_000 + night, nowMs);
  }
  discover(save, 'mirror', NOW - 2 * DAY);
  discover(save, 'fog', NOW - DAY);
  recordWatchSolved(save, { stars: 3, undos: 0, hints: 0, rareGlassId: null, tonight: 10, ownRun: true });
  recordWatchSolved(save, { stars: 1, undos: 5, hints: 2, rareGlassId: 'rose', tonight: 10, ownRun: true });
  equipGlass(save, 'rose');
  save.daily.progress = { levelId: 'daily-10', path: [4, 5, 6], undos: 1, hints: 0, attempts: 2, moves: 5, activeMs: 12_345 };
  save.watch.progress = { levelId: 'watch-abc', path: [0], undos: 0, hints: 0, attempts: 1, moves: 0, activeMs: 0 };
  save.watch.challenge = {
    code: '0A1B2-C3D4E-5F6G',
    progress: { levelId: 'watch-friend', path: [2, 3], undos: 0, hints: 1, attempts: 1, moves: 1, activeMs: 2_000 },
  };
  save.firstSource = 'share_daily';
  save.chapter.read = [0, 1, 2, 3];
  save.settings = { ...save.settings, sound: false, contrast: 'high', textSize: 'large', reduceMotion: true };
  recordReminderPrompt(save, NOW - 3 * DAY);
  recordReminderDecision(save, 'accepted', NOW - 3 * DAY, { hour: 7, minute: 30 }, 'best_effort');
  save.reminders.lastNotifiedNight = 9;
  recordSurvey(save, 'yes', NOW - DAY);
  save.ab = { juice: 'full', streak: 'freeze' };
  return save;
}

function parse(value: unknown): ReturnType<typeof parseSave> {
  return parseSave(JSON.stringify(value), NOW, seededRandom(99));
}

/** The busy save with the value at a dotted path replaced. */
function withValue(path: string, value: unknown): Record<string, unknown> {
  const root = JSON.parse(JSON.stringify(busySave())) as Record<string, unknown>;
  const keys = path.split('.');
  let target = root;
  for (const key of keys.slice(0, -1)) target = target[key] as Record<string, unknown>;
  target[keys[keys.length - 1]!] = value;
  return root;
}

function at(root: unknown, path: string): unknown {
  let value = root;
  for (const key of path.split('.')) value = (value as Record<string, unknown>)[key];
  return value;
}

/** Whatever parseSave returns must itself be a save that needs no repair. */
function expectValid(save: SaveData): void {
  const again = parseSave(JSON.stringify(save), NOW, seededRandom(1));
  expect(again.repairs).toEqual([]);
  expect(again.fresh).toBe(false);
  expect(again.save).toEqual(save);
}

/** `save` with a value that is not the default in everything "Erase progress" keeps. */
function aboutThePlayer(save: SaveData): SaveData {
  save.settings = {
    sound: false,
    ambience: false,
    haptics: false,
    contrast: 'high',
    textSize: 'large',
    reduceMotion: true,
    analytics: false,
    reminders: { enabled: true, hour: 7, minute: 30 },
  };
  save.reminders = { promptedAt: NOW - 3 * DAY, decision: 'accepted', lastNotifiedNight: 9 };
  save.wellbeing = { lastSurveyAt: NOW - DAY, answers: [{ at: NOW - DAY, answer: 'yes' }] };
  save.firstSource = 'share_daily';
  return save;
}

describe('newSave', () => {
  const save = newSave(NOW, seededRandom(1));

  it('has exactly the documented starting values', () => {
    expect(save).toEqual({
      v: 1,
      playerId: save.playerId,
      createdAt: NOW,
      lastSeenAt: NOW,
      firstSource: 'direct',
      ftue: { boardsDone: 0, done: false, skipped: false, strandedTold: false },
      daily: { results: {}, progress: null, lastLine: null },
      streak: { current: 0, best: 0, lastNight: null, freezes: 2, broken: null },
      chapter: { pages: 0, houses: 0, read: [] },
      discoveries: {},
      watch: { seedBase: save.watch.seedBase, level: 0, solved: 0, clean: 0, progress: null, challenge: null },
      cosmetics: { owned: ['amber'], equipped: 'amber' },
      settings: {
        sound: true,
        ambience: true,
        haptics: true,
        contrast: 'normal',
        textSize: 'standard',
        reduceMotion: null,
        analytics: true,
        reminders: { enabled: false, hour: 20, minute: 0 },
      },
      reminders: { promptedAt: null, decision: null, lastNotifiedNight: null },
      stats: { playMs: 0, sessions: 0, levelsCompleted: 0, cleanLines: 0, undos: 0, hints: 0, daysPlayed: [], playMsByDay: {} },
      wellbeing: { lastSurveyAt: null, answers: [] },
      ab: {},
    });
    expect(save.streak.freezes).toBe(DEFAULT_TUNABLES.streak.maxFreezes);
  });

  it('gives a 32-character hex player id and an unsigned 32-bit seed', () => {
    expect(save.playerId).toMatch(/^[0-9a-f]{32}$/);
    expect(Number.isInteger(save.watch.seedBase)).toBe(true);
    expect(save.watch.seedBase).toBeGreaterThanOrEqual(0);
    expect(save.watch.seedBase).toBeLessThanOrEqual(0xffffffff);
  });

  it('different players get different ids and seeds; the same random source gives the same save', () => {
    const random = seededRandom(5);
    const ids = new Set<string>();
    const seeds = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const player = newSave(NOW, random);
      ids.add(player.playerId);
      seeds.add(player.watch.seedBase);
    }
    expect(ids.size).toBe(200);
    expect(seeds.size).toBe(200);
    expect(newSave(NOW, seededRandom(1))).toEqual(save);
  });

  it('uses the whole range of the seed, high bit included', () => {
    const random = seededRandom(11);
    let high = 0;
    for (let i = 0; i < 200; i++) if (newSave(NOW, random).watch.seedBase >= 0x80000000) high++;
    expect(high).toBeGreaterThan(60);
    expect(high).toBeLessThan(140);
  });

  it.each([
    ['always 0', () => 0],
    ['just under 1', () => 0.9999999999999999],
    ['exactly 1 (out of contract)', () => 1],
    ['not a number', () => Number.NaN],
    ['negative', () => -0.5],
  ])('stays valid when random() is %s', (_name, random) => {
    expectValid(newSave(NOW, random));
  });

  it('is a valid save', () => {
    expectValid(save);
  });

  it('does not share objects between saves', () => {
    const other = newSave(NOW, seededRandom(1));
    other.settings.reminders.hour = 6;
    other.cosmetics.owned.push('rose');
    other.streak.freezes = 0;
    expect(newSave(NOW, seededRandom(1))).toEqual(save);
  });
});

describe('parseSave: nothing usable stored', () => {
  it('null is a first visit: fresh, nothing repaired', () => {
    const result = parseSave(null, NOW, seededRandom(3));
    expect(result).toMatchObject({ fresh: true, repaired: false, future: false, repairs: [] });
    expect(result.save).toEqual(newSave(NOW, seededRandom(3)));
  });

  it.each(['', ' ', 'not json', '{', '{"v":1', '[]', '[1,2,3]', '42', 'null', 'true', '"a string"', 'undefined', '\u0000\u0001'])(
    'garbage %j: a fresh save, flagged',
    (raw) => {
      const result = parseSave(raw, NOW, seededRandom(3));
      expect(result).toMatchObject({ fresh: true, repaired: true, future: false, repairs: ['$'] });
      expect(result.save).toEqual(newSave(NOW, seededRandom(3)));
    },
  );

  it('an empty object keeps nothing but is not thrown away: every section falls back', () => {
    const result = parseSave('{}', NOW, seededRandom(3));
    expect(result.fresh).toBe(false);
    expect(result.repaired).toBe(true);
    expect(result.save).toEqual(newSave(NOW, seededRandom(3)));
    expect(result.repairs).toEqual(expect.arrayContaining(['v', 'playerId', 'streak', 'settings', 'stats', 'ab']));
  });
});

describe('parseSave: round trip', () => {
  it('a new save comes back identical', () => {
    const save = newSave(NOW, seededRandom(4));
    const result = parseSave(JSON.stringify(save), NOW + 5, seededRandom(8));
    expect(result).toEqual({ save, fresh: false, repaired: false, future: false, repairs: [] });
  });

  it('a busy save comes back identical, in the same field order', () => {
    const save = busySave();
    const text = JSON.stringify(save);
    const result = parseSave(text, NOW, seededRandom(8));
    expect(result.repairs).toEqual([]);
    expect(result.repaired).toBe(false);
    expect(result.save).toEqual(save);
    expect(JSON.stringify(result.save)).toBe(text);
  });

  it('the busy save really is busy', () => {
    const save = busySave();
    expect(Object.keys(save.daily.results)).toHaveLength(9);
    expect(save.chapter).toMatchObject({ pages: 9, houses: 9 });
    expect(save.cosmetics).toEqual({ owned: ['amber', 'harbour', 'rose'], equipped: 'rose' });
    expect(save.streak.current).toBe(9);
    expect(save.wellbeing.answers).toHaveLength(1);
    expect(save.stats.daysPlayed).toHaveLength(9);
  });

  it('returns copies, not the parsed objects of another save', () => {
    const save = busySave();
    const result = parseSave(JSON.stringify(save), NOW, seededRandom(8));
    result.save.daily.progress!.path.push(99);
    expect(save.daily.progress!.path).toEqual([4, 5, 6]);
  });

  it('keeps the forgiven slips of a line in progress, and drops a count that is not one', () => {
    const save = busySave();
    save.daily.progress = { ...save.daily.progress!, slips: 2 };
    const kept = parseSave(JSON.stringify(save), NOW, seededRandom(8));
    expect(kept.repairs).toEqual([]);
    expect(kept.save.daily.progress).toEqual(save.daily.progress);

    const stored = JSON.parse(JSON.stringify(save)) as { daily: { progress: Record<string, unknown> } };
    stored.daily.progress.slips = 'many';
    const damaged = parseSave(JSON.stringify(stored), NOW, seededRandom(8));
    expect(damaged.repairs).toEqual(['daily.progress.slips']);
    expect('slips' in damaged.save.daily.progress!).toBe(false);
  });
});

describe('parseSave: the fields added after the first release', () => {
  /** The busy save as the first release wrote it: no firstSource, no watch.challenge. */
  function firstRelease(): Record<string, unknown> {
    const stored = JSON.parse(JSON.stringify(busySave())) as Record<string, unknown>;
    delete stored.firstSource;
    delete (stored.watch as Record<string, unknown>).challenge;
    return stored;
  }

  it('a save written before they existed loads with their defaults and is not reported as repaired', () => {
    const result = parse(firstRelease());
    expect(result).toMatchObject({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(result.save).toEqual({ ...busySave(), firstSource: 'direct', watch: { ...busySave().watch, challenge: null } });
    expectValid(result.save);
  });

  it('such a save is not rewritten on load, and gains the fields with its next change', () => {
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(firstRelease()));
    const timer = manualScheduler();
    const saves = createSaveStore(store, () => NOW, seededRandom(1), timer.schedule);
    expect(saves.loaded.repaired).toBe(false);
    expect(timer.pending).toHaveLength(0);
    saves.update((save) => (save.stats.sessions += 1));
    timer.runAll();
    expect(JSON.parse(store.values.get(KEY)!)).toMatchObject({ firstSource: 'direct', watch: { challenge: null } });
  });

  it.each(['direct', 'notification', 'installed', 'crazygames', 'share_daily', 'share_watch', 'share_reply', 'share_game', 'newsletter-12', 'a', 'x'.repeat(24)])(
    'the source "%s" is kept',
    (source) => {
      const result = parse(withValue('firstSource', source));
      expect(result.repairs).toEqual([]);
      expect(result.save.firstSource).toBe(source);
    },
  );

  it.each(['0A1B2-C3D4E-5F6G', '0a1b2c3d4e5f6g', 'Z', 'A'.repeat(40)])('the challenge code "%s" is kept, with its line', (code) => {
    const result = parse(withValue('watch.challenge.code', code));
    expect(result.repairs).toEqual([]);
    expect(result.save.watch.challenge).toEqual({ code, progress: busySave().watch.challenge!.progress });
  });

  it('a challenge keeps its code when only its line is unusable, and a line that was never stored is noted', () => {
    const damaged = parse(withValue('watch.challenge.progress', { levelId: 'watch-friend', path: 'east' }));
    expect(damaged.repairs).toEqual(['watch.challenge.progress']);
    expect(damaged.save.watch.challenge).toEqual({ code: '0A1B2-C3D4E-5F6G', progress: null });

    const missing = parse(withValue('watch.challenge', { code: '0A1B2-C3D4E-5F6G' }));
    expect(missing.repairs).toEqual(['watch.challenge.progress']);
    expect(missing.save.watch.challenge).toEqual({ code: '0A1B2-C3D4E-5F6G', progress: null });
  });

  it('a challenge line is validated like the other two: usable cells are kept and its counters repaired', () => {
    const result = parse(withValue('watch.challenge.progress', { levelId: 'watch-friend', path: [2, 3, 4], undos: -1, hints: 0, attempts: 1, moves: 2, activeMs: 5, slips: 1 }));
    expect(result.repairs).toEqual(['watch.challenge.progress.undos']);
    expect(result.save.watch.challenge!.progress).toEqual({ levelId: 'watch-friend', path: [2, 3, 4], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 5, slips: 1 });
  });
});

describe('parseSave: ftue.boardsDone counts the four boards of the first night', () => {
  it.each([[0], [3], [4]])('a stored %j is kept', (value) => {
    const result = parse(withValue('ftue.boardsDone', value));
    expect(result.repairs).toEqual([]);
    expect(result.save.ftue.boardsDone).toBe(value);
  });

  it('a save of the three-board first night, left after its third board, loads as it was: the fourth board is next', () => {
    const stored = JSON.parse(JSON.stringify(busySave())) as { ftue: Record<string, unknown> };
    stored.ftue = { boardsDone: 3, done: false, skipped: false };
    const result = parse(stored);
    expect(result).toMatchObject({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(result.save.ftue).toEqual({ boardsDone: 3, done: false, skipped: false, strandedTold: false });
    expect(result.save.v).toBe(1);
  });

  it('the very save the v14 build (9af33a3) stored at its prologue sheet loads as it was, with nothing repaired: the fourth board is next', () => {
    // As localStorage held it after that build's three first-night boards (H27).
    const stored = '{"v":1,"playerId":"ae56e99650e3819c5028ccb7ce6f4779","createdAt":1797298575152,"lastSeenAt":1797298575152,"firstSource":"direct","ftue":{"boardsDone":3,"done":false,"skipped":false},"daily":{"results":{},"progress":null,"lastLine":null},"streak":{"current":0,"best":0,"lastNight":null,"freezes":2,"broken":null},"chapter":{"pages":0,"houses":0,"read":[]},"discoveries":{},"watch":{"seedBase":1726945830,"level":0,"solved":0,"clean":0,"progress":null,"challenge":null},"cosmetics":{"owned":["amber"],"equipped":"amber"},"settings":{"sound":true,"ambience":true,"haptics":true,"contrast":"normal","textSize":"standard","reduceMotion":null,"analytics":true,"reminders":{"enabled":false,"hour":20,"minute":0}},"reminders":{"promptedAt":null,"decision":null,"lastNotifiedNight":null},"stats":{"playMs":0,"sessions":1,"levelsCompleted":0,"cleanLines":0,"undos":0,"hints":0,"daysPlayed":[],"playMsByDay":{}},"wellbeing":{"lastSurveyAt":null,"answers":[]},"ab":{}}';
    const result = parseSave(stored, NOW, seededRandom(99));
    expect(result).toMatchObject({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(result.save).toEqual({ ...(JSON.parse(stored) as SaveData), ftue: { boardsDone: 3, done: false, skipped: false, strandedTold: false } });
  });
});

describe('parseSave: ftue.strandedTold, added without a version bump', () => {
  /** The busy save as a build before the field wrote it. */
  function withoutField(): Record<string, unknown> {
    const stored = JSON.parse(JSON.stringify(busySave())) as { ftue: Record<string, unknown> };
    delete stored.ftue.strandedTold;
    return stored;
  }

  it('a new save has it false', () => {
    expect(newSave(NOW, seededRandom(3)).ftue.strandedTold).toBe(false);
  });

  it('a save without it loads with it false, is not reported as repaired, and keeps everything else', () => {
    const result = parse(withoutField());
    expect(result).toMatchObject({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(result.save.ftue.strandedTold).toBe(false);
    expect(result.save).toEqual(busySave());
    expect(result.save.v).toBe(1);
  });

  it('a stored true is kept', () => {
    const result = parse(withValue('ftue.strandedTold', true));
    expect(result.repairs).toEqual([]);
    expect(result.save.ftue.strandedTold).toBe(true);
  });

  it.each([['yes'], [1], [null]])('a stored %j is damage: it falls back to false and is noted', (value) => {
    const result = parse(withValue('ftue.strandedTold', value));
    expect(result.repairs).toEqual(['ftue.strandedTold']);
    expect(result.save.ftue.strandedTold).toBe(false);
  });

  it('a save whose whole ftue section is missing has it false', () => {
    const stored = JSON.parse(JSON.stringify(busySave())) as Record<string, unknown>;
    delete stored.ftue;
    expect(parse(stored).save.ftue).toEqual({ boardsDone: 0, done: false, skipped: false, strandedTold: false });
  });
});

describe('parseSave: unknown fields', () => {
  it('are dropped everywhere without counting as a repair', () => {
    const stored = JSON.parse(JSON.stringify(busySave())) as Record<string, Record<string, unknown>>;
    (stored as Record<string, unknown>).extra = { anything: true };
    stored.settings!.theme = 'day';
    (stored.settings!.reminders as Record<string, unknown>).snooze = 5;
    stored.streak!.shields = 3;
    stored.stats!.coins = 100;
    stored.watch!.lives = 3;
    stored.discoveries!.teleport = 123;
    (stored.daily!.results as Record<string, Record<string, unknown>>)['1']!.score = 9000;
    (stored.daily!.progress as Record<string, unknown>).cursor = 4;
    const result = parse(stored);
    expect(result.repairs).toEqual([]);
    expect(result.save).toEqual(busySave());
  });
});

describe('parseSave: one damaged field falls back alone', () => {
  const fresh = newSave(NOW, seededRandom(99));

  const cases: Array<[path: string, stored: unknown, expected: unknown]> = [
    // identity
    ['playerId', 42, fresh.playerId],
    ['playerId', 'ABCDEF0123456789ABCDEF0123456789', fresh.playerId],
    ['playerId', 'abc', fresh.playerId],
    ['playerId', null, fresh.playerId],
    ['createdAt', 'yesterday', NOW],
    ['createdAt', -1, NOW],
    ['createdAt', 1e300, NOW],
    ['lastSeenAt', null, NOW],
    ['lastSeenAt', [], NOW],
    ['firstSource', 42, 'direct'],
    ['firstSource', null, 'direct'],
    ['firstSource', '', 'direct'],
    ['firstSource', 'Share_Daily', 'direct'],
    ['firstSource', 'two words', 'direct'],
    ['firstSource', 'https://example.com/?from=me', 'direct'],
    ['firstSource', 'a'.repeat(25), 'direct'],
    ['firstSource', ['share_daily'], 'direct'],
    // first night
    ['ftue.boardsDone', 5, 0],
    ['ftue.boardsDone', -1, 0],
    ['ftue.boardsDone', 1.5, 0],
    ['ftue.boardsDone', '2', 0],
    ['ftue.done', 'yes', false],
    ['ftue.done', 1, false],
    ['ftue.skipped', null, false],
    // streak
    ['streak.current', -3, 0],
    ['streak.current', 2.5, 0],
    ['streak.current', '9', 0],
    ['streak.best', 'many', 9],
    ['streak.best', 3, 9],
    ['streak.lastNight', 0, null],
    ['streak.lastNight', 'nine', null],
    ['streak.lastNight', 1e9, null],
    ['streak.freezes', -1, 2],
    ['streak.freezes', 1000, 2],
    ['streak.freezes', null, 2],
    ['streak.broken', 'yes', null],
    ['streak.broken', { previous: 0, noticedOnNight: 4 }, null],
    ['streak.broken', { previous: 5 }, null],
    ['streak.broken', { previous: 5, noticedOnNight: 12 }, null],
    // chapter
    ['chapter.pages', 29, 0],
    ['chapter.pages', -1, 0],
    ['chapter.pages', '9', 0],
    ['chapter.houses', 28.5, 0],
    ['chapter.houses', null, 0],
    ['chapter.read', 'all', []],
    ['chapter.read', [0, 1, 'two', 3, 29, -1, 2.5, 3], [0, 1, 3]],
    // watch
    ['watch.seedBase', -1, fresh.watch.seedBase],
    ['watch.seedBase', 0x100000000, fresh.watch.seedBase],
    ['watch.seedBase', 12.5, fresh.watch.seedBase],
    ['watch.seedBase', 'seed', fresh.watch.seedBase],
    ['watch.level', -1, 0],
    ['watch.level', 'two', 0],
    ['watch.solved', 1.1, 0],
    ['watch.clean', {}, 0],
    // cosmetics
    ['cosmetics.owned', 'amber', ['amber']],
    ['cosmetics.owned', ['rose', 'rose', 'unicorn', 7, 'harbour'], ['amber', 'rose', 'harbour']],
    ['cosmetics.owned', [], ['amber']],
    ['cosmetics.equipped', 'unicorn', 'amber'],
    ['cosmetics.equipped', 'moon', 'amber'],
    ['cosmetics.equipped', 5, 'amber'],
    // settings
    ['settings.sound', 'on', true],
    ['settings.ambience', 0, true],
    ['settings.haptics', null, true],
    ['settings.contrast', 'maximum', 'normal'],
    ['settings.contrast', true, 'normal'],
    ['settings.textSize', 'huge', 'standard'],
    ['settings.textSize', 2, 'standard'],
    ['settings.reduceMotion', 'auto', null],
    ['settings.reduceMotion', 0, null],
    ['settings.analytics', 'no', true],
    ['settings.reminders.enabled', 'true', false],
    ['settings.reminders.hour', 24, 20],
    ['settings.reminders.hour', -1, 20],
    ['settings.reminders.hour', 7.5, 20],
    ['settings.reminders.minute', 60, 0],
    ['settings.reminders.minute', '30', 0],
    // reminder bookkeeping
    ['reminders.promptedAt', 'never', null],
    ['reminders.promptedAt', -5, null],
    ['reminders.decision', 'maybe', null],
    ['reminders.decision', true, null],
    ['reminders.lastNotifiedNight', 0, null],
    ['reminders.lastNotifiedNight', 2.5, null],
    // statistics
    ['stats.playMs', -1, 0],
    ['stats.playMs', 'long', 0],
    ['stats.sessions', 1.5, 0],
    ['stats.levelsCompleted', null, 0],
    ['stats.cleanLines', '3', 0],
    ['stats.undos', -2, 0],
    ['stats.hints', [], 0],
    ['stats.daysPlayed', { 0: 1 }, []],
    ['stats.daysPlayed', [20001, 'x', 20000, 20001, -4, 1.5], [20000, 20001]],
    ['stats.playMsByDay', [1, 2], {}],
    ['stats.playMsByDay', { 20000: 500, today: 9, 20001: -1, '020002': 7, 20003: 'x' }, { 20000: 500 }],
    // wellbeing
    ['wellbeing.lastSurveyAt', 'last week', null],
    ['wellbeing.answers', 'yes', []],
    ['wellbeing.answers', [{ at: 5, answer: 'yes' }, { at: 6, answer: 'skipped' }, { at: 'x', answer: 'no' }, null, 'no'], [{ at: 5, answer: 'yes' }]],
    // experiments
    ['ab', ['a'], {}],
    ['ab', 'juice=full', {}],
    ['ab', { juice: 'full', streak: 7, share: null, '': 'x', empty: '' }, { juice: 'full' }],
    // discoveries
    ['discoveries', 'mirror', {}],
    ['discoveries', { mirror: 'long ago', fog: 12, bridge: -1 }, { fog: 12 }],
    // daily
    ['daily.results', [], {}],
    ['daily.results', 'none', {}],
    ['daily.progress', 'half', null],
    ['daily.progress', { levelId: '', path: [1, 2] }, null],
    ['daily.progress', { levelId: 7, path: [1, 2] }, null],
    ['daily.progress', { levelId: 'daily-10', path: [1, 2.5] }, null],
    ['daily.progress', { levelId: 'daily-10', path: [1, '2'] }, null],
    ['daily.progress', { levelId: 'daily-10', path: [1, -2] }, null],
    ['daily.progress', { levelId: 'daily-10', path: [] }, null],
    ['daily.progress', { levelId: 'daily-10', path: 'right, right, down' }, null],
    ['daily.progress', { levelId: 'daily-10' }, null],
    ['daily.lastLine', { night: 9, path: [0, 1.5] }, null],
    ['daily.lastLine', { night: 0, path: [0, 1] }, null],
    ['daily.lastLine', { path: [0, 1] }, null],
    ['daily.lastLine', [0, 1, 2], null],
    ['watch.progress', { levelId: 'watch-abc', path: [null] }, null],
    ['watch.progress', 12, null],
    // a friend's challenge
    ['watch.challenge', 'XXXXX-XXXXX-XXXX', null],
    ['watch.challenge', ['0A1B2-C3D4E-5F6G'], null],
    ['watch.challenge', { progress: null }, null],
    ['watch.challenge', { code: 7, progress: null }, null],
    ['watch.challenge', { code: '', progress: null }, null],
    ['watch.challenge', { code: '0A1B2 C3D4E 5F6G', progress: null }, null],
    ['watch.challenge', { code: '<script>', progress: null }, null],
    ['watch.challenge', { code: 'A'.repeat(41), progress: null }, null],
    ['watch.challenge.progress', 'half', null],
    ['watch.challenge.progress', { levelId: 'watch-friend', path: [] }, null],
    ['watch.challenge.progress', { levelId: 'watch-friend', path: [1, 2.5] }, null],
  ];

  it.each(cases)('%s = %j', (path, stored, expected) => {
    const result = parse(withValue(path, stored));
    expect(result.fresh).toBe(false);
    expect(result.repaired).toBe(true);
    expect(result.repairs.some((repair) => repair === path || repair.startsWith(`${path}.`))).toBe(true);
    expect(at(result.save, path)).toEqual(expected);
    expectValid(result.save);

    // Everything outside the damaged section is exactly as it was.
    const section = path.split('.')[0]!;
    const untouched = (save: SaveData): Record<string, unknown> => ({ ...save, [section]: null });
    expect(untouched(result.save)).toEqual(untouched(busySave()));
  });

  it('a snapshot with usable cells keeps them and repairs only its counters', () => {
    const result = parse(withValue('daily.progress', { levelId: 'daily-10', path: [4, 5, 6], undos: -1, hints: 'two', attempts: 0, activeMs: null }));
    expect(result.save.daily.progress).toEqual({ levelId: 'daily-10', path: [4, 5, 6], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 0 });
    expect(result.repairs).toEqual([
      'daily.progress.undos',
      'daily.progress.hints',
      'daily.progress.attempts',
      'daily.progress.moves',
      'daily.progress.activeMs',
    ]);
  });

  it('null is a valid value where the contract allows it', () => {
    for (const path of ['daily.progress', 'daily.lastLine', 'watch.progress', 'watch.challenge', 'watch.challenge.progress', 'streak.lastNight', 'reminders.promptedAt', 'wellbeing.lastSurveyAt']) {
      const result = parse(withValue(path, null));
      expect(result.repairs).toEqual([]);
      expect(at(result.save, path)).toBeNull();
    }
  });
});

describe('parseSave: a whole section of the wrong type falls back alone', () => {
  const sections = ['ftue', 'daily', 'streak', 'chapter', 'discoveries', 'watch', 'cosmetics', 'settings', 'reminders', 'stats', 'wellbeing', 'ab'] as const;
  const wrong: unknown[] = [null, 42, 'text', true, [1, 2, 3], undefined];
  const cases = sections.flatMap((section) => wrong.map((value) => [section, value] as const));

  it.each(cases)('%s = %j', (section, value) => {
    const stored = withValue(section, value);
    if (value === undefined) delete stored[section];
    const result = parse(stored);
    expect(result.fresh).toBe(false);
    expect(result.repairs).toEqual([section]);
    const expected = { ...busySave(), [section]: newSave(NOW, seededRandom(99))[section] };
    expect(result.save).toEqual(expected);
    expectValid(result.save);
  });

  it('settings.reminders of the wrong type costs only the reminder settings', () => {
    const result = parse(withValue('settings.reminders', 'evening'));
    expect(result.repairs).toEqual(['settings.reminders']);
    expect(result.save.settings).toEqual({ ...busySave().settings, reminders: { enabled: false, hour: 20, minute: 0 } });
  });
});

describe('parseSave: version', () => {
  it.each([undefined, 0, -1, 1.5, '1', null, {}])('a save with v = %j is read as the current version, flagged', (v) => {
    const stored = withValue('v', v);
    if (v === undefined) delete stored.v;
    const result = parse(stored);
    expect(result.fresh).toBe(false);
    expect(result.future).toBe(false);
    expect(result.repairs).toEqual(['v']);
    expect(result.save).toEqual(busySave());
  });

  it.each([2, 3, 100])('v = %i is from a newer game: left alone, a fresh save is used', (v) => {
    const result = parse(withValue('v', v));
    expect(result).toMatchObject({ fresh: true, repaired: false, future: true, repairs: [] });
    expect(result.save).toEqual(newSave(NOW, seededRandom(99)));
  });

  it('there is a migration for every version before the current one', () => {
    expect(SAVE_VERSION).toBe(1);
    for (let from = 1; from < SAVE_VERSION; from++) expect(typeof SAVE_MIGRATIONS[from]).toBe('function');
    expect(Object.keys(SAVE_MIGRATIONS)).toHaveLength(SAVE_VERSION - 1);
  });
});

describe('parseSave: daily results', () => {
  it('drops entries under keys that are not nights, and entries that are not objects', () => {
    const results = { ...busySave().daily.results, '0': busySave().daily.results['1'], '-3': {}, '1.5': {}, '007': {}, tonight: {}, '12': 'lit', '13': null, '14': [3] };
    const result = parse(withValue('daily.results', results));
    expect(Object.keys(result.save.daily.results)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9']);
    expect(result.save.daily.results).toEqual(busySave().daily.results);
    expect(result.repairs.sort()).toEqual(['daily.results.-3', 'daily.results.0', 'daily.results.007', 'daily.results.1.5', 'daily.results.12', 'daily.results.13', 'daily.results.14', 'daily.results.tonight'].sort());
  });

  it('keeps a lit night whose details are damaged, repairing them one by one', () => {
    const damaged = { night: 99, stars: 4, attempts: 0, undos: -1, hints: 'none', timeMs: null, lanterns: 2.5, cells: 'sixteen', completedAt: 'then' };
    const result = parse(withValue('daily.results.4', damaged));
    expect(result.save.daily.results['4']).toEqual({
      night: 4,
      stars: 1,
      attempts: 1,
      undos: 0,
      hints: 0,
      timeMs: 0,
      lanterns: 0,
      cells: 0,
      completedAt: GAME.launchEpochUtcMs + 3 * DAY,
    });
    expect(result.repairs).toHaveLength(9);
    expect(Object.keys(result.save.daily.results)).toHaveLength(9);
    expectValid(result.save);
  });

  it.each([1, 2, 3])('%i stars is kept', (stars) => {
    expect(parse(withValue('daily.results.4.stars', stars)).save.daily.results['4']!.stars).toBe(stars);
  });
});

describe('parseSave: streak consistency', () => {
  it('a best below the current count is raised to it', () => {
    const result = parse(withValue('streak', { current: 12, best: 4, lastNight: 9, freezes: 1, broken: null }));
    expect(result.save.streak).toEqual({ current: 12, best: 12, lastNight: 9, freezes: 1, broken: null });
    expect(result.repairs).toEqual(['streak.best']);
  });

  it('a resting streak keeps its offer to mend', () => {
    const resting = { current: 0, best: 12, lastNight: 9, freezes: 2, broken: { previous: 12, noticedOnNight: 15 } };
    const result = parse(withValue('streak', resting));
    expect(result.save.streak).toEqual(resting);
    expect(result.repairs).toEqual([]);
  });

  it('a streak cannot be both running and waiting to be mended', () => {
    const result = parse(withValue('streak', { current: 3, best: 12, lastNight: 9, freezes: 2, broken: { previous: 12, noticedOnNight: 6 } }));
    expect(result.save.streak).toEqual({ current: 3, best: 12, lastNight: 9, freezes: 2, broken: null });
    expect(result.repairs).toEqual(['streak.broken']);
  });
});

describe('parseSave: lists are capped', () => {
  it('daysPlayed keeps the most recent 400, ascending, without repeats', () => {
    const days = Array.from({ length: 10_000 }, (_, i) => 30_000 - i);
    const result = parse(withValue('stats.daysPlayed', [...days, ...days]));
    expect(result.save.stats.daysPlayed).toHaveLength(SAVE_CAPS.daysPlayed);
    expect(result.save.stats.daysPlayed[0]).toBe(30_000 - 399);
    expect(result.save.stats.daysPlayed[399]).toBe(30_000);
    expect(result.repairs).toEqual(['stats.daysPlayed']);
  });

  it('exactly 400 sorted days are kept as they are', () => {
    const days = Array.from({ length: 400 }, (_, i) => 20_000 + i);
    const result = parse(withValue('stats.daysPlayed', days));
    expect(result.save.stats.daysPlayed).toEqual(days);
    expect(result.repairs).toEqual([]);
  });

  it('playMsByDay keeps the most recent 14 days', () => {
    const byDay: Record<string, number> = {};
    for (let day = 20_000; day < 20_100; day++) byDay[String(day)] = day;
    const result = parse(withValue('stats.playMsByDay', byDay));
    const kept = Object.keys(result.save.stats.playMsByDay).map(Number);
    expect(kept).toHaveLength(SAVE_CAPS.playMsDays);
    expect(Math.min(...kept)).toBe(20_086);
    expect(Math.max(...kept)).toBe(20_099);
    expect(result.save.stats.playMsByDay['20099']).toBe(20_099);
    expect(result.repairs).toEqual(['stats.playMsByDay']);
  });

  it('wellbeing answers keep the most recent 24', () => {
    const answers = Array.from({ length: 100 }, (_, i) => ({ at: i, answer: 'yes' }));
    const result = parse(withValue('wellbeing.answers', answers));
    expect(result.save.wellbeing.answers).toHaveLength(SAVE_CAPS.wellbeingAnswers);
    expect(result.save.wellbeing.answers[0]).toEqual({ at: 76, answer: 'yes' });
    expect(result.save.wellbeing.answers[23]).toEqual({ at: 99, answer: 'yes' });
  });

  it('experiment assignments are bounded', () => {
    const ab: Record<string, string> = {};
    for (let i = 0; i < 500; i++) ab[`experiment_${i}`] = 'a';
    ab.long = 'x'.repeat(65);
    const result = parse(withValue('ab', ab));
    expect(Object.keys(result.save.ab)).toHaveLength(64);
    expect(result.save.ab.long).toBeUndefined();
  });

  it('an absurdly long line is dropped rather than replayed', () => {
    const path = Array.from({ length: 5000 }, (_, i) => i % 64);
    expect(parse(withValue('daily.progress', { levelId: 'daily-10', path })).save.daily.progress).toBeNull();
    expect(parse(withValue('daily.lastLine', { night: 9, path })).save.daily.lastLine).toBeNull();
    expect(parse(withValue('daily.progress.levelId', 'x'.repeat(500))).save.daily.progress).toBeNull();
  });

  it('a huge damaged save is handled quickly and reports a bounded list of repairs', () => {
    const stored = withValue('stats.daysPlayed', Array.from({ length: 300_000 }, (_, i) => (i % 3 === 0 ? 'x' : i % 50_000)));
    const results: Record<string, unknown> = {};
    for (let i = 0; i < 50_000; i++) results[`bad-${i}`] = { stars: 3 };
    (stored.daily as Record<string, unknown>).results = results;
    const raw = JSON.stringify(stored);
    const started = cpuMs();
    const result = parseSave(raw, NOW, seededRandom(1));
    expect(cpuMs() - started).toBeLessThan(2000);
    expect(result.repairs.length).toBeLessThanOrEqual(40);
    expect(result.save.stats.daysPlayed).toHaveLength(400);
    expect(result.save.daily.results).toEqual({});
    expectValid(result.save);
  });
});

describe('parseSave never throws and always returns a valid save', () => {
  it('survives every field of a busy save being replaced by every kind of wrong value', () => {
    const wrong: unknown[] = [null, 0, -1, 1.5, 1e308, 'text', '', true, false, [], [null], [[]], {}, { a: { b: [] } }];
    const paths: string[] = [];
    const walk = (value: unknown, prefix: string): void => {
      if (typeof value !== 'object' || value === null) return;
      for (const key of Object.keys(value)) {
        const path = prefix ? `${prefix}.${key}` : key;
        paths.push(path);
        if (!Array.isArray((value as Record<string, unknown>)[key])) walk((value as Record<string, unknown>)[key], path);
      }
    };
    walk(busySave(), '');
    expect(paths.length).toBeGreaterThan(120);

    let checked = 0;
    for (const path of paths) {
      for (const value of wrong) {
        const result = parse(withValue(path, value));
        expect(result.fresh).toBe(false);
        expectValid(result.save);
        checked++;
      }
    }
    expect(checked).toBe(paths.length * wrong.length);
  });

  it('survives random structures', () => {
    const random = seededRandom(2026);
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
    const keys = ['v', 'playerId', 'daily', 'results', 'progress', 'path', 'streak', 'broken', 'stats', 'daysPlayed', 'cosmetics', 'owned', 'settings', 'reminders', '1', '2', 'night'];
    const build = (depth: number): unknown => {
      const kind = depth > 3 ? pick(['number', 'string', 'null', 'bool']) : pick(['number', 'string', 'null', 'bool', 'array', 'object', 'object']);
      if (kind === 'number') return pick([0, 1, -1, 2.5, 28, 400, 1e12, 1e300]);
      if (kind === 'string') return pick(['', 'amber', 'yes', 'daily-3', '12:00', 'high']);
      if (kind === 'null') return null;
      if (kind === 'bool') return random() < 0.5;
      if (kind === 'array') return Array.from({ length: Math.floor(random() * 5) }, () => build(depth + 1));
      const object: Record<string, unknown> = {};
      for (let i = 0; i < 6; i++) object[pick(keys)] = build(depth + 1);
      return object;
    };
    for (let i = 0; i < 500; i++) {
      const result = parseSave(JSON.stringify(build(0)), NOW, seededRandom(i));
      expectValid(result.save);
    }
  });
});

describe('createSaveStore', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function open(store = memoryStore()) {
    const timer = manualScheduler();
    let now = NOW;
    const saves = createSaveStore(store, () => now, seededRandom(21), timer.schedule);
    return { store, timer, saves, advance: (ms: number) => (now += ms) };
  }

  it('uses the storage key from the game config', () => {
    expect(KEY).toBe('kl.save.v1');
  });

  it('a first visit: a fresh save, written once the first scheduled write runs', () => {
    const { store, timer, saves } = open();
    expect(saves.loaded).toEqual({ fresh: true, repaired: false, future: false, repairs: [] });
    expect(saves.data).toEqual(newSave(NOW, seededRandom(21)));
    expect(saves.persistent).toBe(true);
    expect(store.writes).toHaveLength(0);
    expect(timer.pending.map((task) => task.ms)).toEqual([SAVE_WRITE_INTERVAL_MS]);
    timer.runAll();
    expect(store.writes).toEqual([{ key: KEY, value: JSON.stringify(saves.data) }]);
  });

  it('loads what was stored and writes nothing until something changes', () => {
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(busySave()));
    const { timer, saves } = open(store);
    expect(saves.loaded).toEqual({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(saves.data).toEqual(busySave());
    expect(timer.pending).toHaveLength(0);
    saves.flush();
    expect(store.writes).toHaveLength(0);
  });

  it('update mutates in place and schedules one write for any number of changes within 250 ms', () => {
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(busySave()));
    const { timer, saves } = open(store);
    const data = saves.data;
    for (let i = 0; i < 50; i++) saves.update((save) => (save.stats.undos += 1));
    expect(saves.data).toBe(data);
    expect(data.stats.undos).toBe(busySave().stats.undos + 50);
    expect(store.writes).toHaveLength(0);
    expect(timer.pending.map((task) => task.ms)).toEqual([250]);

    timer.runAll();
    expect(store.writes).toHaveLength(1);
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(data);

    saves.update((save) => (save.stats.hints += 1));
    expect(timer.pending).toHaveLength(1);
    timer.runAll();
    expect(store.writes).toHaveLength(2);
    expect(parseSave(store.values.get(KEY)!, NOW, seededRandom(1)).save).toEqual(data);
  });

  it('flush writes now, and the scheduled write that follows has nothing left to do', () => {
    const { store, timer, saves } = open();
    saves.update((save) => (save.ftue.boardsDone = 2));
    saves.flush();
    expect(store.writes).toHaveLength(1);
    expect(JSON.parse(store.values.get(KEY)!).ftue.boardsDone).toBe(2);
    timer.runAll();
    expect(store.writes).toHaveLength(1);
    saves.flush();
    expect(store.writes).toHaveLength(1);
  });

  it('flush also catches a change made directly on the data', () => {
    const { store, saves } = open();
    saves.flush();
    saves.data.settings.sound = false;
    saves.flush();
    expect(store.writes).toHaveLength(2);
    expect(JSON.parse(store.values.get(KEY)!).settings.sound).toBe(false);
  });

  it('a mutation that throws still gets what it changed written, and the error is not swallowed', () => {
    const { store, timer, saves } = open();
    saves.flush();
    expect(() =>
      saves.update((save) => {
        save.watch.solved = 5;
        throw new Error('boom');
      }),
    ).toThrow('boom');
    timer.runAll();
    expect(JSON.parse(store.values.get(KEY)!).watch.solved).toBe(5);
  });

  it('what is written loads back identically in a new store (persistence across reload)', () => {
    const first = open();
    first.saves.update((save) => {
      recordDaily(save, { night: 6, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 30_000, lanterns: 4, cells: 20, path: [0, 1, 2], nowMs: NOW }, DEFAULT_TUNABLES.streak);
      save.settings.contrast = 'high';
    });
    first.saves.flush();

    const second = open(first.store);
    expect(second.saves.loaded).toEqual({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(second.saves.data).toEqual(first.saves.data);
    expect(second.saves.data).not.toBe(first.saves.data);
  });

  it('a damaged save is repaired and the repaired version is written back', () => {
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(withValue('settings.reminders.hour', 99)));
    const { timer, saves } = open(store);
    expect(saves.loaded).toEqual({ fresh: false, repaired: true, future: false, repairs: ['settings.reminders.hour'] });
    expect(saves.data.settings.reminders.hour).toBe(20);
    timer.runAll();
    expect(JSON.parse(store.values.get(KEY)!).settings.reminders.hour).toBe(20);
  });

  it('garbage in storage gives a fresh save', () => {
    const store = memoryStore();
    store.values.set(KEY, '<html>');
    const { saves } = open(store);
    expect(saves.loaded).toEqual({ fresh: true, repaired: true, future: false, repairs: ['$'] });
    expect(saves.data).toEqual(newSave(NOW, seededRandom(21)));
  });

  it('a save from a newer version is kept untouched under <key>.future and a fresh save is used', () => {
    const store = memoryStore();
    const future = JSON.stringify({ ...busySave(), v: 2, somethingNew: [1, 2, 3] });
    store.values.set(KEY, future);
    const { timer, saves } = open(store);
    expect(saves.loaded).toEqual({ fresh: true, repaired: false, future: true, repairs: [] });
    expect(saves.data).toEqual(newSave(NOW, seededRandom(21)));
    expect(store.values.get(`${KEY}.future`)).toBe(future);

    timer.runAll();
    saves.update((save) => (save.stats.sessions += 1));
    saves.flush();
    expect(store.values.get(`${KEY}.future`)).toBe(future);
    expect(JSON.parse(store.values.get(KEY)!).v).toBe(1);
  });

  it('erase starts the game over at once, in the same object, and drops a kept newer save', () => {
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(busySave()));
    store.values.set(`${KEY}.future`, '{"v":2}');
    const { timer, saves, advance } = open(store);
    const data = saves.data;
    const oldId = data.playerId;
    saves.update((save) => (save.stats.undos += 1));
    advance(5000);

    saves.erase();
    expect(saves.data).toBe(data);
    expect(data.playerId).not.toBe(oldId);
    expect(data.createdAt).toBe(NOW + 5000);
    expect(data.daily.results).toEqual({});
    expect(data.cosmetics).toEqual({ owned: ['amber'], equipped: 'amber' });
    expectValid(data);
    expect(store.writes).toHaveLength(1);
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(data);
    expect(store.values.has(`${KEY}.future`)).toBe(false);

    timer.runAll();
    expect(store.writes).toHaveLength(1);
  });

  // ui-1: erasing switched anonymous statistics back on and dropped high contrast, large text, reduced motion and sound.
  it('erase keeps what the player told the game about themselves, in memory and in storage', () => {
    const store = memoryStore();
    const before = aboutThePlayer(busySave());
    store.values.set(KEY, JSON.stringify(before));
    const { saves } = open(store);

    saves.erase();
    for (const save of [saves.data, JSON.parse(store.values.get(KEY)!) as SaveData]) {
      expect(save.settings).toEqual(before.settings);
      expect(save.settings.analytics).toBe(false);
      expect(save.reminders).toEqual(before.reminders);
      expect(save.wellbeing).toEqual({ lastSurveyAt: before.wellbeing.lastSurveyAt, answers: [] });
      expect(save.firstSource).toBe('share_daily');
      expect(save.streak.current).toBe(0);
      expect(save.ab).toEqual({});
    }

    const reloaded = open(store);
    expect(reloaded.saves.loaded).toEqual({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(reloaded.saves.data).toEqual(saves.data);
  });

  it('erasing twice gives two different players and still keeps the settings', () => {
    const { saves } = open();
    saves.update((save) => (save.settings.textSize = 'large'));
    saves.erase();
    const first = saves.data.playerId;
    saves.erase();
    expect(saves.data.playerId).not.toBe(first);
    expect(saves.data.settings.textSize).toBe('large');
  });

  it('reports storage the browser refused', () => {
    const { saves, timer } = open(memoryStore({ persistent: false }));
    expect(saves.persistent).toBe(false);
    saves.update((save) => (save.stats.sessions = 1));
    timer.runAll();
    expect(saves.data.stats.sessions).toBe(1);
    expect(saves.persistent).toBe(false);
  });

  it('reports a write that failed, and tries again at the next flush', () => {
    const store = memoryStore({ accept: false });
    const { saves, timer } = open(store);
    expect(saves.persistent).toBe(true);
    timer.runAll();
    expect(saves.persistent).toBe(false);
    saves.flush();
    expect(store.writes).toHaveLength(2);
  });

  it('a store that throws never interrupts play', () => {
    const broken = {
      persistent: true,
      get: (): string | null => {
        throw new Error('SecurityError');
      },
      set: (): boolean => {
        throw new Error('QuotaExceededError');
      },
      remove: (): void => {
        throw new Error('SecurityError');
      },
    };
    const timer = manualScheduler();
    const saves = createSaveStore(broken, () => NOW, seededRandom(1), timer.schedule);
    expect(saves.loaded.fresh).toBe(true);
    expect(() => {
      saves.update((save) => (save.stats.sessions = 1));
      timer.runAll();
      saves.flush();
      saves.erase();
    }).not.toThrow();
    expect(saves.persistent).toBe(false);
  });

  it('by default the write is scheduled with setTimeout, 250 ms later', () => {
    vi.useFakeTimers();
    const store = memoryStore();
    store.values.set(KEY, JSON.stringify(busySave()));
    const saves = createSaveStore(store, () => NOW, seededRandom(1));
    saves.update((save) => (save.stats.undos += 1));
    vi.advanceTimersByTime(249);
    expect(store.writes).toHaveLength(0);
    saves.update((save) => (save.stats.undos += 1));
    vi.advanceTimersByTime(1);
    expect(store.writes).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(store.writes).toHaveLength(1);
  });
});

describe('erasedSave', () => {
  const LATER = NOW + 5000;
  const KEPT = ['settings', 'reminders', 'wellbeing', 'firstSource'] as const;

  it('the save it is tested on differs from a new one in every kept field and in every section of progress', () => {
    const before = aboutThePlayer(busySave());
    const blank = newSave(LATER, seededRandom(5));
    for (const [name, value] of Object.entries(before.settings)) expect(value, name).not.toEqual(blank.settings[name as keyof SaveData['settings']]);
    for (const [name, value] of Object.entries(before.settings.reminders)) expect(value, name).not.toBe(blank.settings.reminders[name as 'enabled' | 'hour' | 'minute']);
    for (const [name, value] of Object.entries(before.reminders)) expect(value, name).not.toBeNull();
    expect(before.wellbeing.lastSurveyAt).not.toBeNull();
    expect(before.firstSource).not.toBe(blank.firstSource);
    for (const name of Object.keys(blank) as Array<keyof SaveData>) {
      if (name !== 'v') expect(before[name], name).not.toEqual(blank[name]);
    }
  });

  it('keeps every setting, the record of the reminder offer, the time of the last wellbeing question and the first source', () => {
    const before = aboutThePlayer(busySave());
    const after = erasedSave(before, LATER, seededRandom(5));
    expect(after.settings).toEqual({
      sound: false,
      ambience: false,
      haptics: false,
      contrast: 'high',
      textSize: 'large',
      reduceMotion: true,
      analytics: false,
      reminders: { enabled: true, hour: 7, minute: 30 },
    });
    expect(after.reminders).toEqual({ promptedAt: NOW - 3 * DAY, decision: 'accepted', lastNotifiedNight: 9 });
    expect(after.wellbeing.lastSurveyAt).toBe(NOW - DAY);
    expect(after.firstSource).toBe('share_daily');
  });

  it('everything else is exactly as in a new save: player id, first night, dailies, streak, chapter, Night Watch, glass, statistics, answers, experiments', () => {
    const before = aboutThePlayer(busySave());
    const after = erasedSave(before, LATER, seededRandom(5));
    const blank = newSave(LATER, seededRandom(5));
    for (const name of Object.keys(blank) as Array<keyof SaveData>) {
      if (!(KEPT as readonly string[]).includes(name)) expect(after[name], name).toEqual(blank[name]);
    }
    expect(after.wellbeing.answers).toEqual([]);
    expect(Object.keys(after)).toEqual(Object.keys(blank));
    expect(after.createdAt).toBe(LATER);
    expect(after.playerId).not.toBe(before.playerId);
    expect(after.watch.seedBase).not.toBe(before.watch.seedBase);
    expect(after.watch.challenge).toBeNull();
    expect(after.ab).toEqual({});
    expectValid(after);
  });

  it('a player who declined the reminder is not offered it again after erasing and relighting three nights', () => {
    const before = busySave();
    before.settings.reminders.enabled = false;
    before.reminders = { promptedAt: NOW - 3 * DAY, decision: 'declined', lastNotifiedNight: null };
    const after = erasedSave(before, LATER, seededRandom(5));
    for (let night = 1; night <= 3; night++) {
      recordDaily(after, { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1000, lanterns: 2, cells: 9, path: [0], nowMs: LATER }, DEFAULT_TUNABLES.streak);
    }
    expect(shouldOfferReminder(after, DEFAULT_TUNABLES.reminders, 'best_effort', 'default')).toBe(false);
  });

  it('erasing a new save changes nothing but the player', () => {
    const before = newSave(NOW, seededRandom(4));
    const after = erasedSave(before, NOW, seededRandom(5));
    expect(after).toEqual(newSave(NOW, seededRandom(5)));
  });

  it('shares nothing with the save it was made from', () => {
    const before = aboutThePlayer(busySave());
    const snapshot = JSON.stringify(before);
    const after = erasedSave(before, LATER, seededRandom(5));
    after.settings.sound = true;
    after.settings.reminders.hour = 12;
    after.reminders.decision = null;
    after.wellbeing.lastSurveyAt = null;
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  // fixcheck-stale-1: an erase in a stale copy wrote that copy's older record of the reminder offer
  // and its older reminder over what the other copy had stored, so the one-time offer came back.
  describe('in a stale copy, given the save another copy stored since', () => {
    /** The other copy's save: it made the offer and had it declined, switched the reminder off at 06:30, asked the question later, and differs in every other setting too. */
    function otherCopy(): SaveData {
      const stored = aboutThePlayer(busySave());
      stored.settings = { sound: true, ambience: true, haptics: true, contrast: 'normal', textSize: 'standard', reduceMotion: false, analytics: true, reminders: { enabled: false, hour: 6, minute: 30 } };
      stored.reminders = { promptedAt: NOW - 2 * DAY, decision: 'declined', lastNotifiedNight: null };
      stored.wellbeing = { lastSurveyAt: NOW, answers: [] };
      stored.firstSource = 'share_game';
      return stored;
    }

    it('takes the reminder and the record of its offer from there, and every other setting and the first source from this copy', () => {
      const before = aboutThePlayer(busySave());
      const stored = otherCopy();
      const after = erasedSave(before, LATER, seededRandom(5), stored);
      expect(after.settings).toEqual({ ...before.settings, reminders: { enabled: false, hour: 6, minute: 30 } });
      expect(after.reminders).toEqual({ promptedAt: NOW - 2 * DAY, decision: 'declined', lastNotifiedNight: null });
      expect(after.wellbeing).toEqual({ lastSurveyAt: NOW, answers: [] });
      expect(after.firstSource).toBe('share_daily');
    });

    it('everything else is a new save, as from a copy that is not stale', () => {
      const before = aboutThePlayer(busySave());
      const after = erasedSave(before, LATER, seededRandom(5), otherCopy());
      const blank = newSave(LATER, seededRandom(5));
      for (const name of Object.keys(blank) as Array<keyof SaveData>) {
        if (!(KEPT as readonly string[]).includes(name)) expect(after[name], name).toEqual(blank[name]);
      }
      expectValid(after);
    });

    it.each([
      // this copy's time of the last wellbeing question, the stored one, the one kept
      [NOW - DAY, NOW, NOW],
      [NOW, NOW - DAY, NOW],
      [null, NOW - DAY, NOW - DAY],
      [NOW - DAY, null, NOW - DAY],
      [null, null, null],
    ])('keeps the later time of the last wellbeing question: here %s, stored %s, kept %s', (here, there, kept) => {
      const before = aboutThePlayer(busySave());
      before.wellbeing.lastSurveyAt = here;
      const stored = otherCopy();
      stored.wellbeing.lastSurveyAt = there;
      expect(erasedSave(before, LATER, seededRandom(5), stored).wellbeing.lastSurveyAt).toBe(kept);
    });

    it('shares nothing with the stored save either', () => {
      const stored = otherCopy();
      const snapshot = JSON.stringify(stored);
      const after = erasedSave(aboutThePlayer(busySave()), LATER, seededRandom(5), stored);
      after.settings.reminders.hour = 12;
      after.reminders.decision = 'accepted';
      expect(JSON.stringify(stored)).toBe(snapshot);
    });
  });
});

describe('createSaveStore: two copies of the game on one device', () => {
  const lightNight = (night: number) => (save: SaveData) => {
    recordDaily(save, { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 30_000, lanterns: 4, cells: 20, path: [0, 1, 2], nowMs: NOW }, DEFAULT_TUNABLES.streak);
  };

  /** A copy of the game over `store`, counting how often it was told that it is stale. */
  function copy(store: MemoryStore, seed: number) {
    const timer = manualScheduler();
    const saves = createSaveStore(store, () => NOW, seededRandom(seed), timer.schedule);
    const told = { times: 0 };
    saves.onStale(() => {
      told.times += 1;
    });
    return { saves, timer, told };
  }

  function seeded(options?: Parameters<typeof memoryStore>[0]): MemoryStore {
    const store = memoryStore(options);
    store.values.set(KEY, JSON.stringify(busySave()));
    return store;
  }

  // app-1, platform-1: tab B open, tab A lights a night, tab B is hidden and writes its old copy over A's.
  it('a copy that was only looked at does not write over a night lit in another copy', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);

    a.saves.update(lightNight(10));
    a.saves.flush();
    const lit = store.values.get(KEY)!;
    expect(JSON.parse(lit).streak).toMatchObject({ current: 10, lastNight: 10 });

    // What hiding a page does: the play time is committed, then the save is flushed.
    b.saves.update((save) => addPlayTime(save, 3_656, NOW));
    b.saves.flush();
    expect(store.values.get(KEY)).toBe(lit);
    expect(b.saves.isStale()).toBe(true);
    expect(b.told.times).toBe(1);
    expect(a.saves.isStale()).toBe(false);
    expect(a.told.times).toBe(0);

    const next = copy(store, 3);
    expect(next.saves.loaded).toEqual({ fresh: false, repaired: false, future: false, repairs: [] });
    expect(next.saves.data).toEqual(a.saves.data);
    expect(next.saves.data.daily.results['10']).toBeDefined();
  });

  it('the scheduled write of a stale copy is refused as well', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.timer.runAll();
    const lit = store.values.get(KEY)!;

    b.saves.update((save) => (save.daily.progress = { levelId: 'daily-10', path: [0, 1, 2], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 900 }));
    expect(b.told.times).toBe(0);
    b.timer.runAll();
    expect(store.values.get(KEY)).toBe(lit);
    expect(b.told.times).toBe(1);
    expect(b.saves.isStale()).toBe(true);
  });

  it('asking tells at once, before anything was written; the listener runs once however often it is asked', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    expect(b.saves.isStale()).toBe(false);
    a.saves.update(lightNight(10));
    expect(b.saves.isStale()).toBe(false);
    a.saves.flush();

    expect(b.saves.isStale()).toBe(true);
    expect(b.told.times).toBe(1);
    for (let i = 0; i < 5; i++) expect(b.saves.isStale()).toBe(true);
    b.saves.flush();
    expect(b.told.times).toBe(1);
  });

  it('a stale copy goes on being played in memory and never writes, now or later', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.saves.flush();
    const lit = store.values.get(KEY)!;
    const writesSoFar = store.writes.length;

    b.saves.update((save) => (save.stats.undos += 1));
    b.timer.runAll();
    expect(b.saves.isStale()).toBe(true);
    const undos = b.saves.data.stats.undos;
    for (let i = 0; i < 20; i++) {
      b.saves.update((save) => (save.stats.undos += 1));
      b.timer.runAll();
      b.saves.flush();
    }
    expect(b.saves.data.stats.undos).toBe(undos + 20);
    expect(b.timer.pending).toHaveLength(0);
    expect(store.values.get(KEY)).toBe(lit);
    expect(store.writes).toHaveLength(writesSoFar);
    expect(b.told.times).toBe(1);

    // Still stale after the other copy's text is gone: its memory is older than what was saved.
    store.values.delete(KEY);
    b.saves.update((save) => (save.stats.undos += 1));
    b.saves.flush();
    expect(b.saves.isStale()).toBe(true);
    expect(store.values.has(KEY)).toBe(false);
  });

  it('a stale copy reports storage as it is: staleness is not a failed write', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.saves.flush();
    b.saves.update((save) => (save.stats.undos += 1));
    b.saves.flush();
    expect(b.saves.isStale()).toBe(true);
    expect(b.saves.persistent).toBe(true);
  });

  it('the copy that saved last is not stale, and the two can take turns only until one falls behind', () => {
    const store = seeded();
    const a = copy(store, 1);
    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();
    const b = copy(store, 2);
    b.saves.update((save) => (save.stats.hints += 1));
    b.saves.flush();
    expect(b.saves.isStale()).toBe(false);
    expect(a.saves.isStale()).toBe(true);
    expect(JSON.parse(store.values.get(KEY)!).stats).toMatchObject({ undos: busySave().stats.undos + 1, hints: busySave().stats.hints + 1 });
  });

  it('one copy alone is never stale, whatever it does', () => {
    const store = seeded();
    const a = copy(store, 1);
    for (let i = 0; i < 30; i++) {
      a.saves.update((save) => (save.stats.undos += 1));
      if (i % 3 === 0) a.timer.runAll();
      if (i % 7 === 0) a.saves.flush();
      expect(a.saves.isStale()).toBe(false);
    }
    a.saves.flush();
    expect(JSON.parse(store.values.get(KEY)!).stats.undos).toBe(busySave().stats.undos + 30);
    expect(a.told.times).toBe(0);
  });

  it('a first visit in two tabs at once: the second copy does not replace the first player', () => {
    const store = memoryStore();
    const a = copy(store, 1);
    const b = copy(store, 2);
    expect(a.saves.loaded.fresh && b.saves.loaded.fresh).toBe(true);
    a.timer.runAll();
    const first = store.values.get(KEY)!;
    b.timer.runAll();
    expect(store.values.get(KEY)).toBe(first);
    expect(JSON.parse(first).playerId).toBe(a.saves.data.playerId);
    expect(b.saves.isStale()).toBe(true);
    expect(b.told.times).toBe(1);
  });

  it('a first visit, a repaired save and an unreadable save still get their first write', () => {
    const fresh = copy(memoryStore(), 1);
    fresh.timer.runAll();
    expect(fresh.saves.isStale()).toBe(false);

    const damaged = memoryStore();
    damaged.values.set(KEY, JSON.stringify(withValue('settings.reminders.hour', 99)));
    const repaired = copy(damaged, 1);
    repaired.timer.runAll();
    expect(JSON.parse(damaged.values.get(KEY)!).settings.reminders.hour).toBe(20);
    expect(repaired.saves.isStale()).toBe(false);

    const garbage = memoryStore();
    garbage.values.set(KEY, '<html>');
    const replaced = copy(garbage, 1);
    replaced.timer.runAll();
    expect(JSON.parse(garbage.values.get(KEY)!).playerId).toBe(replaced.saves.data.playerId);
    expect(replaced.saves.isStale()).toBe(false);
    expect(fresh.told.times + repaired.told.times + replaced.told.times).toBe(0);
  });

  it('a newer version of the game saving in another copy makes this one stale too', () => {
    const store = seeded();
    const old = copy(store, 1);
    const newer = JSON.stringify({ ...busySave(), v: 2, somethingNew: true });
    store.values.set(KEY, newer);
    old.saves.update((save) => (save.stats.undos += 1));
    old.saves.flush();
    expect(store.values.get(KEY)).toBe(newer);
    expect(old.saves.isStale()).toBe(true);
  });

  it.each([
    ['removed', (store: MemoryStore) => store.values.delete(KEY)],
    ['emptied', (store: MemoryStore) => store.values.set(KEY, '')],
  ])('storage cleared under a copy (the key %s) is not staleness: the save is written again', (_name, clear) => {
    const store = seeded();
    const a = copy(store, 1);
    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();

    clear(store);
    expect(a.saves.isStale()).toBe(false);
    a.saves.flush();
    expect(store.values.get(KEY) || null).toBeNull();

    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();
    expect(a.saves.isStale()).toBe(false);
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(a.saves.data);
    expect(a.told.times).toBe(0);
  });

  it('a failed write is not staleness when the store keeps the refused text in memory', () => {
    const store = seeded({ accept: false });
    const a = copy(store, 1);
    for (let i = 0; i < 3; i++) {
      a.saves.update((save) => (save.stats.undos += 1));
      a.timer.runAll();
      a.saves.flush();
      expect(a.saves.persistent).toBe(false);
      expect(a.saves.isStale()).toBe(false);
    }
    expect(JSON.parse(store.values.get(KEY)!).stats.undos).toBe(busySave().stats.undos + 3);
    expect(a.told.times).toBe(0);
  });

  it('a failed write is not staleness when the old text stays in storage, and the save goes through once storage accepts again', () => {
    const full = { on: true };
    const store = seeded();
    const quota: MemoryStore = {
      ...store,
      set: (key, value) => (full.on ? false : store.set(key, value)),
    };
    const a = copy(quota, 1);
    const stored = store.values.get(KEY)!;
    for (let i = 0; i < 3; i++) {
      a.saves.update((save) => (save.stats.undos += 1));
      a.timer.runAll();
      a.saves.flush();
      expect(store.values.get(KEY)).toBe(stored);
      expect(a.saves.persistent).toBe(false);
      expect(a.saves.isStale()).toBe(false);
    }

    full.on = false;
    a.saves.flush();
    expect(JSON.parse(store.values.get(KEY)!).stats.undos).toBe(busySave().stats.undos + 3);
    expect(a.saves.persistent).toBe(true);
    expect(a.saves.isStale()).toBe(false);
    expect(a.told.times).toBe(0);
  });

  it('while its own writes fail, a copy still notices that another one saved', () => {
    const store = seeded();
    const quota: MemoryStore = { ...store, set: () => false };
    const a = copy(quota, 1);
    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();
    expect(a.saves.isStale()).toBe(false);

    const b = copy(store, 2);
    b.saves.update(lightNight(10));
    b.saves.flush();
    expect(a.saves.isStale()).toBe(true);
    expect(a.told.times).toBe(1);
  });

  it('a memory store is never stale, even if what it returns changes', () => {
    const store = seeded({ persistent: false });
    const a = copy(store, 1);
    store.values.set(KEY, JSON.stringify({ ...busySave(), lastSeenAt: NOW + 1 }));
    expect(a.saves.isStale()).toBe(false);
    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();
    expect(a.saves.isStale()).toBe(false);
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(a.saves.data);
    expect(a.told.times).toBe(0);
  });

  it('erase on a stale copy is the player\'s wish: it writes over what is stored, and the copy is no longer stale', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.saves.flush();
    b.saves.update((save) => (save.settings.contrast = 'normal'));
    b.saves.flush();
    expect(b.saves.isStale()).toBe(true);

    b.saves.erase();
    expect(b.saves.isStale()).toBe(false);
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(b.saves.data);
    expect(b.saves.data.daily.results).toEqual({});
    expect(b.saves.data.settings.contrast).toBe('normal');

    b.saves.update((save) => (save.ftue.boardsDone = 1));
    expect(b.timer.pending).toHaveLength(1);
    b.timer.runAll();
    expect(JSON.parse(store.values.get(KEY)!).ftue.boardsDone).toBe(1);
    expect(b.saves.isStale()).toBe(false);
    expect(b.told.times).toBe(1);

    // The other copy now holds the erased player's nights: it must not bring them back.
    a.saves.update((save) => (save.stats.undos += 1));
    a.saves.flush();
    expect(JSON.parse(store.values.get(KEY)!)).toEqual(b.saves.data);
    expect(a.saves.isStale()).toBe(true);
    expect(a.told.times).toBe(1);
  });

  // fixcheck-stale-1: the erase took everything it keeps from the stale copy's older picture.
  describe('erase on a stale copy keeps what the other copy stored about the reminder and the last question', () => {
    /** The store with a save in which no reminder offer was made yet, the reminder is off at 20:00 and the question was asked a day ago. */
    function beforeTheOffer(): MemoryStore {
      const store = memoryStore();
      const save = busySave();
      save.reminders = { promptedAt: null, decision: null, lastNotifiedNight: null };
      save.settings.reminders = { enabled: false, hour: 20, minute: 0 };
      save.wellbeing.lastSurveyAt = NOW - DAY;
      store.values.set(KEY, JSON.stringify(save));
      return store;
    }
    const stored = (store: MemoryStore): SaveData => JSON.parse(store.values.get(KEY)!) as SaveData;

    it('the reminder offer the other copy made and had answered: it is kept, so it is not made again', () => {
      const store = beforeTheOffer();
      const a = copy(store, 1);
      const b = copy(store, 2);
      // B shows the offer, which is written at once, and the player answers "Not now" there.
      b.saves.update((save) => recordReminderPrompt(save, NOW));
      b.saves.flush();
      b.saves.update((save) => recordReminderDecision(save, 'declined', NOW + 5000));
      b.saves.flush();
      const fromB = stored(store).reminders;
      expect(fromB).toEqual({ promptedAt: NOW + 5000, decision: 'declined', lastNotifiedNight: null });
      expect(a.saves.data.reminders).toEqual({ promptedAt: null, decision: null, lastNotifiedNight: null });

      // A has not asked whether it is stale yet: the erase finds out by itself.
      a.saves.erase();
      expect(a.saves.isStale()).toBe(false);
      expect(a.saves.data.reminders).toEqual(fromB);
      expect(stored(store).reminders).toEqual(fromB);
      expect(stored(store).playerId).toBe(a.saves.data.playerId);

      // The new player lights three dailies: the offer is not made again.
      for (let night = 1; night <= 3; night++) a.saves.update(lightNight(night));
      expect(shouldOfferReminder(a.saves.data, DEFAULT_TUNABLES.reminders, 'best_effort', 'default')).toBe(false);
    });

    it.each([
      ['switched on at 06:30', { enabled: true, hour: 6, minute: 30 }],
      ['moved to 05:45, still off', { enabled: false, hour: 5, minute: 45 }],
      ['switched on, at the same time', { enabled: true, hour: 20, minute: 0 }],
    ])('the reminder the other copy %s: kept as stored there, while every other setting is this copy\'s', (_, reminder) => {
      const store = beforeTheOffer();
      const a = copy(store, 1);
      a.saves.update((save) => (save.settings.textSize = 'standard'));
      const b = copy(store, 2);
      b.saves.update((save) => {
        save.settings.reminders = { ...reminder };
        save.settings.sound = true;
      });
      b.saves.flush();
      expect(a.saves.isStale()).toBe(true);

      a.saves.erase();
      for (const save of [a.saves.data, stored(store)]) {
        expect(save.settings).toEqual({ ...busySave().settings, textSize: 'standard', reminders: reminder });
        expect(save.settings.sound).toBe(false);
      }
    });

    it.each([
      ['the other copy asked it later', NOW - DAY, NOW, NOW],
      ['this copy asked it later', NOW, NOW - DAY, NOW],
    ])('the last wellbeing question: %s, and the later time is kept', (_, here, there, kept) => {
      const store = beforeTheOffer();
      const a = copy(store, 1);
      const b = copy(store, 2);
      b.saves.update((save) => recordSurveyShown(save, there));
      b.saves.update((save) => (save.stats.undos += 1));
      b.saves.flush();
      expect(a.saves.isStale()).toBe(true);
      // A stale copy is still played in memory.
      a.saves.update((save) => recordSurveyShown(save, here));

      a.saves.erase();
      expect(a.saves.data.wellbeing.lastSurveyAt).toBe(kept);
      expect(stored(store).wellbeing.lastSurveyAt).toBe(kept);
    });

    it.each([
      ['text that is not a save', 'not a save'],
      ['a save from a newer version', JSON.stringify({ v: SAVE_VERSION + 1, settings: { reminders: { enabled: true, hour: 6, minute: 30 } } })],
    ])('where storage holds %s, everything kept is this copy\'s', (_, text) => {
      const store = memoryStore();
      store.values.set(KEY, JSON.stringify(busySave()));
      const a = copy(store, 1);
      store.values.set(KEY, text);
      expect(a.saves.isStale()).toBe(true);

      a.saves.erase();
      const before = busySave();
      for (const save of [a.saves.data, stored(store)]) {
        expect(save.settings).toEqual(before.settings);
        expect(save.reminders).toEqual(before.reminders);
        expect(save.wellbeing.lastSurveyAt).toBe(before.wellbeing.lastSurveyAt);
      }
    });

    it('a copy that is not stale erases from its own picture, also with a change it has not written yet', () => {
      const store = beforeTheOffer();
      const a = copy(store, 1);
      a.saves.update((save) => recordReminderPrompt(save, NOW + HOUR));
      a.saves.update((save) => recordSurveyShown(save, NOW - 2 * DAY));
      expect(stored(store).reminders.promptedAt).toBeNull();

      a.saves.erase();
      expect(stored(store).reminders).toEqual({ promptedAt: NOW + HOUR, decision: null, lastNotifiedNight: null });
      expect(stored(store).wellbeing.lastSurveyAt).toBe(NOW - 2 * DAY);
      expect(a.told.times).toBe(0);
    });
  });

  it('after an erase a copy can fall behind again, and is told again', () => {
    const store = seeded();
    const b = copy(store, 2);
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.saves.flush();
    expect(b.saves.isStale()).toBe(true);
    b.saves.erase();
    expect(b.told.times).toBe(1);

    const c = copy(store, 3);
    c.saves.update(lightNight(1));
    c.saves.flush();
    expect(b.saves.isStale()).toBe(true);
    expect(b.told.times).toBe(2);
  });

  it('every listener is told; one added after the copy went stale is not', () => {
    const store = seeded();
    const b = copy(store, 2);
    const also = { times: 0 };
    b.saves.onStale(() => {
      also.times += 1;
    });
    const a = copy(store, 1);
    a.saves.update(lightNight(10));
    a.saves.flush();
    expect(b.saves.isStale()).toBe(true);
    expect([b.told.times, also.times]).toEqual([1, 1]);

    const late = { times: 0 };
    b.saves.onStale(() => {
      late.times += 1;
    });
    expect(b.saves.isStale()).toBe(true);
    expect(late.times).toBe(0);
  });

  it('a store that cannot be read is never stale and never interrupts play', () => {
    const blind = {
      persistent: true,
      get: (): string | null => {
        throw new Error('SecurityError');
      },
      set: (): boolean => true,
      remove: (): void => {},
    };
    const saves = createSaveStore(blind, () => NOW, seededRandom(1), manualScheduler().schedule);
    saves.update((save) => (save.stats.sessions = 1));
    saves.flush();
    expect(saves.isStale()).toBe(false);
  });
});
