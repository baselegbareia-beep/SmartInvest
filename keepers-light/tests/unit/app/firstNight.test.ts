import { describe, expect, it } from 'vitest';
import { CAPTIONS, CONTROLS, FIRST_NIGHT_END, HEADER, ISLAND, TOASTS } from '../../../src/content/strings';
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
  noonOf,
  playFirstNight,
  pondBoard,
  POND_STUCK,
  rowBoard,
  TONIGHT,
  veteran,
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
      first_source: 'direct',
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

  it('a visit opened from a reminder is counted once: after a reload it is an ordinary visit', () => {
    const first = createWorld({ seed: veteran, launch: { fromNotification: true, source: 'notification' } });
    expect(first.analytics.count('notif_open')).toBe(1);
    // The source leaves the address only once it has been reported.
    expect(first.analytics.log.indexOf('notif_open')).toBeGreaterThan(first.analytics.log.indexOf('session_start'));
    expect(first.port.sourceCleared).toBe(1);

    const second = first.reload();
    expect(second.analytics.count('notif_open')).toBe(0);
    expect(second.analytics.last('session_start')).toMatchObject({ session_n: 2, source: 'direct' });
  });

  it('keeps where the very first visit came from, and reports it with every later session', () => {
    const first = createWorld({ launch: { source: 'reddit' } });
    expect(first.analytics.last('session_start')).toMatchObject({ source: 'reddit', first_source: 'reddit' });
    expect(first.save.firstSource).toBe('reddit');

    // The campaign mark is gone from the address, so the reload is a direct visit.
    const second = first.reload();
    expect(second.analytics.last('session_start')).toMatchObject({ source: 'direct', first_source: 'reddit' });

    const third = second.reload({ launch: { source: 'newsletter' } });
    expect(third.analytics.last('session_start')).toMatchObject({ session_n: 3, source: 'newsletter', first_source: 'reddit' });
    expect(third.save.firstSource).toBe('reddit');
  });

  it('starts the background work without waiting for it, and prefetches the first Night Watch board', () => {
    const world = createWorld({ deferInit: true });
    expect(world.state().ready).toBe(true);
    expect(world.levels.prefetched).toEqual([{ seedBase: world.save.watch.seedBase, index: 0, mechanics: [], curve: 'saw' }]);
  });
});

describe('a portal that answers after the first board', () => {
  const portal = { platformId: 'crazygames', deferInit: true, launch: { source: 'crazygames' } } as const;

  it('the session starts when the portal has answered, once, with what its invite link handed over', async () => {
    const world = createWorld(portal);
    // Nothing the player sees waits: the board is up and can be played.
    expect(world.state().ready).toBe(true);
    world.view.step(1);
    expect(world.analytics.names()).toEqual(['load_time', 'ftue_step_1', 'level_start', 'ftue_step_2']);
    expect(world.port.sourceCleared).toBe(0);

    world.platform.launch = { ...world.platform.launch, source: 'share_daily' };
    world.platform.finishInit();
    await world.settle();
    expect(world.analytics.of('session_start')).toEqual([
      { session_n: 1, days_since_install: 0, platform: 'crazygames', installed: false, source: 'share_daily', first_source: 'share_daily' },
    ]);
    expect(world.save.firstSource).toBe('share_daily');
    expect(world.port.sourceCleared).toBe(1);

    world.app.pageHidden();
    expect(world.analytics.count('session_start')).toBe(1);
    expect(world.analytics.names().slice(-2)).toEqual(['level_abandon', 'session_end']);
  });

  it('a page hidden before the portal answers begins its session then, before it ends, and never twice', async () => {
    const world = createWorld(portal);
    world.app.pageHidden();
    expect(world.analytics.names()).toEqual(['load_time', 'ftue_step_1', 'session_start', 'session_end']);
    expect(world.analytics.last('session_start')).toMatchObject({ source: 'crazygames', first_source: 'crazygames' });

    world.platform.launch = { ...world.platform.launch, source: 'share_daily' };
    world.platform.finishInit();
    await world.settle();
    world.app.pageVisible();
    expect(world.analytics.count('session_start')).toBe(1);
    expect(world.save.firstSource).toBe('crazygames');
  });

  it('a game torn down before the portal answers has still begun its session', async () => {
    const world = createWorld(portal);
    world.app.destroy();
    expect(world.analytics.names()).toEqual(['load_time', 'ftue_step_1', 'session_start']);
    world.platform.finishInit();
    await world.settle();
    expect(world.analytics.count('session_start')).toBe(1);
  });

  it('a page hidden before its first board is ready has neither begun nor ended a session', () => {
    const world = createWorld({ ...portal, viewReady: false });
    world.app.pageHidden();
    expect(world.analytics.events).toEqual([]);
  });

  it('a platform that is ready a moment after the board: one session start, right after the load time', async () => {
    const world = createWorld({ initSoon: true });
    expect(world.analytics.names()).toEqual(['load_time', 'ftue_step_1']);
    await world.settle();
    expect(world.analytics.names()).toEqual(['load_time', 'ftue_step_1', 'session_start']);
  });
});

describe('the first night', () => {
  it('board one is bare: no counters, no buttons, no text, and a ghost from the first frame', () => {
    const world = createWorld();
    const state = world.state();
    expect(state.bare).toBe(true);
    expect(state.tab).toBe('tonight');
    expect(state.header).toEqual({ subtitle: HEADER.firstNight, streak: null, lap: null });
    expect(state.play).toEqual({ hud: null, caption: { text: '', tone: 'calm', spoken: false, said: 0 }, controls: [], locked: null, done: null, result: null });
    expect(world.view.board).toMatchObject({ ghost: { afterIdleMs: 0 }, entrance: 'first', review: false, rare: null, spotlight: [] });
    expect(world.view.inputEnabled).toBe(true);
  });

  it('fires the six steps, with the time since the page was opened', () => {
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
    world.view.light();
    // The end of the three teaching boards; the fourth is the first real puzzle.
    expect(world.analytics.count('ftue_step_5')).toBe(1);
    expect(world.view.board.run.level.id).toBe('ftue-4');

    world.advance(2000);
    world.view.playSolution();
    expect(world.analytics.last('ftue_step_6')).toEqual({ t_ms: 3500 });
    for (const step of [1, 2, 3, 4, 5, 6] as const) expect(world.analytics.count(`ftue_step_${step}`), `step ${step}`).toBe(1);
    expect(world.analytics.of('level_start').map((props) => props.id)).toEqual(['ftue-1', 'ftue-2', 'ftue-3', 'ftue-4']);
    // The boards are lit; the first night itself is over when a way on under the last one is taken.
    expect(world.save.ftue).toEqual({ boardsDone: 4, done: false, skipped: false, strandedTold: false });
    world.view.celebrate();
    expect(world.save.ftue.done).toBe(false);
    world.press('first_night_next');
    expect(world.save.ftue).toEqual({ boardsDone: 4, done: true, skipped: false, strandedTold: false });
  });

  it('the keeper\'s lamp shows the way at once on board one, after a pause on boards two and three, and not on board four', () => {
    const world = createWorld();
    for (let board = 1; board <= 3; board++) world.view.light();
    expect(world.view.boards.map((options) => options.ghost)).toEqual([{ afterIdleMs: 0 }, { afterIdleMs: 5000 }, { afterIdleMs: 5000 }, null]);
    // Every first-night board holds its win the same short while before the next one comes.
    expect(world.view.celebrations()).toEqual(['brief', 'brief', 'brief', 'brief']);
  });

  it('tells the portal that play begins with the first move on every board and stops when it is lit', () => {
    const world = createWorld({ platformId: 'crazygames' });
    const hooks = (): string[] => world.platform.calls.filter((call) => call.startsWith('gameplay') || call === 'happytime');
    expect(hooks()).toEqual([]);
    for (let board = 1; board <= 4; board++) {
      world.view.step(world.view.run.level.solution[1]!);
      expect(hooks().length, `board ${board}, first move`).toBe(board * 2 - 1);
      expect(hooks()[hooks().length - 1]).toBe('gameplayStart');
      world.view.play(world.view.run.level.solution.slice(2));
      expect(hooks()[hooks().length - 1], `board ${board}, lit`).toBe('gameplayStop');
      world.view.celebrate();
    }
    // The first night's end under the lit fourth board: nothing is being played while it is read.
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['first_night_later', 'first_night_next']);
    expect(hooks()).toEqual(['gameplayStart', 'gameplayStop', 'gameplayStart', 'gameplayStop', 'gameplayStart', 'gameplayStop', 'gameplayStart', 'gameplayStop']);

    world.press('first_night_next');
    expect(hooks().length).toBe(8);
    world.view.step(0);
    expect(hooks().slice(8)).toEqual(['gameplayStart']);
    world.view.play(world.view.run.level.solution.slice(2));
    expect(hooks().slice(8)).toEqual(['gameplayStart', 'happytime', 'gameplayStop']);
  });

  it('a sheet that opens over a board in play stops play for the portal until the next step', () => {
    const world = createWorld({
      platformId: 'crazygames',
      seed: (save) => {
        veteran(save);
        save.streak = { current: 0, best: 5, lastNight: TONIGHT - 5, freezes: 2, broken: { previous: 5, noticedOnNight: TONIGHT } };
      },
    });
    const hooks = (): string[] => world.platform.calls.filter((call) => call.startsWith('gameplay'));
    world.view.step(0);
    expect(hooks()).toEqual(['gameplayStart']);
    world.dispatch({ type: 'streak_chip' });
    world.sheet('streak_repair');
    expect(hooks()).toEqual(['gameplayStart', 'gameplayStop']);
    world.answer('dismiss');
    expect(hooks()).toEqual(['gameplayStart', 'gameplayStop']);
    world.view.step(3);
    expect(hooks()).toEqual(['gameplayStart', 'gameplayStop', 'gameplayStart']);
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
    expect(play.caption).toMatchObject({ text: CAPTIONS.stuckFirstNight, tone: 'notice', spoken: true });

    world.press('undo');
    expect(world.view.calls).toContain('undo:button');
    play = world.state().play;
    expect(play.controls[0]).toMatchObject({ glow: false, disabled: false });
    expect(play.caption.text).toBe('');
  });

  it('board four is the first real puzzle: the counters, Undo, Restart and Hint, its own line, and no ghost', () => {
    const world = createWorld({ prepare: (fakes) => (fakes.levels.ftue = (n) => (n >= 3 ? pondBoard(`ftue-${n}`) : rowBoard(`ftue-${n}`))) });
    for (let board = 1; board <= 3; board++) world.view.light();
    expect(world.view.board).toMatchObject({ ghost: null, entrance: 'next', review: false, celebration: 'brief' });
    expect(world.state().bare).toBe(true);
    let play = world.state().play;
    expect(play.hud).toEqual({ lit: 0, lanterns: 2, covered: 1, total: 6 });
    expect(play.controls).toEqual([
      { id: 'undo', label: CONTROLS.undo, style: 'plain', glow: false, disabled: true },
      { id: 'restart', label: CONTROLS.restart, style: 'plain', glow: false, disabled: true },
      { id: 'hint', label: CONTROLS.hint, style: 'plain', glow: false, disabled: false },
    ]);
    expect(play.caption).toMatchObject({ text: 'This one needs a plan. Undo is free.', tone: 'calm', spoken: false });
    expect(CAPTIONS.boardFour).toBe('This one needs a plan. Undo is free.');

    // The line is for the start: the first step takes it away.
    world.view.step(0);
    expect(world.state().play.caption.text).toBe('');
    // A stuck line has the first night's own words, and Undo glows.
    world.press('restart');
    world.view.play(POND_STUCK);
    play = world.state().play;
    expect(play.caption).toMatchObject({ text: CAPTIONS.stuckFirstNight, tone: 'notice', spoken: true });
    expect(play.controls[0]).toMatchObject({ id: 'undo', glow: true, disabled: false });
    // The hint is a daily's, and free.
    world.press('hint');
    expect(world.view.hints).toHaveLength(1);
    expect(world.analytics.last('hint_used')).toMatchObject({ mode: 'ftue', id: 'ftue-4', hint_n: 1 });
  });

  it('ends on the lit fourth board, not on a sheet: the story under it, and two ways on', () => {
    const world = createWorld();
    playFirstNight(world);
    const state = world.state();
    expect(state.sheet).toBeNull();
    expect(state.bare).toBe(true);
    expect(world.view.shown).toBe('board');
    expect(world.view.board.run.level.id).toBe('ftue-4');
    expect(world.view.run.complete).toBe(true);
    expect(state.play).toEqual({
      hud: null,
      caption: { text: FIRST_NIGHT_END.story, tone: 'story', spoken: true, said: expect.any(Number) as number },
      controls: [
        { id: 'first_night_later', label: 'Continue tomorrow', style: 'quiet', glow: false, disabled: false },
        { id: 'first_night_next', label: "Tonight's island", style: 'primary', glow: false, disabled: false },
      ],
      locked: null,
      done: null,
      result: null,
    });
    expect(FIRST_NIGHT_END.story).toBe('The last lantern went out at three in the morning. The keeper did not return.');
    // The page turns as the story appears.
    expect(world.sfx.sounds.filter((sound) => sound === 'page')).toHaveLength(1);
    // The tab bar is not there yet, and a tab intent from anywhere else changes nothing.
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(world.state().tab).toBe('tonight');
    expect(world.state().badges).toEqual([]);
  });

  it('in the lantern-only arm the end says one plain line, and the journal has nothing new to show', () => {
    const world = createWorld({ tunables: { daily: { reward: 'lantern' } } });
    playFirstNight(world);
    expect(world.state().play.caption).toMatchObject({ text: FIRST_NIGHT_END.plain, tone: 'story', spoken: true });
    expect(FIRST_NIGHT_END.plain).toBe('Every night brings one new island, the same for everyone.');
    world.press('first_night_next');
    expect(world.state().badges).not.toContain('journal');
  });

  it('each way on is written at once: a page closed the next moment does not come back to the end', () => {
    for (const id of ['first_night_next', 'first_night_later'] as const) {
      const world = createWorld();
      playFirstNight(world);
      const stored = (): { ftue: { done: boolean } } => JSON.parse(world.store.get(GAME.storage.save) ?? '{}') as { ftue: { done: boolean } };
      expect(stored().ftue.done, id).toBe(false);
      world.press(id);
      // No timer has run and the page was not hidden: the write did not wait for either.
      expect(stored().ftue.done, id).toBe(true);
    }
  });

  it('"Tonight\'s island" opens tonight\'s puzzle', () => {
    const world = createWorld();
    playFirstNight(world);
    world.press('first_night_next');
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

  it('a second tap on the way on, landing before the screen has changed, does nothing more', () => {
    const world = createWorld();
    playFirstNight(world);
    world.press('first_night_next');
    world.press('first_night_next');
    world.press('first_night_later');
    expect(world.view.loaded().filter((id) => id === `daily-${TONIGHT}`)).toHaveLength(1);
    expect(world.sfx.sounds.filter((sound) => sound === 'tap')).toHaveLength(1);
    expect(world.state().tab).toBe('tonight');
  });

  it('"Continue tomorrow" goes to the island, and tonight\'s puzzle waits untouched', () => {
    const world = createWorld();
    playFirstNight(world);
    world.press('first_night_later');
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
  });

  it('the prologue waits in the journal, whose tab says so once the tabs are there', () => {
    const world = createWorld();
    playFirstNight(world);
    world.press('first_night_later');
    expect(world.state().badges).toContain('journal');
    expect(world.state().journal.pages.map((page) => page.n)).toEqual([0]);
    expect(world.state().journal.pages[0]).toMatchObject({ n: 0, label: 'Prologue', short: PROLOGUE.short, more: PROLOGUE.more });
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(world.state().badges).not.toContain('journal');
  });

  it('when tonight\'s puzzle is lit already, the way on is Night Watch, and neither button is highlighted', () => {
    const world = createWorld({
      seed: (save) => {
        save.ftue.boardsDone = 3;
        save.daily.results[String(TONIGHT)] = { night: TONIGHT, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 9000, lanterns: 2, cells: 6, completedAt: noonOf(TONIGHT) - 60_000 };
      },
    });
    expect(world.view.loaded()).toEqual(['ftue-4']);
    world.view.light();
    expect(world.state().play.controls).toEqual([
      { id: 'first_night_later', label: 'Continue tomorrow', style: 'plain', glow: false, disabled: false },
      { id: 'first_night_next', label: 'Another island', style: 'plain', glow: false, disabled: false },
    ]);
    world.press('first_night_next');
    expect(world.state().tab).toBe('watch');
    expect(world.analytics.last('night_watch_start')).toMatchObject({ source: 'ftue' });
  });

  it('a first night left at the sheet of the old three boards carries on with the fourth (H27)', () => {
    const world = createWorld({ seed: (save) => (save.ftue.boardsDone = 3) });
    expect(world.state().bare).toBe(true);
    expect(world.view.loaded()).toEqual(['ftue-4']);
    expect(world.view.board).toMatchObject({ entrance: 'first', ghost: null, review: false });
    expect(world.state().play.caption.text).toBe(CAPTIONS.boardFour);
    expect(world.analytics.names()).toEqual(['load_time', 'session_start']);
  });

  it('a reload resumes at the next board, and after the last board at the first night\'s end', () => {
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
    second.view.light();
    second.view.playSolution();
    expect(second.analytics.count('ftue_step_6')).toBe(1);

    // Closed during the last celebration: the first night's end still comes, under the lit board.
    const third = second.reload();
    expect(third.state().bare).toBe(true);
    expect(third.view.loaded()).toEqual(['ftue-4']);
    expect(third.view.board).toMatchObject({ review: true, entrance: 'restore' });
    expect(third.state().sheet).toBeNull();
    expect(third.state().play.caption).toMatchObject({ text: FIRST_NIGHT_END.story, tone: 'story', spoken: true });
    expect(third.state().play.controls.map((control) => control.id)).toEqual(['first_night_later', 'first_night_next']);
    expect(third.sfx.sounds).toContain('page');
    // The boards were lit once and are not reported again.
    expect(third.analytics.names()).toEqual(['load_time', 'session_start']);
    expect(third.save.ftue).toEqual({ boardsDone: 4, done: false, skipped: false, strandedTold: false });

    // Closed again with the end on screen: it comes once more, and a way on ends the first night for good.
    const fourth = third.reload();
    expect(fourth.state().play.controls.map((control) => control.id)).toEqual(['first_night_later', 'first_night_next']);
    fourth.press('first_night_next');
    expect(fourth.save.ftue).toEqual({ boardsDone: 4, done: true, skipped: false, strandedTold: false });
    expect(fourth.state().bare).toBe(false);
    expect(fourth.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(fourth.state().journal.pages.map((page) => page.n)).toEqual([0]);

    const fifth = fourth.reload();
    expect(fifth.state().sheet).toBeNull();
    expect(fifth.state().bare).toBe(false);
    expect(fifth.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    const all = [first, second, third, fourth, fifth].flatMap((world) => world.analytics.names());
    expect(all.filter((name) => name === 'ftue_step_6').length).toBe(1);
    expect(all.filter((name) => name === 'level_complete').length).toBe(4);
  });

  it('keeps toasts back while only the board is shown', () => {
    const world = createWorld();
    world.platform.offerUpdate();
    expect(world.state().toast).toBeNull();
    playFirstNight(world);
    expect(world.state().toast).toBeNull();
    world.press('first_night_next');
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
