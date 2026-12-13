import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { PAGES } from '../../../src/content/journal';
import { CAPTIONS, DAILY_DONE, TOASTS, TONIGHT as TONIGHT_TEXT } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { nightStartMs } from '../../../src/meta/calendar';
import type { Level } from '../../../src/core/types';
import { createWorld, mirrorFogBoard, noonOf, pondBoard, POND_STUCK, TONIGHT, veteran, type World } from './helpers';

/** A lit daily for `night`, as recordDaily would have stored it. */
function litNight(save: SaveData, night: number): void {
  save.daily.results[String(night)] = {
    night,
    stars: 3,
    attempts: 1,
    undos: 0,
    hints: 0,
    timeMs: 20_000,
    lanterns: 2,
    cells: 6,
    completedAt: nightStartMs(night) + 1000,
  };
  save.chapter.pages += 1;
  save.chapter.houses += 1;
}

/** A returning player with `count` dailies lit on the nights before tonight and a live streak. */
function regular(count: number): (save: SaveData) => void {
  return (save) => {
    veteran(save);
    for (let i = count; i >= 1; i--) litNight(save, TONIGHT - i);
    save.streak = { current: count, best: count, lastNight: count > 0 ? TONIGHT - 1 : null, freezes: 2, broken: null };
  };
}

function start(seed: (save: SaveData, nowMs: number) => void = veteran, more: Parameters<typeof createWorld>[0] = {}): World {
  return createWorld({ seed, ...more });
}

describe("tonight's puzzle", () => {
  it('opens with counters, Undo and Restart resting on the keeper, a hint on offer and nothing to say', () => {
    const world = start();
    const state = world.state();
    expect(state.bare).toBe(false);
    expect(state.header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    expect(state.play.hud).toEqual({ lit: 0, lanterns: 2, covered: 1, total: 6 });
    expect(state.play.caption).toEqual({ text: '', tone: 'calm', spoken: false, said: 0 });
    expect(state.play.controls).toEqual([
      { id: 'undo', label: 'Undo', style: 'plain', glow: false, disabled: true },
      { id: 'restart', label: 'Restart', style: 'plain', glow: false, disabled: true },
      { id: 'hint', label: 'Hint', style: 'plain', glow: false, disabled: false },
    ]);
    expect(world.view.board).toMatchObject({ entrance: 'first', review: false, ghost: null, rare: null });
    expect(world.analytics.names()).toEqual(['load_time', 'session_start']);
  });

  it('tells a newcomer that a hard night is hard, before the first move only, and not a regular', () => {
    const hard = (world: { levels: { dailies: Record<number, Level> } }): void => {
      const board = pondBoard(`daily-${TONIGHT}`);
      world.levels.dailies[TONIGHT] = { ...board, grade: { ...board.grade, tier: 'hard' } };
    };
    const newcomer = start(veteran, { prepare: hard });
    expect(newcomer.state().play.caption).toEqual({ text: CAPTIONS.hardNight, tone: 'calm', spoken: false, said: 0 });
    newcomer.view.play([0]);
    expect(newcomer.state().play.caption).toMatchObject({ text: '', tone: 'calm' });

    const settled = start(regular(3), { prepare: hard });
    expect(settled.state().play.caption).toMatchObject({ text: '', tone: 'calm' });

    const easyNight = start();
    expect(easyNight.state().play.caption).toMatchObject({ text: '', tone: 'calm' });
  });

  it('counts as the line grows, saves it, and a reload brings it back', () => {
    const first = start();
    first.view.play([0, 3]);
    expect(first.state().play.hud).toEqual({ lit: 1, lanterns: 2, covered: 3, total: 6 });
    expect(first.state().play.controls.slice(0, 2).map((control) => control.disabled)).toEqual([false, false]);
    expect(first.save.daily.progress).toMatchObject({ levelId: `daily-${TONIGHT}`, path: [1, 0, 3], moves: 2, attempts: 1 });
    expect(first.analytics.of('level_start')).toHaveLength(1);
    expect(first.analytics.last('level_start')).toMatchObject({ mode: 'daily', id: `daily-${TONIGHT}`, tier: 'easy', difficulty: 10, seed: 7, cells: 6 });

    const second = first.reload();
    expect(second.view.board.entrance).toBe('restore');
    expect(second.view.run.line.path).toEqual([1, 0, 3]);
    expect(second.view.run.moves).toBe(2);
    expect(second.state().play.hud).toEqual({ lit: 1, lanterns: 2, covered: 3, total: 6 });
    // A new session: the level counts as started again on its first move.
    second.view.step(4);
    expect(second.analytics.of('level_start')).toHaveLength(1);
  });

  it('explains a refused step in one line, by reason, until the line next changes', () => {
    const world = start();
    world.view.step(0);
    const caption = (): string => world.state().play.caption.text;

    world.view.emit('refused', { reason: 'mirror', cell: 3, must: 2 });
    expect(caption()).toBe('A mirror turns the line. From here it goes down.');
    expect(world.state().play.caption.tone).toBe('notice');
    world.view.emit('refused', { reason: 'mirror', cell: 3, must: null });
    expect(caption()).toBe(CAPTIONS.mirror(null));
    world.view.emit('refused', { reason: 'bridge_exit', cell: 3, must: 1 });
    expect(caption()).toBe('A bridge is crossed straight on. From here the line goes to the right.');
    world.view.emit('refused', { reason: 'bridge_side', cell: 3, must: null });
    expect(caption()).toBe(CAPTIONS.bridgeSide);
    world.view.emit('refused', { reason: 'fog', cell: 3, must: null });
    expect(caption()).toBe('Fog. Light the lantern beside it first.');

    world.view.step(3);
    expect(caption()).toBe('');
    // Tiles that are simply not available need no words.
    world.view.emit('refused', { reason: 'visited', cell: 0, must: null });
    world.view.emit('refused', { reason: 'far', cell: 5, must: null });
    world.view.emit('refused', { reason: 'sea', cell: 9, must: null });
    expect(caption()).toBe('');
  });

  it('a stuck line makes Undo glow and says there is no way on', () => {
    const world = start();
    world.view.play(POND_STUCK);
    expect(world.state().play.controls[0]).toMatchObject({ id: 'undo', glow: true, disabled: false });
    expect(world.state().play.caption).toMatchObject({ text: CAPTIONS.stuck, tone: 'notice', spoken: true });
    world.press('undo');
    expect(world.state().play.controls[0]).toMatchObject({ glow: false });
    expect(world.state().play.caption.text).toBe('');
    expect(world.view.run.undos).toBe(1);
  });

  it('a hint is free, counted, shown on the board and explained', () => {
    const world = start();
    world.press('hint');
    expect(world.view.hints).toEqual([{ kind: 'forward', cells: [0, 3, 4] }]);
    expect(world.view.run.hints).toBe(1);
    expect(world.analytics.last('hint_used')).toMatchObject({ mode: 'daily', id: `daily-${TONIGHT}`, progress_pct: 0, hint_n: 1, kind: 'forward' });
    expect(world.state().play.caption).toMatchObject({ text: 'Follow the glow.', tone: 'calm', spoken: true });
    // Asked for before the first move, it still belongs to this line after a reload.
    expect(world.save.daily.progress).toMatchObject({ hints: 1, path: [1] });

    world.view.play(POND_STUCK);
    world.press('hint');
    expect(world.view.hints[1]).toMatchObject({ kind: 'step_back', keepLength: 1 });
    expect(world.analytics.last('hint_used')).toMatchObject({ progress_pct: 60, hint_n: 2, kind: 'step_back' });
    expect(world.state().play.caption).toMatchObject({ text: CAPTIONS.hintStepBack, tone: 'notice', spoken: true });
  });

  it('Restart sends the line back and is reported only when there was a line', () => {
    const world = start();
    world.press('restart');
    expect(world.analytics.count('restart')).toBe(0);
    expect(world.view.calls).not.toContain('restart');

    world.view.play([0, 3, 4]);
    world.advance(4000);
    world.press('restart');
    expect(world.analytics.last('restart')).toMatchObject({ mode: 'daily', progress_pct: 60, time_s: 4 });
    expect(world.view.calls).toContain('restart');
    expect(world.view.run.line.length).toBe(1);
    expect(world.view.run.attempts).toBe(2);
    expect(world.state().play.controls[1]).toMatchObject({ id: 'restart', disabled: true });
  });

  it('the keyboard shortcuts do what the buttons do, and nothing when the button is not there', () => {
    const world = start();
    world.app.shortcut('undo');
    expect(world.view.calls).not.toContain('undo:key');
    world.view.step(0);
    world.app.shortcut('undo');
    expect(world.view.calls).toContain('undo:key');
    world.app.shortcut('hint');
    expect(world.analytics.count('hint_used')).toBe(1);
    world.view.step(0);
    world.app.shortcut('restart');
    expect(world.analytics.count('restart')).toBe(1);
  });
});

describe('lighting the daily puzzle', () => {
  it('records the night, reports it and marks what is new, before any sheet', () => {
    const world = start();
    world.view.step(0);
    world.advance(12_300);
    world.view.play([3, 4, 5, 2]);

    expect(world.state().sheet).toBeNull();
    expect(world.state().play.controls).toEqual([]);
    expect(world.save.daily.results[String(TONIGHT)]).toMatchObject({ night: TONIGHT, stars: 3, attempts: 1, undos: 0, hints: 0, lanterns: 2, cells: 6, timeMs: 12_250 });
    expect(world.save.daily.lastLine).toEqual({ night: TONIGHT, path: [1, 0, 3, 4, 5, 2] });
    expect(world.save.daily.progress).toBeNull();
    expect(world.save.streak).toMatchObject({ current: 1, best: 1, lastNight: TONIGHT });
    expect(world.save.chapter).toMatchObject({ pages: 1, houses: 1 });

    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'daily', id: `daily-${TONIGHT}`, time_s: 12.3, moves: 5, undos: 0, hints: 0, stars: 3, attempts: 1 });
    expect(world.analytics.last('daily_complete')).toEqual({ day: TONIGHT, attempts: 1, stars: 3, time_s: 12.3, streak: 1, weekday: 5 });
    expect(world.platform.calls.slice(-2)).toEqual(['happytime', 'gameplayStop']);
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toMatchObject({ lastCompletedNight: TONIGHT });
    expect(world.state().badges).toEqual(['journal', 'island']);
    expect(world.analytics.count('done_for_today_shown')).toBe(0);
  });

  it('after the celebration the done sheet says everything, plainly', () => {
    const world = start();
    world.view.light();
    const sheet = world.sheet('daily_done');
    expect(world.analytics.last('done_for_today_shown')).toEqual({ day: TONIGHT, streak: 1 });
    expect(sheet).toEqual({
      kind: 'daily_done',
      title: `Night ${TONIGHT} is lit`,
      stars: 3,
      summary: 'First try · clean line',
      streakLine: 'The first night of a new streak.',
      houseLine: 'The first house on Skerry Wick is lit.',
      season: { lit: 1, total: 28, fill: world.state().journal.season.fill, label: '1 of 28 houses lit' },
      page: { n: 1, label: 'Page 1', short: PAGES[0]!.short, more: PAGES[0]!.more, fresh: true },
      unlocks: [],
      chapterComplete: null,
      shareLabel: 'Share result',
      watchLabel: 'One more night in Night Watch',
      doneLabel: 'Done for today',
      closing: "That is the whole of tonight's puzzle. The next one arrives at 00:00 UTC, in 12 h.",
    });
    expect(sheet.season.fill).toBeGreaterThan(0);
    expect(world.view.inputEnabled).toBe(false);
  });

  it('the summary and the streak line follow how the night went', () => {
    const world = start(regular(6));
    world.view.play(POND_STUCK);
    world.press('undo');
    world.press('undo');
    world.press('restart');
    world.view.light();
    const sheet = world.sheet('daily_done');
    expect(sheet.stars).toBe(2);
    expect(sheet.summary).toBe('2 tries · 3 steps back');
    // Seven in a row, with both freezes still unused: nothing is earned back.
    expect(sheet.streakLine).toBe('7 nights in a row.');
    expect(sheet.houseLine).toBe('The seventh house on Skerry Wick is lit.');
    expect(sheet.unlocks).toEqual(['New lamp glass: Harbour green. You can wear it in More.']);
    expect(world.analytics.last('cosmetic_unlock')).toEqual({ id: 'harbour', source: 'milestone' });
    expect(world.sfx.sounds).toContain('unlock');
    expect(world.save.cosmetics.owned).toContain('harbour');
  });

  it('a freeze earned back is mentioned in the streak line', () => {
    const world = start((save) => {
      regular(6)(save);
      save.streak.freezes = 1;
    });
    world.view.light();
    expect(world.sheet('daily_done').streakLine).toBe('7 nights in a row. A streak freeze has been earned back.');
  });

  it('the last night of the chapter says so, and later nights add no page and no house', () => {
    const world = start((save) => {
      veteran(save);
      save.chapter.pages = 27;
      save.chapter.houses = 27;
    });
    world.view.light();
    const sheet = world.sheet('daily_done');
    expect(sheet.page).toMatchObject({ n: 28, label: 'Page 28' });
    expect(sheet.chapterComplete).toContain('Chapter One is complete');
    expect(sheet.houseLine).toBe('The twenty-eighth house on Skerry Wick is lit.');

    const after = start((save) => {
      veteran(save);
      save.chapter.pages = 28;
      save.chapter.houses = 28;
    });
    after.view.light();
    const later = after.sheet('daily_done');
    expect(later.page).toBeNull();
    expect(later.chapterComplete).toBeNull();
    expect(later.houseLine).toBe(DAILY_DONE.housesAllLit);
    expect(after.state().badges).toEqual([]);
  });

  it('"Done for today" closes the sheet and leaves the lit board with its quiet note', () => {
    const world = start();
    world.view.light();
    world.answer('primary');
    const state = world.state();
    expect(state.sheet).toBeNull();
    expect(state.play.done).toEqual({ text: TONIGHT_TEXT.done, nextAtMs: nightStartMs(TONIGHT + 1) });
    expect(state.play.controls.map((control) => [control.id, control.label, control.style])).toEqual([
      ['share_result', 'Share result', 'plain'],
      ['go_watch', 'Night Watch', 'quiet'],
    ]);
    expect(state.play.hud).toEqual({ lit: 2, lanterns: 2, covered: 6, total: 6 });
    expect(state.header.streak).toMatchObject({ nights: 1, cold: false });
  });

  it('the Night Watch offer on the sheet goes there', () => {
    const world = start();
    world.view.light();
    world.answer('tertiary');
    expect(world.state().sheet).toBeNull();
    expect(world.state().tab).toBe('watch');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'done_screen', level: 1 });
  });

  it('a lit night is shown for looking back, with the player\'s own line', async () => {
    const first = start();
    first.view.play([2, 5, 4, 3, 0]);
    first.view.celebrate();
    first.answer('dismiss');

    const second = first.reload({ dayOffset: 0 });
    expect(second.view.board).toMatchObject({ review: true, entrance: 'restore', spotlight: [] });
    expect(second.view.run.line.path).toEqual([1, 2, 5, 4, 3, 0]);
    expect(second.view.playable).toBe(false);
    expect(second.state().play.done?.text).toBe(TONIGHT_TEXT.done);
    expect(second.state().play.controls.map((control) => control.id)).toEqual(['share_result', 'go_watch']);
    expect(second.state().sheet).toBeNull();
    expect(second.analytics.names()).toEqual(['load_time', 'session_start']);

    second.press('go_watch');
    await second.settle();
    expect(second.state().tab).toBe('watch');
    expect(second.analytics.last('night_watch_start')).toEqual({ source: 'done_screen', level: 1 });
  });

  it('the time of the next puzzle is given in real time, whatever the debug clock says', () => {
    const world = start(veteran, { dayOffset: 3 });
    expect(world.state().header.subtitle).toContain(`Night ${TONIGHT + 3}`);
    world.view.light();
    world.answer('primary');
    expect(world.state().play.done?.nextAtMs).toBe(nightStartMs(TONIGHT + 1));
  });
});

describe('sharing', () => {
  function lit(prepare: Parameters<typeof createWorld>[0] = {}): World {
    const world = start(veteran, prepare);
    world.view.light();
    return world;
  }

  it('uses the system share sheet where there is one', async () => {
    const world = lit({ prepare: (fakes) => (fakes.platform.capabilities.webShare = true) });
    world.answer('secondary');
    await world.settle();
    expect(world.port.sharedTexts).toHaveLength(1);
    expect(world.port.sharedTexts[0]).toContain(`Night ${TONIGHT}`);
    // The link says what kind of share it is, so that a visit through it can be told from another.
    expect(world.platform.shared).toEqual([{ kind: 'daily_result', code: undefined }]);
    expect(world.port.sharedTexts[0]).toContain('https://kl.test/?source=share_daily');
    expect(world.analytics.last('share_click')).toEqual({ type: 'daily_result', method: 'web_share', wording: 'a' });
    // The done sheet stays open under it.
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.state().toast).toBeNull();
  });

  it('a share sheet the player closed is not an error and nothing else is tried', async () => {
    const world = lit({
      prepare: (fakes) => {
        fakes.platform.capabilities.webShare = true;
        fakes.port.shareAnswer = 'cancelled';
      },
    });
    world.answer('secondary');
    await world.settle();
    expect(world.port.copiedTexts).toEqual([]);
    expect(world.state().toast).toBeNull();
    expect(world.sheet('daily_done').kind).toBe('daily_done');
  });

  it('falls back to the clipboard, and says that the text was copied', async () => {
    for (const webShare of [false, true]) {
      const world = lit({
        prepare: (fakes) => {
          fakes.platform.capabilities.webShare = webShare;
          fakes.port.shareAnswer = 'failed';
        },
      });
      world.answer('secondary');
      await world.settle();
      expect(world.port.copiedTexts).toHaveLength(1);
      expect(world.analytics.of('share_click')).toEqual([{ type: 'daily_result', method: 'clipboard', wording: 'a' }]);
      expect(world.state().toast?.text).toBe(TOASTS.copied);
    }
  });

  it('when nothing can copy, shows the text to copy by hand over the done sheet', async () => {
    const world = lit({ prepare: (fakes) => (fakes.port.copyAnswer = false) });
    world.answer('secondary');
    await world.settle();
    const fallback = world.sheet('share_fallback');
    expect(fallback.text).toContain(`Night ${TONIGHT}`);
    expect(fallback.closeLabel).toBe('Done');
    expect(world.analytics.last('share_click')).toEqual({ type: 'daily_result', method: 'manual', wording: 'a' });
    world.answer('primary');
    expect(world.sheet('daily_done').kind).toBe('daily_done');
  });

  it('the other wording arm changes the label and the text, and is reported', async () => {
    const world = lit({ tunables: { share: { wording: 'b' } } });
    expect(world.sheet('daily_done').shareLabel).toBe('Send to a friend');
    world.answer('secondary');
    await world.settle();
    expect(world.analytics.last('share_click')).toMatchObject({ wording: 'b' });
    world.answer('primary');
    expect(world.state().play.controls[0]).toMatchObject({ id: 'share_result', label: 'Send to a friend' });
    world.press('share_result');
    await world.settle();
    expect(world.analytics.count('share_click')).toBe(2);
  });

  it('the game link can be shared from More', async () => {
    const world = start();
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'share_game' });
    await world.settle();
    expect(world.platform.shared).toEqual([{ kind: 'game_link', code: undefined }]);
    expect(world.port.copiedTexts[0]).toContain('https://kl.test/?source=share_game');
    expect(world.analytics.last('share_click')).toEqual({ type: 'game_link', method: 'clipboard', wording: 'a' });
  });
});

describe('after "Done for today"', () => {
  const due = (save: SaveData, nowMs: number): void => {
    regular(5)(save);
    save.createdAt = nowMs - 30 * MS_PER_DAY;
  };

  it('offers the reminder first, and never the monthly question in the same session', async () => {
    const world = start(due);
    world.view.light();
    world.answer('primary');
    expect(world.sheet('reminder_prompt').kind).toBe('reminder_prompt');
    world.answer('secondary');
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.count('wellbeing_survey')).toBe(0);
  });

  it('asks the monthly question when no reminder offer is due', () => {
    const world = start(due, { prepare: (fakes) => (fakes.reminders.means = 'none') });
    world.view.light();
    world.answer('dismiss');
    expect(world.sheet('survey').question).toBe("Does Keeper's Light make your day a little better?");
  });

  it('shows nothing more when neither is due', () => {
    const world = start(regular(1));
    world.view.light();
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
  });

  it('does not follow the Night Watch offer or a share with a question', () => {
    const world = start(due);
    world.view.light();
    world.answer('tertiary');
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.count('notif_prompt_shown')).toBe(0);
  });
});

describe('a new night', () => {
  const toNextNight = (world: World): void => {
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
  };

  it('replaces an untouched board, with a short toast', () => {
    const world = start(regular(2));
    toNextNight(world);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`, `daily-${TONIGHT + 1}`]);
    expect(world.view.board.entrance).toBe('next');
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT + 1} · Saturday`);
    expect(world.state().toast?.text).toBe(TOASTS.newNight);
    // The night before was missed: a freeze covers it.
    expect(world.analytics.last('streak_freeze_used')).toEqual({ count: 1, streak: 2, freezes_left: 1 });
    expect(world.analytics.count('level_abandon')).toBe(0);
  });

  it('replaces a finished board', () => {
    const world = start();
    world.view.light();
    world.answer('primary');
    toNextNight(world);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.view.board.review).toBe(false);
    expect(world.state().play.done).toBeNull();
    expect(world.state().journal.teaser).toContain("tonight's puzzle");
  });

  it('leaves a line in progress alone: it still counts for its own night', () => {
    const world = start(regular(2));
    world.view.play([0, 3]);
    toNextNight(world);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.state().toast?.text).toBe(TOASTS.newNightKept);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · last night's puzzle`);
    // The streak is not settled yet: the night being finished must be counted first.
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
    expect(world.save.streak).toMatchObject({ current: 2, freezes: 2 });

    world.dispatch({ type: 'toast_dismiss' });
    world.advance(120_000);
    expect(world.state().toast).toBeNull();

    world.view.play([4, 5, 2]);
    world.view.celebrate();
    expect(world.save.daily.results[String(TONIGHT)]).toBeDefined();
    expect(world.analytics.last('daily_complete')).toMatchObject({ day: TONIGHT, streak: 3 });
    const sheet = world.sheet('daily_done');
    expect(sheet.title).toBe(`Night ${TONIGHT} is lit`);
    expect(sheet.watchLabel).toBeNull();
    expect(sheet.doneLabel).toBe('On to tonight');
    expect(sheet.closing).toBe(`That was night ${TONIGHT}, and it counts for its own night. Tonight's puzzle is waiting.`);

    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.view.board.entrance).toBe('next');
    expect(world.state().toast?.text).toBe(`Now for tonight: night ${TONIGHT + 1}.`);
    expect(world.save.streak).toMatchObject({ current: 3, freezes: 2, lastNight: TONIGHT });
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
  });

  it('is noticed when the player comes back to the page', () => {
    const world = start();
    world.app.pageHidden();
    world.clock.jump(MS_PER_DAY);
    world.app.pageVisible();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.view.shown).toBe('board');
  });

  it('waits for an open sheet to be closed', () => {
    const world = start();
    world.view.light();
    toNextNight(world);
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    world.answer('primary');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.state().sheet).toBeNull();
  });

  it('reports a started board that is replaced as left', () => {
    const world = start();
    world.view.step(0);
    world.press('undo');
    toNextNight(world);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.analytics.last('level_abandon')).toMatchObject({ mode: 'daily', id: `daily-${TONIGHT}`, reason: 'left', progress_pct: 0 });
    expect(world.save.daily.progress).toBeNull();
  });

  it('a puzzle finished just after midnight is last night\'s, though the minute\'s check has not run yet', () => {
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - 30_000 });
    world.view.play([0, 3]);
    // Midnight passes 30 seconds later; the night is next looked at 60 seconds after the page opened.
    world.advance(45_000);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    world.view.play([4, 5, 2]);
    world.view.celebrate();

    expect(world.save.daily.results[String(TONIGHT)]).toBeDefined();
    const sheet = world.sheet('daily_done');
    expect(sheet.title).toBe(`Night ${TONIGHT} is lit`);
    expect(sheet.doneLabel).toBe('On to tonight');
    expect(sheet.watchLabel).toBeNull();
    expect(sheet.closing).toBe(`That was night ${TONIGHT}, and it counts for its own night. Tonight's puzzle is waiting.`);
    expect(sheet.closing).not.toContain('00:00 UTC');
    // The sheet says it; no toast says it a second time.
    expect(world.state().toast).toBeNull();

    world.answer('primary');
    expect(world.state().toast?.text).toBe(`Now for tonight: night ${TONIGHT + 1}.`);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    world.dispatch({ type: 'toast_dismiss' });
    world.advance(120_000);
    expect(world.state().toast).toBeNull();
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
    expect(world.save.streak).toMatchObject({ current: 3, lastNight: TONIGHT, freezes: 2 });
  });
});

describe('a clock that goes back', () => {
  const back = (world: World, days = 1): void => {
    world.clock.jump(-days * MS_PER_DAY);
    world.advance(60_000);
  };

  it('brings the board of the night it now is, without a word, and leaves the streak and the statistics alone', () => {
    const world = start(regular(2));
    world.view.step(0);
    world.press('undo');
    const streak = { ...world.save.streak };
    back(world);

    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`, `daily-${TONIGHT - 1}`]);
    // Night TONIGHT - 1 is lit already: the board is the one to look back at.
    expect(world.view.board.review).toBe(true);
    expect(world.state().toast).toBeNull();
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
    expect(world.save.streak).toEqual(streak);
    expect(world.state().sheet).toBeNull();
  });

  it('does not leave a line drawn for a night that is now still to come on the table, and keeps it for that night', () => {
    const world = start(regular(0));
    world.view.play([0, 3]);
    expect(world.save.daily.progress).toMatchObject({ levelId: `daily-${TONIGHT}`, path: [1, 0, 3] });
    back(world);

    // The earlier night was never lit: its own board comes, fresh, and what is played now is recorded for it.
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT - 1}`);
    expect(world.view.board.run.line.path).toEqual([1]);
    expect(world.state().header.subtitle).toContain(`Night ${TONIGHT - 1}`);
    expect(world.state().toast).toBeNull();
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.save.daily.progress).toMatchObject({ levelId: `daily-${TONIGHT}`, path: [1, 0, 3] });
    expect(world.save.streak).toMatchObject({ current: 0, broken: null });

    // The clock is put right again: the line is where it was left.
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.view.board.run.line.path).toEqual([1, 0, 3]);
    expect(world.view.board.entrance).toBe('next');
    world.view.play([4, 5, 2]);
    expect(world.save.daily.results[String(TONIGHT)]).toMatchObject({ night: TONIGHT });
    expect(world.save.daily.results[String(TONIGHT - 1)]).toBeUndefined();
  });

  it('a reload while the clock is back does not throw the later night\'s line away', () => {
    const world = start(regular(0));
    world.view.play([0, 3]);
    world.clock.jump(-MS_PER_DAY);
    const earlier = world.reload();
    expect(earlier.view.board.run.level.id).toBe(`daily-${TONIGHT - 1}`);
    expect(earlier.save.daily.progress).toMatchObject({ levelId: `daily-${TONIGHT}`, path: [1, 0, 3] });
    earlier.clock.jump(MS_PER_DAY);
    const again = earlier.reload();
    expect(again.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(again.view.board.run.line.path).toEqual([1, 0, 3]);
  });
});

describe('a line left over from an earlier night', () => {
  const leftOver = (night: number, path: number[]) => (save: SaveData): void => {
    regular(0)(save);
    litNight(save, night - 1);
    save.streak = { current: 1, best: 1, lastNight: night - 1, freezes: 2, broken: null };
    save.daily.progress = { levelId: `daily-${night}`, path, undos: 0, hints: 0, attempts: 1, moves: path.length - 1, activeMs: 5000 };
  };

  it('may still be finished, counts for its own night, and then tonight\'s board comes', () => {
    const world = start(leftOver(TONIGHT - 1, [1, 0, 3]));
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT - 1}`]);
    expect(world.view.board.entrance).toBe('restore');
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT - 1} · last night's puzzle`);
    expect(world.analytics.count('streak_freeze_used')).toBe(0);

    world.view.play([4, 5, 2]);
    world.view.celebrate();
    expect(world.save.streak).toMatchObject({ current: 2, lastNight: TONIGHT - 1, freezes: 2 });
    world.answer('dismiss');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    expect(world.state().sheet).toBeNull();
  });

  it('is reported under the night it was played for, not under tonight', () => {
    const world = start(leftOver(TONIGHT - 2, [1, 0, 3]));
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    // TONIGHT is a Friday, so the night played was a Wednesday.
    expect(world.analytics.last('daily_complete')).toMatchObject({ day: TONIGHT - 2, weekday: 3 });
    expect(world.analytics.last('done_for_today_shown')).toMatchObject({ day: TONIGHT - 2 });
    expect(world.analytics.last('level_complete')).toMatchObject({ id: `daily-${TONIGHT - 2}`, mode: 'daily' });
  });

  it('a freeze that covers the gap before it is told, once, when it is lit', () => {
    const world = start((save) => {
      regular(0)(save);
      litNight(save, TONIGHT - 4);
      save.streak = { current: 1, best: 1, lastNight: TONIGHT - 4, freezes: 2, broken: null };
      save.daily.progress = { levelId: `daily-${TONIGHT - 1}`, path: [1, 0, 3], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 5000 };
    });
    expect(world.analytics.count('streak_freeze_used')).toBe(0);
    world.view.play([4, 5, 2]);
    // Nights TONIGHT - 3 and TONIGHT - 2 were missed: both freezes are spent as the night is recorded.
    expect(world.analytics.of('streak_freeze_used')).toEqual([{ count: 2, streak: 2, freezes_left: 0 }]);
    expect(world.save.streak).toMatchObject({ current: 2, lastNight: TONIGHT - 1, freezes: 0 });
    world.view.celebrate();
    world.answer('primary');
    expect(world.analytics.count('streak_freeze_used')).toBe(1);
  });

  it('from several nights ago is named as such', () => {
    const world = start(leftOver(TONIGHT - 3, [1, 2]));
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT - 3} · an earlier night's puzzle`);
  });

  it('is dropped when it never left the keeper', () => {
    const world = start(leftOver(TONIGHT - 1, [1]));
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.save.daily.progress).toBeNull();
    expect(world.view.board.entrance).toBe('first');
  });
});

describe('discoveries', () => {
  // The night mirrors first appear: the daily puzzle is itself where a mechanic is met, so its
  // notes come straight before it. (On a later night a player who has not met a mechanic is given
  // a small island first: lessons.test.ts.)
  const DEBUT = GAME.mechanicDebutNight.mirror;
  const onDebut: Parameters<typeof createWorld>[0] = {
    nowMs: noonOf(DEBUT),
    prepare: (fakes) => (fakes.levels.dailies[DEBUT] = mirrorFogBoard(`daily-${DEBUT}`)),
  };

  it('each new mechanic gets one note before the board takes input, in order, once', () => {
    const first = start(veteran, onDebut);
    expect(first.view.loaded()).toEqual([`daily-${DEBUT}`]);
    expect(first.view.board.spotlight).toEqual(['mirror', 'fog']);
    expect(first.view.inputEnabled).toBe(false);
    const mirror = first.sheet('discovery');
    expect(mirror.discovery.id).toBe('mirror');
    expect(mirror.primary).toBe('Begin');
    expect(mirror.discovery.rule.length).toBeGreaterThan(10);

    first.answer('primary');
    expect(first.analytics.last('discovery')).toEqual({ id: 'mirror', mode: 'daily' });
    expect(first.sheet('discovery').discovery.id).toBe('fog');
    expect(first.view.inputEnabled).toBe(false);

    first.answer('dismiss');
    expect(first.state().sheet).toBeNull();
    expect(first.view.inputEnabled).toBe(true);
    expect(first.analytics.of('discovery')).toEqual([
      { id: 'mirror', mode: 'daily' },
      { id: 'fog', mode: 'daily' },
    ]);
    expect(Object.keys(first.save.discoveries).sort()).toEqual(['fog', 'mirror']);
    expect(first.state().journal.discoveries.map((note) => note.id)).toEqual(['mirror', 'fog']);
    first.view.step(1);
    expect(first.analytics.last('level_start')).toMatchObject({ mechanics: 'fog+mirror' });

    const second = first.reload(onDebut);
    expect(second.state().sheet).toBeNull();
    expect(second.view.board.spotlight).toEqual([]);
    expect(second.state().more.howToPlay.length).toBe(first.state().more.howToPlay.length);
  });

  it('a note that was not answered comes back with the board', () => {
    const first = start(veteran, onDebut);
    first.answer('primary');
    const second = first.reload(onDebut);
    expect(second.view.loaded()).toEqual([`daily-${DEBUT}`]);
    expect(second.sheet('discovery').discovery.id).toBe('fog');
    expect(second.view.board.spotlight).toEqual(['fog']);
  });
});
