import { describe, expect, it } from 'vitest';
import { bodyOf, codeOf, countOf, sourceOf } from '../game/source';

/**
 * Where two fixes of the island map are wired in. The comparison itself is tested in
 * model.test.ts; these check the statements that make the scene use it, which before had no
 * guard: review finding fixcheck-engine-2 (results/review-fixcheck-engine.md) took each one out
 * and every unit test stayed green. See ../game/source.ts for why these read text, and what to
 * do when one fails after a rewrite.
 */
describe('where the fixes of the island map are wired in', () => {
  const scene = sourceOf('src/game/island/IslandScene.ts');

  /**
   * Fault board-4 (results/review-board.md): every tap on a house sends a model that differs
   * only in the picked house, and the scene repainted the whole map for it (455 draw calls and 4
   * texture uploads a tap, a frame of 100 ms or more on a slow phone). The repair is needsRepaint
   * (model.ts, tested in model.test.ts); it helps only while setModel marks the picture stale
   * through it and in no other way. Described in results/impl-fix-board.md ("board-4, island taps").
   */
  describe('a model that only moves the ring (board-4)', () => {
    const setModel = codeOf(bodyOf(scene, /\n  setModel\(model: IslandModel\): void \{/));

    it('marks the picture stale only when needsRepaint says so', () => {
      expect(countOf(setModel, /if \(needsRepaint\(this\.modelGiven \? this\.model : null, model\)\) this\.stale = true;/g)).toBe(1);
      expect(countOf(setModel, /this\.stale\s*=/g)).toBe(1);
    });

    it('compares with the model it had, before it takes the new one', () => {
      const compared = setModel.indexOf('needsRepaint(');
      const taken = setModel.search(/this\.model\s*=[^=]/);
      expect(compared).toBeGreaterThan(-1);
      expect(taken).toBeGreaterThan(compared);
    });
  });

  /**
   * Fault board-6 (results/review-board.md, and the deviation in results/impl-fix-board.md): a
   * touch the system takes away (a swipe from the screen's edge) reaches the scene as a
   * pointer-up like any other, and the island took it for a tap: a house was picked that nobody
   * chose. The repair is the first line of the pointer-up handler.
   */
  describe('a touch the system took away (board-6)', () => {
    const handler = /this\.input\.on\(Phaser\.Input\.Events\.POINTER_UP, this\.(\w+), this\);/.exec(codeOf(scene))?.[1] ?? '';
    const tap = codeOf(bodyOf(scene, new RegExp(`\\n  private ${handler}\\(pointer: Phaser\\.Input\\.Pointer\\): void \\{`)));

    it('is not a tap: the pointer-up handler returns for a cancelled pointer', () => {
      expect(handler).not.toBe('');
      const returns = [...tap.matchAll(/if \(([^{};]*)\) return;/g)].map((match) => (match[1] ?? '').split('||').map((part) => part.trim()));
      expect(returns.some((conditions) => conditions.includes('pointer.wasCanceled'))).toBe(true);
    });

    it('returns before a house is picked, the ring moves or the interface is told', () => {
      const cancelled = tap.indexOf('pointer.wasCanceled');
      expect(cancelled).toBeGreaterThan(-1);
      for (const effect of ['pickHouse(', 'this.selected =', 'this.placeRing(', 'this.onHouse']) {
        expect(tap.indexOf(effect), effect).toBeGreaterThan(cancelled);
      }
    });
  });
});
