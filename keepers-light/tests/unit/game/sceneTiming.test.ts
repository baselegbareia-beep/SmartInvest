import { describe, expect, it } from 'vitest';
import { LevelRun, SLIP_GRACE_MS } from '../../../src/core/run';
import { openLevel } from './helpers';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Two timings of the board that live in single statements of the scene, which the unit tests
 * cannot run (see ./source.ts for why these read text):
 *
 *  - A tile taken back within SLIP_GRACE_MS of being drawn is a slip, not an undo. The run can
 *    only tell when the scene hands it the time of the undo; without it every Undo press and Z
 *    counts, and a clean line loses its third star (audit finding e2e-audit-3, mutant M03).
 *  - The ghost fingertip is shown at once only on a board whose wait is zero (the first board).
 *    On every other board it waits for the player to stop (audit finding e2e-audit-7, mutant M02).
 */

describe('the slip grace reaches the run from the Undo button and Z (e2e-audit-3)', () => {
  const scene = sourceOf('src/game/board/BoardScene.ts');
  const undo = codeOf(bodyOf(scene, /\n  undo\(source: 'button' \| 'key'\): boolean \{/));

  it('the run forgives a quick undo only when it is given the time', () => {
    const quick = new LevelRun(openLevel());
    const first = quick.level.solution[1];
    expect(quick.step(first, 1000).ok).toBe(true);
    expect(quick.undo('button', 1000 + SLIP_GRACE_MS)).not.toBeNull();
    expect(quick.undos).toBe(0);

    const untimed = new LevelRun(openLevel());
    expect(untimed.step(first, 1000).ok).toBe(true);
    expect(untimed.undo('button')).not.toBeNull();
    expect(untimed.undos).toBe(1);
  });

  it("the scene's undo hands the run the time, from the same clock as the steps", () => {
    expect(undo).not.toBe('');
    expect(countOf(undo, /run\.undo\(source, this\.now\(\)\)/g)).toBe(1);
    expect(countOf(undo, /run\.undo\(/g)).toBe(1);
    expect(codeOf(scene)).toMatch(/private readonly now = \(\): number => performance\.now\(\);/);
    // The stroke steps the run with the same clock, so a step and the undo after it compare.
    expect(codeOf(scene)).toMatch(/new StrokeController\(\s*run,[\s\S]*?this\.now,\s*\);/);
  });
});

describe('the ghost waits on every board but the first (e2e-audit-7)', () => {
  const scene = sourceOf('src/game/board/BoardScene.ts');
  const open = codeOf(bodyOf(scene, /\n  private open\(entrance: BoardOptions\['entrance'\]\): void \{/));

  it('open() sets the wait from the board, and shows the ghost at once only when it is zero', () => {
    expect(open).not.toBe('');
    expect(countOf(open, /this\.ghostWait = options\.ghost \? Math\.max\(0, options\.ghost\.afterIdleMs\) : 0;/g)).toBe(1);
    expect(countOf(open, /this\.showGhost\(\)/g)).toBe(1);
    expect(countOf(open, /if \(options\.ghost && this\.ghostWait === 0 && this\.accepting\) this\.showGhost\(\);/g)).toBe(1);
    expect(open.indexOf('this.ghostWait = options.ghost')).toBeLessThan(open.indexOf('this.showGhost()'));
  });
});
