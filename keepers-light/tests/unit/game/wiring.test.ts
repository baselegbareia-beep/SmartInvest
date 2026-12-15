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
   * BoardLayer takes the whole shape from it and builds no list of its own. Since H14 the wash
   * follows the comet: each tile takes it as the comet reaches it, in sweep().
   * Described in results/impl-fix-board.md ("board-2, the win wash").
   */
  describe('the warm wash at the win (board-2)', () => {
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const sweep = codeOf(bodyOf(layer, /\n  sweep\(tileMs: number, onLantern: \(passed: number\) => void\): void \{/));

    it('takes its shape from washTween, spread last into the tween so that nothing overrides it', () => {
      expect(countOf(sweep, /\.\.\.washTween\(/g)).toBe(1);
      expect(sweep).toMatch(/this\.slot\(`warm\$\{washed\}`, \{ targets: warm, \.\.\.washTween\(warm\.alpha, target\) \}\);/);
    });

    it('sets no value, time or ease of its own beside it: that statement is the only tween of a tile in the sweep', () => {
      expect(countOf(sweep, /this\.slot\(`warm/g)).toBe(1);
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

    it('opens a lit board burning (looked back on, or back on screen after its win: LOOK-1), a board after another dimming, any other at its own level', () => {
      const open = codeOf(bodyOf(scene, /\n  private open\([^)]*\): void \{/));
      expect(open).toMatch(/this\.lightFor\(options, entrance\);/);
      // Before the board is laid out: a board opened while the stage has no size still sets the lamp.
      expect(open.indexOf('this.lightFor(options, entrance);')).toBeLessThan(open.indexOf('if (!this.layout) {'));
      const light = codeOf(bodyOf(scene, /\n  private lightFor\([^)]*\): void \{/));
      expect(light).toMatch(/if \(run\.complete\) lighthouse\.burn\(\);\s*else if \(entrance === 'next'\) lighthouse\.newBoard\(run\.lit, run\.lanterns\);\s*else lighthouse\.jumpTo\(run\.lit, run\.lanterns\);/);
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

  /**
   * The win (H14, H15): its moments come from winPlan (juice.ts) and the far light's from winLight
   * (lamp.ts), both tested where they live; when the chord and `celebrated` come is checked in
   * sceneTiming.test.ts. These check what plays on the other beats, and that nothing is shaken or
   * slowed any more.
   */
  describe('the win plays out from the last step (H14, H15)', () => {
    const scene = sourceOf('src/game/board/BoardScene.ts');
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const finish = codeOf(bodyOf(scene, /\n  private finish\(\): void \{/));

    it('shakes nothing and slows nothing: no camera shake and no change of pace on the board', () => {
      for (const code of [codeOf(scene), codeOf(layer)]) expect(code).not.toMatch(/\.shake\(|resetFX|setPace|timeScale|\bpace\b/);
    });

    it('holds the line, sends the comet with its echoes, and rings tonight\'s lanterns together on the beats of the plan', () => {
      expect(finish).toMatch(/this\.at\(plan\.hold, \(\) => this\.layer\?\.hold\(\)\);/);
      expect(finish).toMatch(/this\.at\(plan\.sweep, \(\) => this\.layer\?\.sweep\(plan\.tileMs, \(passed\) => guard\(\(\) => this\.deps\.sfx\.echo\(passed, lanterns\)\)\)\);/);
      expect(finish).toMatch(/const chord = \(\): void => guard\(\(\) => this\.deps\.sfx\.chord\(lanterns\)\);/);
      expect(finish).toMatch(/this\.at\(plan\.chord, chord\);/);
      expect(finish).toMatch(/this\.at\(plan\.swell, \(\) => this\.layer\?\.swellPools\(\)\);/);
    });

    it('alternates the chord of the Night Watch wins of a page', () => {
      expect(finish).toMatch(/const voicing = winVoicing\(options\.celebration, this\.watchWins\);\s*if \(options\.celebration === 'watch'\) this\.watchWins\+\+;/);
    });

    it('lets the next board stop what is left of a win', () => {
      const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));
      expect(open).toMatch(/this\.endBeat\(\);/);
      const end = codeOf(bodyOf(scene, /\n  private endBeat\(\): void \{/));
      expect(end).toMatch(/for \(const timer of this\.wall\) window\.clearTimeout\(timer\);/);
      expect(end).toMatch(/for \(const beat of this\.beats\) beat\.remove\(\);/);
    });
  });

  /**
   * Every touch answers (H7, H10, H11, H12, H13). The numbers and the rules are in juice.ts and
   * stroke.ts (juice.test.ts, stroke.test.ts); these are the statements that play them.
   */
  describe('every touch answers (H7, H10, H11, H12, H13)', () => {
    const scene = sourceOf('src/game/board/BoardScene.ts');
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const undone = codeOf(bodyOf(scene, /\n  private undone\([^)]*\): void \{/));
    const stepped = codeOf(bodyOf(scene, /\n  private stepped\([^)]*\): void \{/));
    const play = codeOf(bodyOf(scene, /\n  private playStep\([^)]*\): void \{/));

    it('plays the undo note at the share covered before the undo, from the length before it (H7)', () => {
      expect(undone).toMatch(/const spaces = run\.board\.landCount - 1;\s*const length = run\.line\.length \+ removed\.length;/);
      expect(undone).toMatch(/if \(source === 'restart'\) this\.playRestart\(length, spaces\);\s*else guard\(\(\) => this\.deps\.sfx\.undo\(undoProgress\(length, spaces\)\)\);/);
    });

    it('is felt as an undo, never as a step (H11)', () => {
      expect(countOf(undone, /haptics\.undo\(\)/g)).toBe(1);
      expect(undone).not.toMatch(/haptics\.step\(/);
      expect(play).not.toMatch(/haptics\.undo\(/);
    });

    it("plays Restart's figure from restartFigure: the first note now, the rest only scheduled, dropped by the next undo (H12)", () => {
      const restart = codeOf(bodyOf(scene, /\n  private playRestart\(length: number, spaces: number\): void \{/));
      expect(restart).toMatch(/for \(const note of restartFigure\(length, spaces\)\) \{/);
      expect(restart).toMatch(/if \(note\.at <= 0\) play\(\);\s*else this\.later\(note\.at, play\);/);
      expect(undone.indexOf('this.dropSoon();')).toBeGreaterThan(-1);
      expect(undone.indexOf('this.dropSoon();')).toBeLessThan(undone.indexOf('this.playRestart('));
    });

    it('settles the head after an undo, and fades the line it takes off instead of cutting it (H12)', () => {
      expect(undone).toMatch(/this\.layer\?\.settleHead\(\);/);
      expect(codeOf(bodyOf(layer, /\n  private moveTip\(to: number\): void \{/))).toMatch(/this\.drawSegments\([^;]*, to < from\);/);
      const draw = codeOf(bodyOf(layer, /\n  private drawSegments\(from: number, to: number, retracting: boolean\): void \{/));
      expect(draw).toMatch(/if \(retracting && !whole\) this\.fadeCore\(i\);\s*else if \(!retracting && this\.fading\.has\(i\)\) this\.keepCore\(i, on\);/);
      const fade = codeOf(bodyOf(layer, /\n  private fadeCore\(i: number\): void \{/));
      expect(fade).toMatch(/if \(this\.look\.reduceMotion \|\| this\.fading\.has\(i\) \|\| !core\.visible \|\| core\.alpha <= 0\) return;/);
      expect(fade).toMatch(/alpha: 0,\s*duration: UNDO_FADE_MS,/);
    });

    it('shows a stretch drawn again before its fade is over whole at once, without fading it in again (H12)', () => {
      const keep = codeOf(bodyOf(layer, /\n  private keepCore\(i: number, on: boolean\): void \{/));
      expect(keep).toMatch(/this\.drop\(`core\$\{i\}`\);\s*this\.fading\.delete\(i\);\s*this\.segCore\[i\]\.setAlpha\(1\);\s*this\.jointCore\[i\]\.setAlpha\(1\);\s*if \(on\) this\.relit\.add\(i\);/);
      const reveal = codeOf(bodyOf(layer, /\n  private reveal\(index: number, animate: boolean\): void \{/));
      expect(reveal).toMatch(/const relit = this\.relit\.delete\(index\);/);
      expect(reveal).toMatch(/if \(!dim && !relit\) \{/);
    });

    it('lights a lantern lit into a dead end quietly: its muted note now, the sigh 120 ms later, no ripple or flare (H10)', () => {
      expect(stepped).toMatch(/this\.layer\?\.follow\(cutOff && effects\.lanternOrdinal !== null \? effects\.cell : -1\);/);
      expect(play).toMatch(/if \(cutOff\) guard\(\(\) => sfx\.lantern\(ordinal, lanterns, \{ muted: true \}\)\);/);
      expect(play).toMatch(/if \(!cutOff\) guard\(\(\) => haptics\.lantern\(\)\);/);
      expect(play).toMatch(/if \(cutOff && effects\.lanternOrdinal !== null\) this\.later\(STRANDED_AFTER_MS, sigh\);\s*else if \(cutOff\) sigh\(\);/);
      const light = codeOf(bodyOf(layer, /\n  private light\(lantern: number, animate: boolean, quiet = false\): void \{/));
      expect(light).toMatch(/if \(!quiet\) this\.rippleFrom\(lantern, cell\);\s*if \(!quiet && this\.look\.juice === 'full'\) \{\s*this\.flareFrom\(lantern, cell\);/);
      expect(codeOf(bodyOf(layer, /\n  private reveal\(index: number, animate: boolean\): void \{/))).toMatch(/this\.light\(lantern, animate, this\.quiet\.delete\(cell\)\);/);
    });

    it('answers a tap that changes nothing, at most once in 400 ms, and sends the ghost out after every one (H13)', () => {
      const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));
      expect(open).toMatch(/nudged: \(\) => this\.nudged\(\),/);
      const nudged = codeOf(bodyOf(scene, /\n  private nudged\(\): void \{/));
      expect(nudged).toMatch(/const now = this\.now\(\);\s*if \(nudgeAllowed\(now, this\.lastNudge\)\) \{\s*this\.lastNudge = now;\s*this\.layer\?\.answerTap\(\);\s*guard\(\(\) => this\.deps\.sfx\.ui\('tap'\)\);\s*guard\(\(\) => this\.deps\.haptics\.step\(\)\);\s*\}/);
      expect(nudged).toMatch(/\}\s*if \(this\.options\?\.ghost && this\.layer && !this\.layer\.ghostShowing\) this\.showGhost\(\);/);
    });
  });

  /**
   * The count of cut-off tiles reaches the view (H21): the controller words the stranded line by
   * it. Told when it changes after a move, before that move's own event; never for a board that
   * opened that way or is only looked back on.
   */
  describe('the view hears how many tiles are cut off (H21)', () => {
    const scene = sourceOf('src/game/board/BoardScene.ts');
    const note = codeOf(bodyOf(scene, /\n  private noteStranded\(\): boolean \{/));

    it('tells it when the count changes, and from nowhere else', () => {
      expect(note).toMatch(/const counted = stranded\.length !== this\.stranded\.length;\s*this\.stranded = stranded;/);
      expect(note).toMatch(/if \(counted\) this\.emitter\.emit\('stranded', \{ count: stranded\.length \}\);/);
      expect(countOf(codeOf(scene), /emit\('stranded'/g)).toBe(1);
    });

    it('counts none on a board that cannot be played', () => {
      expect(note).toMatch(/const stranded = run && this\.playable \? run\.line\.stranded\(\) : \[\];/);
    });

    it('tells it before the step or the undo that made the change', () => {
      const stepped = codeOf(bodyOf(scene, /\n  private stepped\([^)]*\): void \{/));
      const undone = codeOf(bodyOf(scene, /\n  private undone\([^)]*\): void \{/));
      expect(stepped.indexOf('this.noteStranded()')).toBeGreaterThan(-1);
      expect(stepped.indexOf('this.noteStranded()')).toBeLessThan(stepped.indexOf("emit('step'"));
      expect(undone.indexOf('this.noteStranded()')).toBeGreaterThan(-1);
      expect(undone.indexOf('this.noteStranded()')).toBeLessThan(undone.indexOf("emit('undo'"));
    });
  });
});
