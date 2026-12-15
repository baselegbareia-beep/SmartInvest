import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { DISCOVERIES } from '../../../src/content/discoveries';
import { CAPTIONS, CHALLENGE, FIRST_NIGHT_END, HEADER, MORE, STREAK_CHIP, STREAK_REPAIR, TOASTS, WATCH } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import type { Level } from '../../../src/core/types';
import {
  createWorld,
  lightTonight,
  memoryStore,
  mirrorBoard,
  mirrorFogBoard,
  playFirstNight,
  pondBoard,
  TONIGHT,
  veteran,
  type Fakes,
  type World,
  type WorldOptions,
} from './helpers';

const GAME_MIRROR_NIGHT = GAME.mechanicDebutNight.mirror;

/** A streak of `current` nights whose last counted night was `nightsAgo` nights before tonight. */
function streak(current: number, nightsAgo: number, freezes = 2): (save: SaveData) => void {
  return (save) => {
    veteran(save);
    save.streak = { current, best: current, lastNight: TONIGHT - nightsAgo, freezes, broken: null };
  };
}

async function openWatch(options: WorldOptions = {}): Promise<World> {
  const world = createWorld({ seed: veteran, ...options });
  world.dispatch({ type: 'tab', tab: 'watch' });
  await world.settle();
  return world;
}

describe('the streak', () => {
  it('shows a live streak in the chip, with freezes and the best', () => {
    const world = createWorld({ seed: streak(5, 1) });
    expect(world.state().header.streak).toEqual({
      nights: 5,
      cold: false,
      detail: '5 nights in a row. 2 streak freezes ready: a missed night will not break it. Best: 5 nights.',
    });
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
  });

  it('says what a streak freeze does, with one freeze and with none', () => {
    expect(createWorld({ seed: streak(3, 1, 1) }).state().header.streak?.detail).toBe(
      '3 nights in a row. 1 streak freeze ready: a missed night will not break it. Best: 3 nights.',
    );
    expect(createWorld({ seed: streak(3, 1, 0) }).state().header.streak?.detail).toBe(
      '3 nights in a row. No streak freeze ready just now. Best: 3 nights.',
    );
  });

  it('spends a freeze for a missed night and says so calmly once the board is up', () => {
    const world = createWorld({ seed: streak(5, 2), viewReady: false });
    expect(world.save.streak).toMatchObject({ current: 5, freezes: 1, lastNight: TONIGHT - 1 });
    expect(world.state().toast).toBeNull();
    world.view.emit('ready', undefined);
    expect(world.analytics.names()).toEqual(['load_time', 'session_start', 'streak_freeze_used']);
    expect(world.analytics.last('streak_freeze_used')).toEqual({ count: 1, streak: 5, freezes_left: 1 });
    expect(world.state().toast?.text).toBe('You were away for a night. A streak freeze kept your 5 nights.');
    expect(world.state().toast?.durationMs).toBeGreaterThan(3000);
    expect(world.state().header.streak).toMatchObject({ nights: 5, cold: false });
    expect(world.state().sheet).toBeNull();
  });

  it('two missed nights spend both freezes', () => {
    const world = createWorld({ seed: streak(9, 3) });
    expect(world.state().toast?.text).toBe('You were away for 2 nights. Streak freezes kept your 9 nights.');
    expect(world.analytics.last('streak_freeze_used')).toEqual({ count: 2, streak: 9, freezes_left: 0 });
  });

  it('a longer absence lets the streak rest and offers, once, to mend it', () => {
    const world = createWorld({ seed: streak(5, 5) });
    const sheet = world.sheet('streak_repair');
    expect(sheet.title).toBe(STREAK_REPAIR.title);
    expect(sheet.body).toContain('your streak of 5 nights is resting');
    expect(sheet.body).toContain('Light one Night Watch island');
    expect(sheet.body).toContain('Your best, 5 nights, stays on record either way.');
    expect(sheet.mendLabel).toBe('Go to Night Watch');
    expect(sheet.freshLabel).toBe('Start fresh');
    expect(world.save.streak).toMatchObject({ current: 0, freezes: 2, broken: { previous: 5, noticedOnNight: TONIGHT } });
    expect(world.analytics.count('streak_freeze_used')).toBe(0);

    // Closing it keeps the offer; it does not come back by itself, but the chip opens it again.
    world.answer('dismiss');
    expect(world.state().sheet).toBeNull();
    expect(world.state().header.streak).toMatchObject({ nights: 0, cold: true });
    expect(world.state().header.streak?.detail).toContain('resting');
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.state().sheet).toBeNull();
    world.dispatch({ type: 'streak_chip' });
    expect(world.sheet('streak_repair').kind).toBe('streak_repair');

    const later = world.reload();
    expect(later.state().sheet).toBeNull();
    expect(later.state().header.streak).toMatchObject({ cold: true });
  });

  it('is mended by lighting one Night Watch board', async () => {
    const world = createWorld({ seed: streak(5, 5) });
    world.answer('primary');
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'streak_repair', level: 1 });

    world.view.playSolution();
    expect(world.analytics.last('streak_repair')).toEqual({ choice: 'mended', previous: 5 });
    expect(world.save.streak).toMatchObject({ current: 5, broken: null, lastNight: TONIGHT - 1 });
    expect(world.state().toast).toBeNull();
    world.view.celebrate();
    // The word comes once the beam has passed (H29).
    expect(world.state().toast).toBeNull();
    world.advance(1000);
    expect(world.state().toast?.text).toBe("Your streak is mended: 5 nights. Tonight's puzzle carries it on.");
    expect(world.state().header.streak).toMatchObject({ nights: 5, cold: false });

    world.dispatch({ type: 'tab', tab: 'tonight' });
    lightTonight(world);
    expect(world.sheet('daily_done').streakLine).toBe('6 nights in a row.');
  });

  it('or let go with "Start fresh": the best stays', () => {
    const world = createWorld({ seed: streak(5, 5) });
    world.answer('secondary');
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.last('streak_repair')).toEqual({ choice: 'fresh', previous: 5 });
    expect(world.save.streak).toMatchObject({ current: 0, best: 5, broken: null });
    expect(world.state().toast?.text).toBe('A fresh start. Your best of 5 nights stays on record.');
    expect(world.state().header.streak?.detail).toBe("No streak just now. Tonight's puzzle starts a new one. Best: 5 nights.");
    world.dispatch({ type: 'streak_chip' });
    expect(world.state().sheet).toBeNull();
  });

  it('never interrupts a line in progress: the offer waits for a quiet moment', () => {
    const world = createWorld({
      seed: (save) => {
        streak(5, 5)(save);
        save.daily.progress = { levelId: `daily-${TONIGHT}`, path: [1, 0, 3], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 900 };
      },
    });
    expect(world.state().sheet).toBeNull();
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(world.sheet('streak_repair').kind).toBe('streak_repair');
  });

  it('after too long an absence there is nothing to mend and nothing is offered', () => {
    const world = createWorld({ seed: streak(5, 30) });
    expect(world.state().sheet).toBeNull();
    expect(world.save.streak).toMatchObject({ current: 0, broken: null, best: 5 });
  });

  it('in the no-streak arm nothing about it is shown, and the count is still kept', () => {
    const quiet = createWorld({ seed: streak(5, 2), tunables: { streak: { mode: 'none' } } });
    expect(quiet.state().header.streak).toBeNull();
    expect(quiet.state().toast).toBeNull();
    expect(quiet.analytics.last('streak_freeze_used')).toEqual({ count: 1, streak: 5, freezes_left: 1 });
    lightTonight(quiet);
    expect(quiet.sheet('daily_done').streakLine).toBeNull();
    expect(quiet.analytics.last('daily_complete')).toMatchObject({ streak: 6 });
    expect(quiet.save.streak.current).toBe(6);
    expect(quiet.state().more.stats.some((row) => /streak/i.test(row.label))).toBe(false);

    const resting = createWorld({ seed: streak(5, 5), tunables: { streak: { mode: 'none' } } });
    expect(resting.state().sheet).toBeNull();
    resting.dispatch({ type: 'streak_chip' });
    expect(resting.state().sheet).toBeNull();
  });

  it('in the no-streak arm a Night Watch board still mends it, and not a word is said about a streak', async () => {
    const world = createWorld({ seed: streak(5, 5), tunables: { streak: { mode: 'none' } } });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.playSolution();
    world.view.celebrate();
    expect(world.analytics.last('streak_repair')).toEqual({ choice: 'mended', previous: 5 });
    expect(world.save.streak).toMatchObject({ current: 5, broken: null });
    expect(world.state().toast).toBeNull();
    expect(world.state().header.streak).toBeNull();
  });
});

/**
 * playtest-5: "Go to Night Watch" on the resting-streak sheet lands on an island that can be lit,
 * and that island says, before its first move, what lighting it does.
 */
describe('the way to mend a resting streak', () => {
  const mendWords = { text: CAPTIONS.mendHere, tone: 'calm', spoken: false };

  /** Watch 1 lit and left on the table, tonight lit, then a week away with the page open. */
  async function restingWithLitBoard(): Promise<World> {
    const world = createWorld({ seed: streak(5, 1) });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    world.dispatch({ type: 'tab', tab: 'tonight' });
    lightTonight(world);
    world.answer('primary');
    world.clock.jump(7 * MS_PER_DAY);
    world.advance(60_000);
    return world;
  }

  it('a lit board on the table gives way to the next one, which says it will mend the streak', async () => {
    const world = await restingWithLitBoard();
    expect(world.save.streak.broken).toMatchObject({ previous: 6 });
    world.sheet('streak_repair');
    const before = world.analytics.of('night_watch_start').length;

    world.answer('primary');
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.view.run.complete).toBe(false);
    expect(world.view.run.line.length).toBe(1);
    expect(world.state().play.result).toBeNull();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    // Entering from the sheet, then the step "Next watch" takes, with its own event.
    expect(world.analytics.of('night_watch_start').slice(before)).toEqual([
      { source: 'streak_repair', level: 1 },
      { source: 'next', level: 2 },
    ]);
    expect(world.state().play.caption).toMatchObject(mendWords);

    // Lit, it mends the streak; the board after it says nothing of a streak.
    world.view.light();
    expect(world.save.streak).toMatchObject({ current: 6, broken: null });
    world.press('next_watch');
    await world.settle();
    expect(world.state().play.caption.text).toBe('');
  });

  it('the same from the chip while on the Night Watch tab with a lit board', async () => {
    const world = await restingWithLitBoard();
    world.answer('dismiss');
    world.dispatch({ type: 'tab', tab: 'watch' });
    expect(world.state().play.result).not.toBeNull();
    world.dispatch({ type: 'streak_chip' });
    world.answer('primary');
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.state().play.caption).toMatchObject(mendWords);
  });

  it('an unlit board on the table is the one, with the words, and keeps a line already begun', async () => {
    const world = createWorld({ seed: streak(5, 5) });
    world.answer('dismiss');
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    const board = world.view.board.run.level.id;
    expect(world.state().play.caption).toMatchObject(mendWords);

    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.dispatch({ type: 'streak_chip' });
    world.answer('primary');
    await world.settle();
    expect(world.view.board.run.level.id).toBe(board);
    expect(world.state().play.caption).toMatchObject(mendWords);

    // A line begun: the board as it was, and no words while the line is away from the keeper.
    world.view.step(0);
    expect(world.state().play.caption.text).toBe('');
    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.dispatch({ type: 'streak_chip' });
    world.answer('primary');
    await world.settle();
    expect(world.view.board.run.level.id).toBe(board);
    expect(world.view.run.line.path).toEqual([1, 0]);
    expect(world.state().play.caption.text).toBe('');
    world.press('undo');
    expect(world.state().play.caption).toMatchObject(mendWords);
  });

  it('says nothing once the streak has started fresh, or in the arm without a streak', async () => {
    const fresh = createWorld({ seed: streak(5, 5) });
    fresh.answer('secondary');
    fresh.dispatch({ type: 'tab', tab: 'watch' });
    await fresh.settle();
    expect(fresh.state().play.caption.text).toBe('');

    const quiet = createWorld({ seed: streak(5, 5), tunables: { streak: { mode: 'none' } } });
    quiet.dispatch({ type: 'tab', tab: 'watch' });
    await quiet.settle();
    expect(quiet.state().play.caption.text).toBe('');
  });

  it('the words give way to any other the board has to say', async () => {
    const world = createWorld({ seed: streak(5, 5) });
    world.answer('primary');
    await world.settle();
    expect(world.state().play.caption).toMatchObject(mendWords);
    world.press('hint');
    expect(world.state().play.caption.text).toBe(CAPTIONS.hintForward);
  });

  it('pins the words', () => {
    expect(CAPTIONS.mendHere).toBe('Light this island and your streak carries on.');
  });

  // Review finding fixcheck-last F4 (mutant 4e): any lit Night Watch island mends the streak, a
  // friend's island too, so it says so as the player's own board does.
  it("a friend's island says it as well, and lit, it mends the streak", async () => {
    const world = createWorld({ seed: streak(5, 5) });
    world.answer('dismiss');
    world.platform.launch = { ...world.platform.launch, watchCode: 'zz-3-x-s' };
    world.app.linkChanged();
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.answer('primary');
    expect(world.state().header.subtitle).toBe("A friend's challenge");
    expect(world.state().play.caption).toMatchObject(mendWords);

    world.view.step(0);
    expect(world.state().play.caption.text).toBe('');
    world.press('undo');
    expect(world.state().play.caption).toMatchObject(mendWords);

    world.view.light();
    expect(world.save.streak).toMatchObject({ current: 5, broken: null });
    expect(world.analytics.last('streak_repair')).toEqual({ choice: 'mended', previous: 5 });
  });
});

/**
 * Release-check RC-1: a streak that rests is mended by a Night Watch island lit before the next
 * daily puzzle; lighting the puzzle first starts a fresh streak and ends the offer (src/meta/streak.ts
 * completeDaily). The sheet said "whenever you like", and nothing under tonight's board said
 * otherwise, so a player who played tonight first lost the mend of a long streak. The words say
 * until when, and tonight's puzzle says it under the board before its first move.
 */
describe('a resting streak says until when it can be mended', () => {
  const restingWords = { text: CAPTIONS.restingStreak, tone: 'calm', spoken: false };
  const caption = (world: World): string => world.state().play.caption.text;

  /** Tonight's puzzle is one of the hard ones (the newcomer's hard-night line would show). */
  const hardTonight = (fakes: Fakes): void => {
    const board = pondBoard(`daily-${TONIGHT}`);
    fakes.levels.dailies[TONIGHT] = { ...board, grade: { ...board.grade, tier: 'hard' } };
  };

  /**
   * 0 1 2 / 3 4 5, the keeper on 0, a lantern on 1, fog on 3: a step from the keeper straight down
   * is refused, with words, until the lantern is lit.
   */
  const foggyTonight = (fakes: Fakes): void => {
    const board: Level = { ...mirrorFogBoard(`daily-${TONIGHT}`), mirrors: [], fog: [3], solution: [0, 1, 2, 5, 4, 3] };
    fakes.levels.dailies[TONIGHT] = board;
  };

  /** A streak of `current` nights resting after a week away, with the sheet that offers to mend it closed by its close mark. */
  function resting(current = 7, options: WorldOptions = {}): World {
    const world = createWorld({ seed: streak(current, 7), ...options });
    world.sheet('streak_repair');
    world.answer('dismiss');
    return world;
  }

  it('the sheet, the chip and How to play say that it lasts until tonight\'s puzzle, and never "whenever you like"', () => {
    const world = createWorld({ seed: streak(7, 7) });
    expect(world.sheet('streak_repair').body).toBe(
      'You were away longer than the streak freezes could cover, so your streak of 7 nights is resting. ' +
        "Light one Night Watch island before tonight's puzzle and it carries on from 7. Or start fresh tonight. " +
        'Your best, 7 nights, stays on record either way.',
    );
    world.answer('dismiss');
    expect(world.state().header.streak?.detail).toBe(
      "Your streak of 7 nights is resting. Light one Night Watch island before tonight's puzzle to carry it on. Best: 7 nights.",
    );
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.state().more.howToPlay).toContain(MORE.howToPlayStreak(2));
    expect(MORE.howToPlayStreak(2)).toContain('one Night Watch island lit before the next daily puzzle mends the streak');
    expect(CAPTIONS.restingStreak).toBe('Your streak rests. Light a Night Watch island first to carry it on.');
    for (const words of [STREAK_REPAIR.body(7, 9), STREAK_CHIP.resting(7, 9), MORE.howToPlayStreak(2), CAPTIONS.restingStreak]) {
      expect(words).not.toMatch(/whenever/i);
      expect(words).not.toContain('!');
    }
  });

  it('and they are true: tonight\'s puzzle lit first starts afresh, and a Night Watch island then mends nothing', async () => {
    const world = resting();
    lightTonight(world);
    // A streak of one has no line of its own (H20).
    expect(world.sheet('daily_done').streakLine).toBeNull();
    expect(world.save.streak).toMatchObject({ current: 1, best: 7, broken: null });
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.state().play.caption.text).toBe('');
    world.view.light();
    expect(world.save.streak).toMatchObject({ current: 1, best: 7 });
    expect(world.analytics.count('streak_repair')).toBe(0);
  });

  it("stands under tonight's puzzle at the keeper, goes with the first move and comes back with the line", () => {
    const world = resting();
    expect(world.state().play.caption).toMatchObject(restingWords);

    world.view.step(0);
    expect(caption(world)).toBe('');
    world.press('undo');
    expect(world.state().play.caption).toMatchObject(restingWords);

    world.view.play([0, 3]);
    expect(caption(world)).toBe('');
    world.press('restart');
    expect(world.state().play.caption).toMatchObject(restingWords);

    // Away and back: the board is the same, and so are its words.
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.state().play.caption).toMatchObject(restingWords);
  });

  it('takes the place of the hard-night line while the streak rests, and gives it back once it is mended', async () => {
    const world = resting(7, { prepare: hardTonight });
    expect(world.save.daily.results).toEqual({});
    expect(world.state().play.caption).toMatchObject(restingWords);

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(caption(world)).toBe(CAPTIONS.mendHere);
    world.view.light();
    expect(world.save.streak).toMatchObject({ current: 7, broken: null });

    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.state().play.caption).toMatchObject({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false });
  });

  it('gives way to any caption the board has to show: a refused move, a hint', () => {
    const world = resting(7, {
      prepare: foggyTonight,
      seed: (save) => {
        streak(7, 7)(save);
        save.discoveries.fog = 1;
      },
    });
    expect(world.state().play.caption).toMatchObject(restingWords);

    // Straight down into the fog: refused, and said.
    world.view.step(3);
    expect(world.view.run.line.length).toBe(1);
    expect(world.state().play.caption).toMatchObject({ text: CAPTIONS.fog, tone: 'notice', spoken: true });
    // The refusal stays until the line changes; with the line back at the keeper the words come back.
    world.view.step(1);
    expect(caption(world)).toBe('');
    world.press('undo');
    expect(world.state().play.caption).toMatchObject(restingWords);

    world.press('hint');
    expect(caption(world)).toBe(CAPTIONS.hintForward);
  });

  it('is gone once a lit Night Watch island has mended the streak', async () => {
    const world = resting();
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    expect(world.analytics.last('streak_repair')).toEqual({ choice: 'mended', previous: 7 });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(caption(world)).toBe('');
  });

  it('is gone once the player starts fresh, and never shown in the arm without a streak', () => {
    const fresh = createWorld({ seed: streak(7, 7) });
    fresh.answer('secondary');
    expect(fresh.save.streak.broken).toBeNull();
    expect(caption(fresh)).toBe('');

    const quiet = createWorld({ seed: streak(7, 7), tunables: { streak: { mode: 'none' } } });
    expect(quiet.state().sheet).toBeNull();
    expect(quiet.save.streak.broken).toMatchObject({ previous: 7 });
    expect(caption(quiet)).toBe('');
  });

  it('a lesson keeps its own line; the puzzle after it says the streak is resting', () => {
    const world = createWorld({
      seed: streak(7, 7),
      prepare: (fakes) => {
        fakes.levels.dailies[TONIGHT] = mirrorBoard(`daily-${TONIGHT}`);
      },
    });
    // The offer to mend comes over the lesson, which teaches its mechanic on the board.
    world.sheet('streak_repair');
    world.answer('dismiss');
    expect(world.view.board.run.level.id).toBe(`daily-${GAME_MIRROR_NIGHT}`);
    expect(world.state().play.caption).toMatchObject({ text: DISCOVERIES.mirror.teach, tone: 'calm' });

    world.view.light();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().play.caption).toMatchObject(restingWords);
  });
});

describe('Night Watch', () => {
  it('opens from its tab with the first board, the four controls and the next board on its way', async () => {
    const world = await openWatch();
    expect(world.state().tab).toBe('watch');
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'tab', level: 1 });
    expect(world.view.board).toMatchObject({ entrance: 'restore', rare: null, review: false });
    expect(world.view.board.run.level.id).toMatch(/^watch-/);
    expect(world.state().play.controls.map((control) => [control.id, control.style])).toEqual([
      ['undo', 'plain'],
      ['restart', 'plain'],
      ['hint', 'plain'],
      ['skip_watch', 'quiet'],
    ]);
    expect(world.levels.prefetched.map((key) => key.index)).toEqual([0, 1]);
    expect(world.view.inputEnabled).toBe(true);
  });

  it('a lit board shows its result in place, with Next watch one tap away and no sheet', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.view.play([3, 4, 5, 2]);
    expect(world.save.watch).toMatchObject({ level: 1, solved: 1, clean: 1, progress: null });
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'watch', id: 'watch-1', stars: 3, moves: 5 });
    expect(world.analytics.last('level_start')).toMatchObject({ mode: 'watch', id: 'watch-1' });
    expect(world.state().play.result).toBeNull();

    world.view.celebrate();
    const play = world.state().play;
    expect(world.state().sheet).toBeNull();
    // The stars come one by one, each with its bell (H15).
    expect(play.result).toEqual({ stars: 3, text: 'Clean line. Watch 1 kept.', stagger: true });
    expect(world.sfx.bells).toEqual(['star:1']);
    world.advance(180);
    expect(world.sfx.bells).toEqual(['star:1', 'star:2']);
    world.advance(180);
    expect(world.sfx.bells).toEqual(['star:1', 'star:2', 'star:3']);
    expect(play.controls.map((control) => [control.id, control.label, control.style])).toEqual([
      ['challenge_friend', 'Challenge a friend', 'plain'],
      ['next_watch', 'Next watch', 'primary'],
    ]);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');

    world.press('next_watch');
    await world.settle();
    expect(world.view.board.entrance).toBe('next');
    expect(world.view.board.run.level.id).not.toBe(world.view.boards[0]!.run.level.id);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'next', level: 2 });
    expect(world.state().play.result).toBeNull();
    expect(world.levels.prefetched.map((key) => key.index)).toEqual([0, 1, 2]);
  });

  it("back on the tab, a lit board's stars are simply there, and no bell rings again", async () => {
    const world = await openWatch();
    world.view.light();
    world.advance(1000);
    expect(world.state().play.result?.stagger).toBe(true);
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.advance(1000);
    expect(world.state().play.result).toEqual({ stars: 3, text: 'Clean line. Watch 1 kept.', stagger: false });
    expect(world.sfx.bells).toEqual(['star:1', 'star:2', 'star:3']);
  });

  it('a board left while its win is still being played out shows its stars one by one when it is back', async () => {
    const world = await openWatch();
    world.view.playSolution();
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.view.celebrate();
    expect(world.sfx.bells).toEqual([]);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.state().play.result?.stagger).toBe(true);
    world.advance(360);
    expect(world.sfx.bells).toEqual(['star:1', 'star:2', 'star:3']);
  });

  it('the result line says how the board was lit', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.press('undo');
    world.press('hint');
    world.view.light();
    expect(world.state().play.result).toEqual({ stars: 1, text: 'Lit with 1 hint. Watch 1 kept.', stagger: true });
    expect(WATCH.result(2, { undos: 2, hints: 0 }, 4)).toBe('Lit with 2 steps back. Watch 4 kept.');
  });

  it('Skip moves on without a word, and is reported even before the first move', async () => {
    const world = await openWatch();
    world.press('skip_watch');
    await world.settle();
    expect(world.analytics.last('level_abandon')).toMatchObject({ mode: 'watch', id: 'watch-1', reason: 'skipped', progress_pct: 0 });
    expect(world.save.watch).toMatchObject({ level: 1, solved: 0, progress: null });
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.view.board.entrance).toBe('next');
    expect(world.state().sheet).toBeNull();
  });

  // Review finding fixcheck-last F4 (mutant 7b8): the skip is written only once the next board has
  // arrived, so the event, sent before, counts one further than the save then does.
  it('after a Skip, night_watch_start carries the number of the board that arrived', async () => {
    const world = await openWatch();
    world.press('skip_watch');
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'next', level: 2 });

    world.press('skip_watch');
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 3');
    expect(world.analytics.of('night_watch_start').map((props) => props.level)).toEqual([1, 2, 3]);
  });

  it('keeps an unfinished board across tabs and reloads', async () => {
    const first = await openWatch();
    first.view.play([0, 3]);
    expect(first.save.watch.progress).toMatchObject({ path: [1, 0, 3] });
    first.dispatch({ type: 'tab', tab: 'tonight' });
    expect(first.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    first.dispatch({ type: 'tab', tab: 'watch' });
    expect(first.view.board.run.line.path).toEqual([1, 0, 3]);
    expect(first.view.board.entrance).toBe('restore');
    expect(first.analytics.count('night_watch_start')).toBe(2);

    const second = first.reload();
    second.dispatch({ type: 'tab', tab: 'watch' });
    await second.settle();
    expect(second.view.board.run.line.path).toEqual([1, 0, 3]);
    expect(second.view.board.entrance).toBe('restore');
    expect(second.levels.requested[0]).toMatchObject({ index: 0 });
  });

  it('says quietly that a board is being charted when it takes a moment, and takes no input meanwhile', async () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.hold = true) });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.state().play.caption.text).toBe('');
    expect(world.state().play.controls).toEqual([]);
    expect(world.view.shown).toBe('none');
    expect(world.view.inputEnabled).toBe(false);
    world.advance(200);
    expect(world.state().play.caption.text).toBe(CAPTIONS.loadingWatch);

    world.levels.deliver();
    await world.settle();
    expect(world.state().play.caption.text).toBe('');
    expect(world.view.shown).toBe('board');
    expect(world.view.inputEnabled).toBe(true);
    expect(world.state().play.controls).toHaveLength(4);
  });

  it('a board that arrives after the player has left the tab waits for the next visit', async () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.hold = true) });
    world.dispatch({ type: 'tab', tab: 'watch' });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.levels.deliver();
    await world.settle();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.view.inputEnabled).toBe(true);
    world.dispatch({ type: 'tab', tab: 'watch' });
    expect(world.view.board.run.level.id).toMatch(/^watch-/);
  });

  it('a rare lantern is not announced; lighting the board keeps its glass', async () => {
    const world = await openWatch({ tunables: { watch: { rareLanternChance: 1, rareLanternMinSolved: 0 } } });
    const rare = world.view.board.rare;
    expect(rare).not.toBeNull();
    expect([0, 5]).toContain(rare!.cell);
    expect(rare!.color).toBe(0x7ed6c4);
    expect(world.state().toast).toBeNull();

    world.view.playSolution();
    expect(world.analytics.last('cosmetic_unlock')).toEqual({ id: 'seaglass', source: 'rare_lantern' });
    expect(world.platform.calls).toContain('happytime');
    expect(world.save.cosmetics.owned).toContain('seaglass');
    expect(world.save.cosmetics.equipped).toBe('amber');
    world.view.celebrate();
    // Neither the word nor the glass's figure is heard over the win: both come once the beam has passed (H29).
    expect(world.state().toast).toBeNull();
    expect(world.sfx.sounds).not.toContain('unlock');
    world.advance(999);
    expect(world.state().toast).toBeNull();
    world.advance(1);
    expect(world.state().toast?.text).toBe('A rare lantern. Its glass is yours now: Sea glass. You can wear it in More.');
    expect(world.sfx.sounds.filter((sound) => sound === 'unlock')).toHaveLength(1);
    expect(world.state().more.glasses.find((glass) => glass.id === 'seaglass')).toMatchObject({ owned: true, equipped: false });
  });

  const rareEvery: WorldOptions['tunables'] = { watch: { rareLanternChance: 1, rareLanternMinSolved: 0 } };
  const rareGlassWords = 'A rare lantern. Its glass is yours now: Sea glass. You can wear it in More.';
  const unlocks = (world: World): number => world.sfx.sounds.filter((sound) => sound === 'unlock').length;

  it('a board left before the beam has passed says what came with it as it goes, and its bells stop', async () => {
    const world = await openWatch({ tunables: rareEvery });
    world.view.light();
    world.advance(200);
    expect(world.state().toast).toBeNull();
    expect(world.sfx.bells).toEqual(['star:1', 'star:2']);

    // Next watch, tapped at once: nothing is lost, and nothing rings over the next board.
    world.press('next_watch');
    expect(world.state().toast?.text).toBe(rareGlassWords);
    expect(unlocks(world)).toBe(1);
    await world.settle();
    world.advance(2000);
    expect(world.sfx.bells).toEqual(['star:1', 'star:2']);
    expect(unlocks(world)).toBe(1);
    expect(new Set(world.states.flatMap((state) => (state.toast?.text === rareGlassWords ? [state.toast.id] : []))).size).toBe(1);
  });

  for (const [arm, options] of [
    [
      'with reduced motion',
      {
        seed: (save: SaveData) => {
          veteran(save);
          save.settings.reduceMotion = true;
        },
        tunables: rareEvery,
      },
    ],
    ["in the 'minimal' arm", { tunables: { ...rareEvery, juice: 'minimal' } }],
  ] as const) {
    it(`${arm} the stars are shown at once, without bells, and what came with the win is said at once`, async () => {
      const world = await openWatch(options as WorldOptions);
      world.view.light();
      expect(world.state().play.result).toEqual({ stars: 3, text: 'Clean line. Watch 1 kept.', stagger: false });
      expect(world.sfx.bells).toEqual([]);
      expect(world.state().toast?.text).toBe(rareGlassWords);
      expect(unlocks(world)).toBe(1);
      world.advance(2000);
      expect(world.sfx.bells).toEqual([]);
      expect(unlocks(world)).toBe(1);
    });
  }

  it('"Challenge a friend" shares a link that opens the same board', async () => {
    const world = await openWatch();
    const code = world.levels.watchCode(world.levels.requested[0]!);
    world.view.light();
    world.press('challenge_friend');
    // The sheet shows the text with the link of this very board; its copy button sends it.
    expect(world.sheet('share').text).toContain(`https://kl.test/?source=share_watch#watch-${code}`);
    expect(world.platform.shared).toContainEqual({ kind: 'watch_challenge', code });
    world.answer('primary');
    await world.settle();
    expect(world.port.copiedTexts).toEqual([world.states.map((state) => state.sheet).find((sheet) => sheet?.kind === 'share')?.text]);
    expect(world.analytics.last('share_click')).toEqual({ type: 'watch_challenge', method: 'clipboard', wording: 'a' });
  });

  it('on the portal, an invite link made by the portal is reported as such', async () => {
    const world = await openWatch({ platformId: 'crazygames', prepare: (fakes) => (fakes.platform.invites = true) });
    const code = world.levels.watchCode(world.levels.requested[0]!);
    world.view.light();
    world.press('challenge_friend');
    expect(world.sheet('share').text).toContain(`https://portal.test/game?source=share_watch&watch=${code}`);
    world.answer('primary');
    await world.settle();
    expect(world.analytics.last('share_click')).toMatchObject({ type: 'watch_challenge', method: 'portal' });
  });
});

describe('laps of five (H25)', () => {
  /** A player whose next Night Watch board is number `board`. */
  const atBoard =
    (board: number) =>
    (save: SaveData): void => {
      veteran(save);
      save.watch.level = board - 1;
    };

  it('the header marks where each board stands in its lap; the fifth board ends the lap in words', async () => {
    const world = await openWatch();
    const results: string[] = [];
    for (let board = 1; board <= 6; board++) {
      const at = ((board - 1) % 5) + 1;
      expect(world.state().header, `watch ${board}`).toMatchObject({
        subtitle: `Night Watch · watch ${board}`,
        lap: { at, peak: 4, label: HEADER.lapLabel(at, 4) },
      });
      world.view.light();
      results.push(world.state().play.result?.text ?? '');
      world.press('next_watch');
      await world.settle();
    }
    expect(results).toEqual([
      'Clean line. Watch 1 kept.',
      'Clean line. Watch 2 kept.',
      'Clean line. Watch 3 kept.',
      'Clean line. Watch 4 kept.',
      'Clean line. Lap 1 done. A good place to stop, or carry on.',
      'Clean line. Watch 6 kept.',
    ]);
    expect(HEADER.lapLabel(2, 4)).toBe('Island 2 of 5 in this lap. Island 4 asks a little more.');
    expect(WATCH.lapDone(2, { undos: 2, hints: 0 }, 3)).toBe('Lit with 2 steps back. Lap 3 done. A good place to stop, or carry on.');
  });

  it('a skipped fifth board ends no lap in words, and the next lap starts at its first mark', async () => {
    const world = await openWatch({ seed: atBoard(5) });
    expect(world.state().header.lap).toMatchObject({ at: 5 });
    world.press('skip_watch');
    await world.settle();
    expect(world.state().header).toMatchObject({ subtitle: 'Night Watch · watch 6', lap: { at: 1 } });
    world.view.light();
    expect(world.state().play.result?.text).toBe('Clean line. Watch 6 kept.');
  });

  it('no marks on the other tabs, before the first board has come, on a friend\'s island, or past the pack on the steady curve', async () => {
    const world = createWorld({ seed: veteran });
    expect(world.state().header.lap).toBeNull();
    world.dispatch({ type: 'tab', tab: 'watch' });
    // Asked for, not yet there: the marks of the board on its way.
    expect(world.state().header.lap).toMatchObject({ at: 1 });
    await world.settle();
    expect(world.state().header.lap).toMatchObject({ at: 1 });
    for (const other of ['tonight', 'journal', 'island', 'more'] as const) {
      world.dispatch({ type: 'tab', tab: other });
      expect(world.state().header.lap, other).toBeNull();
    }

    // A friend's island on its way has no marks either, and none once it is there.
    const friend = createWorld({ seed: veteran, launch: { watchCode: 'zz-3-x-s' }, prepare: (fakes) => (fakes.levels.hold = true) });
    await friend.settle();
    expect(friend.state().header).toMatchObject({ subtitle: HEADER.challenge, lap: null });
    friend.levels.deliver();
    await friend.settle();
    friend.answer('primary');
    expect(friend.state().header).toMatchObject({ subtitle: HEADER.challenge, lap: null });
    friend.view.light();
    expect(friend.state().play.result?.text).toBe(WATCH.challengeResult);

    const steady = await openWatch({ seed: atBoard(26), tunables: { watch: { curve: 'linear' } } });
    expect(steady.state().header).toMatchObject({ subtitle: 'Night Watch · watch 26', lap: null });
    // Within the pack the steady curve plays the same laps.
    const early = await openWatch({ seed: atBoard(4), tunables: { watch: { curve: 'linear' } } });
    expect(early.state().header.lap).toMatchObject({ at: 4, peak: 4 });
  });
});

describe('Night Watch after the daily (the locked arm)', () => {
  const locked: WorldOptions = { tunables: { watch: { access: 'afterDaily' } } };

  it('explains itself in one calm sentence and offers the way to tonight\'s puzzle', async () => {
    const world = await openWatch(locked);
    const play = world.state().play;
    expect(play.locked).toEqual({
      title: WATCH.lockedTitle,
      body: WATCH.lockedBody,
      action: { id: 'go_tonight', label: "Go to tonight's puzzle", style: 'primary', glow: false, disabled: false },
    });
    expect(play.controls).toEqual([]);
    expect(play.hud).toBeNull();
    expect(world.state().header.subtitle).toBe('Night Watch');
    expect(world.view.shown).toBe('none');
    expect(world.analytics.count('night_watch_start')).toBe(0);
    expect(world.levels.requested).toEqual([]);

    world.press('go_tonight');
    expect(world.state().tab).toBe('tonight');
    expect(world.view.shown).toBe('board');

    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    expect(world.state().play.locked).toBeNull();
    expect(world.view.board.run.level.id).toMatch(/^watch-/);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'done_screen', level: 1 });
  });

  it('stays open while a streak is waiting to be mended there', async () => {
    const world = createWorld({ seed: streak(5, 5), ...locked });
    world.answer('primary');
    await world.settle();
    expect(world.state().play.locked).toBeNull();
    expect(world.view.board.run.level.id).toMatch(/^watch-/);
  });

  it('a new night closes it again until tonight is lit, and a board on the table waits with its line', async () => {
    const world = createWorld({ seed: veteran, ...locked });
    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    const board = world.view.board.run.level.id;
    world.view.play([0, 3]);
    expect(world.save.watch.progress).toMatchObject({ levelId: board, path: [1, 0, 3] });

    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    const play = world.state().play;
    expect(play.locked).toMatchObject({ title: WATCH.lockedTitle, body: WATCH.lockedBody, action: { id: 'go_tonight' } });
    expect(play.controls).toEqual([]);
    expect(play.hud).toBeNull();
    expect(world.view.shown).toBe('none');
    // Nothing of the watch is lost or called abandoned: it is only closed for now.
    expect(world.save.watch.progress).toMatchObject({ levelId: board, path: [1, 0, 3] });
    expect(world.analytics.of('level_abandon').filter((props) => props.mode === 'watch')).toEqual([]);

    // The shortcuts of the board that was put away do nothing.
    world.app.shortcut('undo');
    expect(world.view.calls.filter((call) => call.startsWith('undo'))).toEqual([]);

    world.press('go_tonight');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    expect(world.state().play.locked).toBeNull();
    expect(world.view.board.run.level.id).toBe(board);
    expect(world.view.board.run.line.path).toEqual([1, 0, 3]);
  });

  it('closes behind the player too: a watch left on its tab is locked when they come back on a new night', async () => {
    const world = createWorld({ seed: veteran, ...locked });
    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    world.view.play([0, 3]);
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(world.view.shown).toBe('none');
    expect(world.analytics.count('night_watch_start')).toBe(1);
    expect(world.save.watch.progress).toMatchObject({ path: [1, 0, 3] });
  });

  it('a board whose celebration is running is not taken away by midnight: the lock comes with the next step', async () => {
    const world = createWorld({ seed: veteran, ...locked });
    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    world.view.playSolution();
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.state().play.locked).toBeNull();
    expect(world.view.shown).toBe('board');
    world.view.celebrate();
    expect(world.state().play.result).not.toBeNull();
    world.press('next_watch');
    await world.settle();
    expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(world.view.shown).toBe('none');
  });

  it('"Start fresh" ends what kept it open: the watch closes, with a board on its way or on the table', async () => {
    const onItsWay = createWorld({ seed: streak(5, 5), ...locked });
    onItsWay.answer('primary');
    expect(onItsWay.state().tab).toBe('watch');
    onItsWay.dispatch({ type: 'streak_chip' });
    onItsWay.answer('secondary');
    await onItsWay.settle();
    expect(onItsWay.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(onItsWay.view.shown).toBe('none');
    expect(onItsWay.view.loaded().filter((id) => id.startsWith('watch-'))).toEqual([]);

    const onTheTable = createWorld({ seed: streak(5, 5), ...locked });
    onTheTable.answer('primary');
    await onTheTable.settle();
    onTheTable.view.play([0, 3]);
    onTheTable.dispatch({ type: 'streak_chip' });
    onTheTable.answer('secondary');
    expect(onTheTable.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(onTheTable.view.shown).toBe('none');
    expect(onTheTable.save.watch.progress).toMatchObject({ path: [1, 0, 3] });
  });

  it('a friend\'s island that is waiting keeps the watch open through a new night, and the line on the table stays', async () => {
    const world = createWorld({ seed: veteran, ...locked });
    lightTonight(world);
    world.answer('tertiary');
    await world.settle();
    const board = world.view.board.run.level.id;
    world.view.play([0, 3]);
    // A link arrives while a line is being drawn: it waits, with a badge.
    world.platform.launch = { ...world.platform.launch, watchCode: 'zz-3-x-s' };
    world.app.linkChanged();
    expect(world.state().badges).toContain('watch');

    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    // Tonight's puzzle is dark again, which would close the watch: the island that waits there keeps it open.
    expect(world.state().play.locked).toBeNull();
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe(board);
    expect(world.view.board.run.line.path).toEqual([1, 0, 3]);
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
  });

  it('a friend\'s island is never locked away by a new night', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: 'zz-3-x-s' }, ...locked });
    await world.settle();
    world.answer('primary');
    world.view.step(0);
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.state().play.locked).toBeNull();
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe('watch-zz-3-x-s');
  });
});

describe("a friend's challenge", () => {
  const code = 'zz-3-x-s';

  it('opens with a short note, then the friend\'s board on the Night Watch tab', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: code, source: 'share_watch' } });
    expect(world.state().ready).toBe(false);
    await world.settle();
    expect(world.state().ready).toBe(true);
    expect(world.state().tab).toBe('watch');
    expect(world.state().header.subtitle).toBe("A friend's challenge");
    expect(world.sheet('challenge_intro')).toEqual({
      kind: 'challenge_intro',
      title: CHALLENGE.introTitle,
      body: CHALLENGE.introBody,
      primary: 'Play it',
    });
    // The game's word for what is played is "island" (the unit of everything the player is told).
    expect(CHALLENGE.introBody).toContain('It is the same island they played.');
    expect(`${CHALLENGE.introTitle} ${CHALLENGE.introBody}`).not.toMatch(/board/i);
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.view.inputEnabled).toBe(false);
    expect(world.analytics.names()).toEqual(['load_time', 'session_start', 'night_watch_start']);
    expect(world.analytics.last('session_start')).toMatchObject({ source: 'share_watch' });
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 4 });
    // The code stays in the address until the note is answered: a reload now shows the note again.
    expect(world.port.linkCleared).toBe(0);

    world.answer('primary');
    expect(world.port.linkCleared).toBe(1);
    expect(world.state().sheet).toBeNull();
    expect(world.view.inputEnabled).toBe(true);
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'leave_challenge']);
    world.view.playSolution();
    expect(world.analytics.last('level_start')).toMatchObject({ mode: 'challenge', id: `challenge-${code}` });
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'challenge', id: `challenge-${code}` });
    // The player's own run is where it was, and a lit island is no longer kept to come back to.
    expect(world.save.watch).toMatchObject({ level: 0, solved: 0, progress: null, challenge: null });
    expect(world.view.board.rare).toBeNull();

    world.view.celebrate();
    expect(world.sheet('challenge_done')).toEqual({
      kind: 'challenge_done',
      title: CHALLENGE.doneTitle,
      stars: 3,
      summary: 'First try · clean line',
      shareLabel: 'Send your result back',
      watchLabel: 'Go on to Night Watch',
      closeLabel: 'Done',
    });
  });

  it('the result can be sent back; then on to the player\'s own watch', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: code } });
    await world.settle();
    world.answer('primary');
    world.view.light();
    world.answer('secondary');
    expect(world.sheet('share').title).toBe('Send your result back');
    world.answer('primary');
    await world.settle();
    expect(world.port.copiedTexts[0]).toContain('Thank you for sending it.');
    expect(world.platform.shared).toContainEqual({ kind: 'challenge_reply', code: undefined });
    expect(world.port.copiedTexts[0]).toContain('https://kl.test/?source=share_reply');
    expect(world.port.copiedTexts[0]).not.toContain('#watch-');
    expect(world.analytics.last('share_click')).toEqual({ type: 'challenge_reply', method: 'clipboard', wording: 'a' });
    expect(world.sheet('challenge_done').kind).toBe('challenge_done');

    world.answer('tertiary');
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'next', level: 1 });
  });

  it('closing the sheet leaves the lit board with a way on', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: code } });
    await world.settle();
    world.answer('dismiss');
    world.view.light();
    world.answer('primary');
    const play = world.state().play;
    expect(play.result).toEqual({ stars: 3, text: WATCH.challengeResult, stagger: true });
    expect(play.controls.map((control) => [control.id, control.label])).toEqual([['next_watch', 'On to your own watch']]);
  });

  it('a link that cannot be read gives a toast and a normal start', () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: 'nonsense' } });
    expect(world.state().ready).toBe(true);
    expect(world.state().tab).toBe('tonight');
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.state().toast?.text).toBe(TOASTS.challengeUnreadable);
    expect(world.port.linkCleared).toBe(1);
    expect(world.analytics.count('night_watch_start')).toBe(0);
  });

  it("a new player gets the first night first, and its end then offers the friend's island", async () => {
    const world = createWorld({ launch: { watchCode: code } });
    expect(world.state().bare).toBe(true);
    expect(world.view.loaded()).toEqual(['ftue-1']);
    playFirstNight(world);
    // The first night ends under its last board, and its way on names the friend's island.
    expect(world.state().sheet).toBeNull();
    expect(world.state().play.controls).toEqual([
      { id: 'first_night_later', label: 'Continue tomorrow', style: 'quiet', glow: false, disabled: false },
      { id: 'first_night_next', label: "Open your friend's island", style: 'primary', glow: false, disabled: false },
    ]);
    world.press('first_night_next');
    await world.settle();
    expect(world.state().bare).toBe(false);
    expect(world.state().tab).toBe('watch');
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.view.board.entrance).toBe('next');
  });

  it('a board with a mechanic the player has not met teaches it on the board, after the note', async () => {
    const world = createWorld({
      seed: veteran,
      launch: { watchCode: code },
      prepare: (fakes) => (fakes.levels.watchBoard = (_key, id) => mirrorBoard(id)),
    });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.analytics.of('discovery')).toEqual([{ id: 'mirror', mode: 'challenge' }]);
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.board.spotlight).toEqual(['mirror']);
    expect(world.state().play.caption).toMatchObject({ text: DISCOVERIES.mirror.teach, tone: 'calm' });
    expect(world.view.inputEnabled).toBe(true);
  });

  it('a link followed while the game is open waits in Night Watch with a badge and a word', async () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.platform.launch = { ...world.platform.launch, watchCode: code, source: 'share_watch' };
    world.app.linkChanged();
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(world.state().badges).toEqual(['watch']);
    expect(world.state().tab).toBe('tonight');
    expect(world.view.run.line.path).toEqual([1, 0]);
    // The browser tells of every change to the fragment: the same link is one invitation.
    world.app.linkChanged();
    world.dispatch({ type: 'toast_dismiss' });
    expect(world.state().toast).toBeNull();

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.port.linkCleared).toBe(0);
    expect(world.state().badges).toEqual([]);
    // It is the same visit: nothing about the session is said again.
    expect(world.analytics.count('session_start')).toBe(1);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 4 });
  });

  it('followed on the Night Watch tab it is played at once, and the same link may be followed again later', async () => {
    const world = await openWatch();
    const follow = (): void => {
      world.platform.launch = { ...world.platform.launch, watchCode: code };
      world.app.linkChanged();
    };
    follow();
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.state().toast).toBeNull();
    expect(world.state().badges).toEqual([]);

    world.answer('primary');
    world.view.light();
    // The result sheet is open: the link waits for the tab to be tapped rather than cover it.
    follow();
    await world.settle();
    expect(world.sheet('challenge_done').kind).toBe('challenge_done');
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(world.state().badges).toEqual(['watch']);
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.analytics.of('night_watch_start').filter((props) => props.source === 'challenge_link')).toHaveLength(2);
    // Once for each note answered.
    expect(world.port.linkCleared).toBe(1);
    world.answer('primary');
    expect(world.port.linkCleared).toBe(2);
  });

  it('never takes a board away from under a line: it waits until the Night Watch tab is tapped, and the line is kept', async () => {
    const world = await openWatch();
    const own = world.view.board.run.level.id;
    world.view.play([0, 3]);
    world.platform.launch = { ...world.platform.launch, watchCode: code };
    world.app.linkChanged();
    await world.settle();
    expect(world.view.board.run.level.id).toBe(own);
    expect(world.state().sheet).toBeNull();
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(world.state().badges).toEqual(['watch']);

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.save.watch.progress).toMatchObject({ levelId: own, path: [1, 0, 3] });
  });

  it("a link followed during the first night waits for the night's end, and one that cannot be read says so", async () => {
    const world = createWorld();
    world.platform.launch = { ...world.platform.launch, watchCode: code };
    world.app.linkChanged();
    expect(world.state().toast).toBeNull();
    expect(world.state().bare).toBe(true);
    expect(world.view.loaded()).toEqual(['ftue-1']);
    playFirstNight(world);
    expect(world.state().play.controls.map((control) => control.label)).toEqual(['Continue tomorrow', "Open your friend's island"]);

    const regular = createWorld({ seed: veteran });
    regular.platform.launch = { ...regular.platform.launch, watchCode: 'nonsense' };
    regular.app.linkChanged();
    expect(regular.state().toast?.text).toBe(TOASTS.challengeUnreadable);
    expect(regular.state().badges).toEqual([]);
    expect(regular.port.linkCleared).toBe(1);
  });

  it('a link followed during the first night sets no badge and queues no word: nothing of it shows then, or once the first night is over', async () => {
    for (const action of ['first_night_next', 'first_night_later'] as const) {
      const world = createWorld();
      world.view.light();
      world.platform.launch = { ...world.platform.launch, watchCode: code };
      world.app.linkChanged();
      // The tab bar is not on screen, but a badge set now would be there the moment it is.
      expect(world.state().badges, action).toEqual([]);
      expect(world.state().toast, action).toBeNull();
      world.view.light();
      world.view.light();
      world.view.light();
      expect(world.state().badges, action).toEqual([]);

      world.press(action);
      await world.settle();
      expect(world.state().bare, action).toBe(false);
      // Only the prologue's page, waiting in the journal (H18).
      expect(world.state().badges, action).toEqual(['journal']);
      expect(world.state().toast, action).toBeNull();
      expect(world.state().tab, action).toBe(action === 'first_night_next' ? 'watch' : 'island');
    }
  });

  it("a link that arrives while the first night's end is on screen: the button says what it now opens, and opens it", async () => {
    const world = createWorld();
    playFirstNight(world);
    const before = world.state().play;
    expect(before.controls[1]).toMatchObject({ id: 'first_night_next', label: "Tonight's island", style: 'primary' });
    const published = world.states.length;

    world.platform.launch = { ...world.platform.launch, watchCode: code };
    world.app.linkChanged();
    const after = world.state().play;
    expect(after.controls[1]).toMatchObject({ id: 'first_night_next', label: "Open your friend's island", style: 'primary' });
    expect(after.caption).toEqual(before.caption);
    expect(after.caption.text).toBe(FIRST_NIGHT_END.story);
    // The interface is told: a new state went out with the new words.
    expect(world.states.length).toBe(published + 1);
    expect(world.state().bare).toBe(true);
    expect(world.state().badges).toEqual([]);
    expect(world.state().toast).toBeNull();

    world.press('first_night_next');
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
  });

  it("a link that cannot be read leaves the first night's end as it is", () => {
    const world = createWorld();
    playFirstNight(world);
    const published = world.states.length;
    world.platform.launch = { ...world.platform.launch, watchCode: 'nonsense' };
    world.app.linkChanged();
    expect(world.state().play.controls[1]).toMatchObject({ id: 'first_night_next', label: "Tonight's island" });
    expect(world.states.length).toBe(published);
    world.press('first_night_next');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().toast).toBeNull();
  });

  it('a code the portal hands over late waits in Night Watch, with a toast', async () => {
    const world = createWorld({ seed: veteran, platformId: 'crazygames', deferInit: true });
    expect(world.state().tab).toBe('tonight');
    world.platform.launch = { ...world.platform.launch, watchCode: code };
    world.platform.finishInit();
    await world.settle();
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(world.state().badges).toEqual(['watch']);
    expect(world.state().tab).toBe('tonight');

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.state().badges).toEqual([]);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 4 });
    // The portal keeps reporting the same code: it is not played twice.
    world.answer('primary');
    world.view.light();
    world.answer('tertiary');
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
  });
});

/**
 * quality-5, the controller's half: a level source that cannot make a board. The error is
 * reported once, the player keeps something that works, and the next tap asks again.
 */
describe('a Night Watch board that could not be made', () => {
  const errors = (world: World): Array<{ message: string; where: string }> => world.analytics.of('error');

  it('after a lit board: that board stays with its controls, a toast says so, and Next watch asks again', async () => {
    const world = await openWatch();
    world.view.light();
    const lit = world.view.board.run.level.id;
    world.levels.failures = 1;
    world.press('next_watch');
    await world.settle();

    expect(errors(world)).toEqual([{ message: 'The worker could not make the board', where: 'levels.watch' }]);
    expect(world.state().toast?.text).toBe('The next island could not be prepared. Please try once more.');
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe(lit);
    // Its stars have appeared already: they are simply there.
    expect(world.state().play.result).toEqual({ stars: 3, text: 'Clean line. Watch 1 kept.', stagger: false });
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['challenge_friend', 'next_watch']);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');

    world.press('next_watch');
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.view.run.complete).toBe(false);
    expect(world.view.inputEnabled).toBe(true);
    expect(errors(world)).toHaveLength(1);
  });

  it('after Skip: the skipped board stays with its line and nothing is skipped until the next board is there', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.levels.failures = 1;
    world.press('skip_watch');
    await world.settle();

    expect(errors(world)).toHaveLength(1);
    expect(world.state().toast?.text).toBe(TOASTS.watchUnprepared);
    expect(world.view.run.line.path).toEqual([1, 0]);
    expect(world.view.playable).toBe(true);
    expect(world.save.watch).toMatchObject({ level: 0, progress: { path: [1, 0] } });
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
    // Nothing took its place, so nothing was skipped: the board is still in play (fixcheck-polish-2).
    expect(world.analytics.count('level_abandon')).toBe(0);

    // Skip again: one board further, not two.
    world.press('skip_watch');
    await world.settle();
    expect(world.save.watch).toMatchObject({ level: 1, progress: null });
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.levels.requested.map((key) => key.index)).toEqual([0, 1, 1]);
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'watch', id: 'watch-1', reason: 'skipped' }]);
  });

  it('with no board on the table: the tab says so and offers to ask again', async () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.failures = 1) });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();

    expect(errors(world)).toHaveLength(1);
    const play = world.state().play;
    expect(play.caption).toMatchObject({ text: 'This island could not be prepared.', tone: 'notice' });
    expect(play.controls.map((control) => [control.id, control.label, control.style])).toEqual([['next_watch', 'Try once more', 'primary']]);
    expect(world.state().toast).toBeNull();
    expect(world.view.shown).toBe('none');

    world.press('next_watch');
    await world.settle();
    expect(world.view.shown).toBe('board');
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
    expect(world.levels.requested.map((key) => key.index)).toEqual([0, 0]);
  });

  it('on another tab by the time it fails: nothing is said there, and the tab asks again when it is opened', async () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.levels.failures = 1) });
    world.dispatch({ type: 'tab', tab: 'watch' });
    world.dispatch({ type: 'tab', tab: 'journal' });
    await world.settle();
    expect(errors(world)).toHaveLength(1);
    expect(world.state().toast).toBeNull();

    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.view.shown).toBe('board');
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
  });

  it('a level source that throws at once is treated the same', async () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        const watch = fakes.levels.watch.bind(fakes.levels);
        let thrown = false;
        fakes.levels.watch = (key) => {
          if (thrown) return watch(key);
          thrown = true;
          throw new Error('No worker here');
        };
      },
    });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(errors(world)).toEqual([{ message: 'No worker here', where: 'levels.watch' }]);
    world.press('next_watch');
    await world.settle();
    expect(world.view.shown).toBe('board');
  });

  /**
   * Review finding fixcheck-last F3: a friend's island refused while the player's own board was on
   * the table could not be asked for again (the link counted as read, the challenge was taken off
   * the waiting list), and it counted as a start of Night Watch though it never arrived. It goes
   * back to waiting in Night Watch, as it was before it was opened.
   */
  describe("a friend's island", () => {
    const code = 'zz-3-x-s';
    const follow = (world: World, watchCode: string | null = code): void => {
      world.platform.launch = { ...world.platform.launch, watchCode };
      world.app.linkChanged();
    };
    const friendStarts = (world: World): number =>
      world.analytics.of('night_watch_start').filter((props) => props.source === 'challenge_link').length;
    const friendAsked = (world: World): number => world.levels.requested.filter((key) => key.index === 3).length;

    it('refused over the own board: the board stays, and following the same link again brings the island', async () => {
      const world = await openWatch();
      const own = world.view.board.run.level.id;
      world.levels.failures = 1;
      follow(world);
      await world.settle();

      expect(errors(world)).toHaveLength(1);
      expect(world.state().toast?.text).toBe(TOASTS.watchUnprepared);
      expect(world.view.board.run.level.id).toBe(own);
      expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
      expect(world.state().badges).toEqual(['watch']);
      expect(friendStarts(world)).toBe(0);

      // The address is cleared and the same link followed again.
      follow(world, null);
      follow(world);
      await world.settle();
      expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
      expect(world.view.board.run.level.id).toBe(`watch-${code}`);
      expect(world.state().badges).toEqual([]);
      expect(friendAsked(world)).toBe(2);
      expect(world.analytics.of('night_watch_start').filter((props) => props.source === 'challenge_link')).toEqual([
        { source: 'challenge_link', level: 4 },
      ]);
      expect(errors(world)).toHaveLength(1);
    });

    it('refused over the own board: the Night Watch tab offers it again, as it did when it was waiting', async () => {
      const world = await openWatch();
      world.levels.failures = 1;
      follow(world);
      await world.settle();
      expect(world.state().badges).toEqual(['watch']);

      world.dispatch({ type: 'tab', tab: 'watch' });
      await world.settle();
      expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
      expect(world.view.board.run.level.id).toBe(`watch-${code}`);
      expect(friendStarts(world)).toBe(1);
    });

    it('waiting, then refused when its tab is tapped: the tab offers to ask again, and that brings it', async () => {
      const world = createWorld({ seed: veteran });
      follow(world);
      expect(world.state().badges).toEqual(['watch']);
      world.levels.failures = 1;
      world.dispatch({ type: 'tab', tab: 'watch' });
      await world.settle();

      expect(world.state().play.caption).toMatchObject({ text: 'This island could not be prepared.' });
      expect(world.state().play.controls.map((control) => [control.id, control.label])).toEqual([['next_watch', 'Try once more']]);
      expect(friendStarts(world)).toBe(0);

      world.press('next_watch');
      await world.settle();
      expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
      expect(world.state().badges).toEqual([]);
      expect(friendStarts(world)).toBe(1);
      expect(friendAsked(world)).toBe(2);
    });

    it('refused after the player went to another tab: it waits in Night Watch with its badge', async () => {
      const world = await openWatch();
      world.view.step(0);
      follow(world);
      expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
      world.dispatch({ type: 'toast_dismiss' });
      world.levels.failures = 1;
      // Tapped, and left before the island could be made.
      world.dispatch({ type: 'tab', tab: 'watch' });
      world.dispatch({ type: 'tab', tab: 'journal' });
      await world.settle();
      expect(errors(world)).toHaveLength(1);
      expect(world.state().badges).toEqual(['watch']);
      // Nothing is said on a tab the island has nothing to do with.
      expect(world.state().toast).toBeNull();

      world.dispatch({ type: 'tab', tab: 'watch' });
      await world.settle();
      expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
      expect(friendStarts(world)).toBe(1);
    });

    it('refused as the first screen: the page is ready, with the offer to ask again, and nothing is counted until it arrives', async () => {
      const world = createWorld({ seed: veteran, launch: { watchCode: code }, prepare: (fakes) => (fakes.levels.failures = 1) });
      await world.settle();
      expect(world.state().ready).toBe(true);
      expect(world.state().tab).toBe('watch');
      expect(world.state().play.controls.map((control) => [control.id, control.label])).toEqual([['next_watch', 'Try once more']]);
      expect(world.analytics.names().filter((name) => name !== 'error')).toEqual(['load_time', 'session_start']);

      world.press('next_watch');
      await world.settle();
      expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
      expect(world.analytics.names().filter((name) => name !== 'error')).toEqual(['load_time', 'session_start', 'night_watch_start']);
      expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 4 });
    });
  });
});

/**
 * Review finding fixcheck-polish-2: a board on the Night Watch table was reported as abandoned
 * when the next one was asked for. When that one could not be prepared, the first stayed on the
 * table and could still be lit, so one session sent `level_abandon` and then `level_complete` for
 * the same island, and a real abandon of it later was never sent. A board is skipped or left only
 * once the next one has arrived and taken its place; a refusal changes nothing about it.
 */
describe('a board on the table gives way only when the next one has taken its place', () => {
  const A = 'zz-3-x-s';
  const B = 'yy-7-x-s';
  const follow = (world: World, watchCode: string): void => {
    world.platform.launch = { ...world.platform.launch, watchCode };
    world.app.linkChanged();
  };
  const errors = (world: World): number => world.analytics.count('error');

  /** Friend's island A accepted and three tiles drawn; the link to B followed, waiting with its badge, and its tab tapped from `from`. */
  async function secondIsland(from: 'watch' | 'journal', prepare: (world: World) => void): Promise<World> {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    world.answer('primary');
    world.view.play([0, 3]);
    if (from === 'journal') world.dispatch({ type: 'tab', tab: 'journal' });
    follow(world, B);
    expect(world.state().badges).toEqual(['watch']);
    world.dispatch({ type: 'toast_dismiss' });
    prepare(world);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    return world;
  }

  for (const from of ['watch', 'journal'] as const) {
    it(`a second friend's island that cannot be prepared (asked for from ${from}): the first stays in play, and lit, it is complete and never left`, async () => {
      const world = await secondIsland(from, (w) => (w.levels.failures = 1));
      expect(errors(world)).toBe(1);
      expect(world.state().toast?.text).toBe(TOASTS.watchUnprepared);
      expect(world.view.board.run.level.id).toBe(`watch-${A}`);
      expect(world.view.run.line.path).toEqual([1, 0, 3]);
      expect(world.view.playable).toBe(true);
      expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3] } });
      expect(world.analytics.count('level_abandon')).toBe(0);

      world.view.play([4, 5, 2]);
      expect(world.analytics.of('level_abandon')).toEqual([]);
      expect(world.analytics.of('level_complete')).toMatchObject([{ mode: 'challenge', id: `challenge-${A}` }]);
      // B still waits in Night Watch.
      expect(world.state().badges).toEqual(['watch']);
    });
  }

  it("when the second island arrives, the first is left then, and not before", async () => {
    const world = await secondIsland('watch', (w) => (w.levels.hold = true));
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.analytics.count('night_watch_start')).toBe(1);

    world.levels.deliver();
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${B}`);
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'challenge', id: `challenge-${A}`, reason: 'left', progress_pct: 40 }]);
    // Sent as B arrives, with B's own start.
    expect(world.analytics.names().slice(-2)).toEqual(['level_abandon', 'night_watch_start']);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 8 });
  });

  it("the same friend's link followed again brings the same island with its line: it is not left", async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    world.answer('primary');
    world.view.play([0, 3]);
    follow(world, A);
    expect(world.state().badges).toEqual(['watch']);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(world.view.board.run.level.id).toBe(`watch-${A}`);
    expect(world.view.run.line.path).toEqual([1, 0, 3]);
    expect(world.analytics.of('level_abandon')).toEqual([]);
  });

  it('Skip, when the next board cannot be prepared: the board stays in play, and lit, it is complete and never skipped', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.levels.failures = 1;
    world.press('skip_watch');
    await world.settle();
    expect(errors(world)).toBe(1);
    expect(world.analytics.count('level_abandon')).toBe(0);

    world.view.play([3, 4, 5, 2]);
    expect(world.analytics.of('level_abandon')).toEqual([]);
    expect(world.analytics.of('level_complete')).toMatchObject([{ mode: 'watch', id: 'watch-1' }]);
    expect(world.save.watch).toMatchObject({ level: 1, solved: 1 });
  });

  it('a refused Skip leaves nothing to report later: a friend\'s island that then takes the board\'s place does not call it skipped', async () => {
    const world = await openWatch();
    const own = world.view.board.run.level.id;
    world.levels.failures = 1;
    world.press('skip_watch');
    await world.settle();
    expect(errors(world)).toBe(1);
    expect(world.view.board.run.level.id).toBe(own);

    // The board is untouched, so a link followed on the tab is played at once.
    follow(world, A);
    await world.settle();
    expect(world.view.board.run.level.id).toBe(`watch-${A}`);
    expect(world.analytics.of('level_abandon')).toEqual([]);
  });

  it('Skip: the skipped board is reported when the next one arrives, not before', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.levels.hold = true;
    world.press('skip_watch');
    await world.settle();
    expect(world.analytics.count('level_abandon')).toBe(0);

    world.levels.deliver();
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'watch', id: 'watch-1', reason: 'skipped', progress_pct: 20 }]);
  });

  it('"Back to your own watch", when the own board cannot be prepared: the island stays in play and kept, and lit, it is complete and never left', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    world.answer('primary');
    world.view.play([0, 3]);
    world.levels.failures = 1;
    world.press('leave_challenge');
    await world.settle();

    expect(errors(world)).toBe(1);
    expect(world.state().toast?.text).toBe(TOASTS.watchUnprepared);
    expect(world.view.board.run.level.id).toBe(`watch-${A}`);
    expect(world.view.run.line.path).toEqual([1, 0, 3]);
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['undo', 'restart', 'hint', 'leave_challenge']);
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3] } });
    expect(world.analytics.count('level_abandon')).toBe(0);

    // Its line is still written beside its code, so a reload would find it as it is.
    world.view.step(4);
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3, 4] } });
    world.view.play([5, 2]);
    expect(world.analytics.of('level_abandon')).toEqual([]);
    expect(world.analytics.of('level_complete')).toMatchObject([{ mode: 'challenge', id: `challenge-${A}` }]);
    expect(world.save.watch.challenge).toBeNull();
  });

  it('"Back to your own watch": the island is left and forgotten when the own board arrives, not before', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    world.answer('primary');
    world.view.play([0, 3]);
    world.levels.hold = true;
    world.press('leave_challenge');
    await world.settle();
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.save.watch.challenge).toMatchObject({ code: A });

    world.levels.deliver();
    await world.settle();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'challenge', id: `challenge-${A}`, reason: 'left', progress_pct: 40 }]);
    expect(world.save.watch.challenge).toBeNull();
  });

  it('a board set aside for a request that a newer one replaces will not come back: it is reported then', async () => {
    const world = await openWatch();
    world.view.step(0);
    world.levels.hold = true;
    world.press('skip_watch');
    await world.settle();
    expect(world.analytics.count('level_abandon')).toBe(0);

    // A friend's link followed on the tab while the next board is still on its way.
    follow(world, A);
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'watch', id: 'watch-1', reason: 'skipped' }]);
    world.levels.deliver();
    await world.settle();
    expect(world.view.board.run.level.id).toBe(`watch-${A}`);
    expect(world.analytics.count('level_abandon')).toBe(1);
  });

  it('a friend\'s island set aside for the own board when the watch closes at midnight is left and forgotten, and the tab is locked', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A }, tunables: { watch: { access: 'afterDaily' } } });
    await world.settle();
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'tonight' });
    lightTonight(world);
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'watch' });
    expect(world.view.board.run.level.id).toBe(`watch-${A}`);
    world.view.step(0);
    world.levels.hold = true;
    world.press('leave_challenge');
    await world.settle();
    expect(world.analytics.count('level_abandon')).toBe(0);

    // The night turns while the own board is on its way: tonight is dark again and the watch closes.
    world.clock.jump(MS_PER_DAY);
    world.advance(250);
    expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'challenge', id: `challenge-${A}`, reason: 'left' }]);
    expect(world.save.watch.challenge).toBeNull();
    world.levels.deliver();
    await world.settle();
    expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(world.analytics.count('level_abandon')).toBe(1);
  });

  /**
   * Review finding fixcheck-final B: a skipped board was reported when a newer request took over,
   * but written skipped only when the board Skip had asked for arrived, which then never happened:
   * the skipped board came back and was lit, so one board sent both level_abandon (skipped) and
   * level_complete. The skip is written when it is reported, by the board giving way.
   */
  describe('a skipped board is written skipped when it is reported, and never comes back', () => {
    const skipped = (world: World): unknown[] => world.analytics.of('level_abandon').filter((props) => props.reason === 'skipped');
    const ownBoard = (index: number): string => `watch-${(1).toString(36)}-${index}-x-s`;

    /** The first own board with one step drawn, and Skip pressed while the next board is held back. */
    async function skipHeld(options: WorldOptions = {}): Promise<World> {
      const world = await openWatch({
        seed: (save) => {
          veteran(save);
          save.watch.seedBase = 1;
        },
        ...options,
      });
      expect(world.view.board.run.level.id).toBe(ownBoard(0));
      world.view.step(0);
      world.levels.hold = true;
      world.press('skip_watch');
      await world.settle();
      expect(world.levels.requested.map((key) => key.index)).toEqual([0, 1]);
      expect(skipped(world)).toEqual([]);
      expect(world.save.watch).toMatchObject({ level: 0, progress: { path: [1, 0] } });
      return world;
    }

    it("overtaken by a friend's link: written as it is reported, and Back to your own watch brings the board after it", async () => {
      const world = await skipHeld();
      follow(world, A);
      expect(skipped(world)).toMatchObject([{ mode: 'watch', id: 'watch-1', reason: 'skipped', progress_pct: 20 }]);
      expect(world.save.watch).toMatchObject({ level: 1, progress: null });

      world.levels.deliver();
      world.levels.hold = false;
      await world.settle();
      world.sheet('challenge_intro');
      world.answer('primary');
      expect(world.view.board.run.level.id).toBe(`watch-${A}`);

      world.press('leave_challenge');
      await world.settle();
      expect(world.view.board.run.level.id).toBe(ownBoard(1));
      expect(world.view.run.line.path).toEqual([1]);
      expect(world.state().header.subtitle).toBe('Night Watch · watch 2');
      expect(world.save.watch).toMatchObject({ level: 1 });

      world.view.light();
      expect(skipped(world)).toHaveLength(1);
      expect(world.analytics.of('level_complete').map((props) => props.id)).toEqual(['watch-2']);
      expect(world.save.watch).toMatchObject({ level: 2, solved: 1 });
    });

    it('closed by a new night in the arm that opens after the daily: written as it is reported, and the watch opens on the board after it', async () => {
      const world = createWorld({
        seed: (save) => {
          veteran(save);
          save.watch.seedBase = 1;
        },
        tunables: { watch: { access: 'afterDaily' } },
      });
      lightTonight(world);
      world.answer('primary');
      world.dispatch({ type: 'tab', tab: 'watch' });
      await world.settle();
      world.view.step(0);
      world.levels.hold = true;
      world.press('skip_watch');
      await world.settle();
      expect(skipped(world)).toEqual([]);

      world.clock.jump(MS_PER_DAY);
      world.advance(250);
      expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
      expect(skipped(world)).toMatchObject([{ mode: 'watch', id: 'watch-1', reason: 'skipped' }]);
      expect(world.save.watch).toMatchObject({ level: 1, progress: null });
      world.levels.deliver();
      world.levels.hold = false;
      await world.settle();
      expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);

      world.dispatch({ type: 'tab', tab: 'tonight' });
      lightTonight(world);
      world.answer('primary');
      world.dispatch({ type: 'tab', tab: 'watch' });
      await world.settle();
      expect(world.view.board.run.level.id).toBe(ownBoard(1));
      expect(world.view.run.line.path).toEqual([1]);
      expect(world.levels.requested.map((key) => key.index)).toEqual([0, 1, 1]);
      expect(world.save.watch).toMatchObject({ level: 1 });
      expect(skipped(world)).toHaveLength(1);
    });

    it('Skip pressed again while the next board is held does nothing more; arrived, one board further, and Skip again, one more', async () => {
      const world = await skipHeld();
      // No board is on the table while the next one is on its way, so no Skip is offered.
      expect(world.state().play.controls).toEqual([]);
      world.press('skip_watch');
      await world.settle();
      expect(world.levels.requested.map((key) => key.index)).toEqual([0, 1]);

      world.levels.deliver();
      await world.settle();
      expect(world.view.board.run.level.id).toBe(ownBoard(1));
      expect(world.save.watch).toMatchObject({ level: 1, progress: null });
      expect(skipped(world)).toMatchObject([{ id: 'watch-1' }]);

      world.press('skip_watch');
      await world.settle();
      world.levels.deliver();
      await world.settle();
      expect(world.view.board.run.level.id).toBe(ownBoard(2));
      expect(world.save.watch).toMatchObject({ level: 2, progress: null });
      expect(world.levels.requested.map((key) => key.index)).toEqual([0, 1, 2]);
      expect(skipped(world)).toMatchObject([{ id: 'watch-1' }, { id: 'watch-2' }]);
    });

    it('a Next watch after it, and a reload, find the save at the board Skip asked for, not one further', async () => {
      const world = await skipHeld();
      world.levels.deliver();
      world.levels.hold = false;
      await world.settle();
      expect(world.save.watch).toMatchObject({ level: 1 });
      world.view.light();
      expect(world.save.watch).toMatchObject({ level: 2, solved: 1 });
      world.press('next_watch');
      await world.settle();
      expect(world.view.board.run.level.id).toBe(ownBoard(2));
      expect(skipped(world)).toHaveLength(1);

      const later = world.reload();
      later.dispatch({ type: 'tab', tab: 'watch' });
      await later.settle();
      expect(later.view.board.run.level.id).toBe(ownBoard(2));
    });
  });

  it('a board set aside when progress is erased is not reported to the new player', async () => {
    const world = createWorld({ seed: veteran, store: memoryStore(false), tunables: { ftue: { enabled: false } } });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.step(0);
    world.levels.hold = true;
    world.press('skip_watch');
    await world.settle();
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.port.reloads).toBe(0);

    world.levels.hold = false;
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.view.board.run.level.id).toMatch(/^watch-/);
    expect(world.analytics.of('level_abandon')).toEqual([]);
  });

  /**
   * Review finding fixcheck-polish-4: when a friend's island is refused while a newer link was
   * read meanwhile, the newer one keeps its place (`pendingChallenge ??= challenge`).
   */
  it('a newer link read while a friend\'s island was being prepared keeps its place when that island is refused', async () => {
    let refuseA: (() => void) | null = null;
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        const watch = fakes.levels.watch.bind(fakes.levels);
        fakes.levels.watch = (key) => {
          if (key.index !== 3 || refuseA !== null) return watch(key);
          fakes.levels.requested.push(key);
          return new Promise<never>((_resolve, reject) => {
            refuseA = () => reject(new Error('The worker could not make the board'));
          });
        };
      },
    });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    // Link A, followed on the tab, is being prepared; the player goes to the Journal and follows link B.
    follow(world, A);
    await world.settle();
    world.dispatch({ type: 'tab', tab: 'journal' });
    follow(world, B);
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(world.state().badges).toEqual(['watch']);

    refuseA!();
    await world.settle();
    expect(errors(world)).toBe(1);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.view.board.run.level.id).toBe(`watch-${B}`);
    expect(world.analytics.of('night_watch_start').filter((props) => props.source === 'challenge_link')).toEqual([
      { source: 'challenge_link', level: 8 },
    ]);
    expect(world.levels.requested.filter((key) => key.index === 3)).toHaveLength(1);
  });
});
