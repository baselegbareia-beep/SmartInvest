import { describe, expect, it } from 'vitest';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Where three fixes of the board are wired in. Each fix has unit tests on the function it lives in
 * (touch.test.ts, juice.test.ts); these check the single statement that makes the scene use it,
 * which before had no guard at all: review finding fixcheck-engine-2
 * (results/review-fixcheck-engine.md) took each statement out and every unit test stayed green.
 * See ./source.ts for why these read text, and what to do when one fails after a rewrite.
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
   * Fault "2D fallback bands" (briefs/FIX-BOARD.md item 6; results/impl-fix-board.md, "2D
   * fallback"): where the engine falls back to its 2D canvas renderer, a translucent layer of
   * the sea's own colour is rounded one step darker, so the swell showed as faint boxes and
   * steps. The repair leaves the swell out in that renderer: its two textures are made inside one
   * `if`, and placeSwell() draws nothing without them. No pure function carries this fix, so the
   * condition itself is what is read here; the picture is proven in a browser.
   */
  describe('the sea swell (2D fallback)', () => {
    const scene = sourceOf('src/game/board/BoardScene.ts');
    const dress = codeOf(bodyOf(scene, /\n  private dress\(\): void \{/));

    it('is made only where the engine does not draw on the 2D canvas, and not with reduced motion', () => {
      const guard = /if \(([^{}]*)\) \{\s*const swell = this\.textures\.createCanvas\(SWELL_KEY,/.exec(dress);
      const conditions = (guard?.[1] ?? '').split('&&').map((part) => part.trim());
      expect(conditions).toContain('this.renderer.type !== Phaser.CANVAS');
      expect(conditions).toContain('!this.look.reduceMotion');
      expect(guard?.[1] ?? '||').not.toContain('||');
    });

    it('has its textures made in that one place only, and is not drawn without them', () => {
      const code = codeOf(scene);
      expect(countOf(code, /createCanvas\(SWELL_KEY\b/g)).toBe(1);
      expect(countOf(code, /createCanvas\(VEIL_KEY\b/g)).toBe(1);
      const place = codeOf(bodyOf(scene, /\n  private placeSwell\(\): void \{/));
      expect(place).toMatch(/if \(!stage \|\| !this\.textures\.exists\(SWELL_KEY\) \|\| !this\.textures\.exists\(VEIL_KEY\)\) return;/);
      expect(place.indexOf('this.textures.exists(SWELL_KEY)')).toBeLessThan(place.indexOf('this.add'));
    });
  });
});
