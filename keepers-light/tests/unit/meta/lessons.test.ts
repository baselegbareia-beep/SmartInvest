import { afterAll, describe, expect, it } from 'vitest';
import { GAME, type Mechanic } from '../../../src/config/game';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import type { SaveData } from '../../../src/contracts/save';
import { createLevelSource } from '../../../src/core/levelSource';
import { mechanicsOf } from '../../../src/core/rules';
import type { Level } from '../../../src/core/types';
import { lessonCap, lessonNight, lessonsDue, MAX_LESSONS_AFTER_FIRST_NIGHT, MAX_LESSONS_BEFORE_PUZZLE } from '../../../src/meta/lessons';
import { discover, recordDaily } from '../../../src/meta/progress';
import { newSave } from '../../../src/meta/save';
import { DAY, seededRandom } from './helpers';

/**
 * The decision is tried on the nights as they are stored, so that what a player is given follows
 * the real calendar: fog from night 8, mirrors from 15, bridges from 22, all three on night 35.
 */
const levels = createLevelSource();
afterAll(() => levels.dispose());

const START = GAME.launchEpochUtcMs;
const noon = (night: number): number => START + (night - 1) * DAY + DAY / 2;

function newcomer(): SaveData {
  return newSave(START, seededRandom(7));
}

function knowing(...mechanics: Mechanic[]): SaveData {
  const save = newcomer();
  for (const mechanic of mechanics) discover(save, mechanic, START);
  return save;
}

function due(save: SaveData, night: number): Mechanic[] {
  return lessonsDue(save, levels.daily(night), night);
}

/** What the game does when a board with mechanics is put before the player: each note, confirmed, makes its mechanic met. */
function meet(save: SaveData, level: Level, night: number): void {
  for (const mechanic of mechanicsOf(level)) discover(save, mechanic, noon(night));
}

function light(save: SaveData, level: Level, night: number): void {
  recordDaily(
    save,
    { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 30_000, lanterns: level.lanterns.length, cells: level.grade.cells, path: level.solution, nowMs: noon(night) },
    DEFAULT_TUNABLES.streak,
  );
}

describe('lessonsDue (plan-2: a late joiner meets one mechanic at a time)', () => {
  it('the nights this is tried on carry what the calendar says', () => {
    const carried = (night: number): string => mechanicsOf(levels.daily(night)).join('+');
    expect([7, 8, 9, 15, 16, 18, 22, 23, 25, 29, 35].map(carried)).toEqual([
      '',
      'fog',
      'fog',
      'mirror',
      'mirror',
      'mirror+fog',
      'bridge',
      'bridge',
      'fog+bridge',
      'mirror',
      'mirror+fog+bridge',
    ]);
  });

  it('a player who is there from the first week never gets one: every mechanic is met on its own night', () => {
    const save = newcomer();
    for (let night = 1; night <= 60; night++) {
      const level = levels.daily(night);
      expect(lessonsDue(save, level, night), `night ${night}`).toEqual([]);
      meet(save, level, night);
      light(save, level, night);
      expect(lessonsDue(save, level, night), `night ${night}, lit`).toEqual([]);
    }
    expect(Object.keys(save.discoveries).sort()).toEqual(['bridge', 'fog', 'mirror']);
  });

  it("on a mechanic's own first night there is none: that night's puzzle is the lesson", () => {
    expect(due(newcomer(), GAME.mechanicDebutNight.mirror)).toEqual([]);
    expect(due(newcomer(), GAME.mechanicDebutNight.fog)).toEqual([]);
    expect(due(newcomer(), GAME.mechanicDebutNight.bridge)).toEqual([]);
    // Night 22 brings bridges alone; a puzzle that brought an older mechanic with them would ask for that one.
    const both: Level = { ...levels.daily(22), mirrors: levels.daily(26).mirrors };
    expect(mechanicsOf(both)).toEqual(['mirror', 'bridge']);
    expect(lessonsDue(newcomer(), both, 22)).toEqual(['mirror']);
  });

  it("a newcomer is given the mechanics of tonight's puzzle, in the order they were introduced", () => {
    expect(due(newcomer(), 7)).toEqual([]);
    expect(due(newcomer(), 9)).toEqual(['fog']);
    expect(due(newcomer(), 16)).toEqual(['mirror']);
    expect(due(newcomer(), 18)).toEqual(['fog', 'mirror']);
    expect(due(newcomer(), 23)).toEqual(['bridge']);
    expect(due(newcomer(), 25)).toEqual(['fog', 'bridge']);
    expect(due(newcomer(), 29)).toEqual(['mirror']);
    expect(due(newcomer(), 35)).toEqual(['fog', 'mirror', 'bridge']);
  });

  it("only for what tonight's puzzle carries: a plain night asks for nothing, whatever the player has missed", () => {
    for (let night = 1; night <= 120; night++) {
      const level = levels.daily(night);
      const asked = lessonsDue(newcomer(), level, night);
      const debutsTonight = (mechanic: Mechanic): boolean => GAME.mechanicDebutNight[mechanic] === night;
      const byDebut = (a: Mechanic, b: Mechanic): number => GAME.mechanicDebutNight[a] - GAME.mechanicDebutNight[b];
      expect(asked, `night ${night}`).toEqual(mechanicsOf(level).filter((mechanic) => !debutsTonight(mechanic)).sort(byDebut));
    }
  });

  it('a player who knows mirrors is given the others only', () => {
    const save = knowing('mirror');
    expect(due(save, 9)).toEqual(['fog']);
    expect(due(save, 29)).toEqual([]);
    expect(due(save, 18)).toEqual(['fog']);
    expect(due(save, 25)).toEqual(['fog', 'bridge']);
    expect(due(save, 35)).toEqual(['fog', 'bridge']);
    expect(due(knowing('mirror', 'bridge'), 35)).toEqual(['fog']);
    expect(due(knowing('fog', 'bridge'), 35)).toEqual(['mirror']);
    expect(due(knowing('mirror', 'fog', 'bridge'), 35)).toEqual([]);
  });

  it("none once tonight's puzzle is lit", () => {
    const save = newcomer();
    light(save, levels.daily(35), 35);
    expect(due(save, 35)).toEqual([]);
    // Another night's result changes nothing for tonight.
    expect(due(save, 36)).toEqual(lessonsDue(newcomer(), levels.daily(36), 36));
  });

  it("none while a line of tonight's puzzle is in progress; a line that never left the keeper is not one", () => {
    const level = levels.daily(35);
    const save = newcomer();
    const line = { levelId: level.id, undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 4000 };
    save.daily.progress = { ...line, path: level.solution.slice(0, 3) };
    expect(due(save, 35)).toEqual([]);

    // A hint asked for before the first move is stored with the keeper alone.
    save.daily.progress = { ...line, hints: 1, moves: 0, path: [level.start] };
    expect(due(save, 35)).toEqual(['fog', 'mirror', 'bridge']);

    // A line left over from another night is not tonight's.
    save.daily.progress = { ...line, levelId: levels.daily(34).id, path: [0, 1, 2] };
    expect(due(save, 35)).toEqual(['fog', 'mirror', 'bridge']);
  });

  it('changes nothing in the save', () => {
    const save = newcomer();
    const before = JSON.stringify(save);
    due(save, 35);
    expect(JSON.stringify(save)).toBe(before);
  });
});

describe('lessonNight', () => {
  it("is the night the mechanic first appeared, and that night's puzzle is small and carries it", () => {
    expect([lessonNight('mirror'), lessonNight('fog'), lessonNight('bridge')]).toEqual([15, 8, 22]);
    for (const mechanic of ['mirror', 'fog', 'bridge'] as const) {
      const level = levels.daily(lessonNight(mechanic));
      expect(mechanicsOf(level), mechanic).toEqual([mechanic]);
      expect(level.w * level.h, mechanic).toBeLessThanOrEqual(20);
      expect(level.grade.tier, mechanic).not.toBe('hard');
    }
  });
});

describe('lessonCap: how many small islands one visit gives before the puzzle', () => {
  it('one in the visit that played the first night, two in a later one', () => {
    expect(lessonCap(true)).toBe(1);
    expect(lessonCap(false)).toBe(2);
    expect([MAX_LESSONS_AFTER_FIRST_NIGHT, MAX_LESSONS_BEFORE_PUZZLE]).toEqual([1, 2]);
  });
});
