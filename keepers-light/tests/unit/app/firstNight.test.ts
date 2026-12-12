import { describe, expect, it } from 'vitest';
import { CAPTIONS, HEADER, ISLAND, PROLOGUE_SHEET, TOASTS } from '../../../src/content/strings';
import { PROLOGUE } from '../../../src/content/journal';
import { GAME } from '../../../src/config/game';
import { isSolution } from '../../../src/core/rules';
import { LevelRun } from '../../../src/core/run';
import {
  bridgeBoard,
  createWorld,
  fogBoard,
  mirrorBoard,
  mirrorFogBoard,
  playFirstNight,
  pondBoard,
  POND_STUCK,
  rowBoard,
  TONIGHT,
} from './helpers';

describe('the hand-written test boards', () => {
  it('are real boards: each reference solution is a legal line over every tile', () => {
    for (const level of [rowBoard('a'), pondBoard('b'), mirrorBoard('c'), fogBoard('d'), bridgeBoard('e'), mirrorFogBoard('f')]) {
      expect(isSolution(level, level.solution), level.id).toBe(true);
    }
  });

  it('the pond board has a dead end', () => {
    const run = new LevelRun(pondBoard('b'));
    for (const cell of POND_STUCK) expect(run.step(cell).ok).toBe(true);
    expect(run.stuck).toBe(true);
    expect(run.complete).toBe(false);
  });
});

describe('boot', () => {
  it('shows nothing and reports nothing until the canvas is ready, then the first board at once', () => {
    const world = createWorld({ viewReady: false, variants: { juice: 'minimal' }, prepare: (fakes) => (fakes.port.cached = true) });
    expect(world.platform.calls).toEqual(['loadingStart']);
    expect(world.state().ready).toBe(false);
    expect(world.analytics.events).toEqual([]);
    expect(world.view.boards).toEqual([]);

    world.advance(420);
    world.view.emit('ready', undefined);

    const state = world.state();
    expect(state.ready).toBe(true);
    expect(state.sheet).toBeNull();
    expect(world.view.loaded()).toEqual(['ftue-1']);
    expect(world.platform.calls).toEqual(['loadingStart', 'loadingStop']);
    expect(world.analytics.names().slice(0, 4)).toEqual(['load_time', 'session_start', 'experiment_exposure', 'ftue_step_1']);
    expect(world.analytics.last('load_time')).toEqual({ ms: 420, cached: true });
    expect(world.analytics.last('session_start')).toEqual({
      session_n: 1,
      days_since_install: 0,
      platform: 'web',
      installed: false,
      source: 'direct',
    });
    expect(world.analytics.last('experiment_exposure')).toEqual({ key: 'juice', variant: 'minimal' });
    expect(world.analytics.last('ftue_step_1')).toEqual({ t_ms: 420 });
  });

  it('applies the saved settings to the services and sets the analytics context before the first board', () => {
    const world = createWorld({ viewReady: false, variants: { share_wording: 'b' } });
    expect(world.sfx.configured).toEqual([{ sound: true, ambience: true, muted: false }]);
    expect(world.haptics.configured).toEqual([true]);
    expect(world.analytics.enabled).toEqual([true]);
    expect(world.analytics.contexts).toEqual([{ app_version: GAME.version, platform: 'web', ab_share_wording: 'b' }]);
    expect(world.reminders.synced).toEqual([{ enabled: false, hour: world.save.settings.reminders.hour, minute: world.save.settings.reminders.minute, lastCompletedNight: null }]);
    expect(world.save.ab).toEqual({ share_wording: 'b' });
  });

  it('reports a visit opened from a reminder, and an installed app', () => {
    const world = createWorld({
      launch: { fromNotification: true, source: 'notification' },
      prepare: (fakes) => (fakes.port.installed = true),
    });
    expect(world.analytics.last('notif_open')).toEqual({ day: TONIGHT });
    expect(world.analytics.last('session_start')).toMatchObject({ installed: true, source: 'notification' });
  });

  it('starts the background work without waiting for it, and prefetches the first Night Watch board', () => {
    const world = createWorld({ deferInit: true });
    expect(world.state().ready).toBe(true);
    expect(world.levels.prefetched).toEqual([{ seedBase: world.save.watch.seedBase, index: 0, mechanics: [], curve: 'saw' }]);
  });
});

describe('the first night', () => {
  it('board one is bare: no counters, no buttons, no text, and a ghost from the first frame', () => {
    const world = createWorld();
    const state = world.state();
    expect(state.bare).toBe(true);
    expect(state.tab).toBe('tonight');
    expect(state.header).toEqual({ subtitle: HEADER.firstNight, streak: null });
    expect(state.play).toEqual({ hud: null, caption: { text: '', tone: 'calm' }, controls: [], locked: null, done: null, result: null });
    expect(world.view.board).toMatchObject({ ghost: { afterIdleMs: 0 }, entrance: 'first', review: false, rare: null, spotlight: [] });
    expect(world.view.inputEnabled).toBe(true);
  });

  it('fires the five steps, with the time since the page was opened', () => {
    const world = createWorld();
    world.advance(1000);
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 1000 });
    expect(world.analytics.last('level_start')).toMatchObject({ mode: 'ftue', id: 'ftue-1', mechanics: 'base', cells: 3 });
    expect(world.platform.calls).toContain('gameplayStart');

    world.advance(500);
    world.view.step(2);
    expect(world.analytics.last('ftue_step_3')).toEqual({ t_ms: 1500 });
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'ftue', id: 'ftue-1', moves: 2, undos: 0, hints: 0, stars: 3, attempts: 1 });
    expect(world.save.ftue).toMatchObject({ boardsDone: 1, done: false });

    // Nothing moves on until the celebration is over, and then the next board comes with no sheet between.
    expect(world.view.loaded()).toEqual(['ftue-1']);
    world.view.celebrate();
    expect(world.view.loaded()).toEqual(['ftue-1', 'ftue-2']);
    expect(world.view.board).toMatchObject({ ghost: { afterIdleMs: 5000 }, entrance: 'next' });
    expect(world.state().sheet).toBeNull();
    expect(world.state().play.controls).toEqual([]);

    world.view.light();
    expect(world.analytics.count('ftue_step_4')).toBe(1);
    expect(world.view.board.run.level.id).toBe('ftue-3');
    world.view.playSolution();
    expect(world.analytics.count('ftue_step_5')).toBe(1);
    expect(world.analytics.count('ftue_step_1')).toBe(1);
    expect(world.analytics.count('ftue_step_2')).toBe(1);
    expect(world.analytics.of('level_start').map((props) => props.id)).toEqual(['ftue-1', 'ftue-2', 'ftue-3']);
    expect(world.save.ftue).toMatchObject({ boardsDone: 3, done: true, skipped: false });
  });

  it('board three brings Undo and nothing else; a stuck line makes it glow and says so calmly', () => {
    const world = createWorld();
    world.view.light();
    world.view.light();
    let play = world.state().play;
    expect(play.hud).toBeNull();
    expect(play.controls).toEqual([{ id: 'undo', label: 'Undo', style: 'plain', glow: false, disabled: true }]);
    expect(play.caption.text).toBe('');

    world.view.play(POND_STUCK);
    play = world.state().play;
    expect(play.controls).toEqual([{ id: 'undo', label: 'Undo', style: 'plain', glow: true, disabled: false }]);
    expect(play.caption).toEqual({ text: CAPTIONS.stuckFirstNight, tone: 'notice' });

    world.press('undo');
    expect(world.view.calls).toContain('undo:button');
    play = world.state().play;
    expect(play.controls[0]).toMatchObject({ glow: false, disabled: false });
    expect(play.caption.text).toBe('');
  });

  it('ends with the prologue sheet, and stays bare until it is answered', () => {
    const world = createWorld();
    playFirstNight(world);
    const sheet = world.sheet('prologue');
    expect(sheet.title).toBe(PROLOGUE_SHEET.title);
    expect(sheet.page).toEqual({ n: 0, label: 'First page', short: PROLOGUE.short, more: PROLOGUE.more, fresh: false });
    expect(sheet.primary).toBe('One more night');
    expect(sheet.secondary).toBe('Continue tomorrow');
    expect(world.state().bare).toBe(true);
    expect(world.view.inputEnabled).toBe(false);
    // The tab bar is not there yet, and a tab intent from anywhere else changes nothing.
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(world.state().tab).toBe('tonight');
  });

  it('"One more night" opens tonight\'s puzzle', () => {
    const world = createWorld();
    playFirstNight(world);
    world.answer('primary');
    const state = world.state();
    expect(state.sheet).toBeNull();
    expect(state.bare).toBe(false);
    expect(state.tab).toBe('tonight');
    expect(state.header.subtitle).toBe(`Night ${TONIGHT} · Friday`);
    expect(state.header.streak).toMatchObject({ nights: 0, cold: true });
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.view.board.entrance).toBe('next');
    expect(world.view.inputEnabled).toBe(true);
    expect(state.play.hud).toEqual({ lit: 0, lanterns: 2, covered: 1, total: 6 });
  });

  it('"Continue tomorrow" and closing the sheet both go to the island, and tonight\'s puzzle waits untouched', () => {
    for (const action of ['secondary', 'dismiss'] as const) {
      const world = createWorld();
      playFirstNight(world);
      world.answer(action);
      const state = world.state();
      expect(state.bare).toBe(false);
      expect(state.tab).toBe('island');
      expect(state.island.caption).toBe(ISLAND.captionFirstNight);
      expect(state.island.caption).toContain('keeps one house');
      expect(world.view.shown).toBe('island');
      expect(world.analytics.last('map_view')).toEqual({ houses_lit: 0 });
      expect(world.save.daily.progress).toBeNull();
      expect(world.view.loaded()).not.toContain(`daily-${TONIGHT}`);

      world.dispatch({ type: 'tab', tab: 'tonight' });
      expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
      expect(world.view.run.line.length).toBe(1);
    }
  });

  it('a reload resumes at the next board, and after the last board at tonight\'s puzzle', () => {
    const first = createWorld();
    first.view.light();
    first.view.step(1);

    const second = first.reload();
    expect(second.state().bare).toBe(true);
    expect(second.view.loaded()).toEqual(['ftue-2']);
    expect(second.view.board.entrance).toBe('first');
    expect(second.analytics.count('ftue_step_1')).toBe(0);
    expect(second.analytics.last('session_start')).toMatchObject({ session_n: 2 });
    second.view.light();
    second.view.playSolution();

    // Closed during the last celebration: the first night is over, and its page is in the journal.
    const third = second.reload();
    expect(third.state().bare).toBe(false);
    expect(third.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(third.state().journal.pages.map((page) => page.n)).toEqual([0]);
  });

  it('keeps toasts back while only the board is shown', () => {
    const world = createWorld();
    world.platform.offerUpdate();
    expect(world.state().toast).toBeNull();
    playFirstNight(world);
    expect(world.state().toast).toBeNull();
    world.answer('primary');
    expect(world.state().toast).toMatchObject({ text: TOASTS.updateReady, action: { label: 'Reload' }, durationMs: 0 });
  });

  it('with the first night switched off, the game opens on tonight\'s puzzle and the prologue is in the journal', () => {
    const world = createWorld({ tunables: { ftue: { enabled: false } } });
    const state = world.state();
    expect(state.bare).toBe(false);
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.save.ftue).toMatchObject({ done: true, skipped: true });
    expect(state.journal.pages.map((page) => page.label)).toEqual(['Prologue']);
    expect(state.journal.emptyNote).toBeNull();
    expect(world.analytics.names()).not.toContain('ftue_step_1');
  });
});
