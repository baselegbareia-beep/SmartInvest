import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { REMINDER, TOASTS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { readEventLog } from '../../../src/services/analytics/core';
import { createWorld, lightTonight, memoryStore, TONIGHT, veteran, withDailies, type World, type WorldOptions } from './helpers';

/**
 * Two copies of the game on one device (two tabs, or a tab and the installed app) share one stored
 * save, and each holds all of it in memory. The copy that saved last is the one that is right: the
 * other must never write its older picture over it, and must show the newer one as soon as it can
 * do so without taking the screen away from a player who is looking at it.
 */

const stored = (world: World): SaveData => JSON.parse(world.store.get(GAME.storage.save) ?? '{}') as SaveData;
const text = (world: World): string | null => world.store.get(GAME.storage.save);

/** The second copy lights tonight's puzzle, answers "Done for today" and is put away. */
function lightTonightIn(copy: World): void {
  lightTonight(copy);
  copy.answer('primary');
  copy.app.pageHidden();
}

const STALE_TOAST = { text: TOASTS.staleCopy, action: { label: TOASTS.staleAction }, durationMs: 0 };

describe('a copy that was in the background while another one played', () => {
  it('reloads when it comes to the front, does nothing else, and the night the other copy lit stays lit', () => {
    const b = createWorld({ seed: veteran });
    b.view.play([0, 3]);
    b.app.pageHidden();
    const sessionsOfB = b.analytics.count('session_start');

    const a = b.twin();
    lightTonightIn(a);
    const afterA = text(a);
    expect(stored(a).daily.results[String(TONIGHT)]).toMatchObject({ night: TONIGHT });
    expect(stored(a).streak.current).toBe(1);

    b.app.pageVisible();
    expect(b.port.reloads).toBe(1);
    // It is about to be replaced: no board is shown, nothing is announced, nothing is written.
    expect(b.view.shown).toBe('none');
    expect(b.state().toast).toBeNull();
    expect(b.analytics.count('session_start')).toBe(sessionsOfB);
    expect(text(b)).toBe(afterA);

    // The browser hides the page as it reloads it: that writes nothing either.
    b.app.pageHidden();
    expect(text(b)).toBe(afterA);

    const reloaded = b.reload();
    expect(text(reloaded)).toBe(afterA);
    expect(reloaded.save.daily.results[String(TONIGHT)]).toMatchObject({ night: TONIGHT });
    expect(reloaded.view.board.review).toBe(true);
    expect(reloaded.state().play.done).not.toBeNull();
    expect(reloaded.state().header.streak).toMatchObject({ nights: 1, cold: false });
    expect(reloaded.saves.isStale()).toBe(false);
    expect(reloaded.port.reloads).toBe(0);
  });

  it('still ends its session in the statistics when it is hidden, though it may save nothing', () => {
    const b = createWorld({ seed: veteran });
    const a = b.twin();
    lightTonightIn(a);
    const afterA = text(a);

    b.view.play([0, 3]);
    b.advance(4000);
    b.app.pageHidden();
    expect(b.analytics.names().slice(-2)).toEqual(['level_abandon', 'session_end']);
    expect(b.analytics.last('session_end')).toEqual({ duration_s: 4, levels_completed: 0, levels_started: 1 });
    expect(b.analytics.flushes).toBe(1);
    expect(text(b)).toBe(afterA);
  });

  it('where the browser will not reload, carries on after a moment and says what has happened', () => {
    const b = createWorld({ seed: veteran });
    b.app.pageHidden();
    lightTonightIn(b.twin());

    b.app.pageVisible();
    expect(b.port.reloads).toBe(1);
    expect(b.view.shown).toBe('none');
    b.advance(1900);
    expect(b.view.shown).toBe('none');
    b.advance(200);
    expect(b.view.shown).toBe('board');
    expect(b.state().toast).toMatchObject(STALE_TOAST);
    // It asked once and does not ask again by itself.
    b.advance(60_000);
    expect(b.port.reloads).toBe(1);
  });

  it('hidden again before the reload came about, it asks anew the next time it is shown', () => {
    const b = createWorld({ seed: veteran });
    b.app.pageHidden();
    lightTonightIn(b.twin());

    b.app.pageVisible();
    b.app.pageHidden();
    b.advance(5000);
    expect(b.view.shown).toBe('none');
    expect(b.state().toast).toBeNull();
    b.app.pageVisible();
    expect(b.port.reloads).toBe(2);
  });
});

describe('a copy that was loaded in the background', () => {
  it('reloads once when it is first shown, if another copy has played meanwhile, and has no session of its own', () => {
    const b = createWorld({ seed: veteran, startHidden: true });
    const a = b.twin();
    lightTonightIn(a);
    const afterA = text(a);

    // The browser tells the hidden tab of the change: it is not on screen, so it says nothing.
    b.app.storageChanged(GAME.storage.save);
    b.advance(10 * 60_000);
    expect(b.port.reloads).toBe(0);
    expect(b.state().toast).toBeNull();

    b.app.pageVisible();
    expect(b.port.reloads).toBe(1);
    expect(b.state().toast).toBeNull();

    // Nobody saw this page. The one that replaces it has the visit's session to itself.
    b.app.pageHidden();
    expect(b.analytics.names()).toEqual(['load_time']);
    expect(text(b)).toBe(afterA);

    const reloaded = b.reload();
    expect(reloaded.port.reloads).toBe(0);
    expect(reloaded.state().play.done).not.toBeNull();
    expect(reloaded.analytics.count('session_start')).toBe(1);
  });

  it('is shown as it is when no other copy has played: no reload, no notice', () => {
    const b = createWorld({ seed: veteran, startHidden: true });
    b.advance(10 * 60_000);
    b.app.pageVisible();
    expect(b.port.reloads).toBe(0);
    expect(b.state().toast).toBeNull();
    expect(b.view.shown).toBe('board');
    expect(b.analytics.count('session_start')).toBe(1);
  });
});

describe('two copies on screen side by side', () => {
  it('a copy that is on screen does not reload because the browser calls it visible once more', () => {
    const b = createWorld({ seed: veteran });
    lightTonightIn(b.twin());
    // No "hidden" came before: a page restored by the browser, an event sent twice.
    b.app.pageVisible();
    expect(b.port.reloads).toBe(0);
    b.advance(5000);
    expect(b.port.reloads).toBe(0);
    expect(b.view.shown).toBe('board');
  });

  it('the notice says what happened and what to do, in one calm sentence each', () => {
    expect(TOASTS.staleCopy).toBe('This game was continued in another tab. Reload to carry on from there.');
    expect(TOASTS.staleAction).toBe('Reload');
  });

  it('the one that fell behind says so with a toast that stays, does not reload by itself, and saves nothing', () => {
    const b = createWorld({ seed: veteran });
    const a = b.twin();
    lightTonight(a);
    a.answer('primary');
    a.app.pageHidden();
    const afterA = text(a);

    // The browser tells the other tab that the stored save changed.
    b.app.storageChanged(GAME.storage.save);
    expect(b.port.reloads).toBe(0);
    expect(b.state().toast).toMatchObject(STALE_TOAST);

    // Whatever is played here now is not saved, which is what the toast says.
    lightTonight(b);
    b.answer('primary');
    b.advance(30_000);
    b.app.pageHidden();
    expect(text(b)).toBe(afterA);
    expect(b.port.reloads).toBe(0);
  });

  it('"Reload" on the toast reloads; told of the change again, it does not ask twice', () => {
    const b = createWorld({ seed: veteran });
    lightTonightIn(b.twin());
    b.app.storageChanged(GAME.storage.save);
    b.app.storageChanged(GAME.storage.save);
    b.app.storageChanged(null);
    expect(b.state().toast).toMatchObject(STALE_TOAST);

    b.dispatch({ type: 'toast_action' });
    expect(b.port.reloads).toBe(1);
    expect(b.state().toast).toBeNull();
  });

  it('finds out by itself, at its next write, where the browser sends no storage event', () => {
    const b = createWorld({ seed: veteran });
    const a = b.twin();
    lightTonightIn(a);
    const afterA = text(a);

    b.view.step(0);
    b.advance(5000);
    expect(b.state().toast).toMatchObject(STALE_TOAST);
    expect(text(b)).toBe(afterA);
    expect(b.port.reloads).toBe(0);
  });

  it('never start reloading each other: neither copy reloads while both stay on screen', () => {
    const a = createWorld({ seed: veteran });
    const b = a.twin();
    // Each plays in turn, and each is told of every change the other stored.
    a.view.step(0);
    a.advance(5000);
    b.app.storageChanged(GAME.storage.save);
    b.view.step(0);
    b.advance(5000);
    a.app.storageChanged(GAME.storage.save);
    a.view.step(3);
    a.advance(5000);
    b.app.storageChanged(GAME.storage.save);
    b.view.step(3);
    b.advance(5000);
    a.app.storageChanged(GAME.storage.save);

    expect(a.port.reloads + b.port.reloads).toBe(0);
    // The copy that saved first goes on saving; the other knows it is behind and has written nothing.
    expect(a.saves.isStale()).toBe(false);
    expect(a.state().toast).toBeNull();
    expect(b.saves.isStale()).toBe(true);
    expect(b.state().toast).toMatchObject(STALE_TOAST);
    expect(stored(a).daily.progress).toMatchObject({ path: [1, 0, 3] });
  });

  it('a change to anything but the save is none of its business', () => {
    const b = createWorld({ seed: veteran });
    lightTonightIn(b.twin());
    b.app.storageChanged('some.other.key');
    expect(b.state().toast).toBeNull();
    expect(b.port.reloads).toBe(0);
  });
});

describe('the notice that this copy fell behind', () => {
  it('goes before a waiting update and before any passing word', async () => {
    const b = createWorld({ seed: veteran });
    lightTonightIn(b.twin());
    b.platform.offerUpdate();
    expect(b.state().toast?.text).toBe(TOASTS.updateReady);

    b.app.storageChanged(GAME.storage.save);
    expect(b.state().toast).toMatchObject(STALE_TOAST);
    // A passing toast queues behind it instead of covering it.
    b.dispatch({ type: 'tab', tab: 'more' });
    b.dispatch({ type: 'share_game' });
    b.answer('primary');
    await b.settle();
    expect(b.port.copiedTexts).toHaveLength(1);
    expect(b.state().toast).toMatchObject(STALE_TOAST);

    // Put away, the passing word comes, then the update; the copy is still behind and still saves nothing.
    b.dispatch({ type: 'toast_dismiss' });
    expect(b.state().toast?.text).toBe(TOASTS.copied);
    b.dispatch({ type: 'toast_dismiss' });
    expect(b.state().toast?.text).toBe(TOASTS.updateReady);
    expect(b.saves.isStale()).toBe(true);
  });

  it('is shown during the first night too, where no other toast is', () => {
    const b = createWorld();
    const a = b.twin();
    lightTonight(a);
    a.app.pageHidden();
    expect(b.state().bare).toBe(true);
    b.app.storageChanged(GAME.storage.save);
    expect(b.state().toast).toMatchObject(STALE_TOAST);
  });

  it('comes back when a board is lit here after it was put away: what was just lit is not being kept', () => {
    const b = createWorld({ seed: veteran });
    const a = b.twin();
    a.view.step(0);
    a.app.pageHidden();
    b.app.storageChanged(GAME.storage.save);
    b.dispatch({ type: 'toast_dismiss' });
    expect(b.state().toast).toBeNull();

    lightTonight(b);
    expect(b.state().toast).toMatchObject(STALE_TOAST);
    expect(stored(b).daily.results[String(TONIGHT)]).toBeUndefined();
  });

  it('is never shown without another copy: not after this copy\'s own writes, and not where storage is not kept', () => {
    const alone = createWorld({ seed: veteran });
    alone.view.step(0);
    alone.advance(5000);
    alone.app.storageChanged(GAME.storage.save);
    alone.app.pageHidden();
    alone.app.pageVisible();
    expect(alone.port.reloads).toBe(0);
    expect(alone.state().toast).toBeNull();
    expect(alone.view.shown).toBe('board');

    // Storage that lives in memory belongs to this copy alone, whatever is found in it.
    const store = memoryStore(false);
    const unkept = createWorld({ seed: veteran, store });
    store.set(GAME.storage.save, '{"v":1,"from":"elsewhere"}');
    unkept.app.storageChanged(GAME.storage.save);
    unkept.app.pageHidden();
    unkept.app.pageVisible();
    expect(unkept.port.reloads).toBe(0);
    expect(unkept.state().toast).toBeNull();
  });
});

describe('a copy left open while another copy erased the progress', () => {
  /** B has played and fallen behind; A, opened on the same storage, erases. Both stay open (the fake browser does not reload). */
  function erasedElsewhere(): { a: World; b: World } {
    const b = createWorld({ seed: veteran });
    b.view.play([0, 3]);
    b.advance(1000);
    const a = b.twin();
    a.dispatch({ type: 'tab', tab: 'more' });
    a.dispatch({ type: 'erase_progress' });
    expect(a.save.playerId).not.toBe(b.save.playerId);
    expect(b.store.get(GAME.storage.eventLog)).toBeNull();
    return { a, b };
  }

  it('does not put the erased player\'s event log back when it is hidden or closed, and still ends its session in the statistics', () => {
    const { b } = erasedElsewhere();
    b.app.pageHidden();
    expect(b.analytics.names().slice(-2)).toEqual(['level_abandon', 'session_end']);
    expect(b.analytics.log[b.analytics.log.length - 1]).toBe('flush:noLocalLog');
    expect(readEventLog(b.store)).toEqual([]);
    expect(b.store.get(GAME.storage.eventLog)).toBeNull();
  });

  it('nor when the erasing copy is closed first and this one second: the stored log is the new player\'s alone', () => {
    const { a, b } = erasedElsewhere();
    // The erasing copy reloads into the new player's game, which is then closed: its log is stored.
    const fresh = a.reload();
    fresh.app.pageHidden();
    const stored = readEventLog(b.store).map((event) => event.name);
    expect(stored).toEqual(['load_time', 'session_start', 'ftue_step_1', 'session_end']);

    b.app.pageHidden();
    expect(readEventLog(b.store).map((event) => event.name)).toEqual(stored);
    expect(readEventLog(b.store).every((event) => event.session === 1)).toBe(true);
  });

  it('a copy that is not behind stores its log as before', () => {
    const b = createWorld({ seed: veteran });
    b.view.play([0, 3]);
    b.app.pageHidden();
    expect(b.analytics.log[b.analytics.log.length - 1]).toBe('flush');
    expect(readEventLog(b.store).map((event) => event.name)).toEqual(['load_time', 'session_start', 'level_start', 'level_abandon', 'session_end']);
  });
});

// fixcheck-remind-1: a copy that another copy had saved over wrote its own, older reminder state
// into the worker's copy whenever the browser's permission changed (and when a board was lit
// there), so the worker reminded the player of a night already lit, or fell silent while the
// stored save had the reminder on; its reminder controls called the browser as well.
describe('a copy that another copy has saved over leaves the reminder alone', () => {
  /** What the worker was last told by B: the reminder on at 06:30, and tonight lit. */
  const FROM_B = { enabled: true, hour: 6, minute: 30, lastCompletedNight: TONIGHT };

  /**
   * Copy A is opened with `options`. Copy B, opened after it on the same storage, lights tonight's
   * puzzle, switches the reminder on at 06:30 and is put away. A is told that the stored save
   * changed: it is stale, its notice is on screen, and it still holds its own older picture:
   * tonight unlit, and the reminder as A had it.
   */
  async function behindB(options: WorldOptions = {}): Promise<{ a: World; b: World }> {
    const a = createWorld({ seed: veteran, ...options });
    // A's first save is written, so B opens on the same player.
    a.advance(1000);
    const b = a.twin();
    lightTonight(b);
    b.answer('primary');
    b.dispatch({ type: 'reminder_toggle', on: true });
    await b.settle();
    b.dispatch({ type: 'reminder_time', time: '06:30' });
    b.app.pageHidden();
    expect(b.reminders.synced[b.reminders.synced.length - 1]).toEqual(FROM_B);
    expect(stored(b).settings.reminders).toEqual({ enabled: true, hour: 6, minute: 30 });

    a.app.storageChanged(GAME.storage.save);
    expect(a.saves.isStale()).toBe(true);
    expect(a.state().toast).toMatchObject(STALE_TOAST);
    return { a, b };
  }

  it('hears a change of the browser\'s permission: More follows it, and nothing is synced', async () => {
    const { a } = await behindB();
    a.dispatch({ type: 'tab', tab: 'more' });
    const synced = a.reminders.synced.length;

    a.reminders.allowed = 'denied';
    a.reminders.change();
    expect(a.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNoteBlocked });
    a.reminders.allowed = 'granted';
    a.reminders.change();
    expect(a.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNote('best_effort') });
    // The worker keeps what B told it: on at 06:30, tonight lit.
    expect(a.reminders.synced.slice(synced)).toEqual([]);

    // A copy that is not behind (a third one, opened now) hears the same change and syncs the stored save.
    const c = a.twin({ prepare: (fakes) => (fakes.reminders.allowed = 'granted') });
    const before = c.reminders.synced.length;
    c.reminders.change();
    expect(c.reminders.synced.slice(before)).toEqual([FROM_B]);
  });

  it('syncs nothing when a board is lit in it', async () => {
    const { a } = await behindB();
    const synced = a.reminders.synced.length;
    lightTonight(a);
    a.sheet('daily_done');
    a.answer('primary');
    expect(a.reminders.synced.slice(synced)).toEqual([]);
    expect(stored(a).daily.results[String(TONIGHT)]).toMatchObject({ night: TONIGHT });
    expect(stored(a).settings.reminders).toEqual({ enabled: true, hour: 6, minute: 30 });
  });

  /**
   * Put the notice away, do `act` in A, and find that nothing happened: no call that would reach
   * the browser or the worker, no file, nothing in the save, no event; and the notice is back.
   */
  async function changesNothing(a: World, act: () => void): Promise<void> {
    a.dispatch({ type: 'tab', tab: 'more' });
    a.dispatch({ type: 'toast_dismiss' });
    expect(a.state().toast).toBeNull();
    const save = JSON.stringify(a.save);
    const asked = { enabled: a.reminders.enabledWith.length, disabled: a.reminders.disabled, files: a.reminders.files.length, synced: a.reminders.synced.length };
    const events = a.analytics.events.length;
    const downloads = a.port.downloads.length;
    const more = a.state().more.reminder;

    act();
    await a.settle();
    expect({ enabled: a.reminders.enabledWith.length, disabled: a.reminders.disabled, files: a.reminders.files.length, synced: a.reminders.synced.length }).toEqual(asked);
    expect(a.port.downloads).toHaveLength(downloads);
    expect(JSON.stringify(a.save)).toBe(save);
    expect(a.analytics.events.slice(events)).toEqual([]);
    expect(a.state().more.reminder).toEqual(more);
    expect(a.state().toast).toMatchObject(STALE_TOAST);
  }

  it('its switch, turned on, changes nothing and brings the notice back', async () => {
    const { a } = await behindB();
    await changesNothing(a, () => a.dispatch({ type: 'reminder_toggle', on: true }));
  });

  it('its switch, turned off where the reminder is on, changes nothing and brings the notice back', async () => {
    const { a } = await behindB({
      seed: (save) => {
        veteran(save);
        save.settings.reminders = { enabled: true, hour: 7, minute: 15 };
      },
      prepare: (fakes) => (fakes.reminders.allowed = 'granted'),
    });
    expect(a.state().more.reminder).toMatchObject({ enabled: true, time: '07:15' });
    await changesNothing(a, () => a.dispatch({ type: 'reminder_toggle', on: false }));
    expect(a.save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 15 });
  });

  it('its calendar button changes nothing, saves no file and brings the notice back', async () => {
    const { a } = await behindB({ prepare: (fakes) => (fakes.reminders.means = 'calendar') });
    expect(a.state().more.reminder).toMatchObject({ capability: 'calendar' });
    await changesNothing(a, () => a.dispatch({ type: 'reminder_calendar' }));
  });

  it('its time changes nothing and brings the notice back', async () => {
    const { a } = await behindB();
    await changesNothing(a, () => a.dispatch({ type: 'reminder_time', time: '05:45' }));
    expect(a.state().more.reminder).toMatchObject({ time: '20:00' });
    // fixcheck-stale-5: also the time it keeps already, which a current copy would let pass in silence.
    await changesNothing(a, () => a.dispatch({ type: 'reminder_time', time: '20:00' }));
    expect(a.state().more.reminder).toMatchObject({ time: '20:00' });
  });

  it('an offer that was on screen when the other copy saved: "Remind me" changes nothing and brings the notice back', async () => {
    const a = createWorld({ seed: withDailies(2) });
    lightTonight(a);
    a.answer('primary');
    a.sheet('reminder_prompt');
    const b = a.twin();
    b.dispatch({ type: 'setting', key: 'sound', on: false });
    b.app.pageHidden();
    a.app.storageChanged(GAME.storage.save);
    expect(a.saves.isStale()).toBe(true);
    a.dispatch({ type: 'toast_dismiss' });
    expect(a.state().toast).toBeNull();
    const events = a.analytics.events.length;
    const settings = { ...a.save.settings.reminders };

    a.answer('primary', '07:30');
    await a.settle();
    expect(a.state().sheet).toBeNull();
    expect(a.reminders.enabledWith).toEqual([]);
    expect(a.save.settings.reminders).toEqual(settings);
    expect(a.save.reminders.decision).toBeNull();
    expect(a.analytics.events.slice(events)).toEqual([]);
    expect(a.state().toast).toMatchObject(STALE_TOAST);
  });

  describe('asks no follow-up after "Done for today", since no answer given there could be kept', () => {
    /** Copy A is opened with `seed`; copy B, opened after it, takes one step and is put away, so A is stale. */
    function staleWith(seed: WorldOptions['seed'], prepare?: WorldOptions['prepare']): World {
      const a = createWorld({ seed, prepare });
      a.advance(1000);
      const b = a.twin();
      b.view.step(0);
      b.app.pageHidden();
      a.app.storageChanged(GAME.storage.save);
      expect(a.saves.isStale()).toBe(true);
      return a;
    }
    const monthOld = (save: SaveData, nowMs: number): void => {
      withDailies(5)(save);
      save.createdAt = nowMs - 40 * MS_PER_DAY;
    };
    const noReminders: WorldOptions['prepare'] = (fakes) => (fakes.reminders.means = 'none');

    it('no reminder offer after the third daily, where it would be due', () => {
      // In a copy that is not behind, the same night brings the offer.
      const current = createWorld({ seed: withDailies(2) });
      lightTonight(current);
      current.answer('primary');
      expect(current.sheet('reminder_prompt').capability).toBe('best_effort');

      const a = staleWith(withDailies(2));
      lightTonight(a);
      a.answer('primary');
      expect(a.state().sheet).toBeNull();
      expect(a.analytics.count('notif_prompt_shown')).toBe(0);
      expect(a.save.reminders).toEqual({ promptedAt: null, decision: null, lastNotifiedNight: null });
      expect(stored(a).reminders.promptedAt).toBeNull();
    });

    it('no monthly question where it is due', () => {
      const current = createWorld({ seed: monthOld, prepare: noReminders });
      lightTonight(current);
      current.answer('primary');
      current.sheet('survey');

      const a = staleWith(monthOld, noReminders);
      lightTonight(a);
      a.answer('primary');
      expect(a.state().sheet).toBeNull();
      expect(a.analytics.count('wellbeing_survey')).toBe(0);
      expect(a.save.wellbeing.lastSurveyAt).toBeNull();
    });
  });

  it('erasing the progress there makes it current again: it syncs the new player, and syncs again after that', async () => {
    const { a } = await behindB();
    a.dispatch({ type: 'tab', tab: 'more' });
    const synced = a.reminders.synced.length;
    a.reminders.change();
    expect(a.reminders.synced.slice(synced)).toEqual([]);

    a.dispatch({ type: 'erase_progress' });
    expect(a.saves.isStale()).toBe(false);
    // fixcheck-stale-1: the erase keeps the reminder as the other copy stored it (switched on there
    // at 06:30), which the worker already follows, and knows of no night lit.
    expect(a.reminders.synced.slice(synced)).toEqual([{ enabled: true, hour: 6, minute: 30, lastCompletedNight: null }]);
    expect(stored(a).settings.reminders).toEqual({ enabled: true, hour: 6, minute: 30 });

    a.reminders.allowed = 'granted';
    a.reminders.change();
    expect(a.reminders.synced.slice(synced)).toHaveLength(2);
  });
});

// fixcheck-stale-3: the monthly question was recorded only when it was answered or skipped, which a
// copy that another copy had saved over never writes: an answer given there was sent but not kept,
// and the question was asked again after the next daily.
describe('the monthly question, open when another copy saves', () => {
  const monthOld = (save: SaveData, nowMs: number): void => {
    withDailies(5)(save);
    save.createdAt = nowMs - 40 * MS_PER_DAY;
  };
  const noReminders: WorldOptions['prepare'] = (fakes) => (fakes.reminders.means = 'none');

  /**
   * A lights tonight and answers "Done for today": the monthly question is on screen, and its time
   * is stored at once. B, opened then on the same storage, changes the sound and is put away, so A
   * is stale with the question open; its notice is put away, so that its coming back can be seen.
   */
  function questionOpenInStaleCopy(): { a: World; shownAt: number } {
    const a = createWorld({ seed: monthOld, prepare: noReminders });
    lightTonight(a);
    a.answer('primary');
    a.sheet('survey');
    const shownAt = a.clock.now();
    expect(stored(a).wellbeing).toEqual({ lastSurveyAt: shownAt, answers: [] });

    const b = a.twin({ prepare: noReminders });
    b.dispatch({ type: 'setting', key: 'sound', on: false });
    b.app.pageHidden();
    a.app.storageChanged(GAME.storage.save);
    expect(a.saves.isStale()).toBe(true);
    a.dispatch({ type: 'toast_dismiss' });
    expect(a.state().toast).toBeNull();
    a.sheet('survey');
    return { a, shownAt };
  }

  it.each([
    ['"No"', 'primary', 'no'],
    ['"Yes"', 'primary', 'yes'],
    ['"Not sure"', 'primary', 'unsure'],
    ['Skip or the close mark', 'dismiss', undefined],
  ] as const)('%s there closes it, keeps and sends nothing, thanks for nothing and brings the notice back', (_, action, value) => {
    const { a, shownAt } = questionOpenInStaleCopy();
    const events = a.analytics.events.length;
    const save = JSON.stringify(a.save);

    a.answer(action, value);
    expect(a.state().sheet).toBeNull();
    expect(a.analytics.events.slice(events)).toEqual([]);
    expect(JSON.stringify(a.save)).toBe(save);
    expect(a.state().toast).toMatchObject(STALE_TOAST);
    // No thanks waits behind the notice either.
    a.dispatch({ type: 'toast_dismiss' });
    expect(a.state().toast).toBeNull();
    expect(stored(a).wellbeing).toEqual({ lastSurveyAt: shownAt, answers: [] });
  });

  it('a page stopped with it open, before its next scheduled write, does not bring it back the next night', () => {
    const a = createWorld({ seed: monthOld, prepare: noReminders });
    lightTonight(a);
    a.answer('primary');
    a.sheet('survey');
    // The browser stops the page without hiding it first (a phone that needs the memory): no last write.
    const c = createWorld({ store: a.store, nowMs: a.clock.now() + MS_PER_DAY, prepare: noReminders });
    lightTonight(c);
    c.answer('primary');
    expect(c.state().sheet).toBeNull();
    expect(c.analytics.count('wellbeing_survey')).toBe(0);
  });

  it('is not asked again the next night, in a copy that is current', () => {
    const { a } = questionOpenInStaleCopy();
    a.answer('primary', 'no');
    a.app.pageHidden();

    // The player goes on in a copy opened the next night.
    const c = createWorld({ store: a.store, nowMs: a.clock.now() + MS_PER_DAY, prepare: noReminders });
    expect(c.saves.isStale()).toBe(false);
    lightTonight(c);
    expect(c.save.daily.results[String(TONIGHT + 1)]).toMatchObject({ night: TONIGHT + 1 });
    c.answer('primary');
    expect(c.state().sheet).toBeNull();
    expect(c.analytics.count('wellbeing_survey')).toBe(0);
  });

  it('a copy that is current asks it, keeps the answer and sends it once, also beside a stale copy', () => {
    const a = createWorld({ seed: monthOld, prepare: noReminders });
    a.advance(1000);
    const b = a.twin({ prepare: noReminders });
    lightTonight(b);
    b.answer('primary');
    b.sheet('survey');
    a.app.storageChanged(GAME.storage.save);
    expect(a.saves.isStale()).toBe(true);
    expect(b.saves.isStale()).toBe(false);

    b.advance(4000);
    b.answer('primary', 'unsure');
    expect(b.state().sheet).toBeNull();
    expect(b.analytics.of('wellbeing_survey')).toEqual([{ answer: 'unsure' }]);
    expect(b.state().toast?.text).toBe(TOASTS.surveyThanks);
    b.app.pageHidden();
    expect(stored(b).wellbeing).toEqual({ lastSurveyAt: b.clock.now(), answers: [{ at: b.clock.now(), answer: 'unsure' }] });
  });
});
