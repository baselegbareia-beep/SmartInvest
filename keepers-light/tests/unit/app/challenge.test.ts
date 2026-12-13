import { describe, expect, it } from 'vitest';
import { TOASTS, WATCH } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { createWorld, TONIGHT, veteran, type World, type WorldOptions } from './helpers';

/**
 * app-7: a friend's island can be left, and one that was begun survives a reload. It is kept in
 * the save (`watch.challenge`) from the moment its note is answered until it is lit or left; the
 * player's own Night Watch is never touched by any of it.
 */

/** Two islands friends sent: watch 4 and watch 8 of somebody else's run. */
const A = 'zz-3-x-s';
const B = 'yy-7-x-s';
const boardOf = (code: string): string => `watch-${code}`;

const controls = (world: World): string[] => world.state().play.controls.map((control) => control.id);
const path = (world: World): number[] => world.view.board.run.line.path;
const onTable = (world: World): string => world.view.board.run.level.id;

/** Everything of the player's own Night Watch that the save holds. */
function own(save: SaveData): string {
  const { seedBase, level, solved, clean, progress } = save.watch;
  return JSON.stringify({ seedBase, level, solved, clean, progress });
}

/** The link of island A was opened and its note answered: the island is in play. */
async function begun(options: WorldOptions = {}): Promise<World> {
  const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' }, ...options });
  await world.settle();
  world.answer('primary');
  return world;
}

/** A link turns up while the game is open. */
function follow(world: World, code: string): void {
  world.platform.launch = { ...world.platform.launch, watchCode: code, source: 'share_watch' };
  world.app.linkChanged();
}

async function openWatchTab(world: World): Promise<void> {
  world.dispatch({ type: 'tab', tab: 'watch' });
  await world.settle();
}

describe("a friend's island is kept until it is lit or left", () => {
  it('is in the save from the moment its note is answered, and its line is kept like the other two', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    // The note is open: nothing is kept yet, and the code is still in the address.
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(world.save.watch.challenge).toBeNull();
    expect(world.port.linkCleared).toBe(0);
    const before = own(world.save);

    world.answer('primary');
    expect(world.save.watch.challenge).toEqual({ code: A, progress: null });
    expect(world.port.linkCleared).toBe(1);
    // Written at once: a page closed in the next breath still finds it.
    expect(world.store.get('kl.save.v1')).toContain(`"challenge":{"code":"${A}"`);

    world.view.play([0, 3]);
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { levelId: boardOf(A), path: [1, 0, 3] } });
    world.app.shortcut('undo');
    expect(world.save.watch.challenge?.progress).toMatchObject({ path: [1, 0] });
    expect(own(world.save)).toBe(before);
  });

  it('a reload half-way finds the same board and the same line in Night Watch, without the note; the game opens on Tonight', async () => {
    const first = await begun();
    first.view.play([0, 3]);
    const before = own(first.save);

    const world = first.reload();
    await world.settle();
    expect(world.state().tab).toBe('tonight');
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.state().sheet).toBeNull();
    expect(world.state().toast).toBeNull();
    // Its board is being made ready with the player's own.
    expect(world.levels.prefetched).toContainEqual(world.levels.parseWatchCode(A));

    await openWatchTab(world);
    expect(world.state().sheet).toBeNull();
    expect(onTable(world)).toBe(boardOf(A));
    expect(path(world)).toEqual([1, 0, 3]);
    expect(world.view.board.entrance).toBe('restore');
    expect(world.view.inputEnabled).toBe(true);
    expect(world.state().header.subtitle).toBe("A friend's challenge");
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'leave_challenge']);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'tab', level: 4 });
    expect(own(world.save)).toBe(before);

    // Lit, it is no longer kept; the next reload finds the player's own watch.
    world.view.play([4, 5, 2]);
    expect(world.save.watch.challenge).toBeNull();
    world.view.celebrate();
    expect(world.sheet('challenge_done').kind).toBe('challenge_done');
    expect(world.analytics.last('level_complete')).toMatchObject({ mode: 'challenge', id: `challenge-${A}` });

    const after = world.reload();
    await openWatchTab(after);
    expect(after.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(onTable(after)).not.toBe(boardOf(A));
  });

  it('a page reloaded with the note still open shows the note again', async () => {
    const first = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await first.settle();
    expect(first.sheet('challenge_intro').kind).toBe('challenge_intro');

    const world = first.reload();
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(onTable(world)).toBe(boardOf(A));
    expect(world.save.watch.challenge).toBeNull();
  });

  it('the link of the island that is kept is that island: its line stays, and the note is not shown twice', async () => {
    const first = await begun();
    first.view.play([0, 3]);

    // Opened from the link again, in a new page.
    const world = first.reload({ launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.state().sheet).toBeNull();
    expect(onTable(world)).toBe(boardOf(A));
    expect(path(world)).toEqual([1, 0, 3]);
    expect(world.port.linkCleared).toBe(1);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 4 });

    // Followed once more while it is on the table with a line: it waits, then it is the same island still.
    follow(world, A);
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    await openWatchTab(world);
    expect(world.state().sheet).toBeNull();
    expect(path(world)).toEqual([1, 0, 3]);
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3] } });
    expect(world.analytics.count('level_abandon')).toBe(0);
  });

  it('a kept code that no longer names a board is dropped without a word', async () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.watch.challenge = { code: 'gone', progress: null };
      },
    });
    expect(world.save.watch.challenge).toBeNull();
    expect(world.state().tab).toBe('tonight');
    expect(world.state().sheet).toBeNull();
    expect(world.state().toast).toBeNull();
    expect(world.state().badges).toEqual([]);

    await openWatchTab(world);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'tab', level: 1 });
  });

  it('is forgotten with everything else when progress is erased', async () => {
    const world = await begun();
    world.view.play([0, 3]);
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.save.watch.challenge).toBeNull();
  });
});

describe('"Back to your own watch"', () => {
  it('is the quiet fourth control of a friend\'s island in play, and of nothing else', async () => {
    const world = await begun();
    expect(world.state().play.controls[3]).toEqual({ id: 'leave_challenge', label: 'Back to your own watch', style: 'quiet', glow: false, disabled: false });
    // Not on the lit island: there the way on is the filled button. A friend's island is not the player's to send on.
    world.view.light();
    world.answer('primary');
    expect(world.state().play.controls.map((control) => [control.id, control.label])).toEqual([['next_watch', 'On to your own watch']]);
    world.press('challenge_friend');
    expect(world.state().sheet).toBeNull();

    const ownWatch = createWorld({ seed: veteran });
    await openWatchTab(ownWatch);
    expect(controls(ownWatch)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
    ownWatch.press('leave_challenge');
    expect(ownWatch.analytics.count('level_abandon')).toBe(0);
    expect(controls(ownWatch)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
  });

  it('leaves the island for good and shows the player\'s own board, exactly as it was left', async () => {
    const world = createWorld({ seed: veteran });
    await openWatchTab(world);
    const mine = onTable(world);
    world.view.play([0, 3]);

    // The friend's link arrives over a line in progress: it waits for the tab to be tapped.
    follow(world, A);
    await openWatchTab(world);
    world.answer('primary');
    expect(onTable(world)).toBe(boardOf(A));
    world.view.play([0]);
    const before = own(world.save);
    expect(JSON.parse(before)).toMatchObject({ level: 0, progress: { levelId: mine, path: [1, 0, 3] } });

    world.press('leave_challenge');
    await world.settle();
    expect(world.analytics.last('level_abandon')).toMatchObject({ mode: 'challenge', id: `challenge-${A}`, reason: 'left', progress_pct: 20 });
    expect(world.analytics.count('level_abandon')).toBe(1);
    expect(world.save.watch.challenge).toBeNull();
    expect(world.sfx.sounds[world.sfx.sounds.length - 1]).toBe('tap');
    // The player's own board, with the line they had drawn on it.
    expect(onTable(world)).toBe(mine);
    expect(path(world)).toEqual([1, 0, 3]);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(controls(world)).toEqual(['undo', 'restart', 'hint', 'skip_watch']);
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'next', level: 1 });
    expect(world.state().sheet).toBeNull();
    expect(own(world.save)).toBe(before);

    // And it stays left: the next page finds no friend's island.
    const after = world.reload();
    await openWatchTab(after);
    expect(onTable(after)).toBe(mine);
    expect(after.save.watch.challenge).toBeNull();
  });

  it('left before its first move, the island is forgotten all the same and no level is called abandoned', async () => {
    const world = await begun();
    world.press('leave_challenge');
    await world.settle();
    expect(world.save.watch.challenge).toBeNull();
    expect(world.analytics.count('level_abandon')).toBe(0);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(onTable(world)).not.toBe(boardOf(A));
  });

  it('one that came back after a reload can be left as well', async () => {
    const first = await begun();
    first.view.play([0, 3]);
    const world = first.reload();
    await openWatchTab(world);
    world.view.step(4);
    world.press('leave_challenge');
    await world.settle();
    expect(world.analytics.last('level_abandon')).toMatchObject({ id: `challenge-${A}`, reason: 'left' });
    expect(world.save.watch.challenge).toBeNull();
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
  });

  it('where Night Watch opens only after the daily, a kept island keeps it open and leaving it closes it again', async () => {
    const locked: WorldOptions = { tunables: { watch: { access: 'afterDaily' } } };
    const first = await begun(locked);
    first.view.step(0);

    const world = first.reload();
    await openWatchTab(world);
    expect(world.state().play.locked).toBeNull();
    expect(onTable(world)).toBe(boardOf(A));

    world.press('leave_challenge');
    await world.settle();
    expect(world.state().play.locked?.title).toBe(WATCH.lockedTitle);
    expect(world.view.shown).toBe('none');
    expect(world.save.watch.challenge).toBeNull();
  });
});

describe('a new link while an island is kept', () => {
  it('replaces the kept one once its own note is answered, not before', async () => {
    const world = await begun();
    world.view.play([0, 3]);

    follow(world, B);
    expect(world.state().toast?.text).toBe(TOASTS.challengeWaiting);
    expect(onTable(world)).toBe(boardOf(A));
    await openWatchTab(world);
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(onTable(world)).toBe(boardOf(B));
    // The first island gave way on the table and is reported as left; in the save it is still the one kept.
    expect(world.analytics.last('level_abandon')).toMatchObject({ id: `challenge-${A}`, reason: 'left' });
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3] } });

    world.answer('primary');
    expect(world.save.watch.challenge).toEqual({ code: B, progress: null });
    world.view.step(0);
    expect(world.save.watch.challenge).toMatchObject({ code: B, progress: { levelId: boardOf(B), path: [1, 0] } });
    expect(world.analytics.last('night_watch_start')).toEqual({ source: 'challenge_link', level: 8 });

    const after = world.reload();
    await openWatchTab(after);
    expect(onTable(after)).toBe(boardOf(B));
    expect(path(after)).toEqual([1, 0]);
  });

  it('a page reloaded with the new note open shows that note again, and the first island is still kept under it', async () => {
    const first = await begun();
    first.view.play([0, 3]);
    follow(first, B);
    await openWatchTab(first);
    expect(first.sheet('challenge_intro').kind).toBe('challenge_intro');

    const world = first.reload();
    await world.settle();
    expect(world.state().tab).toBe('watch');
    expect(world.sheet('challenge_intro').kind).toBe('challenge_intro');
    expect(onTable(world)).toBe(boardOf(B));
    expect(world.save.watch.challenge).toMatchObject({ code: A, progress: { path: [1, 0, 3] } });
  });

  it('a link that arrives while a note is open keeps its place in the address when that note is answered', async () => {
    const world = createWorld({ seed: veteran, launch: { watchCode: A, source: 'share_watch' } });
    await world.settle();
    follow(world, B);
    world.answer('primary');
    // Island A is kept; the address still carries B, which waits in Night Watch for its turn.
    expect(world.save.watch.challenge).toEqual({ code: A, progress: null });
    expect(world.port.linkCleared).toBe(0);
    expect(world.platform.launch.watchCode).toBe(B);
    expect(world.state().badges).toEqual(['watch']);
  });
});
