import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import { TOASTS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { readEventLog } from '../../../src/services/analytics/core';
import { createWorld, memoryStore, TONIGHT, veteran, type World } from './helpers';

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
  copy.view.light();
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
    a.view.light();
    a.answer('primary');
    a.app.pageHidden();
    const afterA = text(a);

    // The browser tells the other tab that the stored save changed.
    b.app.storageChanged(GAME.storage.save);
    expect(b.port.reloads).toBe(0);
    expect(b.state().toast).toMatchObject(STALE_TOAST);

    // Whatever is played here now is not saved, which is what the toast says.
    b.view.light();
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
    a.view.light();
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

    b.view.light();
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
