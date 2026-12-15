import { describe, expect, it } from 'vitest';
import { unseenBefore } from '../../../src/app/entry';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { PLANNED_EVENTS, type EventName } from '../../../src/contracts/events';
import type { SaveData } from '../../../src/contracts/save';
import { TOASTS } from '../../../src/content/strings';
import { createWorld, lightTonight, memoryStore, mirrorBoard, playFirstNight, skipInterlude, TONIGHT, veteran, type World } from './helpers';

describe('a session', () => {
  it('ends when the page is hidden: the save is written, an unfinished board is reported once, sinks are flushed', () => {
    const world = createWorld({ seed: veteran });
    world.view.play([0, 3]);
    world.advance(8000);
    world.app.pageHidden();

    expect(world.analytics.names().slice(-2)).toEqual(['level_abandon', 'session_end']);
    expect(world.analytics.last('level_abandon')).toMatchObject({ mode: 'daily', id: `daily-${TONIGHT}`, reason: 'session_end', progress_pct: 40, time_s: 8 });
    expect(world.analytics.last('session_end')).toEqual({ duration_s: 8, levels_completed: 0, levels_started: 1 });
    expect(world.analytics.flushes).toBe(1);
    expect(world.view.shown).toBe('none');
    expect(world.platform.calls[world.platform.calls.length - 1]).toBe('gameplayStop');
    expect(JSON.parse(world.store.get(GAME.storage.save) ?? '{}')).toMatchObject({ daily: { progress: { path: [1, 0, 3] } }, stats: { playMs: 8000 } });

    // pagehide after visibilitychange: nothing is said twice.
    world.app.pageHidden();
    expect(world.analytics.count('session_end')).toBe(1);
    expect(world.analytics.flushes).toBe(1);
  });

  it('carries on after a short absence, and reports the same unfinished board only once', () => {
    const world = createWorld({ seed: veteran });
    world.view.play([0, 3]);
    world.app.pageHidden();
    world.clock.jump(5 * 60_000);
    world.app.pageVisible();
    expect(world.view.shown).toBe('board');
    expect(world.analytics.count('session_start')).toBe(1);
    world.view.step(4);
    world.app.pageHidden();
    expect(world.analytics.count('level_abandon')).toBe(1);
    expect(world.analytics.count('level_start')).toBe(1);
    expect(world.analytics.count('session_end')).toBe(2);
  });

  it('starts a new one after a long absence', () => {
    const world = createWorld({ seed: veteran, variants: { juice: 'minimal' } });
    world.view.play([0, 3]);
    world.advance(4000);
    world.app.pageHidden();
    world.clock.jump(GAME.sessionGapMs + 1000);
    world.app.pageVisible();

    expect(world.analytics.of('session_start')).toEqual([
      { session_n: 1, days_since_install: 0, platform: 'web', installed: false, source: 'direct', first_source: 'direct' },
      { session_n: 2, days_since_install: 0, platform: 'web', installed: false, source: 'resume', first_source: 'direct' },
    ]);
    expect(world.analytics.count('experiment_exposure')).toBe(2);
    expect(world.save.stats.sessions).toBe(2);
    // The event log numbers its entries by session: it hears of the new one before the first event of it.
    expect(world.analytics.sessions).toEqual([2]);
    expect(world.analytics.log.indexOf('setSession:2')).toBe(world.analytics.log.lastIndexOf('session_start') - 1);
    expect(world.app.testApi().events().filter((event) => event.name === 'session_start').map((event) => event.session)).toEqual([1, 2]);

    // The board picked up again counts as started and, if left, as abandoned in the new session too.
    world.view.step(4);
    world.advance(2000);
    world.app.pageHidden();
    expect(world.analytics.count('level_start')).toBe(2);
    expect(world.analytics.count('level_abandon')).toBe(2);
    expect(world.analytics.last('session_end')).toEqual({ duration_s: 2, levels_completed: 0, levels_started: 1 });
  });

  it('counts nothing while the page is hidden: not play time, not the board\'s clock, not the session', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.advance(5_000);
    world.app.pageHidden();
    // Hidden right after a move: by the idle rule alone this would still be play.
    world.advance(20_000);
    expect(world.save.stats.playMs).toBe(5_000);
    world.app.pageVisible();
    world.advance(5_000);
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(10_000);
    expect(world.view.run.activeMs).toBe(10_000);
    expect(world.analytics.of('session_end').map((props) => props.duration_s)).toEqual([5, 10]);
  });

  it('reports an unfinished board on the other play tab as well when the session ends', async () => {
    const world = createWorld({ seed: veteran });
    world.view.play([0, 3]);
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.analytics.count('level_abandon')).toBe(0);
    world.app.pageHidden();
    expect(world.analytics.of('level_abandon')).toMatchObject([{ mode: 'daily', id: `daily-${TONIGHT}`, reason: 'session_end', progress_pct: 40 }]);
    expect(JSON.parse(world.store.get(GAME.storage.save) ?? '{}')).toMatchObject({ daily: { progress: { path: [1, 0, 3] } } });
  });

  it('counts what was finished, and does not call a finished or untouched board abandoned', () => {
    const world = createWorld({ seed: veteran });
    world.view.light();
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'watch' });
    world.app.pageHidden();
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.analytics.last('session_end')).toMatchObject({ levels_completed: 1, levels_started: 1 });
  });

  it('shows the island again when the player comes back to it', () => {
    const world = createWorld({ seed: veteran });
    world.dispatch({ type: 'tab', tab: 'island' });
    world.app.pageHidden();
    expect(world.view.shown).toBe('none');
    world.app.pageVisible();
    expect(world.view.shown).toBe('island');
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.app.pageHidden();
    world.app.pageVisible();
    expect(world.view.shown).toBe('none');
  });

  it('a celebration that ended while the player was on another tab is picked up on return', () => {
    const world = createWorld({ seed: veteran });
    world.view.playSolution();
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.view.celebrate();
    expect(world.state().sheet).toBeNull();
    expect(world.state().interlude).toBeNull();
    // Back on Tonight, the win goes on where it stopped: tonight's house on the island, then the sheet.
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.state().interlude).not.toBeNull();
    expect(world.view.shown).toBe('island');
    skipInterlude(world);
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.analytics.count('done_for_today_shown')).toBe(1);
  });

  /**
   * H27: a line kept in the save replays on the board as far as it is legal. On a night that was
   * made again since it was drawn, it may then cover the whole board: nobody drew that line on this
   * board, so it is no win. The board starts from the keeper, and nothing is recorded.
   */
  it('a kept line that covers the whole board when it comes back is no win: the board starts from the keeper', () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.daily.progress = { levelId: `daily-${TONIGHT}`, path: [1, 0, 3, 4, 5, 2], undos: 1, hints: 0, attempts: 1, moves: 7, activeMs: 9000 };
      },
    });
    expect(world.view.board).toMatchObject({ review: false });
    expect(world.view.run.line.path).toEqual([1]);
    expect(world.view.run.complete).toBe(false);
    expect(world.state().sheet).toBeNull();
    expect(world.state().interlude).toBeNull();
    expect(world.save.daily.results[String(TONIGHT)]).toBeUndefined();
    expect(world.analytics.count('daily_complete')).toBe(0);
    expect(world.analytics.count('level_complete')).toBe(0);
    // Drawn now, it is a win like any other.
    world.view.light();
    expect(world.save.daily.results[String(TONIGHT)]).toMatchObject({ stars: 3 });
  });

  it("the same for a friend's island and the player's own watch", async () => {
    const code = 'zz-3-x-s';
    const challenge = createWorld({
      seed: (save) => {
        veteran(save);
        save.watch.challenge = { code, progress: { levelId: `watch-${code}`, path: [1, 0, 3, 4, 5, 2], undos: 0, hints: 0, attempts: 1, moves: 5, activeMs: 4000 } };
      },
    });
    challenge.dispatch({ type: 'tab', tab: 'watch' });
    await challenge.settle();
    expect(challenge.view.board.run.level.id).toBe(`watch-${code}`);
    expect(challenge.view.run.line.path).toEqual([1]);
    expect(challenge.analytics.count('level_complete')).toBe(0);

    const own = createWorld({
      seed: (save) => {
        veteran(save);
        save.watch.progress = { levelId: `watch-${code}`, path: [1, 0, 3, 4, 5, 2], undos: 0, hints: 0, attempts: 1, moves: 5, activeMs: 4000 };
      },
    });
    own.dispatch({ type: 'tab', tab: 'watch' });
    await own.settle();
    expect(own.view.board.run.level.id).toBe(`watch-${code}`);
    expect(own.view.run.line.path).toEqual([1]);
    expect(own.save.watch).toMatchObject({ solved: 0 });
    expect(own.analytics.count('level_complete')).toBe(0);
  });
});

describe('a page that is loaded in the background', () => {
  const FIRST = { session_n: 1, days_since_install: 0, platform: 'web', installed: false, source: 'direct', first_source: 'direct' };

  it('begins its one session when it is first shown, however long it waited, and counts time from then', () => {
    const world = createWorld({ seed: veteran, startHidden: true });
    // The first board was ready in the background: the load is measured, nothing else has begun.
    expect(world.analytics.names()).toEqual(['load_time']);
    world.advance(GAME.sessionGapMs + 60_000);
    expect(world.analytics.names()).toEqual(['load_time']);
    expect(world.save.stats.playMs).toBe(0);

    world.app.pageVisible();
    expect(world.port.reloads).toBe(0);
    expect(world.view.shown).toBe('board');
    // The session this page load was counted as, not a second one after "a long absence".
    expect(world.analytics.of('session_start')).toEqual([FIRST]);
    expect(world.analytics.sessions).toEqual([]);
    expect(world.save.stats.sessions).toBe(1);

    world.view.step(0);
    world.advance(5_000);
    world.app.pageHidden();
    expect(world.analytics.last('session_end')).toEqual({ duration_s: 5, levels_completed: 0, levels_started: 1 });
    expect(world.save.stats.playMs).toBe(5_000);
    expect(world.view.run.activeMs).toBe(5_000);

    // From here it is a page like any other: a short absence carries on, a long one is a new session.
    world.clock.jump(60_000);
    world.app.pageVisible();
    expect(world.analytics.count('session_start')).toBe(1);
    world.app.pageHidden();
    world.clock.jump(GAME.sessionGapMs + 1000);
    world.app.pageVisible();
    expect(world.analytics.of('session_start').map((props) => props.session_n)).toEqual([1, 2]);
  });

  it('whose first board is ready only once it is shown begins its session then', () => {
    const world = createWorld({ seed: veteran, startHidden: true, viewReady: false });
    world.advance(GAME.sessionGapMs + 60_000);
    world.app.pageVisible();
    expect(world.analytics.events).toEqual([]);

    world.view.emit('ready', undefined);
    expect(world.analytics.names()).toEqual(['load_time', 'session_start']);
    expect(world.analytics.last('session_start')).toEqual(FIRST);
    world.advance(3_000);
    world.app.pageHidden();
    expect(world.analytics.last('session_end')).toMatchObject({ duration_s: 3 });
    expect(world.save.stats.playMs).toBe(3_000);
  });

  it('closed without ever being shown has neither begun nor ended a session', () => {
    const world = createWorld({ seed: veteran, startHidden: true });
    world.advance(90_000);
    // The browser says "hidden" once more as it closes the tab, then the page is gone.
    world.app.pageHidden();
    world.app.destroy();
    expect(world.analytics.names()).toEqual(['load_time']);
    expect(world.save.stats.playMs).toBe(0);
  });

  it('on a portal that answers while the page waits: the session still begins when it is shown, with what the portal said', async () => {
    const world = createWorld({ seed: veteran, startHidden: true, platformId: 'crazygames', deferInit: true, launch: { source: 'crazygames' } });
    world.platform.launch = { ...world.platform.launch, source: 'share_daily' };
    world.platform.finishInit();
    await world.settle();
    expect(world.analytics.count('session_start')).toBe(0);

    world.app.pageVisible();
    expect(world.analytics.of('session_start')).toEqual([{ ...FIRST, platform: 'crazygames', source: 'share_daily', first_source: 'share_daily' }]);
    expect(world.port.sourceCleared).toBe(1);
  });

  it('on a portal that answers after the page is shown: the session begins with the answer, once', async () => {
    const world = createWorld({ seed: veteran, startHidden: true, platformId: 'crazygames', deferInit: true, launch: { source: 'crazygames' } });
    world.advance(GAME.sessionGapMs + 60_000);
    world.app.pageVisible();
    // Where the visit came from is not final yet, and nothing counts this as a second session meanwhile.
    expect(world.analytics.count('session_start')).toBe(0);
    expect(world.save.stats.sessions).toBe(1);

    world.platform.finishInit();
    await world.settle();
    expect(world.analytics.of('session_start')).toEqual([{ ...FIRST, platform: 'crazygames', source: 'crazygames', first_source: 'crazygames' }]);
  });
});

/** Time a page waited unseen before its first board was ready is no part of loading it (load_time is a health number). */
describe('the load time and the first night\'s times of a page that waited unseen', () => {
  it('leave out the time it was hidden before the first board was ready', () => {
    const world = createWorld({ viewReady: false });
    world.advance(200);
    world.app.pageHidden();
    world.advance(9_000);
    world.app.pageVisible();
    world.advance(300);
    world.view.emit('ready', undefined);
    // 200 ms before it was hidden and 300 ms after it came back; the 9 s unseen in between are left out.
    expect(world.analytics.last('load_time')?.ms).toBe(500);
    expect(world.analytics.last('ftue_step_1')).toEqual({ t_ms: 500 });

    world.advance(1_000);
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 1_500 });
    world.view.step(2);
    world.view.celebrate();
    expect(world.analytics.last('ftue_step_3')).toEqual({ t_ms: 1_500 });
  });

  it('two hidden stretches before the board is ready are both left out', () => {
    const world = createWorld({ startHidden: true, viewReady: false });
    world.advance(4_000);
    world.app.pageVisible();
    world.advance(100);
    world.app.pageHidden();
    world.advance(2_000);
    world.app.pageVisible();
    world.advance(150);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(250);
  });

  it('a board made ready while the page is still hidden counts up to that moment, without the wait', () => {
    const world = createWorld({ startHidden: true, viewReady: false });
    world.advance(5_000);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(0);
    // Hidden after the board was ready is time like any other: the first night's times keep it.
    world.advance(3_000);
    world.app.pageVisible();
    world.advance(1_000);
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 4_000 });
  });

  it('a page that was never hidden reports exactly what it did before', () => {
    const world = createWorld({ viewReady: false });
    world.advance(420);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(420);
    world.advance(600);
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 1_020 });
  });

  // The game's files take a while to arrive, and only then does the controller hear of
  // visibility: what the page's own script saw before that (index.html) comes in AppDeps.unseen,
  // summed up from its record as src/main.ts does.
  it('a page hidden from its first moment, the controller made at 3 s and the page shown at 7 s, counts from 7 s', () => {
    const world = createWorld({
      pageMs: 3_000,
      unseen: unseenBefore([[0, 'hidden']], 3_000, true),
      startHidden: true,
      viewReady: false,
    });
    world.advance(4_000);
    world.app.pageVisible();
    world.advance(500);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(500);
    expect(world.analytics.last('ftue_step_1')).toEqual({ t_ms: 500 });

    world.advance(1_000);
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 1_500 });
    world.view.step(2);
    world.view.celebrate();
    expect(world.analytics.last('ftue_step_3')).toEqual({ t_ms: 1_500 });
  });

  it('a page hidden from its first moment until after the board was ready loads in no time', () => {
    const world = createWorld({
      pageMs: 3_000,
      unseen: unseenBefore([[0, 'hidden']], 3_000, true),
      startHidden: true,
      viewReady: false,
    });
    world.advance(3_000);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(0);
    expect(world.analytics.last('ftue_step_1')).toEqual({ t_ms: 0 });
  });

  it('a hidden stretch over before the controller was made is left out as well', () => {
    const world = createWorld({
      pageMs: 3_000,
      unseen: unseenBefore([[0, 'visible'], [500, 'hidden'], [2_500, 'visible']], 3_000, false),
      viewReady: false,
    });
    world.advance(400);
    world.app.pageHidden();
    world.advance(1_000);
    world.app.pageVisible();
    world.advance(100);
    world.view.emit('ready', undefined);
    // 4.5 s since the page opened, less the 2 s and the 1 s it spent hidden.
    expect(world.analytics.last('load_time')?.ms).toBe(1_500);
  });

  it('a page never hidden counts from its first moment, as before', () => {
    const world = createWorld({ pageMs: 3_000, unseen: unseenBefore([[0, 'visible']], 3_000, false), viewReady: false });
    world.advance(420);
    world.view.emit('ready', undefined);
    expect(world.analytics.last('load_time')?.ms).toBe(3_420);
    expect(world.analytics.last('ftue_step_1')).toEqual({ t_ms: 3_420 });
  });

  it('hidden only after the first board was ready: nothing is left out', () => {
    const world = createWorld({ viewReady: false });
    world.advance(420);
    world.view.emit('ready', undefined);
    world.app.pageHidden();
    world.advance(10_000);
    world.app.pageVisible();
    world.view.step(1);
    expect(world.analytics.last('ftue_step_2')).toEqual({ t_ms: 10_420 });
  });
});

describe('errors', () => {
  it('are reported with one trimmed line and no stack, and not without end', () => {
    const world = createWorld({ seed: veteran });
    world.app.reportError(`${'x'.repeat(200)}\n    at somewhere (file.js:1:1)`, 'window.onerror');
    const reported = world.analytics.last('error');
    expect(reported.where).toBe('window.onerror');
    expect(reported.message).toBe('x'.repeat(120));
    for (let i = 0; i < 100; i++) world.app.reportError('again', 'unhandledrejection');
    expect(world.analytics.count('error')).toBe(20);
  });

  it('keep the first line only, however short it is: a stack never leaves the device', () => {
    const world = createWorld({ seed: veteran });
    world.app.reportError('short\n    at somewhere (https://example.test/assets/index.js:1:1)', 'window.onerror');
    expect(world.analytics.last('error')).toEqual({ message: 'short', where: 'window.onerror' });
  });
});

describe('a save from a newer version of the game', () => {
  it('is set aside untouched, and the player is told once the first board is there', () => {
    const store = memoryStore();
    const newer = JSON.stringify({ v: 99, anything: 'kept' });
    store.set(GAME.storage.save, newer);
    const world = createWorld({ store, tunables: { ftue: { enabled: false } } });
    expect(world.state().toast).toMatchObject({ text: TOASTS.newerSave, action: null });
    expect(store.get(`${GAME.storage.save}.future`)).toBe(newer);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);

    // An ordinary save says nothing of the kind.
    const plain = createWorld({ seed: veteran });
    expect(plain.state().toast).toBeNull();
  });
});

describe('debug mode', () => {
  const debug = (seed: (save: SaveData) => void = veteran): World => createWorld({ seed, launch: { debug: true }, variants: { juice: 'minimal' } });

  it('is absent in normal play, and its actions do nothing there', () => {
    const world = createWorld({ seed: veteran });
    expect(world.state().debug).toBeNull();
    world.dispatch({ type: 'debug', action: 'day_plus' });
    world.dispatch({ type: 'debug', action: 'solve' });
    world.advance(5000);
    expect(world.clock.dayOffset()).toBe(0);
    expect(world.view.run.complete).toBe(false);
    expect(world.state().debug).toBeNull();
  });

  it('shows the night, the board, the variants, the sinks, the frame rate and the events, refreshed about once a second', () => {
    const world = debug();
    const panel = world.state().debug;
    expect(panel).toMatchObject({
      night: TONIGHT,
      dayOffset: 0,
      level: `daily-${TONIGHT} · 3x2 · seed 7`,
      grade: 'easy · difficulty 10 · 90/100 casual wins',
      variants: 'juice=minimal',
      sinks: 'local',
    });
    world.view.step(0);
    world.advance(1200);
    const later = world.state().debug;
    expect(later?.fps).toBe(60);
    expect(later?.events.map((event) => event.name)).toContain('level_start');
  });

  it('moves the clock a day at a time and applies the new-night rules', () => {
    const world = debug();
    world.dispatch({ type: 'debug', action: 'day_plus' });
    expect(world.clock.dayOffset()).toBe(1);
    expect(world.state().debug).toMatchObject({ night: TONIGHT + 1, dayOffset: 1 });
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT + 1}`);
    world.dispatch({ type: 'debug', action: 'day_minus' });
    world.dispatch({ type: 'debug', action: 'day_minus' });
    expect(world.state().debug).toMatchObject({ night: TONIGHT - 1, dayOffset: -1 });
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT - 1}`);
    world.dispatch({ type: 'debug', action: 'day_reset' });
    expect(world.clock.dayOffset()).toBe(0);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
  });

  it('"solve" finishes the board on screen and everything a real finish does follows', () => {
    const world = debug();
    world.view.play([4, 3]);
    world.dispatch({ type: 'debug', action: 'solve' });
    expect(world.view.run.complete).toBe(true);
    expect(world.view.run.line.path).toEqual([1, 0, 3, 4, 5, 2]);
    expect(world.view.board.entrance).toBe('restore');
    expect(world.save.daily.results[String(TONIGHT)]).toBeDefined();
    expect(world.analytics.count('daily_complete')).toBe(1);
    // The house lights on the island, as after a drawn line; then the sheet.
    expect(world.state().interlude).not.toBeNull();
    skipInterlude(world);
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    // Solving again has nothing to act on.
    world.dispatch({ type: 'debug', action: 'solve' });
    expect(world.analytics.count('daily_complete')).toBe(1);
  });

  it('"solve" counts as play like a drawn line: the level is started, and a portal hears play begin and end', () => {
    const world = createWorld({ seed: veteran, launch: { debug: true }, platformId: 'crazygames' });
    world.dispatch({ type: 'debug', action: 'solve' });
    expect(world.analytics.names().filter((name) => name.startsWith('level_'))).toEqual(['level_start', 'level_complete']);
    expect(world.platform.calls.filter((call) => call.startsWith('gameplay') || call === 'happytime')).toEqual(['gameplayStart', 'happytime', 'gameplayStop']);
  });

  it('"solve" also carries the first night forward', () => {
    const world = createWorld({ launch: { debug: true } });
    for (let board = 0; board < 4; board++) world.dispatch({ type: 'debug', action: 'solve' });
    expect(world.state().play.controls.map((control) => control.id)).toEqual(['first_night_later', 'first_night_next']);
    expect(world.analytics.count('ftue_step_5')).toBe(1);
    expect(world.analytics.count('ftue_step_6')).toBe(1);
  });

  it('"unlock all" opens every page, house, note and glass', () => {
    const world = debug();
    world.dispatch({ type: 'debug', action: 'unlock_all' });
    expect(world.state().journal.pages).toHaveLength(29);
    expect(world.state().journal.discoveries.map((note) => note.id)).toEqual(['fog', 'mirror', 'bridge']);
    expect(world.state().more.glasses.every((glass) => glass.owned)).toBe(true);
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.island).toMatchObject({ lit: 28, towerLit: true });
  });

  it('"reset save" erases, and "toggle" hides and shows the panel', () => {
    const world = debug();
    world.dispatch({ type: 'debug', action: 'toggle' });
    expect(world.state().debug).toBeNull();
    world.dispatch({ type: 'debug', action: 'toggle' });
    expect(world.state().debug).not.toBeNull();
    world.dispatch({ type: 'debug', action: 'reset_save' });
    expect(world.state().bare).toBe(true);
    expect(world.state().debug).toMatchObject({ level: 'ftue-1 · 3x1 · seed 7' });
  });
});

describe('the test hook', () => {
  it('lets a test wait for the first board, read the board and the line, and drive the clock', async () => {
    const world = createWorld({ seed: veteran, viewReady: false });
    const hook = world.app.testApi();
    let ready = false;
    void hook.ready.then(() => (ready = true));
    await world.settle();
    expect(ready).toBe(false);
    expect(hook.level()).toBeNull();
    expect(hook.path()).toEqual([]);

    world.view.emit('ready', undefined);
    await world.settle();
    expect(ready).toBe(true);
    expect(hook.state()).toBe(world.state());
    expect(hook.level()?.id).toBe(`daily-${TONIGHT}`);
    expect(hook.path()).toEqual([1]);
    expect(hook.cellCenter(2)).toEqual({ x: 20, y: 5 });
    world.view.step(0);
    expect(hook.path()).toEqual([1, 0]);
    expect(hook.events().map((event) => event.name)).toEqual(['load_time', 'session_start', 'level_start']);

    const copy = hook.save();
    copy.ftue.done = false;
    expect(world.save.ftue.done).toBe(true);

    world.press('undo');
    hook.setDayOffset(2);
    expect(hook.level()?.id).toBe(`daily-${TONIGHT + 2}`);
    hook.solve();
    expect(hook.state().interlude).not.toBeNull();
    world.dispatch({ type: 'interlude_skip' });
    expect(hook.state().sheet?.kind).toBe('daily_done');

    world.dispatch({ type: 'sheet', action: 'primary' });
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(hook.level()).toBeNull();
    expect(hook.cellCenter(0)).toBeNull();
  });
});

describe('the store', () => {
  it('replaces the state on every change, keeps untouched parts identical, and stops telling after unsubscribe', () => {
    const world = createWorld({ seed: veteran });
    const before = world.state();
    const seen: string[] = [];
    const unsubscribe = world.app.subscribe((state, previous) => {
      expect(previous).not.toBe(state);
      seen.push(state.tab);
    });
    world.view.step(0);
    const after = world.state();
    expect(after).not.toBe(before);
    expect(after.play).not.toBe(before.play);
    expect(after.journal).toBe(before.journal);
    expect(after.more).toBe(before.more);
    expect(before.play.hud).toEqual({ lit: 0, lanterns: 2, covered: 1, total: 6 });

    unsubscribe();
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(seen).toEqual(['tonight']);
  });

  it('takes no control and no shortcut under a sheet or away from the board, though the board still offers them', async () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.streak = { current: 0, best: 5, lastNight: TONIGHT - 5, freezes: 2, broken: { previous: 5, noticedOnNight: TONIGHT } };
      },
    });
    world.view.play([0, 3]);
    const offered = (): string[] => world.state().play.controls.filter((item) => !item.disabled).map((item) => item.id);
    const acted = (): string[] => world.view.calls.filter((call) => call.startsWith('undo') || call === 'restart' || call.startsWith('hint'));

    // Under a sheet the controls of the board below are still in the state, and none of them acts.
    world.dispatch({ type: 'streak_chip' });
    world.sheet('streak_repair');
    expect(offered()).toEqual(expect.arrayContaining(['undo', 'restart', 'hint']));
    for (const id of ['undo', 'restart', 'hint'] as const) {
      world.press(id);
      world.app.shortcut(id);
    }
    await world.settle();
    expect(acted()).toEqual([]);
    expect(world.analytics.count('hint_used') + world.analytics.count('restart')).toBe(0);
    expect(world.view.run.line.path).toEqual([1, 0, 3]);
    world.answer('dismiss');

    // On the Journal, the Island and More the board is not on screen.
    for (const tab of ['journal', 'island', 'more'] as const) {
      world.dispatch({ type: 'tab', tab });
      expect(offered()).toEqual(expect.arrayContaining(['undo', 'restart', 'hint']));
      for (const id of ['undo', 'restart', 'hint'] as const) {
        world.press(id);
        world.app.shortcut(id);
      }
    }
    await world.settle();
    expect(acted()).toEqual([]);
    expect(world.analytics.count('hint_used') + world.analytics.count('restart')).toBe(0);

    // Back on the board they act.
    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.app.shortcut('undo');
    world.press('hint');
    expect(acted()).toEqual(['undo:key', expect.stringMatching(/^hint:/)]);
  });

  it('ignores intents that make no sense where the player is', async () => {
    const world = createWorld({ seed: veteran });
    lightTonight(world);
    // Under a sheet: no tabs, no controls.
    world.dispatch({ type: 'tab', tab: 'more' });
    world.press('share_result');
    await world.settle();
    expect(world.state().tab).toBe('tonight');
    expect(world.sheet('daily_done').kind).toBe('daily_done');
    expect(world.analytics.count('share_click')).toBe(0);
    world.answer('primary');
    // A control that is not on screen.
    world.press('skip_watch');
    world.press('hint');
    expect(world.analytics.count('hint_used')).toBe(0);
    world.dispatch({ type: 'toast_dismiss' });
    world.dispatch({ type: 'toast_action' });
    world.dispatch({ type: 'sheet', action: 'primary' });
    expect(world.state().sheet).toBeNull();
  });

  it('after destroy nothing is published and the save is written', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    const count = world.states.length;
    world.app.destroy();
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.advance(5000);
    expect(world.states.length).toBe(count);
    expect(world.store.get(GAME.storage.save)).toContain('"path":[1,0]');
  });
});

describe('every analytics event has a real call site', () => {
  it('a set of ordinary sessions fires every planned event and the four extras', async () => {
    const seen = new Set<EventName>();
    const collect = (world: World): void => {
      for (const name of world.analytics.names()) seen.add(name);
    };

    // A new player: first night, the small island for mirrors with its discovery, tonight's puzzle, share,
    // reminder accepted, the island, a setting.
    const first = createWorld({
      variants: { juice: 'minimal' },
      launch: { fromNotification: true, source: 'notification' },
      prepare: (fakes) => (fakes.levels.dailies[TONIGHT] = mirrorBoard(`daily-${TONIGHT}`)),
      seed: (save) => {
        for (let night = TONIGHT - 3; night < TONIGHT; night++) {
          save.daily.results[String(night)] = { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1, lanterns: 1, cells: 4, completedAt: 1 };
        }
      },
    });
    playFirstNight(first);
    first.press('first_night_next');
    first.dispatch({ type: 'page_read', id: 'prologue', readMs: 2000, expanded: false, source: 'journal' });
    first.view.light();
    first.view.step(1);
    first.press('hint');
    first.press('restart');
    lightTonight(first);
    // The share sheet, and its copy button.
    first.answer('secondary');
    first.answer('primary');
    await first.settle();
    first.answer('primary');
    first.answer('primary', '08:00');
    await first.settle();
    first.dispatch({ type: 'tab', tab: 'island' });
    first.dispatch({ type: 'tab', tab: 'more' });
    first.dispatch({ type: 'setting', key: 'haptics', on: false });
    first.app.reportError('boom', 'window.onerror');
    first.app.pageHidden();
    collect(first);

    // A returning player whose streak needed a freeze; Night Watch with a rare lantern, a skip, an unfinished board.
    const second = createWorld({
      tunables: { watch: { rareLanternChance: 1, rareLanternMinSolved: 0 } },
      seed: (save) => {
        veteran(save);
        save.streak = { current: 4, best: 4, lastNight: TONIGHT - 2, freezes: 2, broken: null };
      },
    });
    second.dispatch({ type: 'tab', tab: 'watch' });
    await second.settle();
    second.view.light();
    second.press('next_watch');
    await second.settle();
    second.press('skip_watch');
    await second.settle();
    second.view.step(0);
    second.app.pageHidden();
    collect(second);

    // A streak that broke and is mended; the reminder offer declined; the monthly question.
    const third = createWorld({
      seed: (save, nowMs) => {
        veteran(save);
        save.createdAt = nowMs - 60 * MS_PER_DAY;
        for (let night = TONIGHT - 12; night < TONIGHT - 6; night++) {
          save.daily.results[String(night)] = { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1, lanterns: 1, cells: 4, completedAt: 1 };
        }
        save.streak = { current: 6, best: 6, lastNight: TONIGHT - 7, freezes: 2, broken: null };
      },
    });
    third.answer('primary');
    await third.settle();
    third.view.light();
    third.dispatch({ type: 'tab', tab: 'tonight' });
    lightTonight(third);
    third.answer('primary');
    third.answer('secondary');
    collect(third);

    third.clock.jump(MS_PER_DAY);
    const fourth = third.reload();
    lightTonight(fourth);
    fourth.answer('primary');
    fourth.answer('primary', 'unsure');
    collect(fourth);

    const extras: EventName[] = ['experiment_exposure', 'wellbeing_survey', 'streak_repair', 'discovery'];
    const expected = [...PLANNED_EVENTS, ...extras];
    expect(expected).toHaveLength(31);
    expect(expected.filter((name) => !seen.has(name))).toEqual([]);
  });
});
