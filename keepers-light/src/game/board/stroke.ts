import type { PopEffects, Refusal, StepEffects, Verdict } from '../../core/rules';
import type { LevelRun, UndoSource } from '../../core/run';
import type { Dir } from '../../core/types';
import type { BoardLayout } from './layout';
import { pickCell, swipeCells } from './layout';

/**
 * Turns a finger (or arrow keys) into steps and undos on a LevelRun. It knows nothing about
 * drawing: the scene feeds it pointer positions in canvas pixels and hears back through a sink
 * what actually happened. Every change to the line goes through run.step, run.undo and
 * run.rewindTo, so the rules stay in one place.
 *
 * How a stroke is read:
 *
 *  - The pointer is "on" one tile at a time, with hysteresis (see pickCell). Nothing is decided
 *    between tiles; a decision is made only at the press and each time the pointer enters a tile.
 *  - Entering a tile in the head's row or column walks the line toward it one tile at a time, as
 *    if the pointer had visited each tile on the way: the tile before the head is an undo, any
 *    other is a step, and the walk stops at the first step the rules refuse. A neighbour of the
 *    head is simply the shortest such walk. A tile that is not in line with the head does
 *    nothing: a diagonal is never guessed.
 *  - At the press only one thing happens at once: a press on a free tile next to the head steps
 *    onto it. A press further away waits until the pointer enters another tile, because lifting
 *    without moving is a tap, and a tap anywhere else must change nothing.
 *  - A press on the tile before the head also waits. Lifted there, it is a tap: one undo, counted
 *    as a tap. Moved onto the head, it was a thumb finding the line and nothing is undone (a
 *    clean line is not lost to a near miss). Moved anywhere else on land, it is the start of a
 *    drag back, and the undo is made then.
 *  - A tap on an earlier tile of the line rewinds to it.
 *  - A tap that changes nothing (on the head, a tile away from it, the sea, off the board) is
 *    still answered: the sink hears `nudged`. Never after a press that stepped or was refused (those
 *    answer for themselves), an undo or a rewind, or a drag that came back to the tile it began on.
 *
 * Refusals worth telling the player about (mirror, bridge, fog) are reported once per target tile
 * until the line next changes or the stroke ends, never on every pointer move.
 *
 * The board may move under a held finger (the stage is resized, the page shifts). That is never a
 * step or an undo: the next sample only says where the pointer now is. If that is away from the
 * head, the stroke lets go of the line until the pointer is back on the head.
 *
 * Time. Every step and every single-tile undo is handed to the run with the time it happened, read
 * from the one clock the controller is given. The run needs it to forgive a slip of the finger
 * (run.ts: SLIP_GRACE_MS). The end of a stroke is reported to the run as well (endDrag), so that
 * the next drag back is counted as a new one.
 */

export interface StrokeSink {
  /**
   * The line grew by one tile. `batch` is 0 for the first tile a pointer sample adds and counts up
   * for further tiles added by the same sample (a fast swipe), so feedback can be spread out.
   */
  stepped(effects: StepEffects, batch: number): void;
  /** The line shrank by `removed.length` tiles in one go, last tile first. */
  undone(removed: PopEffects[], source: UndoSource): void;
  /** A step onto `cell` was refused for a reason the player should hear about. */
  refused(cell: number, verdict: Verdict): void;
  /** A tap changed nothing: it was on `cell` (-1 off the board). The line is as it was. */
  nudged(cell: number): void;
}

const TOLD: ReadonlySet<Refusal> = new Set<Refusal>(['mirror', 'bridge_exit', 'bridge_side', 'fog']);

/** A pointer sample is walked in pieces no longer than this share of a tile, so no tile on the way is skipped. */
const WALK_STEP = 0.25;

export class StrokeController {
  private readonly run: LevelRun;
  private readonly sink: StrokeSink;
  /** A steady clock in milliseconds. Whoever else steps or undoes this run must read the same one. */
  private readonly now: () => number;

  private active = false;
  /** The tile the pointer counts as being on (-1 off the board). */
  private pointerCell = -1;
  private downCell = -1;
  /** The pointer has entered another tile since the press: this stroke is a drag, not a tap. */
  private left = false;
  /** The press landed on the tile before the head and has not been resolved yet. */
  private backPending = false;
  /** The press stepped, or was refused and told: it has had its answer, and its release needs none. */
  private answered = false;
  private lastX = 0;
  private lastY = 0;
  private readonly told = new Set<number>();
  /** Steps the current pointer sample or key press has added so far. */
  private batch = 0;
  /** Tiles the current sample has taken off and not reported yet: one sample, one report. */
  private removed: PopEffects[] = [];
  /** The board moved under the pointer since the last sample, so that sample's position means nothing now. */
  private moved = false;
  /** The board moved the head away from the pointer: nothing is read until the pointer is on the head again. */
  private adrift = false;

  constructor(run: LevelRun, sink: StrokeSink, now: () => number) {
    this.run = run;
    this.sink = sink;
    this.now = now;
  }

  /** True between a press and its release or cancellation. */
  get down(): boolean {
    return this.active;
  }

  press(layout: BoardLayout, x: number, y: number): void {
    const { board, line } = this.run;
    // A new stroke: whatever drag came before it is over, even if its end was never seen.
    this.run.endDrag();
    this.active = true;
    this.left = false;
    this.backPending = false;
    this.answered = false;
    this.told.clear();
    this.batch = 0;
    this.moved = false;
    this.adrift = false;
    this.lastX = x;
    this.lastY = y;
    // The head is sticky at the press: a thumb that lands on its border has found the head.
    const cell = pickCell(layout, x, y, line.head);
    this.pointerCell = cell;
    this.downCell = cell;
    if (cell < 0 || !board.land[cell] || cell === line.head) return;
    if (cell === line.previous) {
      this.backPending = true;
      return;
    }
    if (!line.visited[cell] && board.dirBetween(line.head, cell) !== -1) this.answered = this.tryStep(cell) || this.told.has(cell);
  }

  move(layout: BoardLayout, x: number, y: number): void {
    if (!this.active) return;
    if (this.moved || this.adrift) {
      this.lastX = x;
      this.lastY = y;
      if (this.moved) this.land(layout, x, y);
      else this.findHead(layout, x, y);
      return;
    }
    this.batch = 0;
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const pieces = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (layout.tile * WALK_STEP)));
    for (let i = 1; i <= pieces && this.active; i++) {
      const cell = pickCell(layout, this.lastX + (dx * i) / pieces, this.lastY + (dy * i) / pieces, this.pointerCell);
      if (cell !== this.pointerCell) this.enter(cell);
    }
    this.flushUndo('drag');
    this.lastX = x;
    this.lastY = y;
  }

  release(): void {
    if (!this.active) return;
    this.active = false;
    this.run.endDrag();
    if (this.left) return;
    const line = this.run.line;
    const index = this.downCell < 0 ? -1 : line.path.indexOf(this.downCell);
    if (index < 0 || index >= line.length - 1) {
      // Off the line or on its head: nothing to undo or rewind.
      if (!this.answered) this.sink.nudged(this.downCell);
      return;
    }
    if (index === line.length - 2) {
      const popped = this.run.undo('tap', this.now());
      if (popped) this.removed.push(popped);
    } else {
      // A tap further back is a decision, never a slip: it carries no time.
      this.removed = this.run.rewindTo(index + 1);
    }
    this.flushUndo('tap');
  }

  /**
   * The board has moved or changed size under the pointer. The next sample is read where it lands,
   * not as the end of a path from the last one: that path would cross tiles the finger never touched.
   */
  relocate(): void {
    this.moved = true;
  }

  /** Ends the stroke with nothing more happening: no tap is read from it. */
  cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.run.endDrag();
  }

  /** An arrow key or WASD. `repeat` is true for the auto-repeat of a held key, which never bumps. */
  key(dir: Dir, repeat: boolean): void {
    const { board, line } = this.run;
    const to = board.neighbour(line.head, dir);
    if (to < 0) return;
    if (to === line.previous) {
      const popped = this.run.undo('key', this.now());
      if (popped) this.removed.push(popped);
      this.flushUndo('key');
      return;
    }
    const outcome = this.run.step(to, this.now());
    if (outcome.ok) {
      this.told.clear();
      this.sink.stepped(outcome.effects, 0);
    } else if (!repeat && outcome.verdict.reason && TOLD.has(outcome.verdict.reason)) {
      this.sink.refused(to, outcome.verdict);
    }
  }

  /**
   * The first sample after the board moved. On the tile it was on, the stroke carries on. On another
   * tile, the pointer is simply there now (this stroke is no tap any more, and a press that was
   * waiting on the tile before the head is forgotten); away from the head and its neighbours, the
   * stroke is adrift.
   */
  private land(layout: BoardLayout, x: number, y: number): void {
    this.moved = false;
    const cell = pickCell(layout, x, y, this.pointerCell);
    if (cell === this.pointerCell) return;
    const { board, line } = this.run;
    this.pointerCell = cell;
    this.left = true;
    this.backPending = false;
    this.adrift = cell !== line.head && (cell < 0 || board.dirBetween(line.head, cell) === -1);
  }

  /** Adrift: the stroke picks the line up again when the pointer reaches the head. */
  private findHead(layout: BoardLayout, x: number, y: number): void {
    const head = this.run.line.head;
    if (pickCell(layout, x, y, head) !== head) return;
    this.adrift = false;
    this.pointerCell = head;
  }

  private enter(cell: number): void {
    this.pointerCell = cell;
    if (!this.left) {
      this.left = true;
      if (this.backPending) {
        this.backPending = false;
        const { board, line } = this.run;
        const draggedBack = cell >= 0 && board.land[cell] === 1 && cell !== line.head && line.previous === this.downCell;
        if (draggedBack) {
          const popped = this.run.undo('drag', this.now());
          if (popped) this.removed.push(popped);
        }
      }
    }
    this.follow(cell);
  }

  /** Walks the line toward `cell` when it is in line with the head. */
  private follow(cell: number): void {
    const { board, line } = this.run;
    if (cell < 0 || !board.land[cell] || cell === line.head) return;
    for (const next of swipeCells(board.w, line.head, cell)) {
      if (next === line.previous) {
        const popped = this.run.undo('drag', this.now());
        if (!popped) return;
        this.removed.push(popped);
        continue;
      }
      // The sink cancels the stroke when the board is complete.
      if (!this.tryStep(next) || !this.active) return;
    }
  }

  private tryStep(cell: number): boolean {
    // Report what came off before anything goes on, so each report describes the line as it then is.
    this.flushUndo('drag');
    const outcome = this.run.step(cell, this.now());
    if (outcome.ok) {
      this.told.clear();
      this.sink.stepped(outcome.effects, this.batch++);
      return true;
    }
    const reason = outcome.verdict.reason;
    if (reason && TOLD.has(reason) && !this.told.has(cell)) {
      this.told.add(cell);
      this.sink.refused(cell, outcome.verdict);
    }
    return false;
  }

  /** Reports the tiles taken off since the last report, if any. */
  private flushUndo(source: UndoSource): void {
    if (this.removed.length === 0) return;
    const removed = this.removed;
    this.removed = [];
    this.told.clear();
    this.sink.undone(removed, source);
  }
}
