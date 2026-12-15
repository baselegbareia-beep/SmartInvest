import Phaser from 'phaser';
import { NightSchedule, paintBackdrop, skyFrame } from './board/backdrop';
import type { NightKey } from './board/backdrop';
import { BoardScene } from './board/BoardScene';
import { attachBoardInput } from './board/input';
import type { CreateGameView, GameView, GameViewEvents } from './contract';
import { IslandScene } from './island/IslandScene';
import { addLightAsIs } from './shared/blend';
import { Emitter } from './shared/emitter';
import { guard } from './shared/guard';
import { loopTiming } from './shared/loop';
import { withoutVainCancel } from './shared/touch';

/**
 * The game view: one Phaser game in the stage element, showing the board or the island map.
 *
 * Sizing. The canvas is absolutely positioned inside the parent, so it never props the parent open,
 * and follows the parent's size through a ResizeObserver. It is drawn at the device's pixel ratio,
 * capped at MAX_DPR, and shown at 1 / ratio, so one canvas pixel is one device pixel. A parent
 * with no size (a hidden tab) puts the loop to sleep; the board is laid out again when it has one.
 *
 * Rendering work. The loop runs only while a scene is on show AND the parent has a size. With
 * show('none') there is no animation frame request at all, once the stage has been wiped: both
 * scenes are put to sleep, one more frame is drawn (an empty one: the canvas is transparent), and
 * then the loop sleeps.
 *
 * The night. The game's canvas is transparent; under it, in the same stage, lies a second canvas
 * with the night (board/backdrop.ts): `data-layer="game"` and `data-layer="night"`. The night is
 * painted on the first animation frame after the first board is on the stage (never before, so it
 * costs the first board nothing), then again only for a new stage size, pixel ratio or contrast,
 * at most once per animation frame. Until it is painted, the stage's own CSS gradient of the same
 * colours shows through both canvases; the night fades in over it. The island scene paints an
 * opaque sea of its own over everything.
 */

/** Phones report 3 and more; past 2 the extra pixels cost frame time and battery and show nothing. */
const MAX_DPR = 2;
/** The night fades in over the stage's CSS gradient. */
const NIGHT_FADE_MS = 200;

type Shown = 'board' | 'island' | 'none';

/** Painted in place of Phaser's built-in pictures if the host refuses `data:` images (a strict CSP). */
function plainTexture(textures: Phaser.Textures.TextureManager, key: string): void {
  if (textures.exists(key)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx && key === '__WHITE') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 32, 32);
  }
  textures.addCanvas(key, canvas);
}

/**
 * Puts the repaired touchcancel handler (see shared/touch.ts) in the place of the engine's own.
 * It is stored where the engine keeps its handler, so the engine removes it when the game is
 * destroyed. Nothing to do where the engine does not listen for touches or does not capture them.
 */
function quietTouchCancel(game: Phaser.Game): void {
  const touch = game.input.touch;
  if (!touch || !touch.enabled || !touch.capture || !(touch.target instanceof EventTarget)) return;
  const engine = touch.onTouchCancel as (event: TouchEvent) => void;
  const repaired = withoutVainCancel(touch, engine) as EventListener;
  touch.target.removeEventListener('touchcancel', engine as EventListener);
  touch.target.addEventListener('touchcancel', repaired, { passive: false });
  touch.onTouchCancel = repaired;
}

export const createGameView: CreateGameView = (parent, deps) => {
  const emitter = new Emitter<GameViewEvents>();
  const board = new BoardScene(deps, emitter);
  const island = new IslandScene();
  island.onHouse = (house) => emitter.emit('house', { house });
  island.onHouseLit = (house) => emitter.emit('house_lit', { house });
  /** The look the night is painted in: the board's or the island's, whichever came last. */
  let highContrast = false;
  let reduceMotion = false;

  let shown: Shown = 'board';
  /** The game has started its loop: scenes exist and can be switched. */
  let live = false;
  let destroyed = false;
  /** The parent has a size, so there is something to draw on. */
  let sized = false;
  let dpr = 1;
  let detachInput: (() => void) | null = null;
  /**
   * With 'none' on show the stage has to be drawn empty once, or the canvas keeps its last picture:
   * 'owed' until a frame begins after both scenes went to sleep, 'drawing' while that frame is drawn.
   */
  let wipe: 'no' | 'owed' | 'drawing' = 'no';

  const pixelRatio = (): number => Math.min(MAX_DPR, Math.max(1, window.devicePixelRatio || 1));

  // The canvas is taken out of the flow, so the parent must be what it is positioned against. The
  // night lies under the game's canvas at z-index -1: the parent's own stacking context keeps it
  // over the parent's background and under nothing else.
  if (window.getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
  parent.style.isolation = 'isolate';

  dpr = pixelRatio();
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    // Clear to nothing, so the night under the canvas shows through (both renderers support it).
    transparent: true,
    banner: false,
    // The engine would call window.focus() at boot: a framed page may not take focus before the
    // player has touched it, and the browser logs the refusal as an error. A tap focuses the frame anyway.
    autoFocus: false,
    // The scenes' clock follows the frames' real time, also just after a return (shared/loop.ts).
    fps: loopTiming(),
    disableContextMenu: true,
    audio: { noAudio: true },
    input: { keyboard: false, gamepad: false },
    scale: {
      mode: Phaser.Scale.NONE,
      autoCenter: Phaser.Scale.NO_CENTER,
      expandParent: false,
      width: Math.max(2, Math.round(parent.clientWidth * dpr)),
      height: Math.max(2, Math.round(parent.clientHeight * dpr)),
      zoom: 1 / dpr,
    },
    scene: [board, island],
    callbacks: {
      preBoot: (booting) => {
        // Listening before the texture manager does: a refused built-in picture is replaced first.
        booting.textures.on(Phaser.Textures.Events.ERROR, (key: string) => plainTexture(booting.textures, key));
      },
      // Phaser starts its loop right after this callback returns; the view starts once it has.
      postBoot: () => void Promise.resolve().then(start),
    },
  });

  /** Runs the loop exactly when there is something to show (a scene, or an empty stage not yet drawn) and somewhere to show it. */
  function syncLoop(): void {
    if (!live || destroyed) return;
    const run = sized && (shown !== 'none' || wipe !== 'no');
    if (run && !game.loop.running) game.loop.wake();
    else if (!run && game.loop.running) game.loop.sleep();
  }

  function syncScenes(): void {
    if (!live || destroyed) return;
    const scenes = game.scene;
    if (shown === 'board') {
      if (island.sys.isActive()) scenes.sleep(IslandScene.KEY);
      if (board.sys.isSleeping()) scenes.wake(BoardScene.KEY);
    } else if (shown === 'island') {
      if (board.sys.isActive()) scenes.sleep(BoardScene.KEY);
      // run() would restart a scene that is already running, so it is only used to start or wake it.
      if (!island.sys.isActive()) scenes.run(IslandScene.KEY);
    } else {
      if (board.sys.isActive()) scenes.sleep(BoardScene.KEY);
      if (island.sys.isActive()) scenes.sleep(IslandScene.KEY);
    }
    wipe = shown === 'none' ? 'owed' : 'no';
    board.setShown(shown === 'board');
    syncLoop();
  }

  /** The night's canvas: a DOM canvas under the game's, never a texture of the game. */
  const backdrop = document.createElement('canvas');
  backdrop.className = 'kl-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.setAttribute('data-layer', 'night');
  Object.assign(backdrop.style, {
    position: 'absolute',
    inset: '0',
    width: '100%',
    height: '100%',
    zIndex: '-1',
    pointerEvents: 'none',
    opacity: '0',
  });

  /** Paints the night for `key` and, the first time, fades it in over the stage's gradient. */
  function paintNight(key: NightKey): void {
    if (destroyed) return;
    const width = Math.max(1, Math.round(key.width * key.dpr));
    const height = Math.max(1, Math.round(key.height * key.dpr));
    if (backdrop.width !== width) backdrop.width = width;
    if (backdrop.height !== height) backdrop.height = height;
    const ctx = backdrop.getContext('2d');
    if (!ctx) return;
    guard(() => paintBackdrop(ctx, skyFrame(key), { highContrast: key.highContrast, dpr: key.dpr }));
    if (backdrop.style.opacity !== '1') {
      backdrop.style.transition = reduceMotion ? 'none' : `opacity ${NIGHT_FADE_MS}ms ease-out`;
      backdrop.style.opacity = '1';
      board.setNightShown(true);
    }
  }

  const night = new NightSchedule((run) => window.requestAnimationFrame(run), paintNight);

  /** Asks for the night of the stage as it is now; painted on the next animation frame if it is new. */
  function wantNight(): void {
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (width < 1 || height < 1) return;
    night.want({ width, height, dpr: pixelRatio(), highContrast });
  }

  /** The look in use has changed: the night follows a change of contrast. */
  function setNightLook(look: { highContrast: boolean; reduceMotion: boolean }): void {
    reduceMotion = look.reduceMotion;
    if (look.highContrast === highContrast) return;
    highContrast = look.highContrast;
    wantNight();
  }

  /** Reads the parent's size and makes the canvas match. Safe to call at any time, any number of times. */
  function fit(): void {
    if (!live || destroyed) return;
    const width = parent.clientWidth;
    const height = parent.clientHeight;
    if (width < 1 || height < 1) {
      sized = false;
      board.setStage(null);
      syncLoop();
      return;
    }
    const ratio = pixelRatio();
    const canvasWidth = Math.round(width * ratio);
    const canvasHeight = Math.round(height * ratio);
    const changed = !sized || ratio !== dpr || canvasWidth !== game.scale.width || canvasHeight !== game.scale.height;
    if (!changed) return;
    if (ratio !== dpr) {
      dpr = ratio;
      game.scale.setZoom(1 / ratio);
    }
    game.scale.resize(canvasWidth, canvasHeight);
    sized = true;
    board.setStage({ width: canvasWidth, height: canvasHeight, dpr: ratio });
    wantNight();
    // Resizing a canvas clears it (to black): an empty stage has to be drawn again as well.
    if (shown === 'none') wipe = 'owed';
    const asleep = !game.loop.running;
    syncLoop();
    // Draw at once, so the cleared canvas is never what gets shown. A loop that has just woken has already drawn.
    if (game.loop.running && !asleep) game.loop.tick();
  }

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => fit()) : null;
  const onWindowResize = (): void => fit();

  function start(): void {
    if (destroyed) return;
    live = true;
    addLightAsIs(game.renderer, Phaser.BlendModes.ADD);
    game.events.on(Phaser.Core.Events.PRE_RENDER, () => {
      if (wipe === 'owed' && shown === 'none') wipe = 'drawing';
    });
    game.events.on(Phaser.Core.Events.POST_RENDER, () => {
      // The first board is on the stage and can take input: the night may now be painted, from the next frame.
      if (shown === 'board' && board.boardOnStage) night.allow();
      if (wipe !== 'drawing') return;
      wipe = 'no';
      syncLoop();
    });
    const canvas = game.canvas;
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.display = 'block';
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';
    canvas.style.setProperty('-webkit-user-select', 'none');
    canvas.style.setProperty('-webkit-touch-callout', 'none');
    canvas.style.setProperty('-webkit-tap-highlight-color', 'transparent');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('data-layer', 'game');
    // After the game's canvas, so that the first canvas in the stage stays the game's.
    canvas.after(backdrop);
    quietTouchCancel(game);
    detachInput = attachBoardInput(canvas, board);

    observer?.observe(parent);
    // Also covers a change of zoom or screen, which alters the pixel ratio and not the parent's size.
    window.addEventListener('resize', onWindowResize);
    fit();
    syncScenes();
    emitter.emit('ready', undefined);
  }

  const view: GameView = {
    on: (event, handler) => emitter.on(event, handler),

    show(scene) {
      if (destroyed || scene === shown) return;
      shown = scene;
      syncScenes();
    },

    loadBoard(options) {
      if (destroyed) return;
      setNightLook(options.look);
      board.loadBoard(options);
    },

    undo: (source) => !destroyed && board.undo(source),
    restart: () => !destroyed && board.restart(),

    showHint(hint) {
      if (!destroyed) board.showHint(hint);
    },

    setLook(look) {
      if (destroyed) return;
      setNightLook(look);
      board.setLook(look);
    },

    setInputEnabled(enabled) {
      if (!destroyed) board.setInputEnabled(enabled);
    },

    setIsland(model) {
      if (destroyed) return;
      setNightLook(model);
      island.setModel(model);
    },

    cellCenter(cell) {
      if (destroyed || !live || shown !== 'board') return null;
      const point = board.cellCentre(cell);
      const rect = game.canvas.getBoundingClientRect();
      if (!point || rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: rect.left + (point.x * rect.width) / game.canvas.width,
        y: rect.top + (point.y * rect.height) / game.canvas.height,
      };
    },

    fps() {
      return live && !destroyed && game.loop.running ? game.loop.actualFps : 0;
    },

    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer?.disconnect();
      window.removeEventListener('resize', onWindowResize);
      detachInput?.();
      detachInput = null;
      island.onHouse = null;
      island.onHouseLit = null;
      night.stop();
      backdrop.remove();
      emitter.clear();
      if (live) guard(() => board.dispose());
      game.canvas?.remove();
      let gone = false;
      game.events.once(Phaser.Core.Events.DESTROY, () => {
        gone = true;
      });
      game.destroy(true);
      // Phaser destroys a game on its next frame. A sleeping loop has no next frame, so give it one,
      // from a fresh task: destroy() may have been called from inside a frame.
      window.setTimeout(() => {
        if (!gone) game.loop.tick();
      }, 0);
    },
  };

  return view;
};
