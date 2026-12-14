import { describe, expect, it } from 'vitest';
import { unpackLevel } from '../../../src/core/codec';
import { computeHint } from '../../../src/core/hint';
import type { Hint } from '../../../src/core/types';
import { carriedHint, HINT_FORWARD_MS, hintLifetime, hintStays } from '../../../src/game/board/hintLife';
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
    const level = unpackLevel({ id: 'old-2', w: 4, h: 4, rows: ['....', 'K~~.', 'o..o', '....'], sol: 'NEEESSSWNWSWN', seed: 9, grade: [0, 12, 176, 200, 5, 0, 9, 100, 100] });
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
 * Review finding R3-2 (results/review-fixcheck-round3.md): a return to the board's tab loads the
 * same run again, and open() cleared the step-back mark, so the player lost the mark they had
 * asked for while its caption stayed. The app now carries the mark back in BoardOptions.hint, and
 * carriedHint decides which of it the board opens with.
 */
describe('carriedHint: the mark a board opens with when the same run comes back (R3-2)', () => {
  it('a step-back mark the line still needs comes back, as a copy of its own', () => {
    const back: Hint = { kind: 'step_back', keepLength: 2, cells: [12, 13] };
    const carried = carriedHint(back, true, 6);
    expect(carried).toEqual(back);
    expect(carried).not.toBe(back);
    if (carried?.kind !== 'step_back') return;
    expect(carried.cells).not.toBe(back.cells);
    // While the line is still past the marked tile, whatever its length now.
    expect(carriedHint(back, true, 3)).toEqual(back);
  });

  it('a mark the line no longer needs does not: the head is on the marked tile, or behind it', () => {
    expect(carriedHint(BACK, true, 2)).toBeNull();
    expect(carriedHint(BACK, true, 1)).toBeNull();
  });

  it('a way on is a glance and never comes back', () => {
    expect(carriedHint(FORWARD, true, 1)).toBeNull();
    expect(carriedHint(FORWARD, true, 5)).toBeNull();
  });

  it('a board that cannot be played takes none: finished, or shown for looking back', () => {
    expect(carriedHint(BACK, false, 6)).toBeNull();
  });

  it('no mark given, no mark', () => {
    expect(carriedHint(null, true, 6)).toBeNull();
    expect(carriedHint(undefined, true, 6)).toBeNull();
  });

  it("follows a real line: after an Undo short of the mark it comes back unchanged (the layer draws the shorter tail), after one onto the mark it does not", () => {
    const level = unpackLevel({ id: 'old-2', w: 4, h: 4, rows: ['....', 'K~~.', 'o..o', '....'], sol: 'NEEESSSWNWSWN', seed: 9, grade: [0, 12, 176, 200, 5, 0, 9, 100, 100] });
    const run = runOf(level, [4, 8, 9, 10, 11, 15]);
    const hint = computeHint(run, 3);
    expect(hint).toMatchObject({ kind: 'step_back', keepLength: 2 });
    if (!hint) return;
    run.undo('button');
    expect(run.line.length).toBe(5);
    expect(carriedHint(hint, !run.complete, run.line.length)).toEqual(hint);
    while (run.line.length > 2) run.undo('button');
    expect(carriedHint(hint, !run.complete, run.line.length)).toBeNull();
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
    expect(code).toMatch(/import \{ carriedHint, hintLifetime, hintStays \} from '\.\/hintLife';/);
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

  it('a board that opens takes the mark carried back to it (R3-2): after the old hint is cleared, before its layer is built', () => {
    const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));
    const carried = 'this.hint = carriedHint(options.hint, this.playable, run.line.length);';
    expect(countOf(open, /this\.hint = carriedHint\(options\.hint, this\.playable, run\.line\.length\);/g)).toBe(1);
    expect(open.indexOf('this.clearHint();')).toBeGreaterThan(-1);
    expect(open.indexOf('this.clearHint();')).toBeLessThan(open.indexOf(carried));
    // Judged against the board it opens: whether it can be played is known first.
    expect(open.indexOf('this.playable = !options.review && !run.complete;')).toBeGreaterThan(-1);
    expect(open.indexOf('this.playable = !options.review && !run.complete;')).toBeLessThan(open.indexOf(carried));
    expect(open.indexOf(carried)).toBeLessThan(open.indexOf('this.layer = this.build();'));
    // The new layer draws the scene's hint as it is built, from the line as it is now.
    const build = codeOf(bodyOf(scene, /\n  private build\(\): BoardLayer \{/));
    expect(build).toMatch(/if \(this\.hint\) layer\.showHint\(this\.hint\);/);
    expect(build.indexOf('new BoardLayer(')).toBeLessThan(build.indexOf('layer.showHint(this.hint)'));
    // The ring and the dimmed tail are placed on the line the run has now: after an Undo short of the mark, a shorter tail.
    const layer = sourceOf('src/game/board/BoardLayer.ts');
    const show = codeOf(bodyOf(layer, /\n  showHint\(hint: Hint\): void \{/));
    expect(show).toMatch(/const path = this\.run\.line\.path;/);
    expect(show).toMatch(/const keep = Math\.min\(path\.length, Math\.max\(1, Math\.floor\(hint\.keepLength\)\)\);\s*this\.dimFrom = keep;/);
  });

  it('a mark carried back starts no clock, makes no sound and does not go through showHint', () => {
    const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));
    expect(open).not.toMatch(/hintTimer|delayedCall|hintLifetime|showHint|sfx|haptics/);
    // carriedHint is asked in one place only, and the board options are read nowhere else for a hint.
    expect(countOf(code, /carriedHint\(/g)).toBe(1);
    expect(countOf(code, /options\.hint\b/g)).toBe(1);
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
