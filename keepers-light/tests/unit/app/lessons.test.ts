import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { CAPTIONS, CONTROLS, HEADER, TOASTS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import type { Level } from '../../../src/core/types';
import {
  createWorld,
  mirrorBoard,
  mirrorFogBoard,
  playFirstNight,
  pondBoard,
  threeBoard,
  TONIGHT,
  veteran,
  type Fakes,
  type World,
  type WorldOptions,
} from './helpers';

/**
 * plan-2: a player who joins late meets one mechanic at a time. Before a daily puzzle that
 * carries a mechanic the player has not met, the small island on which that mechanic first
 * appeared comes first, as a lesson. The fake level source has those islands on the nights of
 * GAME.mechanicDebutNight (a mirror board, a fog board, a bridge board), as the real one does.
 */

const MIRROR_NIGHT = GAME.mechanicDebutNight.mirror;
const FOG_NIGHT = GAME.mechanicDebutNight.fog;
const BRIDGE_NIGHT = GAME.mechanicDebutNight.bridge;
const MIRROR_LESSON = `daily-${MIRROR_NIGHT}`;
const FOG_LESSON = `daily-${FOG_NIGHT}`;
const BRIDGE_LESSON = `daily-${BRIDGE_NIGHT}`;
/** The small islands in the order a newcomer meets them: by the night each mechanic first appeared. */
const LESSONS = [FOG_LESSON, MIRROR_LESSON, BRIDGE_LESSON];
const PUZZLE = `daily-${TONIGHT}`;

/** Tonight's puzzle carries a bridge, a mirror and fog, and is one of the hard ones. */
function hardWithAll(night = TONIGHT): Level {
  const level = threeBoard(`daily-${night}`);
  return { ...level, grade: { ...level.grade, tier: 'hard' } };
}

const allTonight = (fakes: Fakes): void => {
  fakes.levels.dailies[TONIGHT] = hardWithAll();
};

/** A player who finished the first night and has met nothing since, on a night whose puzzle carries all three. */
function late(more: WorldOptions = {}): World {
  return createWorld({ seed: veteran, prepare: allTonight, ...more });
}

const subtitle = (world: World): string => world.state().header.subtitle;
const controls = (world: World): string[] => world.state().play.controls.map((control) => control.id);
const hooks = (world: World): string[] => world.platform.calls.filter((call) => call.startsWith('gameplay'));

/** Everything a daily puzzle changes when it is lit. */
function kept(save: SaveData): string {
  return JSON.stringify({ daily: save.daily, streak: save.streak, chapter: save.chapter, lit: save.stats.levelsCompleted, clean: save.stats.cleanLines });
}

describe('a small island first', () => {
  it('a newcomer whose puzzle carries all three plays three lessons in order, then tonight\'s puzzle', () => {
    const world = late();

    // Fog: the note first, then the island it first appeared on.
    expect(world.view.loaded()).toEqual([LESSONS[0]]);
    expect(world.view.board).toMatchObject({ entrance: 'first', review: false, spotlight: ['fog'] });
    expect(world.sheet('discovery').discovery.id).toBe('fog');
    expect(world.view.inputEnabled).toBe(false);
    expect(subtitle(world)).toBe('A small island first · Fog');
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.inputEnabled).toBe(true);
    world.view.light();

    // Mirrors: no sheet in between but their own note.
    expect(world.view.loaded()).toEqual(LESSONS.slice(0, 2));
    expect(world.view.board).toMatchObject({ entrance: 'next', spotlight: ['mirror'] });
    expect(world.sheet('discovery').discovery.id).toBe('mirror');
    expect(subtitle(world)).toBe('A small island first · Mirrors');
    world.answer('primary');
    world.view.light();

    // Bridges.
    expect(world.view.loaded()).toEqual(LESSONS);
    expect(world.view.board).toMatchObject({ entrance: 'next', spotlight: ['bridge'] });
    expect(world.sheet('discovery').discovery.id).toBe('bridge');
    expect(subtitle(world)).toBe('A small island first · Bridges');
    world.answer('dismiss');
    world.view.light();

    // Tonight's puzzle glides in with nothing left to explain, and says that it is a hard one.
    expect(world.view.loaded()).toEqual([...LESSONS, PUZZLE]);
    expect(world.view.board).toMatchObject({ entrance: 'next', review: false, spotlight: [] });
    expect(world.state().sheet).toBeNull();
    expect(world.view.inputEnabled).toBe(true);
    expect(subtitle(world)).toBe(`Night ${TONIGHT} · Friday`);
    expect(world.state().play.caption).toMatchObject({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false });
    expect(controls(world)).toEqual(['undo', 'restart', 'hint']);
    expect(Object.keys(world.save.discoveries).sort()).toEqual(['bridge', 'fog', 'mirror']);
    expect(world.analytics.of('discovery')).toEqual([
      { id: 'fog', mode: 'lesson' },
      { id: 'mirror', mode: 'lesson' },
      { id: 'bridge', mode: 'lesson' },
    ]);

    // And it is the daily puzzle it always was.
    world.view.light();
    expect(world.sheet('daily_done').title).toBe(`Night ${TONIGHT} is lit`);
    expect(Object.keys(world.save.daily.results)).toEqual([String(TONIGHT)]);
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'daily', id: PUZZLE, mechanics: 'bridge+fog+mirror' });
  });

  it('looks like a board of its own: its line in the header, one calm caption at the keeper, and a quiet way past it', () => {
    const world = late();
    world.answer('primary');
    const state = world.state();
    expect(state.bare).toBe(false);
    expect(state.tab).toBe('tonight');
    expect(state.header.subtitle).toBe(HEADER.lesson('Fog'));
    expect(state.header.streak).toMatchObject({ nights: 0 });
    expect(state.play.hud).toEqual({ lit: 0, lanterns: 1, covered: 1, total: 3 });
    expect(state.play.caption).toEqual({ text: "This small island is for trying fog. Tonight's puzzle follows.", tone: 'calm', spoken: false, said: 0 });
    expect(state.play.controls).toEqual([
      { id: 'undo', label: 'Undo', style: 'plain', glow: false, disabled: true },
      { id: 'restart', label: 'Restart', style: 'plain', glow: false, disabled: true },
      { id: 'hint', label: 'Hint', style: 'plain', glow: false, disabled: false },
      { id: 'skip_lesson', label: "Skip to tonight's puzzle", style: 'quiet', glow: false, disabled: false },
    ]);
    expect(state.play.done).toBeNull();
    expect(state.play.result).toBeNull();
    expect(state.play.locked).toBeNull();

    // The caption is for the keeper's tile only; Undo and Restart wake with the line.
    world.view.step(1);
    expect(world.state().play.caption.text).toBe('');
    expect(world.state().play.controls.map((control) => control.disabled)).toEqual([false, false, false, false]);
    world.press('undo');
    expect(world.state().play.caption.text).toBe(CAPTIONS.lesson('fog'));

    // While it is being lit and until the next board is there, nothing is offered.
    world.view.playSolution();
    expect(world.state().play.controls).toEqual([]);
    expect(world.state().play.caption.text).toBe('');
    expect(world.state().play.result).toBeNull();
    world.view.celebrate();
    expect(subtitle(world)).toBe(HEADER.lesson('Mirrors'));
    world.answer('primary');
    expect(world.state().play.caption.text).toBe(CAPTIONS.lesson('mirrors'));
    world.view.light();
    world.answer('primary');
    expect(world.state().play.caption.text).toBe(CAPTIONS.lesson('bridges'));
    expect(controls(world)).toContain('skip_lesson');
  });

  it('only for what the player has not met: one who knows mirrors is given fog and bridges', () => {
    const world = late({
      seed: (save) => {
        veteran(save);
        save.discoveries.mirror = 1;
      },
    });
    expect(world.view.loaded()).toEqual([FOG_LESSON]);
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([FOG_LESSON, BRIDGE_LESSON]);
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([FOG_LESSON, BRIDGE_LESSON, PUZZLE]);
    expect(world.analytics.of('discovery').map((props) => props.id)).toEqual(['fog', 'bridge']);
  });

  it('only for what tonight\'s puzzle carries: a plain night and a night of mirrors alone', () => {
    const plain = createWorld({ seed: veteran });
    expect(plain.view.loaded()).toEqual([PUZZLE]);
    expect(plain.state().sheet).toBeNull();

    const mirrors = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.dailies[TONIGHT] = mirrorBoard(PUZZLE)) });
    expect(mirrors.view.loaded()).toEqual([MIRROR_LESSON]);
    mirrors.answer('primary');
    mirrors.view.light();
    expect(mirrors.view.loaded()).toEqual([MIRROR_LESSON, PUZZLE]);
    expect(mirrors.state().sheet).toBeNull();
  });

  it('not on the night a mechanic first appears: that night\'s puzzle is its own lesson', () => {
    const world = createWorld({ seed: veteran, nowMs: GAME.launchEpochUtcMs + (MIRROR_NIGHT - 1) * MS_PER_DAY + MS_PER_DAY / 2 });
    expect(world.view.loaded()).toEqual([MIRROR_LESSON]);
    expect(subtitle(world)).toContain(`Night ${MIRROR_NIGHT}`);
    expect(world.sheet('discovery').discovery.id).toBe('mirror');
    world.answer('primary');
    expect(world.analytics.last('discovery')).toEqual({ id: 'mirror', mode: 'daily' });
    expect(controls(world)).toEqual(['undo', 'restart', 'hint']);
    world.view.light();
    expect(world.sheet('daily_done').title).toBe(`Night ${MIRROR_NIGHT} is lit`);
  });

  it('not when tonight\'s puzzle is lit, and not while a line of it is in progress', () => {
    const lit = late({
      seed: (save, nowMs) => {
        veteran(save);
        save.daily.results[String(TONIGHT)] = { night: TONIGHT, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 9000, lanterns: 1, cells: 8, completedAt: nowMs };
      },
    });
    expect(lit.view.loaded()).toEqual([PUZZLE]);
    expect(lit.view.board.review).toBe(true);
    expect(lit.state().sheet).toBeNull();

    // A line drawn in another copy of the game, where the notes were never answered: the player is in the puzzle already.
    const inProgress = late({
      seed: (save) => {
        veteran(save);
        save.daily.progress = { levelId: PUZZLE, path: [0, 1, 2], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 3000 };
      },
    });
    expect(inProgress.view.loaded()).toEqual([PUZZLE]);
    expect(inProgress.view.run.line.path).toEqual([0, 1, 2]);
    expect(inProgress.sheet('discovery').discovery.id).toBe('mirror');
  });

  it('a hint asked for at the keeper of tonight\'s puzzle is no line: the lessons still come, and the hint is still counted after them', () => {
    const world = late({
      seed: (save) => {
        veteran(save);
        save.daily.progress = { levelId: PUZZLE, path: [0], undos: 0, hints: 1, attempts: 1, moves: 0, activeMs: 0 };
      },
    });
    expect(world.view.loaded()).toEqual([LESSONS[0]]);
    for (let lesson = 0; lesson < 3; lesson++) {
      world.answer('primary');
      world.view.light();
    }
    expect(world.view.loaded()).toEqual([...LESSONS, PUZZLE]);
    expect(world.view.run.hints).toBe(1);
  });

  it('a line left over from an earlier night comes before any lesson', () => {
    const world = late({
      seed: (save) => {
        veteran(save);
        save.daily.progress = { levelId: `daily-${TONIGHT - 1}`, path: [1, 0, 3], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 3000 };
      },
    });
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT - 1}`]);
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    world.answer('primary');
    // "On to tonight": tonight's puzzle carries what the player has not met.
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT - 1}`, LESSONS[0]]);
    expect(world.sheet('discovery').discovery.id).toBe('fog');
  });

  it('a small island that does not carry the mechanic would teach nothing: tonight\'s puzzle explains it itself', () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        fakes.levels.dailies[TONIGHT] = mirrorBoard(PUZZLE);
        fakes.levels.dailies[MIRROR_NIGHT] = pondBoard(`daily-${MIRROR_NIGHT}`);
      },
    });
    expect(world.view.loaded()).toEqual([PUZZLE]);
    expect(world.sheet('discovery').discovery.id).toBe('mirror');
    world.answer('primary');
    expect(world.analytics.last('discovery')).toEqual({ id: 'mirror', mode: 'daily' });
  });
});

describe('a lesson is not a daily puzzle', () => {
  it('lighting it changes nothing in the nights lit, the streak, the chapter or the statistics of boards', () => {
    const world = late({
      seed: (save) => {
        veteran(save);
        save.streak = { current: 0, best: 4, lastNight: null, freezes: 1, broken: null };
      },
    });
    const before = kept(world.save);
    const remindersTold = world.reminders.synced.length;
    const nightsLit = (): string | undefined => world.state().more.stats.find((row) => row.label === 'Nights lit')?.value;
    expect(nightsLit()).toBe('0');

    world.answer('primary');
    world.view.step(1);
    world.press('hint');
    expect(world.save.daily.progress).toBeNull();
    world.view.light();
    world.answer('primary');
    world.view.light();
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([...LESSONS, PUZZLE]);

    expect(kept(world.save)).toBe(before);
    expect(nightsLit()).toBe('0');
    expect(world.state().island.caption).toBe(createWorld({ seed: veteran }).state().island.caption);
    expect(world.state().journal.pages.map((page) => page.label)).toEqual(['Prologue']);
    expect(world.state().header.streak).toMatchObject({ nights: 0 });
    expect(world.state().badges).toEqual([]);
    for (const name of ['daily_complete', 'done_for_today_shown', 'streak_freeze_used', 'streak_repair', 'cosmetic_unlock'] as const) {
      expect(world.analytics.count(name), name).toBe(0);
    }
    expect(world.state().toast).toBeNull();
    expect(world.reminders.synced.length).toBe(remindersTold);
  });

  it('counts as play, like a first-night board: play time and levels completed', () => {
    const world = late();
    world.answer('primary');
    world.view.step(1);
    world.advance(20_000);
    world.view.play([3, 2]);
    world.view.celebrate();
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(20_000);
    expect(world.analytics.last('session_end')).toMatchObject({ levels_completed: 1, levels_started: 1 });
  });

  it('its line is not kept: a hint at the keeper and a drawn line both leave the save alone', () => {
    const world = late();
    world.answer('primary');
    world.press('hint');
    expect(world.view.run.hints).toBe(1);
    expect(world.save.daily.progress).toBeNull();
    world.view.step(1);
    world.advance(1000);
    expect(world.save.daily.progress).toBeNull();
    expect(world.save.watch.progress).toBeNull();
  });
});

describe('"Skip to tonight\'s puzzle"', () => {
  it('leaves every lesson still to come: tonight\'s puzzle loads, with the notes of what is new on it', () => {
    const world = late();
    world.answer('primary');
    const taps = world.sfx.sounds.filter((sound) => sound === 'tap').length;
    world.press('skip_lesson');

    expect(world.analytics.last('level_abandon')).toMatchObject({ mode: 'lesson', id: 'lesson-fog', reason: 'skipped', progress_pct: 0 });
    expect(world.sfx.sounds.filter((sound) => sound === 'tap')).toHaveLength(taps + 1);
    expect(world.view.loaded()).toEqual([LESSONS[0], PUZZLE]);
    expect(world.view.board).toMatchObject({ entrance: 'next', spotlight: ['mirror', 'bridge'] });
    expect(subtitle(world)).toBe(`Night ${TONIGHT} · Friday`);
    expect(world.view.inputEnabled).toBe(false);
    expect(world.sheet('discovery').discovery.id).toBe('mirror');
    world.answer('primary');
    expect(world.sheet('discovery').discovery.id).toBe('bridge');
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.inputEnabled).toBe(true);
    expect(controls(world)).toEqual(['undo', 'restart', 'hint']);
    expect(world.analytics.of('discovery')).toEqual([
      { id: 'fog', mode: 'lesson' },
      { id: 'mirror', mode: 'daily' },
      { id: 'bridge', mode: 'daily' },
    ]);
    expect(world.state().play.caption.text).toBe(CAPTIONS.hardNight);
  });

  it('is told with how far the island had been walked', () => {
    const world = late();
    world.answer('primary');
    world.view.play([1]);
    world.advance(4000);
    world.press('skip_lesson');
    expect(world.analytics.of('level_abandon')).toEqual([
      expect.objectContaining({ mode: 'lesson', id: 'lesson-fog', reason: 'skipped', progress_pct: 50, time_s: 4 }),
    ]);
    expect(world.analytics.count('level_complete')).toBe(0);
  });

  it('is not there while the note is up, after the island is lit, or on any other board', () => {
    const world = late();
    world.press('skip_lesson');
    expect(world.view.loaded()).toEqual([LESSONS[0]]);
    expect(world.analytics.count('level_abandon')).toBe(0);
    world.answer('primary');
    world.view.playSolution();
    world.press('skip_lesson');
    expect(world.analytics.count('level_abandon')).toBe(0);
    world.view.celebrate();
    expect(world.view.loaded()).toEqual(LESSONS.slice(0, 2));

    const plain = createWorld({ seed: veteran });
    plain.press('skip_lesson');
    expect(plain.view.loaded()).toEqual([PUZZLE]);
    expect(plain.analytics.count('level_abandon')).toBe(0);
  });

  it('nothing is asked again in this session, and a later visit offers the small islands again', () => {
    // Tonight carries mirrors alone; tomorrow's puzzle brings fog.
    const prepare = (fakes: Fakes): void => {
      fakes.levels.dailies[TONIGHT] = mirrorBoard(PUZZLE);
      fakes.levels.dailies[TONIGHT + 1] = mirrorFogBoard(`daily-${TONIGHT + 1}`);
    };
    const world = createWorld({ seed: veteran, prepare });
    world.answer('primary');
    world.press('skip_lesson');
    expect(world.view.loaded()).toEqual([MIRROR_LESSON, PUZZLE]);
    expect(world.state().sheet).toBeNull();

    // The next night begins while the page is still open: no small island, the note comes with the puzzle.
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.view.loaded()).toEqual([MIRROR_LESSON, PUZZLE, `daily-${TONIGHT + 1}`]);
    expect(world.sheet('discovery').discovery.id).toBe('fog');

    // Left unanswered, and the page opened again: a new visit, and the small island for fog first.
    const again = world.reload({ prepare });
    expect(again.view.loaded()).toEqual([FOG_LESSON]);
    expect(again.sheet('discovery').discovery.id).toBe('fog');
    expect(subtitle(again)).toBe(HEADER.lesson('Fog'));
    expect(CONTROLS.skipLesson).toBe("Skip to tonight's puzzle");
  });
});

describe('a reload during the lessons', () => {
  it('asks the question afresh: a mechanic whose note was confirmed counts as met, and no line is kept', () => {
    const first = late();
    // The note for fog was never answered: the same island, the same note.
    const second = first.reload({ prepare: allTonight });
    expect(second.view.loaded()).toEqual([LESSONS[0]]);
    expect(second.view.board.entrance).toBe('first');
    expect(second.sheet('discovery').discovery.id).toBe('fog');
    expect(second.analytics.count('discovery')).toBe(0);

    // Confirmed, and a few steps walked: fog is met, so the next visit goes on to mirrors.
    second.answer('primary');
    second.view.step(1);
    const third = second.reload({ prepare: allTonight });
    expect(third.view.loaded()).toEqual([LESSONS[1]]);
    expect(third.view.run.line.length).toBe(1);
    expect(third.sheet('discovery').discovery.id).toBe('mirror');
    expect(third.save.daily.progress).toBeNull();

    // Between two lessons (mirrors lit, the note for bridges on screen): bridges are still to come.
    third.answer('primary');
    third.view.light();
    expect(third.sheet('discovery').discovery.id).toBe('bridge');
    const fourth = third.reload({ prepare: allTonight });
    expect(fourth.view.loaded()).toEqual([LESSONS[2]]);
    expect(fourth.sheet('discovery').discovery.id).toBe('bridge');
    fourth.answer('primary');
    fourth.view.light();
    expect(fourth.view.loaded()).toEqual([LESSONS[2], PUZZLE]);

    // And once all are met, tonight's puzzle is simply there.
    const fifth = fourth.reload({ prepare: allTonight });
    expect(fifth.view.loaded()).toEqual([PUZZLE]);
    expect(fifth.state().sheet).toBeNull();
  });
});

describe('what a lesson reports', () => {
  it('level_start, restart, hint_used and level_complete under the lesson mode and the mechanic\'s id', () => {
    const world = late();
    world.answer('primary');
    expect(world.analytics.count('level_start')).toBe(0);
    world.view.step(1);
    expect(world.analytics.last('level_start')).toEqual({
      mode: 'lesson',
      id: 'lesson-fog',
      tier: 'easy',
      difficulty: 10,
      seed: 7,
      mechanics: 'fog',
      cells: 3,
    });
    world.press('hint');
    expect(world.analytics.last('hint_used')).toEqual({
      mode: 'lesson',
      id: 'lesson-fog',
      tier: 'easy',
      difficulty: 10,
      seed: 7,
      mechanics: 'fog',
      cells: 3,
      progress_pct: 50,
      hint_n: 1,
      kind: 'forward',
    });
    world.press('restart');
    expect(world.analytics.last('restart')).toMatchObject({ mode: 'lesson', id: 'lesson-fog', progress_pct: 50 });
    world.advance(5000);
    world.view.light();
    expect(world.analytics.last('level_complete')).toEqual({
      mode: 'lesson',
      id: 'lesson-fog',
      tier: 'easy',
      difficulty: 10,
      seed: 7,
      mechanics: 'fog',
      cells: 3,
      time_s: 5,
      moves: 3,
      undos: 1,
      hints: 1,
      stars: 1,
      attempts: 2,
    });

    world.answer('primary');
    world.view.light();
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'lesson', id: 'lesson-mirror', mechanics: 'mirror', stars: 3 });
    expect(world.analytics.of('level_start').map((props) => `${props.mode}:${props.id}`)).toEqual(['lesson:lesson-fog', 'lesson:lesson-mirror']);
  });

  it('one discovery per mechanic per player, under the lesson mode', () => {
    const world = late();
    world.answer('primary');
    expect(world.analytics.of('discovery')).toEqual([{ id: 'fog', mode: 'lesson' }]);
    const again = world.reload({ prepare: allTonight });
    again.answer('primary');
    expect(again.analytics.of('discovery')).toEqual([{ id: 'mirror', mode: 'lesson' }]);
    expect(again.state().journal.discoveries.map((note) => note.id)).toEqual(['mirror', 'fog']);
  });

  it('a lesson left with the page is abandoned at the end of the session, once it was begun', () => {
    const untouched = late();
    untouched.answer('primary');
    untouched.app.pageHidden();
    expect(untouched.analytics.count('level_abandon')).toBe(0);

    const begun = late();
    begun.answer('primary');
    begun.view.step(1);
    begun.advance(3000);
    begun.app.pageHidden();
    expect(begun.analytics.names().slice(-2)).toEqual(['level_abandon', 'session_end']);
    expect(begun.analytics.last('level_abandon')).toMatchObject({ mode: 'lesson', id: 'lesson-fog', reason: 'session_end', progress_pct: 50, time_s: 3 });
  });

  it('tells the portal that play begins with the first move and stops when the island is lit, skipped or under a note', () => {
    const world = late();
    expect(hooks(world)).toEqual([]);
    world.answer('primary');
    expect(hooks(world)).toEqual([]);
    world.view.step(1);
    expect(hooks(world)).toEqual(['gameplayStart']);
    world.view.play([2]);
    expect(hooks(world)).toEqual(['gameplayStart', 'gameplayStop']);
    world.view.celebrate();

    // Mirrors: begun, then skipped.
    world.answer('primary');
    world.view.step(1);
    expect(hooks(world)).toEqual(['gameplayStart', 'gameplayStop', 'gameplayStart']);
    world.press('skip_lesson');
    expect(hooks(world)).toEqual(['gameplayStart', 'gameplayStop', 'gameplayStart', 'gameplayStop']);
    expect(world.platform.calls).not.toContain('happytime');

    // Tonight's puzzle, after its note.
    world.answer('primary');
    world.view.step(1);
    expect(hooks(world).slice(4)).toEqual(['gameplayStart']);
  });
});

describe('where the lessons begin', () => {
  it('after the first night: "One more night" leads to the first small island', () => {
    const world = createWorld({ prepare: allTonight });
    playFirstNight(world);
    expect(world.sheet('prologue').primary).toBe('One more night');
    world.answer('primary');
    expect(world.state().bare).toBe(false);
    expect(world.view.board.run.level.id).toBe(LESSONS[0]);
    expect(world.view.board.entrance).toBe('next');
    expect(world.sheet('discovery').discovery.id).toBe('fog');
    expect(subtitle(world)).toBe(HEADER.lesson('Fog'));
    expect(world.save.ftue.done).toBe(true);
  });

  it('after "Continue tomorrow", when the player comes to the Tonight tab', () => {
    const world = createWorld({ prepare: allTonight });
    playFirstNight(world);
    world.answer('secondary');
    expect(world.state().tab).toBe('island');
    expect(world.view.loaded()).not.toContain(LESSONS[0]);
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.view.board.run.level.id).toBe(LESSONS[0]);
    expect(world.sheet('discovery').discovery.id).toBe('fog');
  });

  it('with the first night switched off, the very first board is the small island', () => {
    const world = createWorld({ tunables: { ftue: { enabled: false } }, prepare: allTonight });
    expect(world.state().bare).toBe(false);
    expect(world.save.ftue).toMatchObject({ done: true, skipped: true });
    expect(world.view.loaded()).toEqual([LESSONS[0]]);
    expect(world.view.board.entrance).toBe('first');
    expect(world.sheet('discovery').discovery.id).toBe('fog');
    world.answer('primary');
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'skip_lesson']);
    world.view.light();
    world.answer('primary');
    world.view.light();
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([...LESSONS, PUZZLE]);
    expect(world.analytics.names()).not.toContain('ftue_step_1');
  });

  it('Night Watch is as it was: a mechanic new to the player gets its note there, and no small island', async () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => (fakes.levels.watchBoard = (_key, id) => mirrorBoard(id)),
    });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.view.loaded().some((id) => id === MIRROR_LESSON)).toBe(false);
    expect(world.sheet('discovery').discovery.id).toBe('mirror');
    world.answer('primary');
    expect(world.analytics.last('discovery')).toEqual({ id: 'mirror', mode: 'watch' });
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
  });
});

describe('a lesson and the rest of the game', () => {
  it('Night Watch and back keeps the lesson and its line', async () => {
    const world = late();
    world.answer('primary');
    world.view.step(1);
    const run = world.view.run;

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.view.run).not.toBe(run);
    expect(world.state().header.subtitle).not.toContain('small island');
    world.dispatch({ type: 'tab', tab: 'tonight' });

    expect(world.view.run).toBe(run);
    expect(world.view.run.line.path).toEqual([0, 1]);
    expect(world.view.board.entrance).toBe('restore');
    expect(world.state().sheet).toBeNull();
    expect(subtitle(world)).toBe(HEADER.lesson('Fog'));
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'skip_lesson']);
    expect(world.analytics.count('discovery')).toBe(1);
    expect(world.analytics.of('level_start').filter((props) => props.mode === 'lesson')).toHaveLength(1);
    expect(world.analytics.count('level_abandon')).toBe(0);

    // The journal and the island as well.
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'island' });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.view.run).toBe(run);
    world.view.play([2]);
    world.view.celebrate();
    expect(world.view.board.run.level.id).toBe(LESSONS[1]);
  });

  it('a new night that begins while a lesson is on screen leaves it there; the puzzle that follows is the new night\'s', () => {
    const world = late({
      prepare: (fakes) => {
        allTonight(fakes);
        fakes.levels.dailies[TONIGHT + 1] = hardWithAll(TONIGHT + 1);
      },
    });
    world.answer('primary');
    world.view.step(1);
    const run = world.view.run;

    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.view.loaded()).toEqual([LESSONS[0]]);
    expect(world.view.run).toBe(run);
    expect(subtitle(world)).toBe(HEADER.lesson('Fog'));
    expect(world.state().toast?.text).toBe(TOASTS.newNight);
    expect(world.analytics.count('level_abandon')).toBe(0);

    world.view.play([2]);
    world.view.celebrate();
    world.answer('primary');
    world.view.light();
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([...LESSONS, `daily-${TONIGHT + 1}`]);
    expect(subtitle(world)).toBe(`Night ${TONIGHT + 1} · Saturday`);
    world.view.light();
    expect(Object.keys(world.save.daily.results)).toEqual([String(TONIGHT + 1)]);
  });

  it('a new night that begins while the island is being lit: the puzzle of the night it now is follows', () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        fakes.levels.dailies[TONIGHT] = mirrorBoard(PUZZLE);
        fakes.levels.dailies[TONIGHT + 1] = mirrorBoard(`daily-${TONIGHT + 1}`);
      },
    });
    world.answer('primary');
    world.view.playSolution();
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.view.loaded()).toEqual([MIRROR_LESSON]);
    world.view.celebrate();
    expect(world.view.loaded()).toEqual([MIRROR_LESSON, `daily-${TONIGHT + 1}`]);
    expect(subtitle(world)).toBe(`Night ${TONIGHT + 1} · Saturday`);
    expect(world.state().toast?.text).toBe(TOASTS.newNight);
  });

  it('a new night whose puzzle asks for more brings that lesson too', () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        fakes.levels.dailies[TONIGHT] = mirrorBoard(PUZZLE);
        fakes.levels.dailies[TONIGHT + 1] = mirrorFogBoard(`daily-${TONIGHT + 1}`);
      },
    });
    world.answer('primary');
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    world.view.light();
    expect(world.view.loaded()).toEqual([MIRROR_LESSON, FOG_LESSON]);
    expect(world.sheet('discovery').discovery.id).toBe('fog');
    world.answer('primary');
    world.view.light();
    expect(world.view.loaded()).toEqual([MIRROR_LESSON, FOG_LESSON, `daily-${TONIGHT + 1}`]);
  });

  it('the keyboard does on a lesson what it does on any board', () => {
    const world = late();
    world.answer('primary');
    world.view.step(1);
    world.app.shortcut('hint');
    expect(world.analytics.last('hint_used')).toMatchObject({ mode: 'lesson', id: 'lesson-fog' });
    world.app.shortcut('undo');
    expect(world.view.run.line.length).toBe(1);
    world.view.step(1);
    world.app.shortcut('restart');
    expect(world.analytics.last('restart')).toMatchObject({ mode: 'lesson' });
  });
});
