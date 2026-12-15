import { describe, expect, it } from 'vitest';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Where fixes and parts of the board are wired in. Each has unit tests on the functions it lives
 * in (touch.test.ts, juice.test.ts, backdrop.test.ts, lighthouse.test.ts); these check the statements
 * that make the scene use them, which before had no guard at all: review finding
 * fixcheck-engine-2 (results/review-fixcheck-engine.md) took each statement out and every unit
 * test stayed green. See ./source.ts for why these read text, and what to do when one fails after
 * a rewrite.
 */
describe('where the fixes of the board are wired in', () => {
  /**
   * Fault board-6 (results/review-board.md): a touch the system takes away (a swipe from the
   * screen's edge) made the engine call preventDefault on an event that cannot be cancelled, and
   * the browser logged an error for each. The repair is withoutVainCancel (shared/touch.ts,
   * tested in touch.test.ts); it does nothing unless start() puts it in the engine's place.
   * Described in results/impl-fix-board.md ("board-6, cancelled touch").
   */
  describe('the repaired touchcancel handler (board-6)', () => {
    const index = sourceOf('src/game/index.ts');
    const start = codeOf(bodyOf(index, /\n  function start\(\): void \{/));
    const quiet = codeOf(bodyOf(index, /\nfunction quietTouchCancel\(game: Phaser\.Game\): void \{/));

    it('is installed by start(), once, on the game', () => {
      expect(countOf(start, /^\s*quietTouchCancel\(game\);$/gm)).toBe(1);
    });

    it('is in place before the board listens for touches', () => {
      const installed = start.indexOf('quietTouchCancel(game);');
      const listening = start.indexOf('attachBoardInput(');
      expect(installed).toBeGreaterThan(-1);
      expect(listening).toBeGreaterThan(installed);
    });

    it("wraps the engine's own handler with the tested function and listens with the result", () => {
      expect(quiet).toMatch(/const repaired = withoutVainCancel\(touch, engine\)/);
      expect(quiet).toMatch(/removeEventListener\('touchcancel', engine\b/);
      expect(quiet).toMatch(/addEventListener\('touchcancel', repaired\b/);
    });
  });

  /**
   * Fault board-2 (results/review-board.md): the warm wash at the win never flashed or swelled.
   * BoardLayer gave the tween lists of values ([from, peak, target]) without an `interpolation`,
   * and Phaser then goes from the first value straight to the last. The repair is washTween
   * (juice.ts, tested in juice.test.ts), which names the interpolation; it helps only while
   * BoardLayer takes the whole shape from it and builds no list of its own.
   * Described in results/impl-fix-board.md ("board-2, the win wash").
   */
  describe('the warm wash at the win (board-2)', () => {
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const wash = codeOf(bodyOf(layer, /\n  wash\(\): void \{/));

    it('takes its shape from washTween, spread last into the tween so that nothing overrides it', () => {
      expect(countOf(wash, /this\.slot\(/g)).toBe(1);
      expect(wash).toMatch(/this\.slot\([^,]+, \{[^{}]*\.\.\.washTween\(warm\.alpha, target\)\s*\}\);/);
    });

    it('sets no value, time or ease of its own beside it', () => {
      expect(wash).not.toMatch(/\b(alpha|scale|interpolation|duration|ease)\s*:/);
    });

    it('is the only place of the layer that could hold a list of values: there is none', () => {
      expect(codeOf(layer)).not.toMatch(/\b(alpha|scale)\s*:\s*\[/);
    });
  });

  /**
   * The night behind the board (H1), which replaced the scene's own sea. Before it the scene
   * painted a background (a camera colour) and a swell of translucent bands, which the 2D renderer
   * rounded into faint boxes: fault "2D fallback bands" (briefs/FIX-BOARD.md item 6). Now the
   * game's canvas clears to nothing over a DOM canvas with the night, painted by board/backdrop.ts
   * (tested in backdrop.test.ts, with the timing of NightSchedule); nothing of the night moves on
   * the 2D canvas. These read the statements that hold that together.
   */
  describe('the night behind the board (H1)', () => {
    const index = sourceOf('src/game/index.ts');
    const scene = sourceOf('src/game/board/BoardScene.ts');
    const dress = codeOf(bodyOf(scene, /\n  private dress\(\): void \{/));
    const start = codeOf(bodyOf(index, /\n  function start\(\): void \{/));

    it('clears the game canvas to nothing: no background colour in the game or the scene', () => {
      const code = codeOf(index);
      expect(code).toMatch(/new Phaser\.Game\(\{[^}]*\btransparent: true,/);
      expect(code).not.toMatch(/backgroundColor/);
      expect(codeOf(scene)).not.toMatch(/setBackgroundColor|createCanvas\(/);
    });

    it('lets the night move only with motion on and where the engine draws with WebGL', () => {
      expect(dress).toMatch(/motion: !this\.look\.reduceMotion && this\.renderer\.type !== Phaser\.CANVAS,/);
    });

    it('paints the night in one place, from the schedule, allowed once a board is on the stage', () => {
      const code = codeOf(index);
      expect(countOf(code, /paintBackdrop\(/g)).toBe(1);
      expect(codeOf(bodyOf(index, /\n  function paintNight\(key: NightKey\): void \{/))).toMatch(/paintBackdrop\(ctx, skyFrame\(key\),/);
      expect(code).toMatch(/new NightSchedule\(\(run\) => window\.requestAnimationFrame\(run\), paintNight\)/);
      expect(countOf(code, /night\.allow\(\)/g)).toBe(1);
      expect(code).toMatch(/POST_RENDER, \(\) => \{\s*if \(shown === 'board' && board\.boardOnStage\) night\.allow\(\);/);
    });

    it('adds light as is over the see-through canvas: ADD is made plain addition before anything is drawn', () => {
      expect(countOf(start, /^\s*addLightAsIs\(game\.renderer, Phaser\.BlendModes\.ADD\);$/gm)).toBe(1);
      expect(start.indexOf('addLightAsIs(')).toBeLessThan(start.indexOf('game.events.on('));
    });

    it('marks both canvases, and keeps the game canvas first in the stage', () => {
      expect(start).toMatch(/canvas\.setAttribute\('data-layer', 'game'\);/);
      expect(start).toMatch(/canvas\.after\(backdrop\);/);
      expect(codeOf(index)).toMatch(/backdrop\.setAttribute\('data-layer', 'night'\);/);
    });

    it('asks for nothing new on a restart: the view passes it to the scene, which repaints neither the island nor the night', () => {
      expect(codeOf(index)).toMatch(/restart: \(\) => !destroyed && board\.restart\(\),/);
      const restart = codeOf(bodyOf(scene, /\n  restart\(\): boolean \{/));
      const undone = codeOf(bodyOf(scene, /\n  private undone\([^)]*\): void \{/));
      expect(restart).toMatch(/this\.undone\(removed, 'restart'\);/);
      for (const body of [restart, undone]) {
        expect(body).not.toBe('');
        expect(body).not.toMatch(/\b(open|build|rebuild|relayout|dress|setStage)\(|new BoardLayer|paintIsland/);
      }
    });
  });

  /**
   * The far lighthouse answers the board (H4). Its rules are LampState's (lighthouse.test.ts); these are
   * the calls that feed it: without them the lamp would stay as the board opened.
   */
  describe('the lighthouse follows the board (H4)', () => {
    const scene = sourceOf('src/game/board/BoardScene.ts');

    it('takes every step as it is heard: a lantern fills the lamp with its bell', () => {
      const play = codeOf(bodyOf(scene, /\n  private playStep\([^)]*\): void \{/));
      expect(play.indexOf('this.lighthouse?.setLevel(lit, lanterns, true);')).toBeGreaterThan(-1);
      expect(play.indexOf('this.lighthouse?.setLevel(lit, lanterns, true);')).toBeLessThan(play.indexOf('sfx.lantern('));
      const stepped = codeOf(bodyOf(scene, /\n  private stepped\([^)]*\): void \{/));
      expect(stepped).toMatch(/this\.cue\(batch, \(\) => this\.playStep\(effects, progress, lit, lanterns, rareLit, cutOff\)\);/);
    });

    it('dims at once on an undo or a restart', () => {
      const undone = codeOf(bodyOf(scene, /\n  private undone\([^)]*\): void \{/));
      expect(undone).toMatch(/this\.cues\.length = 0;\s*this\.lighthouse\?\.setLevel\(run\.lit, run\.lanterns, true\);/);
    });

    it('opens a lit board looked back on burning, a board after another dimming, any other at its own level', () => {
      const open = codeOf(bodyOf(scene, /\n  private open\([^)]*\): void \{/));
      expect(open).toMatch(/this\.lightFor\(options, entrance\);/);
      // Before the board is laid out: a board opened while the stage has no size still sets the lamp.
      expect(open.indexOf('this.lightFor(options, entrance);')).toBeLessThan(open.indexOf('if (!this.layout) {'));
      const light = codeOf(bodyOf(scene, /\n  private lightFor\([^)]*\): void \{/));
      expect(light).toMatch(/if \(options\.review && run\.complete\) lighthouse\.burn\(\);\s*else if \(entrance === 'next'\) lighthouse\.newBoard\(run\.lit, run\.lanterns\);\s*else lighthouse\.jumpTo\(run\.lit, run\.lanterns\);/);
    });
  });

  /**
   * The cottage shows where the line starts (H3): while the line is only the keeper's tile the head
   * rests there unseen, and it comes out of the door with the first step. A refused press still
   * answers on the keeper's tile, then the head goes back to resting.
   */
  describe('the head rests unseen on the keeper (H3)', () => {
    const layer = sourceOf('src/game/board/BoardLayer.ts');

    it('shows the head once the line has left the keeper, or while it leans toward a refused tile', () => {
      const place = codeOf(bodyOf(layer, /\n  private placeHead\(\): void \{/));
      expect(countOf(place, /\.setVisible\(/g)).toBe(1);
      expect(place).toMatch(/this\.head\.setPosition\(x, y\)\.setVisible\(this\.tip > 0 \|\| this\.nudge\.v > 0\);/);
    });

    it('shows it for the answer to a refused press, and lets placeHead decide again once that is over', () => {
      const bump = codeOf(bodyOf(layer, /\n  bump\(toCell: number, flashWayOut: boolean\): void \{/));
      expect(bump).toMatch(/this\.head\.setScale\(1\.22\)\.setVisible\(true\);\s*this\.slot\('head', \{ targets: this\.head, scale: 1, duration: 200, ease: 'Sine\.easeOut', onComplete: \(\) => this\.placeHead\(\) \}\);/);
    });
  });
});
