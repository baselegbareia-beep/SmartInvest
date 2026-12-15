import { describe, expect, it } from 'vitest';
import { LevelRun, SLIP_GRACE_MS } from '../../../src/core/run';
import { CELEBRATE_AFTER, CELEBRATE_QUIET_MS, winPlan } from '../../../src/game/board/juice';
import { openLevel } from './helpers';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Timings of the board that live in single statements of the scene, which the unit tests cannot
 * run (see ./source.ts for why these read text):
 *
 *  - A tile taken back within SLIP_GRACE_MS of being drawn is a slip, not an undo. The run can
 *    only tell when the scene hands it the time of the undo; without it every Undo press and Z
 *    counts, and a clean line loses its third star (audit finding e2e-audit-3, mutant M03).
 *  - The ghost fingertip is shown at once only on a board whose wait is zero (the first board).
 *    On every other board it waits for the player to stop (audit finding e2e-audit-7, mutant M02).
 *  - The win's chord and vibration come at its resolution, R (winPlan, design Appendix C), when
 *    the comet has run the line: never with the last step, which only starts the win. `celebrated`
 *    follows on the wall clock, as long after R as the board's celebration asks (H14, H15).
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

describe('the win is heard at R, never at the last step (H14, H15)', () => {
  const scene = sourceOf('src/game/board/BoardScene.ts');
  const finish = codeOf(bodyOf(scene, /\n  private finish\(\): void \{/));
  const stepped = codeOf(bodyOf(scene, /\n  private stepped\([^)]*\): void \{/));
  const play = codeOf(bodyOf(scene, /\n  private playStep\([^)]*\): void \{/));

  /** The open 4 x 4 board played to its last step, as the stroke would: 16 tiles, keeper included. */
  function won(): LevelRun {
    const run = new LevelRun(openLevel());
    run.level.solution.slice(1).forEach((cell, i) => expect(run.step(cell, 1000 + 100 * i).ok).toBe(true));
    expect(run.complete).toBe(true);
    return run;
  }

  it('times a won line from its last step: R once the comet has run it, celebrated as long after as its board asks', () => {
    const run = won();
    expect(run.line.length).toBe(16);
    const plans = (['brief', 'watch', 'daily'] as const).map((mode) => winPlan(run.line.length, mode, false));
    expect(plans.map((plan) => plan.resolve)).toEqual([658, 658, 658]);
    expect(plans.map((plan) => plan.celebrated)).toEqual([658 + CELEBRATE_AFTER.brief, 658 + CELEBRATE_AFTER.watch, 658 + CELEBRATE_AFTER.daily]);
    expect(plans.map((plan) => plan.celebrated)).toEqual([1758, 1058, 1958]);
    expect(plans.map((plan) => plan.chord)).toEqual([null, null, 958]);
    // Quiet (reduced motion, minimal juice): at once, celebrated after 250 ms, tonight's chord after 300.
    const quiet = (['brief', 'watch', 'daily'] as const).map((mode) => winPlan(run.line.length, mode, true));
    expect(quiet.map((plan) => [plan.resolve, plan.celebrated, plan.chord])).toEqual([
      [0, CELEBRATE_QUIET_MS, null],
      [0, CELEBRATE_QUIET_MS, null],
      [0, CELEBRATE_QUIET_MS, 300],
    ]);
  });

  it('puts R well after the last step for any line that can be won', () => {
    for (let cells = 2; cells <= 49; cells++) expect(winPlan(cells, 'brief', false).resolve).toBeGreaterThanOrEqual(266);
  });

  it('the last step only starts the win: its own sound is a step, and finish() takes it from there', () => {
    expect(stepped).toMatch(/if \(effects\.complete\) this\.finish\(\);/);
    expect(play).not.toMatch(/\.win\(|\.chord\(|\.echo\(/);
  });

  it('takes every moment from winPlan, for the line as drawn and the way the board celebrates', () => {
    expect(finish).toMatch(/const quiet = this\.look\.juice === 'minimal' \|\| this\.look\.reduceMotion;\s*const plan = winPlan\(run\.line\.length, options\.celebration, quiet\);/);
  });

  it('sounds the chord and plays its vibration at R and only there', () => {
    expect(countOf(codeOf(scene), /sfx\.win\(/g)).toBe(1);
    expect(countOf(codeOf(scene), /haptics\.win\(/g)).toBe(1);
    expect(finish).toMatch(/const resolve = \(\): void => \{\s*guard\(\(\) => this\.deps\.sfx\.win\(stars, voicing\)\);\s*guard\(\(\) => this\.deps\.haptics\.win\(stars\)\);\s*\};/);
    expect(countOf(finish, /(?<![.\w])resolve\(\);/g)).toBe(2);
    expect(finish).toMatch(/this\.at\(plan\.resolve, \(\) => \{\s*resolve\(\);\s*this\.lighthouse\?\.ignite\(\);\s*this\.layer\?\.resolve\(\);\s*\}\);/);
    // A quiet win has no beat to wait for: lit, sounded and settled at once.
    expect(finish).toMatch(/if \(quiet\) \{\s*this\.layer\?\.setAllLit\(true\);\s*resolve\(\);\s*this\.lighthouse\?\.settle\(\);\s*this\.atWall\(plan\.chord, chord\);\s*\} else \{/);
  });

  it('plays a beat on the scene clock: never for null, at once for 0, later for any other', () => {
    const at = codeOf(bodyOf(scene, /\n  private at\(ms: number \| null, run: \(\) => void\): void \{/));
    expect(at).toMatch(/if \(ms === null\) return;\s*if \(ms <= 0\) run\(\);\s*else this\.beats\.push\(this\.time\.delayedCall\(ms, run\)\);/);
  });

  it('plays a beat on the wall clock only for the board that was won, and the next board, or the scene closing, clears it', () => {
    const wall = codeOf(bodyOf(scene, /\n  private atWall\(ms: number \| null, run: \(\) => void\): void \{/));
    expect(wall).toMatch(
      /if \(ms === null\) return;\s*const generation = this\.generation;\s*const timer = window\.setTimeout\(\(\) => \{\s*this\.wall = this\.wall\.filter\(\(other\) => other !== timer\);\s*if \(generation === this\.generation\) run\(\);\s*\}, ms\);\s*this\.wall\.push\(timer\);/,
    );
    const end = codeOf(bodyOf(scene, /\n  private endBeat\(\): void \{/));
    expect(end).toMatch(/for \(const timer of this\.wall\) window\.clearTimeout\(timer\);\s*this\.wall = \[\];/);
  });

  it('sends celebrated on the wall clock at plan.celebrated, and only for the board that was won', () => {
    expect(finish).toMatch(/this\.atWall\(plan\.celebrated, \(\) => this\.emitter\.emit\('celebrated', undefined\)\);/);
    expect(countOf(codeOf(scene), /emit\('celebrated'/g)).toBe(1);
  });

  it("rings a quiet win's lanterns together on the wall clock: tonight's island comes with celebrated, before the chord, and puts the scene to sleep", () => {
    // Quiet on tonight's puzzle: celebrated (and with it the island, src/app beginInterlude) at 250 ms, the chord at 300.
    const quiet = winPlan(16, 'daily', true);
    expect(quiet.celebrated).toBeLessThan(quiet.chord ?? 0);
    expect(finish).toMatch(/const chord = \(\): void => guard\(\(\) => this\.deps\.sfx\.chord\(lanterns\)\);/);
    expect(countOf(finish, /this\.atWall\(plan\.chord, chord\);/g)).toBe(1);
    // A full win's chord keeps to the scene's clock with the pools it swells with, long before celebrated (R + 300, R + 1300).
    const full = winPlan(16, 'daily', false);
    expect(full.chord).toBeLessThan(full.celebrated);
    expect(finish).toMatch(/\} else \{[^]*this\.at\(plan\.chord, chord\);\s*this\.at\(plan\.swell, \(\) => this\.layer\?\.swellPools\(\)\);\s*\}/);
    expect(countOf(codeOf(scene), /sfx\.chord\(/g)).toBe(1);
  });
});
