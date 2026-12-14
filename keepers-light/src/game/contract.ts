import type { Mechanic } from '../config/game';
import type { Haptics, Sfx } from '../contracts/services';
import type { Refusal } from '../core/rules';
import type { LevelRun, UndoSource } from '../core/run';
import type { Dir, Hint } from '../core/types';

/**
 * The boundary between the app and the Phaser canvas. The app never touches Phaser objects and
 * the scenes never touch save data, analytics or DOM UI: they talk only through this interface.
 *
 * Division of labour:
 *  - The view owns pointer and arrow-key input on the board, asks the LevelRun whether each step is
 *    legal, applies it, and plays the matching animation, sound and haptic at that instant.
 *  - The app owns everything around the board: which level is loaded, the buttons, captions,
 *    sheets, progress, events. It listens to the view's events and reads the shared LevelRun.
 *  - The app also owns time: it calls run.tick(). The view never does.
 *  - Undo, restart and hint shortcuts (Z, Backspace, R, H) belong to the app, which calls undo(),
 *    restart() and showHint(). Arrow keys and WASD on the board belong to the view.
 */

export interface BoardLook {
  /** Lamp-glass colour of the line and lit lanterns, 0xRRGGBB. */
  glass: number;
  highContrast: boolean;
  reduceMotion: boolean;
  /** 'minimal' drops particles, shake, slow motion and the warm wash; steps and lanterns still respond. */
  juice: 'full' | 'minimal';
}

/** How a win is played out and when 'celebrated' comes (DESIGN 9). */
export type Celebration = 'brief' | 'watch' | 'daily';

export interface BoardOptions {
  /** Level and line. May arrive part-drawn (restored) or complete (review). The view mutates it on input. */
  run: LevelRun;
  look: BoardLook;
  /** Night Watch: this lantern carries rare glass and is drawn as a star in `color`. */
  rare: { cell: number; color: number } | null;
  /**
   * First-night boards: after `afterIdleMs` without input (0 = straight away) a ghost fingertip
   * traces a way to finish from where the player's own line is, and hides as soon as the player
   * moves. While the line can still be finished it goes on from the head (on an untouched board
   * that is the reference solution); when it cannot, it goes back along the line to the last
   * tile from which it can, which is the gesture that rescues the board. These boards may have
   * no buttons and no caption, so no line is ever left without this answer.
   */
  ghost: { afterIdleMs: number } | null;
  /** 'first': show instantly (nothing delays the first board). 'next': the previous board glides out and this one in. 'restore': appear with the saved line already drawn. */
  entrance: 'first' | 'next' | 'restore';
  /** A finished board shown for looking back: everything lit, input off, no celebration. */
  review: boolean;
  /** Mechanics the player is meeting for the first time here: their tiles pulse gently until the first move. */
  spotlight: Mechanic[];
  /**
   * A step-back mark that was still on this same run's board when it last left the screen (the
   * player went to another tab and came back): the view draws it again as the board opens, and it
   * then lives by the rule of showHint. Null or left out: no mark. Only a step-back hint is ever
   * carried; a way on (`forward`) is a glance and is not shown again.
   */
  hint?: Hint | null;
  /** 'brief': first-night boards and lessons. 'watch': Night Watch and a friend's island. 'daily': a night's puzzle. */
  celebration: Celebration;
}

export interface IslandModel {
  /** Houses lit so far in this chapter, 0..total. Houses light in a fixed order. */
  lit: number;
  total: number;
  glass: number;
  /** The house lit a moment ago: it gets a short lighting animation. Null for a plain visit. */
  justLit: number | null;
  /** True once the chapter is complete. */
  towerLit: boolean;
  /**
   * The house whose details are open in the interface (it wears the ring), or null for none.
   * When left out, the map keeps the ring on whichever house was tapped last.
   */
  selected?: number | null;
  highContrast: boolean;
  reduceMotion: boolean;
}

export interface GameViewEvents {
  /** The canvas is ready to show a board. */
  ready: void;
  /** The player's first successful step on the current board. */
  first_move: void;
  /** A step was applied to the run. */
  step: { cell: number; length: number; lanternOrdinal: number | null; rareLit: boolean };
  /** One or more tiles were taken off the line by the player (drag back, tap on the line, button, key). */
  undo: { length: number; removed: number; source: UndoSource | 'restart' };
  /** A step was refused. `must` is the direction a mirror or bridge under the head demands. */
  refused: { reason: Refusal; cell: number; must: Dir | null };
  /**
   * The head has no legal move (true), or that is no longer so (false). Fired only when that
   * changes: for a restored line read `run.stuck` after loadBoard.
   */
  stuck: { stuck: boolean };
  /** The last tile was covered. Fired once, immediately. */
  complete: void;
  /**
   * The win has played out as far as the mode needs (BoardOptions.celebration): R + 1100 ms brief,
   * R + 400 ms watch, R + 1300 ms daily; 250 ms with reduced motion. Runs on a wall clock, so it
   * arrives even if the canvas stops drawing; not emitted when the board is replaced first.
   */
  celebrated: void;
  /** A house on the island map was tapped (1-based), or the background (null). */
  house: { house: number | null };
  /** Tiles the line has cut off: emitted when the count changes (0 when none are left). Not for a restored or review board. */
  stranded: { count: number };
  /** The island scene: the window of IslandModel.justLit's house is fully lit (at once with reduced motion). */
  house_lit: { house: number };
}

export interface GameView {
  on<K extends keyof GameViewEvents>(event: K, handler: (payload: GameViewEvents[K]) => void): () => void;

  /**
   * Which scene the canvas shows. 'none' stops all rendering work and leaves the stage showing the
   * night backdrop; no board and no map stay on it.
   */
  show(scene: 'board' | 'island' | 'none'): void;

  /** Replace the board. Must be ready for input in well under 300 ms. */
  loadBoard(options: BoardOptions): void;

  /**
   * Undo one tile, as if the player had asked for it with a button or key. False if nothing to undo.
   * The view plays the undo sound and haptic itself (for restart too): the app must not.
   */
  undo(source: 'button' | 'key'): boolean;
  /** Send the line back to the keeper. False if it was already there. */
  restart(): boolean;
  /**
   * Show a hint on the board. A way on (`forward`) stays a few seconds or until the next step.
   * A step-back mark (the ring on the tile to go back to, the dimmed tail) stays as long as it is
   * needed: until the head is back on the marked tile (the line is no longer than `keepLength`),
   * or the line grows, or the board is restarted or replaced. Putting the same run back on screen
   * (a return to its tab) is not replacing it: the app passes the mark in `BoardOptions.hint` and
   * it is drawn again. The app keeps its caption by the same rule.
   */
  showHint(hint: Hint): void;

  setLook(look: BoardLook): void;
  /** Turn board input off while a sheet is open. */
  setInputEnabled(enabled: boolean): void;

  setIsland(model: IslandModel): void;

  /**
   * Centre of a tile of the current board in client (viewport) coordinates, or null when no board
   * is shown. Used by the end-to-end tests to drag like a player.
   */
  cellCenter(cell: number): { x: number; y: number } | null;
  /** Frames per second actually rendered, smoothed. For the debug panel. */
  fps(): number;

  destroy(): void;
}

export interface GameViewDeps {
  sfx: Sfx;
  haptics: Haptics;
}

/** Implemented in ./index.ts. `parent` is the #stage element; the canvas fills it and follows its size. */
export type CreateGameView = (parent: HTMLElement, deps: GameViewDeps) => GameView;
