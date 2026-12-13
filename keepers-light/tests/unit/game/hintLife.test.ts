import { describe, expect, it } from 'vitest';
import { unpackLevel } from '../../../src/core/codec';
import { computeHint } from '../../../src/core/hint';
import type { Hint } from '../../../src/core/types';
import { HINT_FORWARD_MS, hintLifetime, hintStays } from '../../../src/game/board/hintLife';
import { runOf } from './helpers';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Review finding playtest-2 (results/review-playtest.md): the step-back mark (a ring on the tile
 * to go back to, the tail past it dimmed) went after 5.5 seconds, and with the first Undo. A
 * player who steps back with the Undo button could not see where to stop, and nobody could know
 * that one tap on the ringed tile does it all. The mark now stays until it has been acted on.
 */

const FORWARD: Hint = { kind: 'forward', cells: [5, 6, 7] };
const BACK: Hint = { kind: 'step_back', keepLength: 2, cells: [12] };

describe('hintLifetime: which hint a clock ends', () => {
  it('a way on goes by itself after four seconds, as before', () => {
    expect(HINT_FORWARD_MS).toBe(4000);
    expect(hintLifetime(FORWARD)).toBe(4000);
  });

  it('no clock ends a step-back mark', () => {
    expect(hintLifetime(BACK)).toBeNull();
    expect(hintLifetime({ kind: 'step_back', keepLength: 1, cells: [] })).toBeNull();
  });
});

describe('hintStays: what a change of the line does to the hint on show', () => {
  it('a step-back mark stays while tiles come off and the head is still past the marked tile', () => {
    // Keep 2 of 6: Undo by the button takes one tile at a time.
    expect(hintStays(BACK, false, 5)).toBe(true);
    expect(hintStays(BACK, false, 4)).toBe(true);
    expect(hintStays(BACK, false, 3)).toBe(true);
  });

  it('it goes when the head is back on the marked tile, or behind it', () => {
    expect(hintStays(BACK, false, 2)).toBe(false);
    expect(hintStays(BACK, false, 1)).toBe(false);
  });

  it('it goes when the line grows, wherever the head is', () => {
    expect(hintStays(BACK, true, 7)).toBe(false);
    expect(hintStays(BACK, true, 4)).toBe(false);
    expect(hintStays(BACK, true, 3)).toBe(false);
  });

  it('a restart leaves one tile, which is never past a mark', () => {
    for (const keepLength of [1, 2, 9]) expect(hintStays({ kind: 'step_back', keepLength, cells: [] }, false, 1)).toBe(false);
  });

  it('a way on goes with any change of the line', () => {
    expect(hintStays(FORWARD, false, 5)).toBe(false);
    expect(hintStays(FORWARD, true, 5)).toBe(false);
    expect(hintStays(FORWARD, false, 1)).toBe(false);
  });

  it("follows a real hint down a real line: the reviewer's line on the board that used to be the second", () => {
    const level = unpackLevel({ id: 'old-2', w: 4, h: 4, rows: ['....', 'K~~.', 'o..o', '....'], sol: 'NEEESSSWNWSWN', seed: 9, grade: [0, 12, 176, 200, 5, 0, 9] });
    const run = runOf(level, [4, 8, 9, 10, 11, 15]);
    const hint = computeHint(run, 3);
    expect(hint).toMatchObject({ kind: 'step_back', keepLength: 2 });
    if (!hint) return;
    const seen: boolean[] = [];
    while (run.line.length > 1) {
      run.undo('button');
      seen.push(hintStays(hint, false, run.line.length));
    }
    // Lengths 5, 4, 3 keep the mark; length 2 is the marked tile.
    expect(seen).toEqual([true, true, true, false, false]);
  });
});

/**
 * The scene and the layer cannot run without the engine, so the statements that make them use the
 * two functions are read as text (see ./source.ts).
 */
describe('where the lifetime of a hint is wired in (playtest-2)', () => {
  const scene = sourceOf('src/game/board/BoardScene.ts');
  const code = codeOf(scene);

  it('showHint starts a clock only for a hint that has a lifetime', () => {
    const show = codeOf(bodyOf(scene, /\n  showHint\(hint: Hint\): void \{/));
    expect(show).toMatch(/const lifetime = hintLifetime\(this\.hint\);\s*if \(lifetime === null\) return;\s*this\.hintTimer = this\.time\.delayedCall\(lifetime, /);
  });

  it('the scene has no clock of its own for either kind of hint', () => {
    expect(code).not.toMatch(/HINT_BACK_MS|HINT_FORWARD_MS/);
    expect(code).toMatch(/import \{ hintLifetime, hintStays \} from '\.\/hintLife';/);
  });

  it('taking tiles off asks whether the hint stays, instead of clearing it', () => {
    const undone = codeOf(bodyOf(scene, /\n  private undone\(removed: PopEffects\[\], source: UndoSource \| 'restart'\): void \{/));
    expect(countOf(undone, /if \(this\.hint && !hintStays\(this\.hint, false, run\.line\.length\)\) this\.clearHint\(\);/g)).toBe(1);
    expect(countOf(undone, /clearHint\(/g)).toBe(1);
    // The layer is brought up to the line first, so that the mark is judged against the line as it is now.
    expect(undone.indexOf('this.layer?.follow();')).toBeGreaterThan(-1);
    expect(undone.indexOf('this.layer?.follow();')).toBeLessThan(undone.indexOf('hintStays('));
  });

  it('a new tile ends any hint', () => {
    const stepped = codeOf(bodyOf(scene, /\n  private stepped\(effects: StepEffects, batch: number\): void \{/));
    expect(countOf(stepped, /if \(this\.hint && !hintStays\(this\.hint, true, run\.line\.length\)\) this\.clearHint\(\);/g)).toBe(1);
  });

  it('restart goes the same way as undo, and a new board clears the hint outright', () => {
    const restart = codeOf(bodyOf(scene, /\n  restart\(\): boolean \{/));
    expect(restart).toMatch(/this\.undone\(removed, 'restart'\);/);
    const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));
    expect(open).toMatch(/this\.clearHint\(\);/);
  });

  it('the layer keeps a dimmed tail dim while it draws back, and leaves the ring to the scene', () => {
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const conceal = codeOf(bodyOf(layer, /\n  private conceal\(index: number, animate: boolean\): void \{/));
    expect(conceal).toMatch(/const core = index >= this\.dimFrom \? 0 : 1;\s*this\.segCore\[index\]\.setAlpha\(core\);\s*this\.jointCore\[index\]\.setAlpha\(core\);/);
    expect(conceal).not.toMatch(/backRing|clearHint/);
    const follow = codeOf(bodyOf(layer, /\n  follow\(\): void \{/));
    expect(follow).not.toMatch(/backRing|clearHint|dimFrom/);
    // Only clearHint hides the ring and gives the tail its colour back.
    expect(countOf(codeOf(layer), /this\.backRing\.setVisible\(false\)/g)).toBe(1);
    expect(countOf(codeOf(layer), /this\.dimFrom = Number\.POSITIVE_INFINITY;/g)).toBe(1);
  });
});
