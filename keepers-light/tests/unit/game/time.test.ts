import { describe, expect, it, vi } from 'vitest';
import { SLIP_GRACE_MS } from '../../../src/core/run';
import type { LevelRun } from '../../../src/core/run';
import type { BoardLayout } from '../../../src/game/board/layout';
import { StrokeController } from '../../../src/game/board/stroke';
import { centre, gridLayout, handClock, openLevel, recorder, runOf } from './helpers';
import type { Heard } from './helpers';

/**
 * The stroke controller and time: every step and single-tile undo reaches the run with the time
 * it happened (so a slip of the finger is forgiven), and the end of every stroke reaches it too
 * (so the next drag back is counted as a new one).
 */

interface Rig {
  run: LevelRun;
  stroke: StrokeController;
  heard: Heard[];
  layout: BoardLayout;
  clock: { ms: number };
  press(cell: number): void;
  /** One pointer sample at the centre of a tile. */
  move(cell: number): void;
  release(): void;
  tap(cell: number): void;
}

/** A controller on the open 4 x 4 board (keeper on 0, row 0 is 0 1 2 3) with a clock the test moves. */
function rig(path?: number[]): Rig {
  const run = runOf(openLevel(), path);
  const layout = gridLayout(run.board.w, run.board.h);
  const { sink, heard } = recorder();
  const clock = handClock();
  const stroke = new StrokeController(run, sink, clock.now);
  const at = (cell: number) => centre(layout, cell);
  return {
    run,
    stroke,
    heard,
    layout,
    clock,
    press: (cell) => stroke.press(layout, at(cell).x, at(cell).y),
    move: (cell) => stroke.move(layout, at(cell).x, at(cell).y),
    release: () => stroke.release(),
    tap(cell) {
      stroke.press(layout, at(cell).x, at(cell).y);
      stroke.release();
    },
  };
}

describe('a slip of the finger', () => {
  it('costs nothing when a drag takes back the tile it has just drawn', () => {
    const r = rig();
    r.clock.ms = 5000;
    r.press(0);
    r.move(1);
    r.clock.ms = 5300;
    r.move(2);
    // The thumb overshot by one tile and comes straight back.
    r.clock.ms = 5300 + SLIP_GRACE_MS;
    r.move(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(0);
    expect(r.run.stars()).toBe(3);
    // The picture still follows: the tile came off, and the scene is told so.
    expect(r.heard[r.heard.length - 1]).toEqual({ kind: 'undo', removed: [2], source: 'drag' });
  });

  it('counts as an undo when the drag comes back after the grace', () => {
    const r = rig();
    r.clock.ms = 5000;
    r.press(0);
    r.move(1);
    r.move(2);
    r.clock.ms = 5000 + SLIP_GRACE_MS + 1;
    r.move(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
    expect(r.run.stars()).toBe(2);
  });

  it('forgives only the newest tile: a second step back in the same drag counts', () => {
    const r = rig();
    r.clock.ms = 100;
    r.press(0);
    r.move(1);
    r.clock.ms = 200;
    r.move(2);
    r.clock.ms = 300;
    r.move(1);
    expect(r.run.undos).toBe(0);
    r.clock.ms = 400;
    r.move(0);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(1);
  });

  it('counts one undo when a fast swipe back takes two fresh tiles in one sample', () => {
    const r = rig();
    r.clock.ms = 100;
    r.press(0);
    r.move(2);
    r.clock.ms = 300;
    r.move(0);
    expect(r.run.line.path).toEqual([0]);
    // The first tile back is the slip, the second is a decision; the whole swipe is one undo.
    expect(r.run.undos).toBe(1);
    expect(r.heard[r.heard.length - 1]).toEqual({ kind: 'undo', removed: [2, 1], source: 'drag' });
  });

  it('costs nothing when a tap takes back the tile just drawn', () => {
    const r = rig();
    r.clock.ms = 1000;
    r.press(0);
    r.move(1);
    r.move(2);
    r.release();
    r.clock.ms = 1000 + SLIP_GRACE_MS;
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(0);
    expect(r.heard[r.heard.length - 1]).toEqual({ kind: 'undo', removed: [2], source: 'tap' });
  });

  it('counts the same tap after the grace', () => {
    const r = rig();
    r.clock.ms = 1000;
    r.press(0);
    r.move(1);
    r.move(2);
    r.release();
    r.clock.ms = 1000 + SLIP_GRACE_MS + 1;
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
  });

  it('costs nothing when a key takes back the tile a key has just drawn', () => {
    const r = rig();
    r.clock.ms = 700;
    r.stroke.key(1, false);
    r.clock.ms = 700 + SLIP_GRACE_MS;
    r.stroke.key(3, false);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(0);
    expect(r.run.attempts).toBe(1);
    expect(r.heard[r.heard.length - 1]).toEqual({ kind: 'undo', removed: [1], source: 'key' });
  });

  it('counts the same key after the grace', () => {
    const r = rig();
    r.clock.ms = 700;
    r.stroke.key(1, false);
    r.clock.ms = 700 + SLIP_GRACE_MS + 1;
    r.stroke.key(3, false);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(1);
  });

  it('is measured from the step itself, however it was made: a tile drawn by a press, taken back by a key', () => {
    const r = rig();
    r.clock.ms = 40;
    // A press on a free tile next to the head steps onto it.
    r.press(1);
    r.release();
    r.clock.ms = 500;
    r.stroke.key(3, false);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(0);
  });

  it('does not reach back past the newest tile: an older tile taken back counts at once', () => {
    const r = rig();
    r.clock.ms = 0;
    r.press(0);
    r.move(1);
    r.clock.ms = 100;
    r.move(2);
    r.clock.ms = 200;
    r.move(1);
    // Drawn again, and this time left alone for a while.
    r.clock.ms = 300;
    r.move(2);
    r.clock.ms = 300 + SLIP_GRACE_MS + 50;
    r.move(1);
    expect(r.run.undos).toBe(1);
  });

  it('never forgives a tap further back: a rewind is a decision', () => {
    const r = rig();
    r.clock.ms = 10;
    r.press(0);
    r.move(3);
    r.release();
    r.clock.ms = 20;
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
  });

  it('gives the run the clock at every step and every single-tile undo', () => {
    const r = rig();
    const step = vi.spyOn(r.run, 'step');
    const undo = vi.spyOn(r.run, 'undo');
    let tick = 0;
    const next = () => (r.clock.ms = ++tick * 10_000);

    next();
    r.press(1); // a press that steps
    next();
    r.move(2); // a drag that steps
    next();
    r.move(1); // a drag back
    r.release();
    next();
    r.stroke.key(1, false); // a key that steps (onto 2)
    next();
    r.stroke.key(3, false); // a key that undoes
    next();
    r.tap(0); // a tap on the tile before the head
    next();
    r.press(1);
    r.release();
    next();
    r.press(0); // a press on the tile before the head ...
    r.move(4); // ... that turns out to be a drag away: one undo, then a step
    r.release();

    expect(r.run.line.path).toEqual([0, 4]);
    expect(step.mock.calls.map((call) => call[1])).toEqual([10_000, 20_000, 40_000, 70_000, 80_000]);
    expect(undo.mock.calls).toEqual([
      ['drag', 30_000],
      ['key', 50_000],
      ['tap', 60_000],
      ['drag', 80_000],
    ]);
  });
});

describe('the end of a stroke', () => {
  it('makes two separate drags back two undos', () => {
    const r = rig([0, 1, 2, 3]);
    r.clock.ms = 10_000;
    r.press(3);
    r.move(2);
    r.release();
    expect(r.run.undos).toBe(1);
    r.clock.ms = 20_000;
    r.press(2);
    r.move(1);
    r.release();
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(2);
  });

  it('still counts one continuous drag back once, however many tiles it takes', () => {
    const r = rig([0, 1, 2, 3]);
    r.clock.ms = 10_000;
    r.press(3);
    r.move(2);
    r.clock.ms = 11_000;
    r.move(1);
    r.clock.ms = 12_000;
    r.move(0);
    r.release();
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(1);
  });

  it('counts again after a stroke that was cancelled', () => {
    const r = rig([0, 1, 2, 3]);
    r.press(3);
    r.move(2);
    // The scene cancels a stroke when a sheet opens, the tab changes or the pointer is lost.
    r.stroke.cancel();
    r.press(2);
    r.move(1);
    r.stroke.cancel();
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(2);
  });

  it('counts again at the next press even if the end of the last stroke was never seen', () => {
    const r = rig([0, 1, 2, 3]);
    r.press(3);
    r.move(2);
    r.press(2);
    r.move(1);
    expect(r.run.undos).toBe(2);
  });

  it('tells the run on release and on cancel, once each, and not when no stroke is down', () => {
    const r = rig([0, 1, 2]);
    const endDrag = vi.spyOn(r.run, 'endDrag');
    r.stroke.cancel();
    r.stroke.release();
    expect(endDrag).not.toHaveBeenCalled();

    r.press(2);
    endDrag.mockClear();
    r.release();
    expect(endDrag).toHaveBeenCalledTimes(1);
    r.release();
    expect(endDrag).toHaveBeenCalledTimes(1);

    r.press(2);
    endDrag.mockClear();
    r.stroke.cancel();
    expect(endDrag).toHaveBeenCalledTimes(1);
    r.stroke.cancel();
    expect(endDrag).toHaveBeenCalledTimes(1);
  });

  it('does not end the drag while the finger stays down: back, forward and back again is two undos', () => {
    const r = rig([0, 1, 2, 3]);
    r.clock.ms = 10_000;
    r.press(3);
    r.move(2);
    r.clock.ms = 20_000;
    r.move(3);
    r.clock.ms = 30_000;
    r.move(2);
    r.release();
    // The step forward in between closes the first drag back (run.ts), with or without endDrag.
    expect(r.run.undos).toBe(2);
  });
});
