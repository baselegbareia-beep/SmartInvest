import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { PAGES } from '../../../src/content/journal';
import { DISCOVERIES } from '../../../src/content/discoveries';
import { CAPTIONS, DAILY_DONE, TOASTS, TONIGHT as TONIGHT_TEXT } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { clockTimeText, nightStartMs } from '../../../src/meta/calendar';
import type { Level } from '../../../src/core/types';
import { seasonVM } from '../../../src/app/viewModels';
import { nextPuzzleText } from '../../../src/ui/lib/time';
import { createWorld, lightTonight, mirrorFogBoard, noonOf, pondBoard, POND_STUCK, skipInterlude, TONIGHT, veteran, type World } from './helpers';

/**
 * When the next night begins, on the clock of the machine the tests run on (the game passes no
 * locale or time zone: the player's own are used). The night after TONIGHT unless another is named.
 */
function nextAt(night = TONIGHT): string {
  return clockTimeText(nightStartMs(night + 1));
}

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

  it("after the celebration the island takes the stage: tonight's house lights, and the sheet rises over it 1.6 s after its window", () => {
    const world = start();
    world.view.playSolution();
    expect(world.state().badges).toEqual(['journal', 'island']);
    world.view.celebrate();
    let state = world.state();
    expect(state.interlude).toEqual({ text: 'The first house on Skerry Wick is lit.', skipLabel: 'Continue' });
    expect(state.sheet).toBeNull();
    expect(state.tab).toBe('tonight');
    expect(world.view.shown).toBe('island');
    expect(world.view.island).toMatchObject({ lit: 1, justLit: 1, selected: null, reduceMotion: false });
    // Under the island, the house's words, spoken; no counters and no buttons.
    expect(state.play).toMatchObject({ hud: null, caption: { text: DAILY_DONE.house(1), tone: 'calm', spoken: true }, controls: [], done: null });
    // The player sees the house now: the island tab has nothing new to show for it. The journal's page still waits.
    expect(state.badges).toEqual(['journal']);
    expect(state.island.selected).toBeNull();
    expect(world.analytics.count('done_for_today_shown')).toBe(0);
    expect(world.analytics.count('map_view')).toBe(0);
    expect(world.sfx.bells).toEqual([]);

    // The island scene says the window is lit: the house's bells, and the sheet a moment later.
    world.advance(640);
    world.view.houseLit(1);
    expect(world.sfx.bells).toEqual(['house']);
    world.advance(1599);
    expect(world.state().sheet).toBeNull();
    world.advance(1);
    state = world.state();
    expect(state.interlude).toBeNull();
    expect(state.sheet?.kind).toBe('daily_done');
    expect(world.view.shown).toBe('island');
    expect(world.analytics.last('done_for_today_shown')).toEqual({ day: TONIGHT, streak: 1 });
    // The stars ring in one by one as the sheet shows them (H15).
    expect(world.sfx.bells).toEqual(['house', 'star:1']);
    world.advance(359);
    expect(world.sfx.bells).toEqual(['house', 'star:1', 'star:2']);
    world.advance(1);
    expect(world.sfx.bells).toEqual(['house', 'star:1', 'star:2', 'star:3']);
    // The safety wait went with the window: nothing opens a second sheet.
    world.advance(5000);
    expect(world.analytics.count('done_for_today_shown')).toBe(1);
  });

  it('a tap during the island opens the sheet at once, and nothing that was waiting opens it again', () => {
    const world = start();
    world.view.light();
    world.dispatch({ type: 'interlude_skip' });
    expect(world.state().interlude).toBeNull();
    expect(world.sheet('daily_done').houseLine).toBeNull();
    expect(world.analytics.count('done_for_today_shown')).toBe(1);
    // The window lights under the sheet: it rings nothing, and no timer opens the sheet again.
    world.view.houseLit(1);
    world.advance(5000);
    expect(world.analytics.count('done_for_today_shown')).toBe(1);
    expect(world.sfx.bells).toEqual(['star:1', 'star:2', 'star:3']);
    world.dispatch({ type: 'interlude_skip' });
    expect(world.analytics.count('done_for_today_shown')).toBe(1);
    expect(world.sheet('daily_done').kind).toBe('daily_done');
  });

  it('an island that never says its window is lit (a hidden page, a canvas that failed): the sheet opens 3 s after the island came', () => {
    const world = start();
    world.view.light();
    world.advance(2999);
    expect(world.state().sheet).toBeNull();
    expect(world.state().interlude).not.toBeNull();
    world.advance(1);
    expect(world.state().interlude).toBeNull();
    expect(world.sheet('daily_done').houseLine).toBeNull();
    // A window reported after that rings nothing.
    world.view.houseLit(1);
    expect(world.sfx.bells).not.toContain('house');
  });

  it('only the window of tonight\'s house counts, and only once', () => {
    const world = start();
    world.view.light();
    world.view.houseLit(2);
    world.advance(1600);
    expect(world.state().sheet).toBeNull();
    expect(world.sfx.bells).toEqual([]);
    world.view.houseLit(1);
    world.view.houseLit(1);
    expect(world.sfx.bells).toEqual(['house']);
    world.advance(1599);
    expect(world.state().sheet).toBeNull();
    world.advance(1);
    world.sheet('daily_done');
  });

  it('progress erased while the island shows tonight\'s house (the debug panel can): no sheet follows, and the new first night has the stage', () => {
    const world = start();
    world.view.light();
    world.dispatch({ type: 'erase_progress' });
    expect(world.state().interlude).toBeNull();
    expect(world.state().bare).toBe(true);
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe('ftue-1');
    // The old island says its window is lit, and the waits run out: nothing of the erased win comes back.
    world.view.houseLit(1);
    world.advance(5000);
    expect(world.state().sheet).toBeNull();
    expect(world.state().interlude).toBeNull();
    expect(world.sfx.bells).toEqual([]);
  });

  it('progress erased while the done sheet\'s stars ring: the bells stop and the new glass is not announced', () => {
    const world = start(regular(6));
    lightTonight(world);
    expect(world.sheet('daily_done').unlocks).toHaveLength(1);
    expect(world.sfx.bells).toEqual(['star:1']);
    world.dispatch({ type: 'erase_progress' });
    world.advance(5000);
    expect(world.sfx.bells).toEqual(['star:1']);
    expect(world.sfx.sounds).not.toContain('unlock');
    expect(world.state().sheet).toBeNull();
  });

  it('the tabs wait while the island shows tonight\'s house', () => {
    const world = start();
    world.view.light();
    for (const tab of ['island', 'journal', 'watch', 'more'] as const) world.dispatch({ type: 'tab', tab });
    expect(world.state().tab).toBe('tonight');
    expect(world.view.shown).toBe('island');
    expect(world.state().interlude).not.toBeNull();
    expect(world.analytics.count('map_view')).toBe(0);
  });

  it('a page sent to the background during the island comes back to the island, and to the sheet over it once that is due', () => {
    const world = start();
    world.view.light();
    world.app.pageHidden();
    expect(world.view.shown).toBe('none');
    world.app.pageVisible();
    expect(world.view.shown).toBe('island');
    expect(world.state().interlude).not.toBeNull();
    // Away past the safety wait: a hidden island says nothing, so the sheet opened meanwhile, over the island.
    world.app.pageHidden();
    world.advance(3000);
    expect(world.state().interlude).toBeNull();
    world.app.pageVisible();
    expect(world.view.shown).toBe('island');
    expect(world.sheet('daily_done').houseLine).toBeNull();
    world.answer('primary');
    expect(world.view.shown).toBe('board');
  });

  it('with reduced motion the house is shown lit at once; its bells ring as the island says so, and the sheet comes 1.6 s later, without star bells', () => {
    const world = start((save) => {
      veteran(save);
      save.settings.reduceMotion = true;
    });
    world.view.light();
    expect(world.view.island).toMatchObject({ justLit: 1, reduceMotion: true });
    expect(world.state().interlude).not.toBeNull();
    world.view.houseLit(1);
    expect(world.sfx.bells).toEqual(['house']);
    world.advance(1600);
    world.sheet('daily_done');
    world.advance(1000);
    expect(world.sfx.bells).toEqual(['house']);
  });

  it("in the 'minimal' arm the island shows the house lit at once, as with reduced motion, and only for the interlude", () => {
    const world = start(veteran, { tunables: { juice: 'minimal' } });
    world.view.light();
    expect(world.view.island).toMatchObject({ justLit: 1, reduceMotion: true });
    skipInterlude(world);
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.island.reduceMotion).toBe(false);
  });

  it('"Done for today" gives the stage back to the lit board under the lighthouse', () => {
    const world = start();
    lightTonight(world);
    expect(world.view.shown).toBe('island');
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().play.done?.text).toBe(TONIGHT_TEXT.done);
  });

  it('"Share result" opens the share sheet over the done sheet, which is there again when it closes', () => {
    const world = start();
    lightTonight(world);
    world.answer('secondary');
    world.sheet('share');
    world.answer('dismiss');
    expect(world.sheet('daily_done').layout).toBe('first');
    expect(world.view.shown).toBe('island');
  });

  it("the first lit daily's sheet: Done for today and Another island side by side, neither highlighted, one line on Night Watch, and Share quiet", () => {
    const world = start();
    lightTonight(world);
    const sheet = world.sheet('daily_done');
    expect(sheet).toEqual({
      kind: 'daily_done',
      title: `Night ${TONIGHT} is lit`,
      stars: 3,
      summary: 'First try · clean line',
      // A streak of one says nothing yet.
      streakLine: null,
      // The island said it.
      houseLine: null,
      season: { lit: 1, total: 28, fill: world.state().journal.season.fill, fillFrom: seasonVM(0).fill, label: '1 of 28 houses lit' },
      page: { n: 1, label: 'Page 1', short: PAGES[0]!.short, more: PAGES[0]!.more, fresh: true },
      unlocks: [],
      chapterComplete: null,
      shareLabel: 'Share result',
      watchLabel: 'Another island',
      doneLabel: 'Done for today',
      closing: `The next island arrives at ${nextAt()}, in 12 h.`,
      layout: 'first',
      watchNote: 'Night Watch has more islands, as many as you like.',
      stagger: true,
      overIsland: true,
    });
    expect(sheet.season.fillFrom).toBeLessThan(sheet.season.fill);
    expect(world.view.inputEnabled).toBe(false);
  });

  it('the first sheet says it all in under 45 words, outside the journal page', () => {
    const world = start();
    lightTonight(world);
    const { page: _page, kind: _kind, stars: _stars, layout: _layout, season, ...said } = world.sheet('daily_done');
    const texts = [...Object.values(said).flat(), season.label].filter((text): text is string => typeof text === 'string');
    const words = texts.join(' ').split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
    expect(words.length).toBeLessThan(45);
  });

  it('every later sheet is laid out as before: Share and Done, and Night Watch as a quiet offer', () => {
    const world = start(regular(2));
    lightTonight(world);
    expect(world.sheet('daily_done')).toMatchObject({
      streakLine: '3 nights in a row.',
      houseLine: null,
      season: { lit: 3, fillFrom: seasonVM(2).fill, fill: seasonVM(3).fill },
      watchLabel: 'One more night in Night Watch',
      layout: 'usual',
      watchNote: null,
      closing: `The next island arrives at ${nextAt()}, in 12 h.`,
    });
  });

  it('a first lit daily that is late keeps its own sheet, laid out as before', () => {
    const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 10_100 });
    world.view.play([0, 3]);
    world.advance(20_000);
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    expect(world.state().interlude).toBeNull();
    expect(world.sheet('daily_done')).toMatchObject({ layout: 'usual', watchLabel: null, watchNote: null, houseLine: DAILY_DONE.house(1), closing: DAILY_DONE.lateClosing(TONIGHT) });
  });

  it('left open across a minute, the sheet says the time left as the Tonight tab behind it does', () => {
    const world = start();
    lightTonight(world);
    // The sheet's line, and what the Tonight tab says under the lit board once the sheet is closed
    // (until then the island is behind the sheet). The interface reads the real clock
    // (src/ui/view/play.ts); this world's clock has no debug offset.
    const said = (): { sheet: string; tab: string } => ({
      sheet: world.sheet('daily_done').closing,
      tab: nextPuzzleText(nightStartMs(TONIGHT + 1), world.clock.now(), nextAt()),
    });
    expect(said()).toEqual({ sheet: `The next island arrives at ${nextAt()}, in 12 h.`, tab: `The next island arrives at ${nextAt()}, in 12 h` });

    // Just over a minute later the tab's note has moved on; the sheet's line moves with it.
    world.advance(61_000);
    expect(said()).toEqual({ sheet: `The next island arrives at ${nextAt()}, in 11 h 59 min.`, tab: `The next island arrives at ${nextAt()}, in 11 h 59 min` });
    // Once per change, not on every tick.
    const published = world.states.length;
    world.advance(10_000);
    expect(world.states.length).toBe(published);
    world.advance(55_000);
    expect(said().sheet).toContain('in 11 h 58 min.');
    // The tab counts to the same moment.
    world.answer('primary');
    expect(world.state().play.done?.nextAtMs).toBe(nightStartMs(TONIGHT + 1));
  });

  /**
   * Review finding fixcheck-last F2: left open past 00:00 UTC, the sheet and the tab both counted
   * to the midnight after now and said the next puzzle was 24 h away, though it was already
   * waiting under the sheet. Both count to the night after the lit board's night.
   */
  describe('left open across 00:00 UTC', () => {
    const MINUTE = 60_000;

    /**
     * The sheet's line, and the note the Tonight tab shows under the lit board once the sheet is
     * closed (its nextAtMs is checked in '"Done for today" closes the sheet...'); the interface
     * reads the real clock, without the debug offset.
     */
    function said(world: World): { sheet: string; tab: string } {
      const realNow = world.clock.now() - world.clock.dayOffset() * MS_PER_DAY;
      return { sheet: world.sheet('daily_done').closing, tab: nextPuzzleText(nightStartMs(TONIGHT + 1), realNow, nextAt()) };
    }

    /** The sheet says what the tab says: the same time left, or both that the next puzzle is ready. */
    function agree(world: World, night: number): void {
      const { sheet, tab } = said(world);
      if (tab === 'The next island is ready') expect(sheet).toBe(DAILY_DONE.closingReady(night));
      else expect(sheet).toBe(DAILY_DONE.closing(nextAt(), tab.replace(/^The next island arrives at [^,]+, /, '')));
      expect(`${sheet} ${tab}`).not.toContain('24 h');
    }

    /** Light the board of `night` at 23:55:20 real time and leave its sheet open past midnight. */
    function acrossMidnight(dayOffset: number): void {
      const night = TONIGHT + dayOffset;
      const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 5 * MINUTE + 20_000, dayOffset });
      lightTonight(world);
      // The next night's start on the real clock: the debug days are not added to it.
      expect(said(world)).toEqual({ sheet: `The next island arrives at ${nextAt()}, in 5 min.`, tab: `The next island arrives at ${nextAt()}, in 5 min` });
      // Every quarter minute up to midnight and two minutes past it.
      for (let step = 0; step < 4 * 7; step++) {
        world.advance(MINUTE / 4);
        agree(world, night);
      }
      expect(said(world)).toEqual({ sheet: `That was the whole of night ${night}'s puzzle. The next one is ready.`, tab: 'The next island is ready' });

      // Closed, the night that has begun brings its own board.
      world.answer('primary');
      expect(world.state().sheet).toBeNull();
      expect(world.state().play.done).toBeNull();
      expect(world.state().header.subtitle).toContain(`Night ${night + 1}`);
    }

    it('the sheet and the Tonight tab agree at every minute, and past midnight both say the next puzzle is ready', () => {
      acrossMidnight(0);
    });

    it('the same with the debug clock days ahead: the time left is real time, to the night after the lit one', () => {
      acrossMidnight(3);
    });

    it('the exact moment of midnight is ready, a tick before it is the last minute', () => {
      const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 30_000 });
      lightTonight(world);
      world.advance(30_000 - 250);
      expect(said(world)).toEqual({ sheet: `The next island arrives at ${nextAt()}, in 1 min.`, tab: `The next island arrives at ${nextAt()}, in 1 min` });
      world.advance(250);
      expect(said(world)).toEqual({ sheet: DAILY_DONE.closingReady(TONIGHT), tab: 'The next island is ready' });
    });
  });

  it('the summary and the streak line follow how the night went', () => {
    const world = start(regular(6));
    world.view.play(POND_STUCK);
    world.press('undo');
    world.press('undo');
    world.press('restart');
    world.view.light();
    expect(world.state().interlude?.text).toBe('The seventh house on Skerry Wick is lit.');
    skipInterlude(world);
    const sheet = world.sheet('daily_done');
    expect(sheet.stars).toBe(2);
    expect(sheet.summary).toBe('2 tries · 3 steps back');
    // Seven in a row, with both freezes still unused: nothing is earned back.
    expect(sheet.streakLine).toBe('7 nights in a row.');
    expect(sheet.houseLine).toBeNull();
    expect(sheet.unlocks).toEqual(['New lamp glass: Harbour green. You can wear it in More.']);
    expect(world.analytics.last('cosmetic_unlock')).toEqual({ id: 'harbour', source: 'milestone' });
    expect(world.save.cosmetics.owned).toContain('harbour');
    // The glass's figure follows the sheet's star bells (H29), 600 ms after the sheet opened.
    expect(world.sfx.sounds).not.toContain('unlock');
    world.advance(599);
    expect(world.sfx.sounds).not.toContain('unlock');
    world.advance(1);
    expect(world.sfx.sounds.filter((sound) => sound === 'unlock')).toHaveLength(1);
  });

  it('a freeze earned back is mentioned in the streak line', () => {
    const world = start((save) => {
      regular(6)(save);
      save.streak.freezes = 1;
    });
    lightTonight(world);
    expect(world.sheet('daily_done').streakLine).toBe('7 nights in a row. A streak freeze has been earned back.');
  });

  it('the last night of the chapter says so, and later nights add no page and no house', () => {
    const world = start((save) => {
      veteran(save);
      save.chapter.pages = 27;
      save.chapter.houses = 27;
    });
    world.view.light();
    expect(world.state().interlude?.text).toBe('The twenty-eighth house on Skerry Wick is lit.');
    expect(world.view.island).toMatchObject({ lit: 28, justLit: 28, towerLit: true });
    skipInterlude(world);
    const sheet = world.sheet('daily_done');
    expect(sheet.page).toMatchObject({ n: 28, label: 'Page 28' });
    expect(sheet.chapterComplete).toContain('Chapter One is complete');
    expect(sheet.houseLine).toBeNull();

    const after = start((save) => {
      veteran(save);
      save.chapter.pages = 28;
      save.chapter.houses = 28;
    });
    after.view.light();
    // No house is lit: no island, and the sheet comes at once.
    expect(after.state().interlude).toBeNull();
    expect(after.view.shown).toBe('board');
    const later = after.sheet('daily_done');
    expect(later.page).toBeNull();
    expect(later.chapterComplete).toBeNull();
    expect(later.houseLine).toBe(DAILY_DONE.housesAllLit);
    expect(after.state().badges).toEqual([]);
  });

  it('"Done for today" closes the sheet and leaves the lit board with its quiet note', () => {
    const world = start();
    lightTonight(world);
    world.answer('primary');
    const state = world.state();
    expect(state.sheet).toBeNull();
    expect(state.play.done).toEqual({ text: "Tonight's island is lit.", nextAtMs: nightStartMs(TONIGHT + 1), nextAtClock: nextAt() });
    expect(TONIGHT_TEXT.done).toBe("Tonight's island is lit.");
    // Both plain: Night Watch is an offer beside Share, never the highlighted way on.
    expect(state.play.controls.map((control) => [control.id, control.label, control.style])).toEqual([
      ['share_result', 'Share result', 'plain'],
      ['go_watch', 'Another island', 'plain'],
    ]);
    expect(state.play.hud).toEqual({ lit: 2, lanterns: 2, covered: 6, total: 6 });
    expect(state.header.streak).toMatchObject({ nights: 1, cold: false });
  });

  it('the Night Watch offer on the sheet goes there', () => {
    const world = start();
    lightTonight(world);
    world.answer('tertiary');
    expect(world.state().sheet).toBeNull();
    expect(world.state().tab).toBe('watch');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'done_screen', level: 1 });
  });

  it('a lit night is shown for looking back, with the player\'s own line', async () => {
    const first = start();
    first.view.play([2, 5, 4, 3, 0]);
    first.view.celebrate();
    skipInterlude(first);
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
    lightTonight(world);
    expect(world.sheet('daily_done').closing).toBe(`The next island arrives at ${nextAt()}, in 12 h.`);
    world.answer('primary');
    expect(world.state().play.done?.nextAtMs).toBe(nightStartMs(TONIGHT + 1));
    expect(world.state().play.done?.nextAtClock).toBe(nextAt());
  });

  it('debug days that reach another season do not move the hour: the wall clock says when the next island arrives', () => {
    // In Los Angeles 00:00 UTC is 4:00 PM in winter and 5:00 PM in summer.
    const zone = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      const summer = clockTimeText(nightStartMs(TONIGHT + 201));
      expect(nextAt()).not.toBe(summer);
      const world = start(veteran, { dayOffset: 200 });
      lightTonight(world);
      expect(world.sheet('daily_done').closing).toBe(`The next island arrives at ${nextAt()}, in 12 h.`);
      world.answer('primary');
      expect(world.state().play.done?.nextAtClock).toBe(nextAt());
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('after "Done for today"', () => {
  const due = (save: SaveData, nowMs: number): void => {
    regular(5)(save);
    save.createdAt = nowMs - 30 * MS_PER_DAY;
  };

  it('offers the reminder first, and never the monthly question in the same session', async () => {
    const world = start(due);
    lightTonight(world);
    world.answer('primary');
    expect(world.sheet('reminder_prompt').kind).toBe('reminder_prompt');
    world.answer('secondary');
    await world.settle();
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.count('wellbeing_survey')).toBe(0);
  });

  it('asks the monthly question when no reminder offer is due', () => {
    const world = start(due, { prepare: (fakes) => (fakes.reminders.means = 'none') });
    lightTonight(world);
    world.answer('dismiss');
    expect(world.sheet('survey').question).toBe("Does Keeper's Light make your day a little better?");
  });

  it('shows nothing more when neither is due', () => {
    const world = start(regular(1));
    lightTonight(world);
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
  });

  it('does not follow the Night Watch offer or a share with a question', () => {
    const world = start(due);
    lightTonight(world);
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
    lightTonight(world);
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

  it('a puzzle finished just after midnight is last night\'s, though no tick has looked at the clock since', () => {
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - 30_100 });
    world.view.play([0, 3]);
    // Midnight passes 30.1 s later, between the ticks at 30 s and 30.25 s: the last tile is covered
    // 50 ms after it, before the next tick has compared the night.
    world.advance(30_150);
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

  /**
   * Review finding fixcheck-polish-3: the late sheet says that its night counts for itself and
   * that tonight's puzzle is waiting. The done sheet's closing line is composed again on every
   * tick (refreshClosing); the late sheet's must be left as it is.
   */
  it('the late sheet keeps its own closing line as the ticks and the minutes pass', () => {
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - 30_000 });
    world.view.play([0, 3]);
    world.advance(45_000);
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    const late = DAILY_DONE.lateClosing(TONIGHT);
    expect(world.sheet('daily_done').closing).toBe(late);
    world.advance(250);
    expect(world.sheet('daily_done').closing).toBe(late);
    world.advance(61_000);
    expect(world.sheet('daily_done').closing).toBe(late);
    expect(world.sheet('daily_done').doneLabel).toBe('On to tonight');
  });
});

/**
 * Review finding fixcheck-polish-1: the night was looked at once a minute, and closing a sheet
 * looked again only when such a look had fallen while it was open. A done sheet closed in the
 * first minute after 00:00 UTC left the old night's lit board on the table, under a note that
 * said the next puzzle was ready, for up to a minute, and so did a page with no sheet open. The
 * night is compared on every tick, and whatever held it back brings it the moment it ends.
 */
describe('the new night comes when the night turns', () => {
  /** Ticks come every 250 ms from the page's start. */
  const TICK = 250;

  /** The Tonight tab shows night TONIGHT + 1's own board, with the short toast. */
  function newNightOnTable(world: World, entrance: 'next' | 'restore' = 'next'): void {
    const state = world.state();
    expect(state.sheet).toBeNull();
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.view.board).toMatchObject({ entrance, review: false });
    expect(state.header.subtitle).toBe(`Night ${TONIGHT + 1} · Saturday`);
    expect(state.play.done).toBeNull();
    expect(state.toast?.text).toBe(TOASTS.newNight);
  }

  for (const past of [1_000, 5_000, 30_000, 39_000]) {
    it(`a board lit at 23:59:40 whose sheet is answered ${past / 1000} s past midnight: the new night's board at once`, () => {
      const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 20_000 });
      lightTonight(world);
      world.advance(20_000 + past);
      // The sheet already says the next puzzle is ready; the lit board waits under it.
      expect(world.sheet('daily_done').closing).toBe(DAILY_DONE.closingReady(TONIGHT));
      expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);

      world.answer('primary');
      newNightOnTable(world);
    });
  }

  it('however the sheet is closed', () => {
    const closed = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 20_000 });
    lightTonight(closed);
    closed.advance(25_000);
    closed.answer('dismiss');
    newNightOnTable(closed);

    const toWatch = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 20_000 });
    lightTonight(toWatch);
    toWatch.advance(25_000);
    toWatch.answer('tertiary');
    expect(toWatch.state().tab).toBe('watch');
    // The lit board was put away as the sheet closed; the tab brings the new night's.
    toWatch.dispatch({ type: 'tab', tab: 'tonight' });
    newNightOnTable(toWatch, 'restore');
  });

  it("with no sheet open, the new night's board comes within one tick after 00:00 UTC", () => {
    for (const lit of [false, true]) {
      // Midnight falls 100 ms after a tick: the next tick comes 150 ms past 00:00 UTC.
      const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 10_100 });
      if (lit) {
        lightTonight(world);
        world.answer('primary');
        expect(world.state().play.done?.nextAtMs).toBe(nightStartMs(TONIGHT + 1));
      }
      world.advance(10_099);
      expect(world.view.board.run.level.id, `lit ${lit}`).toBe(`daily-${TONIGHT}`);
      expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
      world.advance(TICK);
      newNightOnTable(world);
    }
  });

  it('a line in progress at midnight is kept, with one "kept" toast however long the page stays open', () => {
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - 10_100 });
    world.view.play([0, 3]);
    world.advance(10_099 + TICK);
    expect(world.state().toast?.text).toBe(TOASTS.newNightKept);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · last night's puzzle`);
    const keptToasts = (): number =>
      new Set(world.states.flatMap((state) => (state.toast?.text === TOASTS.newNightKept ? [state.toast.id] : []))).size;

    world.advance(5 * 60_000);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.view.run.line.path).toEqual([1, 0, 3]);
    expect(keptToasts()).toBe(1);

    world.view.play([4, 5, 2]);
    world.view.celebrate();
    expect(world.sheet('daily_done').closing).toBe(DAILY_DONE.lateClosing(TONIGHT));
    world.answer('primary');
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    expect(world.save.daily.results[String(TONIGHT)]).toBeDefined();
    expect(keptToasts()).toBe(1);
    expect(world.analytics.count('level_abandon')).toBe(0);
  });
});

/**
 * Review finding fixcheck-final A: checkNight holds a new night back while tonight's board is lit
 * and its celebration runs. With the night compared on every tick, that hold decides every
 * celebration that crosses 00:00 UTC, and nothing failed without it: the new night's board took
 * the lit one's place in the middle of the celebration, and the done sheet never opened.
 */
describe('a celebration that crosses 00:00 UTC', () => {
  const toastIds = (world: World, text: string): number =>
    new Set(world.states.flatMap((state) => (state.toast?.text === text ? [state.toast.id] : []))).size;

  it('the last tile at 23:59:59.7: the island, then the done sheet, and closing it brings the new night', () => {
    const world = start(veteran, { nowMs: nightStartMs(TONIGHT + 1) - 300 });
    world.view.playSolution();
    // The ticks pass 00:00 UTC while the lighting still plays.
    world.advance(1_000);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    expect(world.state().toast).toBeNull();

    // The island's interlude holds the new night back too.
    world.view.celebrate();
    expect(world.state().interlude).not.toBeNull();
    world.advance(640);
    world.view.houseLit(1);
    world.advance(1_600);
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    const sheet = world.sheet('daily_done');
    expect(sheet.title).toBe(`Night ${TONIGHT} is lit`);
    expect(sheet.closing).toBe(DAILY_DONE.closingReady(TONIGHT));
    expect(world.state().toast).toBeNull();
    expect(toastIds(world, TOASTS.newNight)).toBe(0);
    world.advance(2_000);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);

    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`, `daily-${TONIGHT + 1}`]);
    expect(world.state().toast?.text).toBe(TOASTS.newNight);
    expect(toastIds(world, TOASTS.newNight)).toBe(1);
    expect(world.analytics.count('daily_complete')).toBe(1);
    expect(world.analytics.count('level_abandon')).toBe(0);
  });
});

/**
 * Review finding fixcheck-final C: since the night is compared on every tick, a line in progress
 * at 00:00 UTC is told within a moment that it still counts ("kept" toast); finished a moment
 * later, it gets the late sheet, which says the same, and the toast was still there. The late
 * sheet takes that toast back, on screen or waiting, and leaves every other toast where it was.
 */
describe('a puzzle finished just after 00:00 UTC gets the late sheet and no second message', () => {
  const MIDNIGHT_IN = 10_100;
  const kept = (world: World): number =>
    new Set(world.states.flatMap((state) => (state.toast?.text === TOASTS.newNightKept ? [state.toast.id] : []))).size;
  const follow = (world: World): void => {
    world.platform.launch = { ...world.platform.launch, watchCode: 'zz-3-x-s' };
    world.app.linkChanged();
  };

  /** A line in progress, and the clock `ms` past midnight. */
  function lineAcrossMidnight(ms: number): World {
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - MIDNIGHT_IN });
    world.view.play([0, 3]);
    world.advance(MIDNIGHT_IN + ms);
    return world;
  }

  function finish(world: World): void {
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    const sheet = world.sheet('daily_done');
    expect(sheet.closing).toBe(DAILY_DONE.lateClosing(TONIGHT));
    expect(sheet.doneLabel).toBe('On to tonight');
  }

  for (const after of [400, 3_000, 20_000]) {
    it(`a line in progress at 00:00 finished ${after / 1000} s later: the late sheet, and the "kept" toast is gone`, () => {
      const world = lineAcrossMidnight(after);
      expect(world.state().toast?.text).toBe(TOASTS.newNightKept);
      finish(world);
      expect(world.state().toast).toBeNull();

      world.answer('primary');
      expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
      expect(world.state().toast?.text).toBe(TOASTS.nowTonight(TONIGHT + 1));
      world.dispatch({ type: 'toast_dismiss' });
      expect(world.state().toast).toBeNull();
      expect(kept(world)).toBe(1);
    });
  }

  it('a line still in progress keeps its one "kept" toast', () => {
    const world = lineAcrossMidnight(400);
    world.advance(5 * 60_000);
    expect(world.state().toast?.text).toBe(TOASTS.newNightKept);
    world.view.step(4);
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.state().toast?.text).toBe(TOASTS.newNightKept);
    expect(kept(world)).toBe(1);
  });

  it('a toast that waits behind the "kept" toast is shown in its place', () => {
    const world = lineAcrossMidnight(400);
    const keptToast = world.state().toast;
    follow(world);
    expect(world.state().toast).toEqual(keptToast);
    finish(world);
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    world.dispatch({ type: 'toast_dismiss' });
    expect(world.state().toast).toBeNull();
  });

  it('a "kept" toast still waiting behind another is taken back as well, and the one in front stays', () => {
    // A friend's word shown just before midnight; the "kept" toast waits behind it.
    const world = start(regular(2), { nowMs: nightStartMs(TONIGHT + 1) - MIDNIGHT_IN });
    world.view.play([0, 3]);
    world.advance(MIDNIGHT_IN - 200);
    follow(world);
    const inFront = world.state().toast;
    expect(inFront?.text).toBe(TOASTS.challengeWaiting);
    world.advance(600);
    expect(world.state().toast).toEqual(inFront);

    finish(world);
    expect(world.state().toast).toEqual(inFront);
    world.dispatch({ type: 'toast_dismiss' });
    expect(world.state().toast).toBeNull();
    expect(kept(world)).toBe(0);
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

  it('a puzzle finished after the clock went back past its night records nothing: the board is put away as it is lit', () => {
    const world = start(regular(0));
    world.view.play([0, 3, 4, 5]);
    // The clock is put back a day, and the last tile is covered before the minute's check has run.
    world.clock.jump(-MS_PER_DAY);
    world.view.step(2);

    // Night TONIGHT is still to come: nothing is recorded for it, and nothing celebrates.
    expect(world.save.daily.results).toEqual({});
    expect(world.analytics.count('level_complete')).toBe(0);
    expect(world.analytics.count('daily_complete')).toBe(0);
    expect(world.save.streak).toMatchObject({ current: 0, lastNight: null });
    expect(world.save.chapter.houses).toBe(0);
    world.view.celebrate();
    expect(world.state().sheet).toBeNull();
    expect(world.state().toast).toBeNull();
    // The board of the night it now is has taken its place, and the line is kept for its own night.
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT - 1}`);
    expect(world.state().header.subtitle).toContain(`Night ${TONIGHT - 1}`);
    expect(world.save.daily.progress).toMatchObject({ levelId: `daily-${TONIGHT}`, path: [1, 0, 3, 4, 5] });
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

describe('new rules are taught on the board (H19)', () => {
  // The night fog first appears, before mirrors: the daily puzzle is itself where a mechanic is
  // met. (On a later night a player who has not met a mechanic is given a small island first:
  // lessons.test.ts.)
  const DEBUT = GAME.mechanicDebutNight.fog;
  const onDebut: Parameters<typeof createWorld>[0] = {
    nowMs: noonOf(DEBUT),
    prepare: (fakes) => (fakes.levels.dailies[DEBUT] = mirrorFogBoard(`daily-${DEBUT}`)),
  };

  it('a board with mechanics the player has not met opens at once, its new tiles pulsing, with one line on the first of them', () => {
    const first = start(veteran, onDebut);
    expect(first.view.loaded()).toEqual([`daily-${DEBUT}`]);
    expect(first.state().sheet).toBeNull();
    expect(first.view.inputEnabled).toBe(true);
    expect(first.view.board.spotlight).toEqual(['mirror', 'fog']);
    // Fog came first on the calendar: its line is the one under the board.
    expect(first.state().play.caption).toMatchObject({ text: DISCOVERIES.fog.teach, tone: 'calm' });
    expect(DISCOVERIES.fog.teach).toBe('Fog: you cannot step into it. A lit lantern clears the fog around it.');

    // Both are met now: recorded and reported as the board opens, in the order they first
    // appeared, and the keeper's notes on them wait in the journal.
    expect(first.analytics.of('discovery')).toEqual([
      { id: 'fog', mode: 'daily' },
      { id: 'mirror', mode: 'daily' },
    ]);
    expect(Object.keys(first.save.discoveries).sort()).toEqual(['fog', 'mirror']);
    expect(first.state().journal.discoveries.map((note) => note.id)).toEqual(['fog', 'mirror']);
    expect(first.state().badges).toEqual(['journal']);

    // The line is for the start.
    first.view.step(1);
    expect(first.state().play.caption.text).toBe('');
    expect(first.analytics.last('level_start')).toMatchObject({ mechanics: 'fog+mirror' });

    // Met once, met for good: the board comes back with nothing to teach.
    const second = first.reload(onDebut);
    expect(second.state().sheet).toBeNull();
    expect(second.view.board.spotlight).toEqual([]);
    second.press('restart');
    expect(second.state().play.caption.text).toBe('');
    expect(second.analytics.count('discovery')).toBe(0);
    expect(second.state().more.howToPlay.length).toBe(first.state().more.howToPlay.length);
  });

  it('a board closed before its first move does not teach again: the mechanic was met when it opened', () => {
    const first = start(veteran, onDebut);
    const second = first.reload(onDebut);
    expect(second.view.loaded()).toEqual([`daily-${DEBUT}`]);
    expect(second.view.board.spotlight).toEqual([]);
    expect(second.state().play.caption.text).toBe('');
    expect(second.analytics.count('discovery')).toBe(0);
  });
});
