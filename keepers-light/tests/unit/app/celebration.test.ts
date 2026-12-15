import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import type { SaveData } from '../../../src/contracts/save';
import { createWorld, threeBoard, TONIGHT, veteran } from './helpers';

/**
 * H15: every board is handed the celebration its mode asks for. The first night's boards and the
 * lessons are brief, Night Watch and a friend's island are quick, a night's puzzle is played out
 * in full, a night finished late too.
 */
describe('each board is celebrated as its mode asks', () => {
  it('a first-night board: brief', () => {
    const world = createWorld();
    for (let board = 1; board <= 4; board++) {
      expect(world.view.board.run.level.id).toBe(`ftue-${board}`);
      expect(world.view.board.celebration).toBe('brief');
      world.view.light();
    }
    expect(world.view.celebrations()).toEqual(['brief', 'brief', 'brief', 'brief']);
  });

  it('a lesson: brief', () => {
    const world = createWorld({
      seed: veteran,
      prepare: (fakes) => {
        fakes.levels.dailies[TONIGHT] = threeBoard(`daily-${TONIGHT}`);
      },
    });
    expect(world.view.loaded()).toEqual([`daily-${GAME.mechanicDebutNight.fog}`]);
    expect(world.state().header.subtitle).toBe('A small island first · Fog');
    expect(world.view.celebrations()).toEqual(['brief']);
  });

  it('a Night Watch board: watch', async () => {
    const world = createWorld({ seed: veteran });
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`, expect.stringMatching(/^watch-/)]);
    expect(world.state().header.subtitle).toBe('Night Watch · watch 1');
    expect(world.view.celebrations()).toEqual(['daily', 'watch']);
  });

  it("a friend's island: watch", async () => {
    const code = 'zz-3-x-s';
    const world = createWorld({ seed: veteran, launch: { watchCode: code, source: 'share_watch' } });
    await world.settle();
    world.answer('primary');
    expect(world.view.board.run.level.id).toBe(`watch-${code}`);
    expect(world.view.board.celebration).toBe('watch');
  });

  it("tonight's puzzle: daily", () => {
    const world = createWorld({ seed: veteran });
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT}`]);
    expect(world.view.celebrations()).toEqual(['daily']);
  });

  it("an earlier night's puzzle finished late: daily, and tonight's after it", () => {
    const lineFromLastNight = (save: SaveData): void => {
      veteran(save);
      save.daily.progress = { levelId: `daily-${TONIGHT - 1}`, path: [1, 0, 3], undos: 0, hints: 0, attempts: 1, moves: 2, activeMs: 5000 };
    };
    const world = createWorld({ seed: lineFromLastNight });
    expect(world.state().header.subtitle).toBe(`Night ${TONIGHT - 1} · last night's puzzle`);
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    world.answer('dismiss');
    expect(world.view.loaded()).toEqual([`daily-${TONIGHT - 1}`, `daily-${TONIGHT}`]);
    expect(world.view.celebrations()).toEqual(['daily', 'daily']);
  });
});
