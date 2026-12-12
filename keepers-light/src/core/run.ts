import type { RunSnapshot, Stars } from '../contracts/save';
import { Board, Line, type PopEffects, type StepEffects, type Verdict } from './rules';
import type { Level } from './types';

/**
 * One play-through of one level: the line plus everything that is counted about how it was drawn.
 * Pure logic with no rendering, so the same object is used by the board scene, the app and the tests.
 *
 * How things are counted:
 *  - moves:    every tile the line has grown by, including tiles later undone.
 *  - undos:    every deliberate step back. One press of Undo, one tap on an earlier tile, one
 *              restart, or one continuous backward drag each count once, however many tiles they remove.
 *              A backward drag ends when the line next grows or the finger lifts (endDrag).
 *              A slip of the finger is forgiven: taking back the tile just drawn within
 *              SLIP_GRACE_MS is not an undo (callers pass the time of each step and undo for this).
 *              A board forgives FORGIVEN_SLIPS of them; after that a quick step back counts like any other.
 *  - attempts: 1, plus one each time the line is sent all the way back to the keeper.
 *  - stars:    3 for a clean line (no undo, no hint), 2 for at most three undos and no hint, else 1.
 */

export type UndoSource = 'button' | 'key' | 'drag' | 'tap';

export type StepOutcome =
  | { ok: true; effects: StepEffects }
  | { ok: false; cell: number; verdict: Verdict };

export const CLEAN_LINE_MAX_UNDOS_FOR_TWO_STARS = 3;

/** A tile taken back this soon after it was drawn is a slip of the finger, not a decision. */
export const SLIP_GRACE_MS = 800;

/**
 * How many slips one board forgives. Without a limit, drawing a tile and taking it straight back
 * would be a free look ahead, as often as the player liked, on the way to three stars.
 */
export const FORGIVEN_SLIPS = 3;

export class LevelRun {
  readonly level: Level;
  readonly board: Board;
  readonly line: Line;

  moves = 0;
  undos = 0;
  hints = 0;
  attempts = 1;
  /** Milliseconds of play between the first move and completion, while the game was visible. */
  activeMs = 0;
  /** Slips of the finger forgiven so far on this board. */
  slips = 0;

  /** True while a backward drag that has already been counted is still going on. */
  private dragBackOpen = false;
  /** When the newest tile was drawn (caller's clock, ms), or null when that is unknown or already used. */
  private lastStepAt: number | null = null;

  constructor(level: Level, snapshot?: RunSnapshot | null) {
    this.level = level;
    this.board = new Board(level);
    this.line = new Line(this.board);
    if (snapshot && snapshot.levelId === level.id) {
      this.line.replay(snapshot.path);
      this.moves = snapshot.moves;
      this.undos = snapshot.undos;
      this.hints = snapshot.hints;
      this.attempts = Math.max(1, snapshot.attempts);
      this.activeMs = snapshot.activeMs;
      const slips = snapshot.slips;
      this.slips = typeof slips === 'number' && slips > 0 ? Math.floor(slips) : 0;
    }
  }

  /** A run showing a finished line, for looking back at a puzzle that is already lit. */
  static finished(level: Level, path?: readonly number[] | null): LevelRun {
    const run = new LevelRun(level);
    const applied = path && path.length === run.board.landCount ? run.line.replay(path) : 0;
    if (applied !== run.board.landCount) {
      while (run.line.pop()) {
        /* clear a partial replay */
      }
      run.line.replay(level.solution);
    }
    return run;
  }

  get started(): boolean {
    return this.moves > 0;
  }

  get complete(): boolean {
    return this.line.isComplete();
  }

  get stuck(): boolean {
    return this.line.isStuck();
  }

  /** 0 at the keeper, 1 when every tile is covered. */
  get progress(): number {
    const total = this.board.landCount - 1;
    return total <= 0 ? 1 : (this.line.length - 1) / total;
  }

  get lanterns(): number {
    return this.level.lanterns.length;
  }

  get lit(): number {
    return this.line.lit;
  }

  /**
   * Try to extend the line onto `to`. Nothing changes when the move is refused.
   * `atMs` is the caller's clock (any steady millisecond clock); pass it so that a slip can be forgiven.
   */
  step(to: number, atMs?: number): StepOutcome {
    if (this.complete) return { ok: false, cell: to, verdict: { ok: false, reason: 'visited', must: null } };
    const verdict = this.line.check(to);
    if (!verdict.ok) return { ok: false, cell: to, verdict };
    const effects = this.line.push(to);
    this.moves++;
    this.dragBackOpen = false;
    this.lastStepAt = atMs ?? null;
    return { ok: true, effects };
  }

  /**
   * Step back one tile. Returns null when there is nothing to undo or the level is complete.
   * With `atMs`, taking back the tile just drawn within SLIP_GRACE_MS is a slip: it is not
   * counted as an undo and does not start a new attempt. Only that one tile is forgiven, and only
   * FORGIVEN_SLIPS times on one board.
   */
  undo(source: UndoSource, atMs?: number): PopEffects | null {
    if (this.complete) return null;
    const drawnAt = this.lastStepAt;
    this.lastStepAt = null;
    const popped = this.line.pop();
    if (!popped) return null;
    const quick = atMs !== undefined && drawnAt !== null && atMs >= drawnAt && atMs - drawnAt <= SLIP_GRACE_MS;
    if (quick && this.slips < FORGIVEN_SLIPS) {
      this.slips++;
      this.dragBackOpen = false;
      return popped;
    }
    if (source === 'drag') {
      if (!this.dragBackOpen) this.undos++;
      this.dragBackOpen = true;
    } else {
      this.undos++;
      this.dragBackOpen = false;
    }
    this.noteIfBackAtKeeper();
    return popped;
  }

  /** Step back until `length` tiles remain. Counts as one undo. Returns the tiles removed, last first. */
  rewindTo(length: number): PopEffects[] {
    const removed: PopEffects[] = [];
    if (this.complete) return removed;
    const keep = Math.max(1, length);
    while (this.line.length > keep) {
      const popped = this.line.pop();
      if (!popped) break;
      removed.push(popped);
    }
    if (removed.length) {
      this.undos++;
      this.dragBackOpen = false;
      this.lastStepAt = null;
      this.noteIfBackAtKeeper();
    }
    return removed;
  }

  /**
   * The finger was lifted (or the stroke was cancelled): a backward drag that follows is a new
   * one and counts again. Without this, two separate drags back with no step between them would
   * be counted as one.
   */
  endDrag(): void {
    this.dragBackOpen = false;
  }

  /** Send the line back to the keeper. Counts as one undo if the line had left the keeper. */
  restart(): PopEffects[] {
    return this.rewindTo(1);
  }

  /** Call when a hint is shown. */
  noteHint(): void {
    if (!this.complete) this.hints++;
  }

  /** Add play time. Only counts once the first move has been made and until the level is complete. */
  tick(ms: number): void {
    if (this.started && !this.complete && ms > 0) this.activeMs += ms;
  }

  stars(): Stars {
    if (this.hints > 0) return 1;
    if (this.undos === 0) return 3;
    return this.undos <= CLEAN_LINE_MAX_UNDOS_FOR_TWO_STARS ? 2 : 1;
  }

  snapshot(): RunSnapshot {
    return {
      levelId: this.level.id,
      path: this.line.path.slice(),
      undos: this.undos,
      hints: this.hints,
      attempts: this.attempts,
      moves: this.moves,
      activeMs: Math.round(this.activeMs),
      ...(this.slips > 0 ? { slips: this.slips } : {}),
    };
  }

  private noteIfBackAtKeeper(): void {
    if (this.line.length === 1) this.attempts++;
  }
}
