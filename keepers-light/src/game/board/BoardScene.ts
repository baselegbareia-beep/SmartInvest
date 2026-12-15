import Phaser from 'phaser';
import type { PopEffects, StepEffects, Verdict } from '../../core/rules';
import type { UndoSource } from '../../core/run';
import type { Dir, Hint } from '../../core/types';
import type { BoardLook, BoardOptions, GameViewDeps, GameViewEvents } from '../contract';
import { PALETTE } from '../palette';
import type { Emitter } from '../shared/emitter';
import { guard } from '../shared/guard';
import { AtlasCache } from './atlas';
import { BoardLayer } from './BoardLayer';
import { ghostRoute } from './ghost';
import { carriedHint, hintLifetime, hintStays } from './hintLife';
import { cueTime } from './juice';
import type { BoardLayout } from './layout';
import { cellCentreX, cellCentreY, computeLayout, sameScale } from './layout';
import { Lighthouse } from './lighthouse';
import { diffStranded } from './stranded';
import { StrokeController } from './stroke';

/**
 * The board scene: one island, the line on it, and everything the player feels while drawing.
 *
 * The scene owns no rules. Pointer positions and keys go to a StrokeController, which asks the
 * LevelRun; what the run answers comes back here (stepped / undone / refused) and is turned into
 * pictures (BoardLayer), sound, haptics and the view's events, in that order, at that instant.
 *
 * Every step and undo is given to the run with the time it happened, from ONE clock (`now`): the
 * stroke controller's steps and the Undo button's undos must be measured alike, or the run could
 * not tell a slip of the finger (forgiven, see run.ts) from a decision.
 *
 * After every change to the line the scene asks the run which tiles are now cut off
 * (Line.stranded) and shows the difference: feedback after a move, never advice before one.
 *
 * Per-frame work: update() advances the line's tip while it is moving and the ghost while it is
 * out, and otherwise does nothing. All drawing is sprites from textures painted when a board is
 * loaded; see BoardLayer.
 *
 * Behind the board the night shows through the transparent canvas (backdrop.ts, a DOM canvas the
 * game view paints). In the scene, in stage coordinates under the board: the far lighthouse's
 * light, which answers the lanterns, and the twinkles and glints of the night (lighthouse.ts).
 */

/** The canvas, in device pixels, and how many of them make a CSS pixel. */
export interface StageSize {
  width: number;
  height: number;
  dpr: number;
}

/** After the player has touched the board the ghost stays away at least this long. */
const GHOST_RETURN_MS = 1400;

const SLOW_MS = 200;
const SLOW_PACE = 0.15;
const SHAKE_MS = 120;
/** Camera shake, as a share of the stage size: about three CSS pixels on a phone. */
const SHAKE_AMOUNT = 0.004;
/** From `complete` to `celebrated`: the whole win beat. */
const CELEBRATE_MS = 1000;
/** The same, when there is no beat to wait for (minimal juice, reduced motion). */
const CELEBRATE_QUIET_MS = 250;

const GLIDE_OUT_MS = 260;
const GLIDE_IN_MS = 340;
/** How far a board travels as it glides, as a share of the stage width. */
const GLIDE_REACH = 0.42;
const FADE_MS = 200;

/** Back to front: the night's twinkles and glints, the lighthouse's light, a board gliding out, the board. */
const DEPTH = { sky: 0, light: 1, leaving: 2, board: 3 } as const;

type Mechanic = BoardOptions['spotlight'][number];

function sameLook(a: BoardLook, b: BoardLook): boolean {
  return a.glass === b.glass && a.highContrast === b.highContrast && a.reduceMotion === b.reduceMotion && a.juice === b.juice;
}

export class BoardScene extends Phaser.Scene {
  static readonly KEY = 'board';

  private readonly deps: GameViewDeps;
  private readonly emitter: Emitter<GameViewEvents>;

  private atlases: AtlasCache | null = null;
  private stage: StageSize | null = null;
  /** The board on show, as it was given to loadBoard. Null until the first one. */
  private options: BoardOptions | null = null;
  private look: BoardLook = { glass: PALETTE.amber, highContrast: false, reduceMotion: false, juice: 'full' };
  /** The layout the layer was last built or moved for. */
  private layout: BoardLayout | null = null;
  /** True while that layout fits the stage as it is now (false while the stage has no size). */
  private placed = false;
  private layer: BoardLayer | null = null;
  /** The previous board, on its way out. */
  private leaving: BoardLayer | null = null;
  private glides: Phaser.Tweens.Tween[] = [];
  private stroke: StrokeController | null = null;
  /** The one clock every step and undo on the board is timed with, in milliseconds. */
  private readonly now = (): number => performance.now();

  private shown = true;
  private inputEnabled = true;
  /** The board on show can be played: not a review, not complete. */
  private playable = false;
  /** Goes up with every loadBoard, so that work left over from the previous board can tell. */
  private generation = 0;
  private firstMove = false;
  private wasStuck = false;
  /** The tiles the line has cut off, as the layer shows them. Always empty on a finished or review board. */
  private stranded: number[] = [];

  private hint: Hint | null = null;
  private hintTimer: Phaser.Time.TimerEvent | null = null;
  private spotlight: number[] = [];
  /** Milliseconds without input, and how many of them the ghost waits for. */
  private ghostIdle = 0;
  private ghostWait = 0;

  /** Sounds waiting for their moment, in order. `clock` is this scene's time for them, in milliseconds. */
  private cues: { at: number; play: () => void }[] = [];
  private clock = 0;

  private pace = 1;
  private beat: Phaser.Time.TimerEvent | null = null;
  private celebration: number | null = null;

  private lighthouse: Lighthouse | null = null;
  /** The night behind the canvas has been painted (kept here as well: the scene may be created after it). */
  private nightShown = false;

  constructor(deps: GameViewDeps, emitter: Emitter<GameViewEvents>) {
    super(BoardScene.KEY);
    this.deps = deps;
    this.emitter = emitter;
  }

  create(): void {
    this.atlases = new AtlasCache(this.textures);
    this.lighthouse = new Lighthouse(this, DEPTH);
    this.lighthouse.setNightShown(this.nightShown);
    this.dress();
    this.lighthouse.setStage(this.stage);
    if (this.options) this.open(this.options.entrance);
  }

  override update(_time: number, delta: number): void {
    if (this.cues.length) this.playCues(delta);
    this.layer?.update(delta);
    if (this.options?.ghost && this.layer && !this.layer.ghostShowing && this.accepting) this.waitForGhost(delta);
  }

  // --- What the game view asks for -----------------------------------------------------------------

  /** The canvas has this size now. Null: it has none (a hidden tab), and nothing can be laid out. */
  setStage(stage: StageSize | null): void {
    this.stage = stage;
    if (!this.atlases) return;
    this.lighthouse?.setStage(stage);
    this.relayout();
  }

  /** The night behind the canvas has been painted: the twinkles may show over its stars. */
  setNightShown(shown: boolean): void {
    this.nightShown = shown;
    this.lighthouse?.setNightShown(shown);
  }

  /** True while a board is on the stage, laid out and shown: it can take input. */
  get boardOnStage(): boolean {
    return this.layer !== null && this.placed && this.shown;
  }

  /** The scene is the one on show (true) or asleep (false). */
  setShown(shown: boolean): void {
    this.shown = shown;
    if (!shown) this.letGo();
  }

  loadBoard(options: BoardOptions): void {
    const entrance = options.entrance;
    this.options = { ...options, look: { ...options.look }, spotlight: options.spotlight.slice() };
    const lookChanged = !sameLook(this.look, this.options.look);
    this.look = this.options.look;
    if (!this.atlases) return;
    if (lookChanged) this.dress();
    this.open(entrance);
  }

  undo(source: 'button' | 'key'): boolean {
    const run = this.options?.run;
    if (!run || !this.playable) return false;
    const popped = run.undo(source, this.now());
    if (!popped) return false;
    this.undone([popped], source);
    return true;
  }

  restart(): boolean {
    const run = this.options?.run;
    if (!run || !this.playable) return false;
    const removed = run.restart();
    if (removed.length === 0) return false;
    this.undone(removed, 'restart');
    return true;
  }

  showHint(hint: Hint): void {
    if (!this.playable || !this.options) return;
    this.clearHint();
    this.hint = hint.kind === 'forward' ? { kind: 'forward', cells: hint.cells.slice() } : { kind: 'step_back', keepLength: hint.keepLength, cells: hint.cells.slice() };
    this.restGhost();
    this.layer?.showHint(this.hint);
    const lifetime = hintLifetime(this.hint);
    if (lifetime === null) return;
    this.hintTimer = this.time.delayedCall(lifetime, () => {
      this.hintTimer = null;
      this.clearHint();
    });
  }

  setLook(look: BoardLook): void {
    if (sameLook(this.look, look)) return;
    this.look = { ...look };
    if (this.options) this.options = { ...this.options, look: this.look };
    if (!this.atlases) return;
    this.dress();
    if (this.layer) {
      this.endGlide();
      this.rebuild();
    }
  }

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) this.letGo();
  }

  /** Centre of a tile in canvas pixels, or null when there is no board on the stage. */
  cellCentre(cell: number): { x: number; y: number } | null {
    const layout = this.layout;
    if (!this.layer || !layout || !this.placed || !this.shown) return null;
    if (!Number.isInteger(cell) || cell < 0 || cell >= layout.w * layout.h) return null;
    return { x: cellCentreX(layout, cell), y: cellCentreY(layout, cell) };
  }

  // --- Input, in canvas pixels ----------------------------------------------------------------------

  pointerDown(x: number, y: number): void {
    if (!this.accepting || !this.stroke || !this.layout) return;
    this.restGhost();
    this.stroke.press(this.layout, x, y);
  }

  pointerMove(x: number, y: number): void {
    if (!this.stroke?.down || !this.layout) return;
    this.stroke.move(this.layout, x, y);
  }

  pointerUp(): void {
    this.stroke?.release();
  }

  pointerCancel(): void {
    this.stroke?.cancel();
  }

  /** The canvas is somewhere else on the page: the finger's last position says nothing about its next. */
  canvasMoved(): void {
    this.stroke?.relocate();
  }

  /** An arrow key or WASD. False when the board is not taking input, so the key is left to the page. */
  key(dir: Dir, repeat: boolean): boolean {
    if (!this.accepting || !this.stroke) return false;
    this.restGhost();
    this.stroke.key(dir, repeat);
    return true;
  }

  private get accepting(): boolean {
    return this.shown && this.inputEnabled && this.playable && this.placed && this.layer !== null;
  }

  // --- Loading and laying out -----------------------------------------------------------------------

  private open(entrance: BoardOptions['entrance']): void {
    const options = this.options;
    if (!options) return;
    this.generation++;
    this.stroke?.cancel();
    this.cues.length = 0;
    this.endBeat();
    this.endGlide();
    this.clearHint();

    const run = options.run;
    this.playable = !options.review && !run.complete;
    // The same run back on screen keeps the step-back mark it left with; the layer built below draws
    // it from the line as it is now, and from here it lives by hintStays like any other.
    this.hint = carriedHint(options.hint, this.playable, run.line.length);
    this.firstMove = false;
    this.wasStuck = run.stuck;
    // A line that comes back already doomed shows it at once, and quietly: the cue belongs to the move, not to the reload.
    this.stranded = this.playable ? run.line.stranded() : [];
    this.spotlight = this.playable ? spotlightCells(options.spotlight, run.level) : [];
    this.ghostIdle = 0;
    this.ghostWait = options.ghost ? Math.max(0, options.ghost.afterIdleMs) : 0;
    this.stroke = new StrokeController(
      run,
      {
        stepped: (effects, batch) => this.stepped(effects, batch),
        undone: (removed, source) => this.undone(removed, source),
        refused: (cell, verdict) => this.refused(cell, verdict),
      },
      this.now,
    );

    // The lamp follows the board even with no stage to lay it out on yet: it shows when the stage comes.
    this.lightFor(options, entrance);
    const previous = this.layer;
    this.layer = null;
    this.layout = this.measure();
    this.placed = this.layout !== null;
    if (!this.layout) {
      previous?.destroy();
      return;
    }
    // The new board is built before the old one goes, so that two boards of one size share an atlas.
    this.layer = this.build();
    if (entrance === 'next' && previous && this.shown) this.glide(previous, this.layer);
    else previous?.destroy();
    if (options.ghost && this.ghostWait === 0 && this.accepting) this.showGhost();
  }

  /**
   * The lighthouse for a board that opens: a board looked back on burns at once; a board that comes
   * after another dims the lamp to its own lanterns once the last win's beam is over; any other
   * (the first board, a restored one) shows its lanterns at once.
   */
  private lightFor(options: BoardOptions, entrance: BoardOptions['entrance']): void {
    const lighthouse = this.lighthouse;
    if (!lighthouse) return;
    const run = options.run;
    if (options.review && run.complete) lighthouse.burn();
    else if (entrance === 'next') lighthouse.newBoard(run.lit, run.lanterns);
    else lighthouse.jumpTo(run.lit, run.lanterns);
  }

  private measure(): BoardLayout | null {
    const { stage, options } = this;
    return stage && options ? computeLayout(stage.width, stage.height, stage.dpr, options.run.board) : null;
  }

  /** A layer for the current board, layout and look, showing the run as it is now. */
  private build(): BoardLayer {
    const { options, atlases, layout, stage } = this;
    if (!options || !atlases || !layout || !stage) throw new Error('A board layer needs a board, a stage and a created scene');
    const layer = new BoardLayer(this, atlases, { run: options.run, look: this.look, rare: options.rare, layout, stage, interactive: this.playable });
    layer.setDepth(DEPTH.board);
    layer.setPace(this.pace);
    if (options.run.complete) layer.setAllLit(false);
    if (this.stranded.length) layer.setStranded(this.stranded, false);
    if (this.spotlight.length) layer.setSpotlight(this.spotlight);
    if (this.hint) layer.showHint(this.hint);
    return layer;
  }

  /** Replaces the layer with a fresh one: after the tile size or the look has changed. No sound, no events. */
  private rebuild(): void {
    const previous = this.layer;
    const ghost = previous?.ghostShowing ?? false;
    this.layer = this.build();
    previous?.destroy();
    if (ghost) this.showGhost();
  }

  private relayout(): void {
    const layout = this.measure();
    const stage = this.stage;
    if (!layout || !stage) {
      this.placed = false;
      this.stroke?.cancel();
      return;
    }
    this.endGlide();
    this.placed = true;
    this.stroke?.relocate();
    if (this.layer && this.layout && sameScale(this.layout, layout)) {
      // Same tiles, another place: move the board and keep every animation going.
      this.layout = layout;
      this.layer.shift(layout, stage);
      return;
    }
    this.layout = layout;
    this.rebuild();
  }

  /** The previous board glides out to the left as the new one glides in from the right. */
  private glide(out: BoardLayer, incoming: BoardLayer): void {
    this.leaving = out;
    out.setDepth(DEPTH.leaving);
    out.setGhost(null);
    const still = this.look.reduceMotion;
    const reach = still || !this.stage ? 0 : this.stage.width * GLIDE_REACH;
    incoming.setGlide(reach, 0);
    this.glides = [
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: still ? FADE_MS : GLIDE_OUT_MS,
        ease: 'Cubic.easeIn',
        onUpdate: (tween) => out.setGlide(-reach * (tween.getValue() ?? 1), 1 - (tween.getValue() ?? 1)),
        onComplete: () => this.dropLeaving(),
      }),
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: still ? FADE_MS : GLIDE_IN_MS,
        ease: 'Cubic.easeOut',
        onUpdate: (tween) => incoming.setGlide(reach * (1 - (tween.getValue() ?? 1)), tween.getValue() ?? 1),
        onComplete: () => incoming.setGlide(0, 1),
      }),
    ];
  }

  private dropLeaving(): void {
    this.leaving?.destroy();
    this.leaving = null;
  }

  /** Ends a board change at once: the new board is in place, the old one is gone. */
  private endGlide(): void {
    for (const tween of this.glides) tween.stop();
    this.glides = [];
    this.layer?.setGlide(0, 1);
    this.dropLeaving();
  }

  // --- What the stroke reports -------------------------------------------------------------------------

  private stepped(effects: StepEffects, batch: number): void {
    const options = this.options;
    if (!options) return;
    const run = options.run;
    const generation = this.generation;
    const rareLit = effects.lanternOrdinal !== null && options.rare !== null && options.rare.cell === effects.cell;
    const progress = run.progress;

    this.layer?.follow();
    const cutOff = this.noteStranded();
    if (this.hint && !hintStays(this.hint, true, run.line.length)) this.clearHint();
    this.restGhost();
    if (this.spotlight.length) {
      this.spotlight = [];
      this.layer?.setSpotlight([]);
    }
    const lanterns = run.lanterns;
    const lit = run.lit;
    this.cue(batch, () => this.playStep(effects, progress, lit, lanterns, rareLit, cutOff));

    if (!this.firstMove) {
      this.firstMove = true;
      this.emitter.emit('first_move', undefined);
      if (generation !== this.generation) return;
    }
    this.emitter.emit('step', { cell: effects.cell, length: run.line.length, lanternOrdinal: effects.lanternOrdinal, rareLit });
    if (generation !== this.generation) return;
    this.noteStuck();
    if (generation !== this.generation) return;
    if (effects.complete) this.finish();
  }

  private undone(removed: PopEffects[], source: UndoSource | 'restart'): void {
    const run = this.options?.run;
    if (!run) return;
    const generation = this.generation;
    this.layer?.follow();
    // Taking tiles off can only give cut-off tiles back: the tile uncovered is next to the new head.
    this.noteStranded();
    // A step-back mark stays until the head is back on the marked tile; the layer shortens its dimmed tail with the line.
    if (this.hint && !hintStays(this.hint, false, run.line.length)) this.clearHint();
    this.restGhost();
    // Sounds still waiting belong to tiles that may just have been taken off again.
    this.cues.length = 0;
    this.lighthouse?.setLevel(run.lit, run.lanterns, true);
    // The island covered before the undo: the run's progress counts the line as it is now.
    const spaces = run.board.landCount - 1;
    const before = spaces <= 0 ? 1 : (run.line.length + removed.length - 1) / spaces;
    guard(() => this.deps.sfx.undo(before));
    if (removed.some((pop) => pop.fogReturned.length > 0)) guard(() => this.deps.sfx.fogReturn());
    guard(() => this.deps.haptics.step());

    this.emitter.emit('undo', { length: run.line.length, removed: removed.length, source });
    if (generation !== this.generation) return;
    this.noteStuck();
  }

  private refused(cell: number, verdict: Verdict): void {
    const reason = verdict.reason;
    if (!reason) return;
    this.layer?.bump(cell, reason === 'mirror' || reason === 'bridge_exit');
    guard(() => this.deps.sfx.bump());
    guard(() => this.deps.haptics.bump());
    this.emitter.emit('refused', { reason, cell, must: verdict.must });
  }

  private noteStuck(): void {
    const stuck = this.options?.run.stuck ?? false;
    if (stuck === this.wasStuck) return;
    this.wasStuck = stuck;
    this.emitter.emit('stuck', { stuck });
  }

  /**
   * Brings the cut-off tiles on show in line with the run, after any change to the line. Returns
   * true when the change cut off tiles that could still be reached before it: the moment to be felt.
   */
  private noteStranded(): boolean {
    const run = this.options?.run;
    const stranded = run && this.playable ? run.line.stranded() : [];
    const change = diffStranded(this.stranded, stranded);
    if (change.started.length === 0 && change.stopped.length === 0) return false;
    this.stranded = stranded;
    this.layer?.setStranded(stranded, true);
    return change.started.length > 0;
  }

  // --- Sound and haptics -----------------------------------------------------------------------------------

  /**
   * The sound and haptic of one step, and the far lighthouse's answer. `lit`: lanterns lit after
   * it; `lanterns`: the board's lantern count, for the lantern's place in the scale and the lamp.
   * The lamp follows the board from its first step on (a new board's dimming that has not finished
   * is dropped), and a lantern fills it with its bell: in the order the steps are heard.
   * `cutOff`: the step cut tiles off, which is told once, here,
   * and not again while they stay cut off. Its double tap takes the place of the step's own tick:
   * a device plays one vibration at a time, and a second request would only cut the first short.
   */
  private playStep(effects: StepEffects, progress: number, lit: number, lanterns: number, rareLit: boolean, cutOff: boolean): void {
    const { sfx, haptics } = this.deps;
    this.lighthouse?.setLevel(lit, lanterns, true);
    if (effects.lanternOrdinal !== null) {
      const ordinal = effects.lanternOrdinal;
      guard(() => (rareLit ? sfx.rareLantern() : sfx.lantern(ordinal, lanterns)));
      if (!cutOff) guard(() => haptics.lantern());
    } else {
      guard(() => {
        if (effects.feature === 'mirror') sfx.mirror();
        else if (effects.feature === 'bridge') sfx.bridge();
        else sfx.step(progress);
      });
      if (!cutOff) guard(() => haptics.step());
    }
    if (effects.fogLifted.length > 0) guard(() => sfx.fogLift());
    if (cutOff) {
      guard(() => sfx.stranded());
      guard(() => haptics.stranded());
    }
  }

  /** Plays the feedback of a step: at once, or a moment later for the later tiles of a fast swipe (see cueTime). */
  private cue(batch: number, play: () => void): void {
    const last = this.cues[this.cues.length - 1];
    const at = cueTime(this.clock, batch, last ? last.at : null);
    if (at <= this.clock) play();
    else this.cues.push({ at, play });
  }

  private playCues(delta: number): void {
    this.clock += delta;
    while (this.cues.length > 0 && this.cues[0].at <= this.clock) this.cues.shift()?.play();
  }

  // --- The end of a board -------------------------------------------------------------------------------------

  private finish(): void {
    const options = this.options;
    if (!options) return;
    const generation = this.generation;
    this.playable = false;
    this.stroke?.cancel();
    this.layer?.setInteractive(false);
    // Whatever a fast last swipe still had to say is said now, so that the win has the last word.
    for (const cue of this.cues.splice(0)) cue.play();
    guard(() => this.deps.sfx.win(options.run.stars()));
    guard(() => this.deps.haptics.win(options.run.stars()));

    const quiet = this.look.juice === 'minimal' || this.look.reduceMotion;
    if (quiet) {
      this.layer?.setAllLit(true);
    } else {
      // The beat: a breath of slow motion with sparks flying, then a small jolt and the warm wash.
      this.setPace(SLOW_PACE);
      this.layer?.burstAll();
      this.beat = this.time.delayedCall(SLOW_MS, () => {
        this.beat = null;
        this.setPace(1);
        this.cameras.main.shake(SHAKE_MS, SHAKE_AMOUNT);
        this.layer?.wash();
      });
    }
    // On the wall clock, not the scene's: the app is told even if the canvas has stopped drawing meanwhile.
    this.celebration = window.setTimeout(
      () => {
        this.celebration = null;
        if (generation === this.generation) this.emitter.emit('celebrated', undefined);
      },
      quiet ? CELEBRATE_QUIET_MS : CELEBRATE_MS,
    );

    this.emitter.emit('complete', undefined);
  }

  private setPace(pace: number): void {
    this.pace = pace;
    this.tweens.timeScale = pace;
    this.layer?.setPace(pace);
  }

  /** Stops a win beat that is still playing and the `celebrated` that would follow it. */
  private endBeat(): void {
    if (this.celebration !== null) {
      window.clearTimeout(this.celebration);
      this.celebration = null;
    }
    this.beat?.remove();
    this.beat = null;
    if (this.pace !== 1) this.setPace(1);
    this.cameras.main.resetFX();
  }

  // --- Hints, the ghost, letting go ------------------------------------------------------------------------------

  private clearHint(): void {
    if (!this.hint) return;
    this.hint = null;
    this.hintTimer?.remove();
    this.hintTimer = null;
    this.layer?.clearHint();
  }

  private waitForGhost(delta: number): void {
    if (this.stroke?.down) return;
    this.ghostIdle += delta;
    if (this.ghostIdle >= this.ghostWait) this.showGhost();
  }

  /**
   * Sends the ghost along a way to finish from where the player's line is: on from the head, or,
   * from a line that cannot be finished, back to the last tile from which there is one (ghost.ts).
   */
  private showGhost(): void {
    const run = this.options?.run;
    if (!run || !this.layer) return;
    const route = ghostRoute(run);
    if (route) {
      this.layer.setGhost(route);
    } else {
      // Nothing to trace: look again later, not on every frame (finding a route is a search).
      this.ghostIdle = 0;
      this.ghostWait = Math.max(this.ghostWait, GHOST_RETURN_MS);
    }
  }

  /** The player did something: the ghost goes and stays away for a while. */
  private restGhost(): void {
    const ghost = this.options?.ghost;
    if (!ghost) return;
    this.ghostIdle = 0;
    this.ghostWait = Math.max(ghost.afterIdleMs, GHOST_RETURN_MS);
    this.layer?.setGhost(null);
  }

  /** Input stops here (hidden, or switched off): a stroke in progress ends and the ghost goes. */
  private letGo(): void {
    this.stroke?.cancel();
    this.layer?.setGhost(null);
    this.ghostIdle = 0;
  }

  // --- The look of the scene ------------------------------------------------------------------------------------------

  /**
   * Brings the scene in line with the look. The scene paints no background of its own: the canvas
   * is transparent over the night (backdrop.ts). The night moves (twinkles, glints, the breath of
   * a burning lamp) only with motion on and where the engine draws with WebGL: its 2D canvas
   * renderer shows one still picture, the same as WebGL's at rest.
   */
  private dress(): void {
    this.lighthouse?.setLook({
      highContrast: this.look.highContrast,
      reduceMotion: this.look.reduceMotion,
      motion: !this.look.reduceMotion && this.renderer.type !== Phaser.CANVAS,
    });
  }

  // --- The end of the scene -----------------------------------------------------------------------------------------------

  /** Frees everything the scene made. The game view calls this before it destroys the game. */
  dispose(): void {
    this.generation++;
    this.playable = false;
    this.lighthouse?.destroy();
    this.lighthouse = null;
    if (this.celebration !== null) window.clearTimeout(this.celebration);
    this.celebration = null;
    this.beat?.remove();
    this.beat = null;
    this.hintTimer?.remove();
    this.hintTimer = null;
    this.cues.length = 0;
    this.stroke?.cancel();
    this.stroke = null;
    for (const tween of this.glides) tween.stop();
    this.glides = [];
    this.layer?.destroy();
    this.leaving?.destroy();
    this.layer = null;
    this.leaving = null;
    this.atlases?.destroy();
    this.atlases = null;
  }
}

/** The tiles that carry the given mechanics, each once. */
function spotlightCells(mechanics: readonly Mechanic[], level: BoardOptions['run']['level']): number[] {
  const cells = new Set<number>();
  if (mechanics.includes('mirror')) for (const mirror of level.mirrors) cells.add(mirror.cell);
  if (mechanics.includes('bridge')) for (const bridge of level.bridges) cells.add(bridge.cell);
  if (mechanics.includes('fog')) for (const cell of level.fog) cells.add(cell);
  return Array.from(cells);
}
