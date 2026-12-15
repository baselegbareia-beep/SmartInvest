import { describe, expect, it } from 'vitest';
import type { ComputeHint } from '../../../src/contracts/levels';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { computeHint } from '../../../src/core/hint';
import { isSolution } from '../../../src/core/rules';
import type { LevelRun } from '../../../src/core/run';
import type { Hint, Level } from '../../../src/core/types';
import packFile from '../../../src/data/first-nights.json';
import {
  GHOST_ALPHA,
  GHOST_FADE_IN_MS,
  GHOST_FADE_OUT_MS,
  GHOST_HOLD_MS,
  GHOST_REST_MS,
  GHOST_TILE_MS,
  PREVIEW_ALPHA,
  PREVIEW_FADE_MS,
  PREVIEW_HOLD_MS,
  enteredAgo,
  ghostLoopMs,
  ghostPlace,
  ghostRoute,
  previewAlpha,
  previewScale,
  trailAlpha,
} from '../../../src/game/board/ghost';
import { metricsFor } from '../../../src/game/board/layout';
import { GHOST_RADIUS, ghostPainter, lightTone, previewPainter, trailPainter } from '../../../src/game/board/paint';
import type { PaintLook } from '../../../src/game/board/paint';
import { paletteFor } from '../../../src/game/palette';
import { rgba } from '../../../src/game/shared/color';
import { recordingContext } from '../game-island/recordingContext';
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

describe('the ghost is the keeper\'s lamp (H5)', () => {
  const layer = sourceOf('src/game/board/BoardLayer.ts');
  const advance = codeOf(bodyOf(layer, /\n  private advanceGhost\(dt: number\): void \{/));
  const previews = codeOf(bodyOf(layer, /\n  private showPreviews\(route: number\[\], stepped: boolean\): void \{/));
  const addPreview = codeOf(bodyOf(layer, /\n  private addPreview\(cell: number\): Image \{/));
  const setGhost = codeOf(bodyOf(layer, /\n  setGhost\(route: number\[\] \| null\): void \{/));

  it('keeps its pace and its loop: 250 ms a tile, then a hold, a fade and a rest', () => {
    expect([GHOST_TILE_MS, GHOST_FADE_IN_MS, GHOST_HOLD_MS, GHOST_FADE_OUT_MS, GHOST_REST_MS]).toEqual([250, 220, 650, 320, 450]);
    expect(ghostLoopMs(9)).toBe(8 * 250 + 650 + 320 + 450);
    expect(ghostPlace(9, 0, false)).toEqual({ at: 0, alpha: 0 });
    expect(ghostPlace(9, 110, false).alpha).toBeCloseTo(0.5, 9);
    expect(ghostPlace(9, 1100, false)).toEqual({ at: 4.4, alpha: 1 });
    // On the last tile it holds, then fades out, then rests unseen.
    expect(ghostPlace(9, 2000 + 650, false)).toEqual({ at: 8, alpha: 1 });
    expect(ghostPlace(9, 2000 + 650 + 160, false).alpha).toBeCloseTo(0.5, 9);
    expect(ghostPlace(9, 2000 + 650 + 320 + 10, false).alpha).toBe(0);
  });

  it('with reduced motion it shows on one tile after another, without a trail', () => {
    expect(ghostPlace(9, 1100, true).at).toBe(4);
    expect(ghostPlace(9, 1249, true).at).toBe(4);
    expect(ghostPlace(9, 1250, true).at).toBe(5);
    expect(advance).toMatch(/const stepped = this\.look\.reduceMotion;/);
    expect(advance).toMatch(/const show = !stepped && behind >= 0 && alpha > 0;/);
  });

  it('the orb shows at 0.9 at most; its trail fades from 0.30 at the newest dot to 0.05 at the oldest', () => {
    expect(GHOST_ALPHA).toBe(0.9);
    expect(advance).toMatch(/this\.ghost\.setVisible\(alpha > 0\)\.setAlpha\(GHOST_ALPHA \* alpha\);/);
    expect(trailAlpha(0, 9)).toBeCloseTo(0.3, 9);
    expect(trailAlpha(8, 9)).toBeCloseTo(0.05, 9);
    for (let i = 1; i < 9; i++) expect(trailAlpha(i, 9)).toBeLessThan(trailAlpha(i - 1, 9));
    expect(advance).toMatch(/dot\.setAlpha\(alpha \* trailAlpha\(i, this\.ghostTrail\.length\)\);/);
  });

  /** Every frame of `loops` loops of the ghost over `tiles` tiles, 16 ms apart, as the layer plays them. */
  function frames(tiles: number, loops: number): number[] {
    const whole = ghostLoopMs(tiles);
    const times: number[] = [];
    let time = 0;
    for (let i = 0; i < Math.ceil((loops * whole) / 16); i++) {
      times.push(time);
      time = (time + 16) % whole;
    }
    return times;
  }

  it('raises a glow over a lantern once each loop, as the ghost enters its tile, and takes it away 550 ms later', () => {
    for (const stepped of [false, true]) {
      const shown = frames(9, 3).map((time) => previewAlpha(enteredAgo(3, time, stepped)));
      const rises = shown.filter((alpha, i) => alpha > 0 && (i === 0 || shown[i - 1] === 0)).length;
      expect(rises, stepped ? 'stepping' : 'gliding').toBe(3);
      expect(Math.max(...shown)).toBe(PREVIEW_ALPHA);
    }
    // Gliding, it enters half way from the tile before; stepping, when it shows on the tile.
    expect(enteredAgo(3, 2.5 * GHOST_TILE_MS, false)).toBe(0);
    expect(enteredAgo(3, 3 * GHOST_TILE_MS, true)).toBe(0);
    expect(previewAlpha(-1)).toBe(0);
    expect(previewAlpha(60)).toBeCloseTo(PREVIEW_ALPHA / 2, 9);
    expect(previewAlpha(PREVIEW_HOLD_MS)).toBe(PREVIEW_ALPHA);
    expect(previewAlpha(PREVIEW_HOLD_MS + PREVIEW_FADE_MS / 2)).toBeCloseTo(PREVIEW_ALPHA / 2, 9);
    expect(PREVIEW_HOLD_MS + PREVIEW_FADE_MS).toBe(550);
    expect(previewAlpha(550)).toBe(0);
    expect(PREVIEW_ALPHA).toBe(0.55);
  });

  it('the glow grows from 0.8 to its size as it rises, and does not grow with reduced motion', () => {
    expect(previewScale(0, false)).toBeCloseTo(0.8, 9);
    expect(previewScale(60, false)).toBeCloseTo(0.9, 9);
    expect(previewScale(120, false)).toBe(1);
    expect(previewScale(400, false)).toBe(1);
    for (const age of [0, 60, 400]) expect(previewScale(age, true)).toBe(1);
  });

  it('a glow rises over unlit lanterns only, never over the head the ghost starts from', () => {
    expect(previews).toMatch(/for \(let i = 1; i < route\.length; i\+\+\) \{/);
    expect(previews).toMatch(/if \(lantern < 0\) continue;/);
    expect(previews).toMatch(/const alpha = this\.litNow\[lantern\] \? 0 : previewAlpha\(age\);/);
    expect(advance).toMatch(/this\.showPreviews\(route, stepped\);/);
  });

  it('never changes the run or the lantern: the glow is a sprite of its own over the pane, under the ghost', () => {
    for (const body of [previews, addPreview]) {
      expect(body).not.toMatch(/this\.lit\[|setFrame|setTexture|this\.litNow\[[^\]]*\] =|this\.run\.(?!board\.lanternIndex)|light\(|sfx|lighthouse/);
    }
    expect(addPreview).toMatch(/this\.cy\(cell\) - PANE_RISE \* this\.m\.tile, this\.atlas\.sheet, FRAME\.preview\)/);
    expect(addPreview).toMatch(/glow\.setBlendMode\(Phaser\.BlendModes\.ADD\)\.setVisible\(false\);/);
    expect(addPreview).toMatch(/this\.topBox\.addAt\(glow, 0\);/);
  });

  it('is painted warm, never tinted: the orb, its trail and the glow over a lantern go from #fff4de through the glass', () => {
    const glass = 0xffc56b;
    const look = (highContrast: boolean): PaintLook => ({ palette: paletteFor(highContrast), glass, highContrast, m: metricsFor(120, 2, highContrast) });
    const painted = (paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w: number) => {
      const { ctx, ops } = recordingContext(w, w);
      paint(ctx, w, w);
      return ops;
    };
    const stopsOf = (ops: ReturnType<typeof painted>) =>
      (ops.find((op) => op.op === 'set' && op.name === 'fillStyle') as { value: { args: number[]; stops: [number, string][] } }).value;
    const hot = rgba(0xfff4de);
    const tone = lightTone(glass);

    const orb = stopsOf(painted(ghostPainter(look(false)), 68));
    expect(orb.args[5]).toBeCloseTo(120 * GHOST_RADIUS, 9);
    expect(orb.stops).toEqual([[0, hot], [0.45, rgba(tone, 0.8)], [1, rgba(tone, 0)]]);
    // High contrast rings the orb, so that it reads without its glow.
    expect(painted(ghostPainter(look(true)), 68).filter((op) => op.op === 'call' && op.name === 'stroke')).toHaveLength(1);

    // A puff of the trail: mostly the light tone (a whiter puff reads grey on the stone), out to the glass.
    expect(stopsOf(painted(trailPainter(look(false)), 36)).stops).toEqual([[0, hot], [0.25, rgba(tone)], [0.6, rgba(glass, 0.5)], [1, rgba(glass, 0)]]);
    // The glow over a lantern: light and nothing more, no rays and no frame.
    const glow = painted(previewPainter(look(false)), 66);
    expect(stopsOf(glow).stops).toEqual([[0, hot], [0.4, rgba(tone, 0.6)], [1, rgba(glass, 0)]]);
    expect(glow.filter((op) => op.op === 'call' && (op.name === 'stroke' || op.name === 'fill'))).toEqual([]);
  });

  it('puts every glow away with the ghost, and when the ghost takes a new route', () => {
    expect(setGhost).toMatch(/for \(const dot of this\.ghostTrail\) dot\.setVisible\(false\);\s*this\.hidePreviews\(\);/);
    expect(setGhost).toMatch(/this\.hidePreviews\(\);\s*this\.ghostRoute = route;\s*this\.ghostTime = 0;/);
  });
});
