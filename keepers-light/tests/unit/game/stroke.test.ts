import { describe, expect, it } from 'vitest';
import type { LevelRun } from '../../../src/core/run';
import { HYSTERESIS } from '../../../src/game/board/layout';
import type { BoardLayout } from '../../../src/game/board/layout';
import { StrokeController } from '../../../src/game/board/stroke';
import { centre, gridLayout, makeLevel, openLevel, recorder, runOf, slowClock } from './helpers';
import type { Heard } from './helpers';

interface Rig {
  run: LevelRun;
  stroke: StrokeController;
  heard: Heard[];
  layout: BoardLayout;
  press(cell: number, dx?: number, dy?: number): void;
  move(cell: number, dx?: number, dy?: number): void;
  /** Moves the way a finger does: many small samples toward the centre of each cell in turn. */
  glide(...cells: number[]): void;
  tap(cell: number): void;
}

function rig(run: LevelRun): Rig {
  const layout = gridLayout(run.board.w, run.board.h);
  const { sink, heard } = recorder();
  const stroke = new StrokeController(run, sink, slowClock());
  let at = { x: 0, y: 0 };
  const api: Rig = {
    run,
    stroke,
    heard,
    layout,
    press(cell, dx = 0, dy = 0) {
      const c = centre(layout, cell);
      at = { x: c.x + dx, y: c.y + dy };
      stroke.press(layout, at.x, at.y);
    },
    move(cell, dx = 0, dy = 0) {
      const c = centre(layout, cell);
      at = { x: c.x + dx, y: c.y + dy };
      stroke.move(layout, at.x, at.y);
    },
    glide(...cells) {
      for (const cell of cells) {
        const to = centre(layout, cell);
        const from = at;
        for (let i = 1; i <= 12; i++) {
          at = { x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 };
          stroke.move(layout, at.x, at.y);
        }
      }
    },
    tap(cell) {
      api.press(cell);
      stroke.release();
    },
  };
  return api;
}

function steps(heard: Heard[]): number[] {
  return heard.flatMap((h) => (h.kind === 'step' ? [h.cell] : []));
}

/** 3 x 3 with a '/' mirror in the centre: the line arrives from the west and must leave north. */
function mirrorLevel() {
  return makeLevel({ w: 3, h: 3, start: 0, solution: [0, 3, 4, 1, 2, 5, 8, 7, 6], mirrors: [{ cell: 4, kind: '/' }] });
}

/** 3 x 3 with a west-east bridge in the centre. */
function bridgeLevel() {
  return makeLevel({ w: 3, h: 3, start: 2, solution: [2, 1, 0, 3, 4, 5, 8, 7, 6], bridges: [{ cell: 4, axis: 'h' }] });
}

/** 3 x 3 with a lantern at cell 1 that clears the fog on cell 3. */
function fogLevel() {
  return makeLevel({ w: 3, h: 3, start: 0, solution: [0, 1, 2, 5, 4, 3, 6, 7, 8], lanterns: [1], fog: [3] });
}

describe('dragging', () => {
  it('draws the line tile by tile under a finger that starts on the head', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    expect(r.heard).toEqual([]);
    r.glide(1, 2, 3, 7, 6);
    expect(r.run.line.path).toEqual([0, 1, 2, 3, 7, 6]);
    expect(steps(r.heard)).toEqual([1, 2, 3, 7, 6]);
    expect(r.heard.every((h) => h.kind === 'step' && h.batch === 0)).toBe(true);
    expect(r.run.moves).toBe(5);
    expect(r.run.undos).toBe(0);
  });

  it('completes a board by dragging its solution', () => {
    const level = openLevel();
    const r = rig(runOf(level));
    r.press(level.solution[0]!);
    r.glide(...level.solution.slice(1));
    expect(r.run.complete).toBe(true);
    expect(r.run.stars()).toBe(3);
  });

  it('follows a fast swipe that skips tiles along a row, one step per tile', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    r.move(3);
    expect(r.run.line.path).toEqual([0, 1, 2, 3]);
    expect(r.heard).toEqual([
      { kind: 'step', cell: 1, batch: 0 },
      { kind: 'step', cell: 2, batch: 1 },
      { kind: 'step', cell: 3, batch: 2 },
    ]);
  });

  it('follows a fast swipe down a column', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    r.move(12);
    expect(r.run.line.path).toEqual([0, 4, 8, 12]);
  });

  it('follows a fast L-shaped swipe whose samples are far apart', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    r.move(3);
    r.move(15);
    expect(r.run.line.path).toEqual([0, 1, 2, 3, 7, 11, 15]);
  });

  it('stops a swipe at the first tile the rules refuse', () => {
    // The line is 0, 1, 5, 6, 2: the head is on 2, with 1 (covered) to its west and 3 (free) to its east.
    const r = rig(runOf(openLevel(), [0, 1, 5, 6, 2]));
    r.press(2);
    r.move(0);
    expect(r.run.line.path).toEqual([0, 1, 5, 6, 2]);
    expect(r.heard).toEqual([]);
    r.move(3);
    expect(r.run.line.path).toEqual([0, 1, 5, 6, 2, 3]);
  });

  it('never guesses a diagonal', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    // Straight to the diagonal neighbour through the shared corner.
    r.move(5);
    expect(r.run.line.path).toEqual([0]);
    expect(r.heard).toEqual([]);
  });

  it('takes the tile a diagonal movement really crossed', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    // From the centre of 0 the finger goes right first, then down: it passes well inside tile 1.
    r.glide(1);
    r.glide(5);
    expect(r.run.line.path).toEqual([0, 1, 5]);
  });

  it('does not step for a finger resting on the border of the next tile', () => {
    const r = rig(runOf(openLevel()));
    const band = HYSTERESIS * r.layout.tile;
    r.press(0);
    r.move(0, 50 + band - 1, 0);
    expect(r.run.line.path).toEqual([0]);
    r.move(0, 50 + band + 1, 0);
    expect(r.run.line.path).toEqual([0, 1]);
  });

  it('does not flicker between a step and an undo for a finger wobbling on a border', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    r.glide(1);
    const before = r.heard.length;
    // Wobble 6 px either side of the border between tiles 0 and 1.
    for (let i = 0; i < 100; i++) r.move(0, i % 2 === 0 ? 44 : 56, 0);
    expect(r.heard.length).toBe(before);
    expect(r.run.undos).toBe(0);
    expect(r.run.line.path).toEqual([0, 1]);
  });

  it('steps at once when the press lands on a free tile next to the head', () => {
    const r = rig(runOf(openLevel()));
    r.press(1);
    expect(r.run.line.path).toEqual([0, 1]);
    r.glide(2, 3);
    expect(r.run.line.path).toEqual([0, 1, 2, 3]);
  });

  it('treats a press on the border of the head as a press on the head', () => {
    const r = rig(runOf(openLevel()));
    // 5 px inside tile 1, which is within the head's hysteresis band.
    r.press(0, 55, 0);
    expect(r.run.line.path).toEqual([0]);
    r.glide(1);
    expect(r.run.line.path).toEqual([0, 1]);
  });

  it('catches up when a stroke that began away from the head enters a tile in line with it', () => {
    const r = rig(runOf(openLevel()));
    r.press(2);
    expect(r.run.line.path).toEqual([0]);
    r.glide(3);
    expect(r.run.line.path).toEqual([0, 1, 2, 3]);
  });

  it('ignores the pointer over sea and off the board, and picks the line up again', () => {
    const land = [1, 1, 1, 0, 0, 1, 1, 1, 1];
    const level = makeLevel({ w: 3, h: 3, land, start: 0, solution: [0, 1, 2, 5, 8, 7, 6] });
    const r = rig(runOf(level));
    r.press(0);
    r.glide(1, 4);
    expect(r.run.line.path).toEqual([0, 1]);
    r.stroke.move(r.layout, -500, -500);
    r.glide(2);
    expect(r.run.line.path).toEqual([0, 1, 2]);
    expect(r.heard.some((h) => h.kind === 'refused')).toBe(false);
  });

  it('does nothing after the stroke is cancelled', () => {
    const r = rig(runOf(openLevel()));
    r.press(0);
    r.stroke.cancel();
    r.glide(1, 2);
    r.stroke.release();
    expect(r.run.line.path).toEqual([0]);
    expect(r.stroke.down).toBe(false);
  });
});

describe('dragging back', () => {
  it('undoes tile by tile and counts one continuous drag back as one undo', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3, 7]));
    r.press(7);
    r.glide(3, 2, 1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
    const undos = r.heard.filter((h) => h.kind === 'undo');
    expect(undos).toEqual([
      { kind: 'undo', removed: [7], source: 'drag' },
      { kind: 'undo', removed: [3], source: 'drag' },
      { kind: 'undo', removed: [2], source: 'drag' },
    ]);
  });

  it('undoes several tiles for a fast swipe back along a straight run, as one undo', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3]));
    r.press(3);
    r.move(0);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(1);
    expect(r.heard).toEqual([{ kind: 'undo', removed: [3, 2, 1], source: 'drag' }]);
    expect(r.run.attempts).toBe(2);
  });

  it('counts a second drag back after drawing forward again', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.press(2);
    r.glide(1);
    r.glide(2);
    r.glide(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(2);
  });

  it('carries on past the corner when a swipe back overshoots into a free tile', () => {
    // The line is 0, 1, 5, 6, 7: it turned south at 1 and then ran east along row 1. Cell 4 is free.
    const r = rig(runOf(openLevel(), [0, 1, 5, 6, 7]));
    r.press(7);
    r.move(4);
    expect(r.run.line.path).toEqual([0, 1, 5, 4]);
    expect(r.run.undos).toBe(1);
    expect(r.heard).toEqual([
      { kind: 'undo', removed: [7, 6], source: 'drag' },
      { kind: 'step', cell: 4, batch: 0 },
    ]);
  });

  it('leaves the line alone when a stroke that began on the tile before the head moves onto the head', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.press(1);
    expect(r.heard).toEqual([]);
    r.glide(2);
    expect(r.run.line.path).toEqual([0, 1, 2]);
    expect(r.run.undos).toBe(0);
    r.glide(3);
    expect(r.run.line.path).toEqual([0, 1, 2, 3]);
    r.stroke.release();
    expect(r.run.undos).toBe(0);
    expect(r.run.stars()).toBe(3);
  });

  it('undoes and turns when a stroke that began on the tile before the head leaves it another way', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.press(1);
    r.glide(5);
    expect(r.run.line.path).toEqual([0, 1, 5]);
    expect(r.run.undos).toBe(1);
    expect(r.heard).toEqual([
      { kind: 'undo', removed: [2], source: 'drag' },
      { kind: 'step', cell: 5, batch: 0 },
    ]);
  });

  it('keeps dragging back when a stroke that began on the tile before the head goes further back', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3]));
    r.press(2);
    r.glide(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
  });
});

describe('tapping', () => {
  it('undoes one tile for a tap on the tile before the head, each tap counted', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3]));
    r.tap(2);
    expect(r.run.line.path).toEqual([0, 1, 2]);
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(2);
    expect(r.heard).toEqual([
      { kind: 'undo', removed: [3], source: 'tap' },
      { kind: 'undo', removed: [2], source: 'tap' },
    ]);
  });

  it('rewinds to an earlier tile of the line, as one undo', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3, 7, 6]));
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.run.undos).toBe(1);
    expect(r.heard).toEqual([{ kind: 'undo', removed: [6, 7, 3, 2], source: 'tap' }]);
  });

  it('rewinds to the keeper and counts a new attempt', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.tap(0);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.attempts).toBe(2);
  });

  it('steps once for a tap on a free tile next to the head', () => {
    const r = rig(runOf(openLevel()));
    r.tap(4);
    expect(r.run.line.path).toEqual([0, 4]);
    expect(r.heard).toEqual([{ kind: 'step', cell: 4, batch: 0 }]);
  });

  it('changes nothing for a tap on the head, further along its row, on a diagonal or off the board, and answers each (H13)', () => {
    const r = rig(runOf(openLevel(), [0, 1]));
    r.tap(1);
    r.tap(3);
    r.tap(6);
    r.tap(15);
    r.stroke.press(r.layout, -400, -400);
    r.stroke.release();
    expect(r.run.line.path).toEqual([0, 1]);
    expect([r.run.moves, r.run.undos]).toEqual([1, 0]);
    expect(r.heard).toEqual([
      { kind: 'nudge', cell: 1 },
      { kind: 'nudge', cell: 3 },
      { kind: 'nudge', cell: 6 },
      { kind: 'nudge', cell: 15 },
      { kind: 'nudge', cell: -1 },
    ]);
  });

  it('still reads a tap when the finger trembles inside the tile', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3]));
    r.press(1);
    r.move(1, 8, -6);
    r.move(1, -5, 7);
    r.stroke.release();
    expect(r.run.line.path).toEqual([0, 1]);
  });

  it('does not read a tap from a stroke that left its tile', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3, 7]));
    r.press(1);
    r.glide(0);
    r.glide(1);
    r.stroke.release();
    expect(r.run.line.path).toEqual([0, 1, 2, 3, 7]);
    expect(r.heard).toEqual([]);
  });
});

describe('a tap that changes nothing is answered (H13)', () => {
  it('answers a tap on the sea, next to the head or away from it, and the line stays', () => {
    // 3 x 3 without its bottom-right corner (cell 8).
    const level = makeLevel({ w: 3, h: 3, land: [1, 1, 1, 1, 1, 1, 1, 1, 0], start: 0, solution: [0, 1, 2, 5, 4, 3, 6, 7] });
    const near = rig(runOf(level, [0, 1, 2, 5]));
    near.tap(8);
    const far = rig(runOf(level, [0, 1]));
    far.tap(8);
    for (const r of [near, far]) expect(r.heard).toEqual([{ kind: 'nudge', cell: 8 }]);
    expect(near.run.line.path).toEqual([0, 1, 2, 5]);
    expect(far.run.line.path).toEqual([0, 1]);
  });

  it('answers a tap on the cottage while the line has not left it', () => {
    const r = rig(runOf(openLevel()));
    r.tap(0);
    expect(r.run.line.path).toEqual([0]);
    expect(r.heard).toEqual([{ kind: 'nudge', cell: 0 }]);
  });

  it('still rewinds the whole line for a tap on the cottage mid-line, and says nothing more', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.tap(0);
    expect(r.run.line.path).toEqual([0]);
    expect(r.heard).toEqual([{ kind: 'undo', removed: [2, 1], source: 'tap' }]);
  });

  it('never follows a press that stepped: the step is its answer', () => {
    const r = rig(runOf(openLevel()));
    r.tap(1);
    r.tap(2);
    expect(r.heard).toEqual([
      { kind: 'step', cell: 1, batch: 0 },
      { kind: 'step', cell: 2, batch: 0 },
    ]);
  });

  it("never follows a press the rules refused: at a mirror's side, a bridge's side or exit, or fog", () => {
    const mirror = rig(runOf(mirrorLevel(), [0, 3, 4]));
    mirror.tap(5);
    expect(mirror.heard).toEqual([{ kind: 'refused', cell: 5, reason: 'mirror' }]);
    const side = rig(runOf(bridgeLevel(), [2, 1]));
    side.tap(4);
    expect(side.heard).toEqual([{ kind: 'refused', cell: 4, reason: 'bridge_side' }]);
    const exit = rig(runOf(bridgeLevel(), [2, 1, 0, 3, 4]));
    exit.tap(7);
    expect(exit.heard).toEqual([{ kind: 'refused', cell: 7, reason: 'bridge_exit' }]);
    const fog = rig(runOf(fogLevel()));
    fog.tap(3);
    expect(fog.heard).toEqual([{ kind: 'refused', cell: 3, reason: 'fog' }]);
  });

  it('never follows an undo or a rewind', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2, 3, 7]));
    r.tap(3);
    r.tap(1);
    expect(r.run.line.path).toEqual([0, 1]);
    expect(r.heard).toEqual([
      { kind: 'undo', removed: [7], source: 'tap' },
      { kind: 'undo', removed: [3, 2], source: 'tap' },
    ]);
  });

  it('never follows a drag that came back to the tile it began on', () => {
    // From a tile away from the head, over a tile that is not in line with it, and back.
    const away = rig(runOf(openLevel(), [0, 1]));
    away.press(6);
    away.glide(7, 6);
    away.stroke.release();
    // From the head, straight up off the board, and back onto the head.
    const head = rig(runOf(openLevel(), [0, 1]));
    head.press(1);
    head.stroke.move(head.layout, 150, -400);
    head.glide(1);
    head.stroke.release();
    for (const r of [away, head]) {
      expect(r.run.line.path).toEqual([0, 1]);
      expect(r.heard).toEqual([]);
    }
  });

  it('never follows a stroke that was cancelled', () => {
    const r = rig(runOf(openLevel(), [0, 1]));
    r.press(6);
    r.stroke.cancel();
    r.stroke.release();
    expect(r.heard).toEqual([]);
  });
});

describe('refused steps', () => {
  it('reports a mirror refusal once per target tile, with the way the mirror demands', () => {
    const run = runOf(mirrorLevel(), [0, 3, 4]);
    const { sink, heard } = recorder();
    const refusals: (number | null)[] = [];
    const stroke = new StrokeController(
      run,
      {
        ...sink,
        refused(cell, verdict) {
          sink.refused(cell, verdict);
          refusals.push(verdict.must);
        },
      },
      slowClock(),
    );
    const layout = gridLayout(3, 3);
    const at = (cell: number) => centre(layout, cell);
    stroke.press(layout, at(4).x, at(4).y);
    for (let i = 0; i < 20; i++) {
      stroke.move(layout, at(5).x, at(5).y);
      stroke.move(layout, at(4).x, at(4).y);
    }
    stroke.move(layout, at(7).x, at(7).y);
    stroke.move(layout, at(4).x, at(4).y);
    stroke.move(layout, at(7).x, at(7).y);
    expect(heard).toEqual([
      { kind: 'refused', cell: 5, reason: 'mirror' },
      { kind: 'refused', cell: 7, reason: 'mirror' },
    ]);
    expect(refusals).toEqual([0, 0]);
    expect(run.line.path).toEqual([0, 3, 4]);
  });

  it('reports a refusal again once the line has changed', () => {
    const r = rig(runOf(mirrorLevel(), [0, 3, 4]));
    r.press(4);
    r.glide(5);
    r.glide(4, 3);
    r.glide(4, 5);
    expect(r.heard).toEqual([
      { kind: 'refused', cell: 5, reason: 'mirror' },
      { kind: 'undo', removed: [4], source: 'drag' },
      { kind: 'step', cell: 4, batch: 0 },
      { kind: 'refused', cell: 5, reason: 'mirror' },
    ]);
  });

  it('reports each new stroke', () => {
    const r = rig(runOf(mirrorLevel(), [0, 3, 4]));
    r.tap(5);
    r.tap(5);
    expect(r.heard.filter((h) => h.kind === 'refused')).toHaveLength(2);
  });

  it('reports stepping onto a bridge from its side', () => {
    const r = rig(runOf(bridgeLevel(), [2, 1]));
    r.press(1);
    r.glide(4);
    expect(r.heard).toEqual([{ kind: 'refused', cell: 4, reason: 'bridge_side' }]);
  });

  it('reports leaving a bridge any way but straight ahead', () => {
    const r = rig(runOf(bridgeLevel(), [2, 1, 0, 3, 4]));
    r.press(4);
    r.glide(7);
    expect(r.heard).toEqual([{ kind: 'refused', cell: 7, reason: 'bridge_exit' }]);
    r.glide(4, 5);
    expect(r.run.line.head).toBe(5);
  });

  it('reports fog, and lets the line in once the lantern has cleared it', () => {
    const r = rig(runOf(fogLevel()));
    r.press(0);
    r.glide(3);
    expect(r.heard).toEqual([{ kind: 'refused', cell: 3, reason: 'fog' }]);
    r.glide(0, 1, 2, 5, 4, 3);
    expect(r.run.line.path).toEqual([0, 1, 2, 5, 4, 3]);
  });

  it('says nothing about tiles that are sea, on a diagonal or already covered', () => {
    // 3 x 3 without its bottom-left corner (cell 6).
    const land = [1, 1, 1, 1, 1, 1, 0, 1, 1];
    const level = makeLevel({ w: 3, h: 3, land, start: 0, solution: [0, 3, 4, 1, 2, 5, 8, 7] });

    const sea = rig(runOf(level, [0, 3, 4, 7]));
    sea.press(7);
    sea.glide(6);
    sea.glide(7, 5);
    expect(sea.heard).toEqual([]);
    expect(sea.run.line.path).toEqual([0, 3, 4, 7]);

    const covered = rig(runOf(level, [0, 3, 4, 1, 2, 5]));
    covered.press(5);
    covered.glide(4);
    covered.glide(5);
    covered.move(3);
    expect(covered.heard).toEqual([]);
    expect(covered.run.line.path).toEqual([0, 3, 4, 1, 2, 5]);
  });

  it('stops a swipe at a refusal and reports the tile that refused', () => {
    const r = rig(runOf(fogLevel()));
    r.press(0);
    r.move(6);
    expect(r.run.line.path).toEqual([0]);
    expect(r.heard).toEqual([{ kind: 'refused', cell: 3, reason: 'fog' }]);
  });
});

describe('keys', () => {
  it('steps in the direction of the key', () => {
    const r = rig(runOf(openLevel()));
    r.stroke.key(1, false);
    r.stroke.key(2, false);
    expect(r.run.line.path).toEqual([0, 1, 5]);
    expect(r.heard).toEqual([
      { kind: 'step', cell: 1, batch: 0 },
      { kind: 'step', cell: 5, batch: 0 },
    ]);
  });

  it('undoes with source key when the key points at the tile before the head', () => {
    const r = rig(runOf(openLevel(), [0, 1, 2]));
    r.stroke.key(3, false);
    r.stroke.key(3, false);
    expect(r.run.line.path).toEqual([0]);
    expect(r.run.undos).toBe(2);
    expect(r.heard[0]).toEqual({ kind: 'undo', removed: [2], source: 'key' });
  });

  it('does nothing toward the sea, the edge or a covered tile', () => {
    const r = rig(runOf(openLevel(), [0, 1, 5, 4]));
    r.stroke.key(3, false);
    r.stroke.key(0, false);
    expect(r.run.line.path).toEqual([0, 1, 5, 4]);
    expect(r.heard).toEqual([]);
  });

  it('reports a refusal for a key press but not for the repeat of a held key', () => {
    const r = rig(runOf(mirrorLevel(), [0, 3, 4]));
    r.stroke.key(1, false);
    r.stroke.key(1, true);
    r.stroke.key(1, true);
    r.stroke.key(1, false);
    expect(r.heard).toEqual([
      { kind: 'refused', cell: 5, reason: 'mirror' },
      { kind: 'refused', cell: 5, reason: 'mirror' },
    ]);
  });

  it('keeps stepping while a key repeats', () => {
    const r = rig(runOf(openLevel()));
    r.stroke.key(1, false);
    r.stroke.key(1, true);
    r.stroke.key(1, true);
    expect(r.run.line.path).toEqual([0, 1, 2, 3]);
  });
});

describe('the end of the board', () => {
  it('stops walking when the sink cancels the stroke on the last tile', () => {
    const level = makeLevel({ w: 3, h: 1, start: 0, solution: [0, 1, 2] });
    const run = runOf(level);
    const seen: number[] = [];
    const stroke: StrokeController = new StrokeController(
      run,
      {
        stepped(effects) {
          seen.push(effects.cell);
          if (effects.complete) stroke.cancel();
        },
        undone() {
          throw new Error('nothing should be undone');
        },
        refused() {
          throw new Error('nothing should be refused');
        },
        nudged() {
          throw new Error('nothing should be answered as a stray tap');
        },
      },
      slowClock(),
    );
    const layout = gridLayout(3, 1);
    stroke.press(layout, 50, 50);
    stroke.move(layout, 250, 50);
    stroke.move(layout, 50, 50);
    stroke.release();
    expect(seen).toEqual([1, 2]);
    expect(run.complete).toBe(true);
    expect(run.undos).toBe(0);
  });
});

describe('the board moving under the finger', () => {
  // The app may resize the stage during a stroke (a caption appears on the first move). The canvas
  // then starts somewhere else on the page, so the same resting finger reports another position.
  it('reads the next sample where it lands after relocate()', () => {
    const run = runOf(openLevel());
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, y: before.y - 60 };
    // The finger rests low on the keeper's tile; the canvas then moves up by 60 pixels.
    stroke.press(before, 50, 80);
    stroke.relocate();
    stroke.move(after, 50, 20);
    expect(run.line.path).toEqual([0]);
    expect(run.undos).toBe(0);
    expect(heard).toEqual([]);
    // From there the stroke carries on as usual.
    stroke.move(after, 150, 20);
    expect(run.line.path).toEqual([0, 1]);
  });

  it('would otherwise step onto a tile the finger never touched, and pay for it with an undo', () => {
    const run = runOf(openLevel());
    const stroke = new StrokeController(run, recorder().sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, y: before.y - 60 };
    stroke.press(before, 50, 80);
    stroke.move(after, 50, 20);
    // Without relocate() the path from the stale position crosses the tile below and comes back:
    // a step and an undo that the player never made (counted here, where the clock is slow; in
    // real time the run would take it for a slip). The scene prevents this by calling relocate()
    // whenever it lays the board out again.
    expect(run.line.path).toEqual([0]);
    expect(run.moves).toBe(1);
    expect(run.undos).toBe(1);
  });

  it('never undoes because the board moved the tile before the head under the finger', () => {
    const run = runOf(openLevel(), [0, 1, 2]);
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    // The board slides one tile to the right: the finger that held the head is now over tile 1.
    const after: BoardLayout = { ...before, x: before.x + 100 };
    stroke.press(before, 250, 50);
    stroke.relocate();
    stroke.move(after, 250, 50);
    expect(run.line.path).toEqual([0, 1, 2]);
    expect(run.undos).toBe(0);
    expect(heard).toEqual([]);
    // The finger goes on: over the head, then onto the next tile.
    stroke.move(after, 350, 50);
    stroke.move(after, 450, 50);
    expect(run.line.path).toEqual([0, 1, 2, 3]);
    expect(run.undos).toBe(0);
  });

  it('takes no step because the board moved a free tile under the finger, and then carries on', () => {
    const run = runOf(openLevel(), [0, 1]);
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, x: before.x - 100 };
    stroke.press(before, 150, 50);
    stroke.relocate();
    stroke.move(after, 150, 50);
    expect(run.line.path).toEqual([0, 1]);
    expect(heard).toEqual([]);
    stroke.move(after, 250, 50);
    expect(run.line.path).toEqual([0, 1, 2, 3]);
  });

  it('lets go of the line when the finger lands away from the head, until it finds the head again', () => {
    const run = runOf(openLevel(), [0, 1]);
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    // The board moves up by two tiles: the finger is now over tile 9, in the head's column.
    const after: BoardLayout = { ...before, y: before.y - 200 };
    stroke.press(before, 150, 50);
    stroke.relocate();
    stroke.move(after, 150, 50);
    // Tiles in line with the head would normally pull the line along. Not now.
    stroke.move(after, 150, 150);
    stroke.move(after, 150, -50);
    expect(run.line.path).toEqual([0, 1]);
    expect(heard).toEqual([]);
    // Back on the head, the stroke draws again.
    stroke.move(after, 150, -150);
    stroke.move(after, 250, -150);
    expect(run.line.path).toEqual([0, 1, 2]);
    expect(run.undos).toBe(0);
  });

  it('reads no tap from a stroke the board moved away', () => {
    const run = runOf(openLevel(), [0, 1, 2, 3]);
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, y: before.y - 200 };
    // A press on the first tile would rewind to it when lifted; a press on tile 2 would undo once.
    for (const x of [50, 250]) {
      stroke.press(before, x, 50);
      stroke.relocate();
      stroke.move(after, x, 50);
      stroke.release();
    }
    expect(run.line.path).toEqual([0, 1, 2, 3]);
    expect(run.undos).toBe(0);
    expect(heard).toEqual([]);
  });

  it('still reads a tap when the finger is on the same tile after the move', () => {
    const run = runOf(openLevel(), [0, 1, 2]);
    const { sink, heard } = recorder();
    const stroke = new StrokeController(run, sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, y: before.y - 30 };
    stroke.press(before, 150, 50);
    stroke.relocate();
    stroke.move(after, 150, 50);
    stroke.release();
    expect(run.line.path).toEqual([0, 1]);
    expect(heard).toEqual([{ kind: 'undo', removed: [2], source: 'tap' }]);
  });

  it('starts afresh at the next press', () => {
    const run = runOf(openLevel(), [0, 1]);
    const stroke = new StrokeController(run, recorder().sink, slowClock());
    const before = gridLayout(4, 4);
    const after: BoardLayout = { ...before, y: before.y - 200 };
    stroke.press(before, 150, 50);
    stroke.relocate();
    stroke.move(after, 150, 50);
    stroke.release();
    // Adrift ended with the stroke: a new press next to the head steps as always.
    stroke.press(after, 250, -150);
    expect(run.line.path).toEqual([0, 1, 2]);
  });
});
