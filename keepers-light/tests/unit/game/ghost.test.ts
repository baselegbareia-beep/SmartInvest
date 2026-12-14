import { describe, expect, it } from 'vitest';
import type { ComputeHint } from '../../../src/contracts/levels';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { computeHint } from '../../../src/core/hint';
import { isSolution } from '../../../src/core/rules';
import type { LevelRun } from '../../../src/core/run';
import type { Hint, Level } from '../../../src/core/types';
import packFile from '../../../src/data/first-nights.json';
import { ghostRoute } from '../../../src/game/board/ghost';
import { openLevel, runOf } from './helpers';
import { bodyOf, codeOf, countOf, sourceOf } from './source';

/**
 * Review finding playtest-1 (results/review-playtest.md): the ghost fingertip came only while the
 * player's line was a beginning of the one reference solution. A newcomer whose line had left it,
 * on a first-night board with no button and no caption, was shown nothing, for as long as they
 * waited. The ghost now starts from the player's own line: on along a way to finish, or back to
 * the last tile from which there is one.
 */

const PACK = (packFile as { boards: PackedLevel[] }).boards.map(unpackLevel);

/** The second first-night board as it was when the finding was made: K on 4, lanterns on 8 and 11. */
const OLD_SECOND: Level = unpackLevel({
  id: 'ftue-2',
  w: 4,
  h: 4,
  rows: ['....', 'K~~.', 'o..o', '....'],
  sol: 'NEEESSSWNWSWN',
  seed: 9,
  grade: [0, 12, 176, 200, 5, 0, 9, 100, 100],
});

/** A hint that must not be asked for. */
const noSearch: ComputeHint = () => {
  throw new Error('the search was asked although the line is on the reference line');
};

/** A hint that answers what it is told and writes down what it was asked. */
function scripted(answer: Hint | null): { hint: ComputeHint; asked: { run: LevelRun; steps: number }[] } {
  const asked: { run: LevelRun; steps: number }[] = [];
  return {
    asked,
    hint: (run, steps) => {
      asked.push({ run, steps });
      return answer;
    },
  };
}

describe('ghostRoute: on the reference line', () => {
  it('traces the whole reference line on an untouched board, keeper first, without a search', () => {
    for (const level of [PACK[0]!, PACK[1]!, PACK[2]!, OLD_SECOND, openLevel()]) {
      const run = runOf(level);
      expect(ghostRoute(run, noSearch), level.id).toEqual(level.solution);
    }
  });

  it('goes on along the reference line from the head while the line follows it', () => {
    const level = PACK[1]!;
    for (const drawn of [2, 5, level.solution.length - 1]) {
      const run = runOf(level, level.solution.slice(0, drawn));
      const route = ghostRoute(run, noSearch);
      expect(route).toEqual(level.solution.slice(drawn - 1));
      expect(route?.[0]).toBe(run.line.head);
    }
  });

  it('answers with the real search by default, and still needs none here', () => {
    const level = PACK[2]!;
    expect(ghostRoute(runOf(level))).toEqual(level.solution);
  });
});

describe('ghostRoute: on another line that can still be finished', () => {
  it('goes on from the head along a way that lights the board', () => {
    // The new second board: every walk finishes, and each of the other three first steps leaves the reference line.
    const level = PACK[1]!;
    const run0 = runOf(level);
    const others = run0.line.legalMoves().filter((cell) => cell !== level.solution[1]);
    expect(others).toHaveLength(3);
    for (const first of others) {
      const run = runOf(level, [level.start, first]);
      const route = ghostRoute(run);
      expect(route?.[0], `via ${first}`).toBe(first);
      expect(isSolution(level, [...run.line.path, ...(route ?? []).slice(1)]), `via ${first}`).toBe(true);
    }
  });

  it('does so on the old second board after the one step down that used to leave the player alone', () => {
    const run = runOf(OLD_SECOND, [4, 8]);
    const route = ghostRoute(run);
    expect(route).toEqual([8, 12, 13, 9, 10, 14, 15, 11, 7, 3, 2, 1, 0]);
    expect(isSolution(OLD_SECOND, [4, ...(route ?? [])])).toBe(true);
  });

  it('asks the hint for every tile that is left, and puts the head before its answer', () => {
    const run = runOf(openLevel(), [0, 4]);
    const { hint, asked } = scripted({ kind: 'forward', cells: [8, 12, 13] });
    expect(ghostRoute(run, hint)).toEqual([4, 8, 12, 13]);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.run).toBe(run);
    expect(asked[0]?.steps).toBe(16);
  });
});

describe('ghostRoute: on a line that cannot be finished', () => {
  it("goes back along the line to the last tile from which it can be: the reviewer's line on the old second board", () => {
    // Down onto the lantern, across to the other: 4,8 can be finished, 4,8,9 cannot.
    const run = runOf(OLD_SECOND, [4, 8, 9, 10, 11]);
    expect(ghostRoute(run)).toEqual([11, 10, 9, 8]);
    // And from the dead end the reviewer then walked into.
    const stuck = runOf(OLD_SECOND, [4, 8, 9, 10, 11, 15, 14, 13, 12]);
    expect(stuck.stuck).toBe(true);
    expect(ghostRoute(stuck)).toEqual([12, 13, 14, 15, 11, 10, 9, 8]);
  });

  it('ends on the tile the hint says to keep, which is where a drag back has to stop', () => {
    const run = runOf(OLD_SECOND, [4, 8, 9, 10, 11]);
    const told = computeHint(run, 3);
    expect(told).toMatchObject({ kind: 'step_back', keepLength: 2 });
    const route = ghostRoute(run) ?? [];
    expect(route[route.length - 1]).toBe(run.line.path[2 - 1]);
    // From there the line can be finished, and one tile further along it cannot.
    expect(computeHint(runOf(OLD_SECOND, [4, 8]), 3)?.kind).toBe('forward');
    expect(computeHint(runOf(OLD_SECOND, [4, 8, 9]), 3)?.kind).toBe('step_back');
  });

  it('goes back to the keeper when the first step was the wrong one (the third first-night board)', () => {
    const level = PACK[2]!;
    const run = runOf(level, [4, 5, 1]);
    expect(run.stuck).toBe(true);
    expect(ghostRoute(run)).toEqual([1, 5, 4]);
    expect(ghostRoute(runOf(level, [4, 5, 6, 7, 11]))).toEqual([11, 7, 6, 5, 4]);
  });

  it('turns the tiles to keep into the way back, whatever number the hint gives', () => {
    // Down first: off the snake that is this board's reference line.
    const run = runOf(openLevel(), [0, 4, 5, 6, 7]);
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 3, cells: [9] }).hint)).toEqual([7, 6, 5]);
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 1, cells: [1] }).hint)).toEqual([7, 6, 5, 4, 0]);
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 0, cells: [] }).hint)).toEqual([7, 6, 5, 4, 0]);
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 4.9, cells: [] }).hint)).toEqual([7, 6]);
  });
});

describe('ghostRoute: nothing to show', () => {
  it('is null on a lit board, and the hint is not asked', () => {
    const level = PACK[0]!;
    expect(ghostRoute(runOf(level, level.solution), noSearch)).toBeNull();
  });

  it('is null when the hint has no way to show: no answer, no tile on, nothing to step back over', () => {
    const run = runOf(openLevel(), [0, 4]);
    expect(ghostRoute(run, scripted(null).hint)).toBeNull();
    expect(ghostRoute(run, scripted({ kind: 'forward', cells: [] }).hint)).toBeNull();
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 2, cells: [] }).hint)).toBeNull();
    expect(ghostRoute(run, scripted({ kind: 'step_back', keepLength: 9, cells: [] }).hint)).toBeNull();
  });

  it('never changes the run it reads', () => {
    for (const path of [[4], [4, 8], [4, 8, 9, 10, 11]]) {
      const run = runOf(OLD_SECOND, path);
      const before = JSON.stringify(run.snapshot());
      ghostRoute(run);
      expect(JSON.stringify(run.snapshot())).toBe(before);
      expect(run.line.path).toEqual(path);
    }
  });
});

/**
 * The scene cannot run without the engine, so the statements that make it use the function are
 * read as text (see ./source.ts).
 */
describe('where the ghost is wired in (playtest-1)', () => {
  const scene = sourceOf('src/game/board/BoardScene.ts');
  const show = codeOf(bodyOf(scene, /\n  private showGhost\(\): void \{/));

  it('showGhost takes its route from ghostRoute and hands it to the layer', () => {
    expect(codeOf(scene)).toMatch(/import \{ ghostRoute \} from '\.\/ghost';/);
    expect(countOf(show, /const route = ghostRoute\(run\);/g)).toBe(1);
    expect(countOf(show, /this\.layer\.setGhost\(route\);/g)).toBe(1);
    expect(countOf(show, /setGhost\(/g)).toBe(1);
  });

  it('the scene no longer compares the line with the reference solution itself', () => {
    expect(codeOf(scene)).not.toMatch(/\.solution\b/);
  });

  it('a board without a route does not search again on every frame', () => {
    expect(show).toMatch(/if \(route\) \{[\s\S]*\} else \{\s*this\.ghostIdle = 0;\s*this\.ghostWait = Math\.max\(this\.ghostWait, GHOST_RETURN_MS\);\s*\}/);
  });

  it('the waits are as they were: the idle wait, the longer one after a move, and never during a stroke', () => {
    const wait = codeOf(bodyOf(scene, /\n  private waitForGhost\(delta: number\): void \{/));
    expect(wait).toMatch(/if \(this\.stroke\?\.down\) return;/);
    expect(wait).toMatch(/if \(this\.ghostIdle >= this\.ghostWait\) this\.showGhost\(\);/);
    const rest = codeOf(bodyOf(scene, /\n  private restGhost\(\): void \{/));
    expect(rest).toMatch(/this\.ghostWait = Math\.max\(ghost\.afterIdleMs, GHOST_RETURN_MS\);/);
    expect(rest).toMatch(/this\.layer\?\.setGhost\(null\);/);
    const down = codeOf(bodyOf(scene, /\n  pointerDown\(x: number, y: number\): void \{/));
    expect(down.indexOf('this.restGhost();')).toBeGreaterThan(-1);
    expect(down.indexOf('this.restGhost();')).toBeLessThan(down.indexOf('this.stroke.press('));
  });
});
