import type { PopEffects, StepEffects, Verdict } from '../../../src/core/rules';
import { isSolution } from '../../../src/core/rules';
import { LevelRun } from '../../../src/core/run';
import type { UndoSource } from '../../../src/core/run';
import type { BridgeAxis, Level, MirrorKind } from '../../../src/core/types';
import type { BoardLayout } from '../../../src/game/board/layout';
import type { StrokeSink } from '../../../src/game/board/stroke';

/** A level from the parts that matter to a test. The reference solution must be valid. */
export function makeLevel(parts: {
  w: number;
  h: number;
  land?: number[];
  start: number;
  solution: number[];
  lanterns?: number[];
  mirrors?: { cell: number; kind: MirrorKind }[];
  bridges?: { cell: number; axis: BridgeAxis }[];
  fog?: number[];
}): Level {
  const land = parts.land ?? new Array<number>(parts.w * parts.h).fill(1);
  const level: Level = {
    id: 'test',
    w: parts.w,
    h: parts.h,
    land,
    start: parts.start,
    lanterns: parts.lanterns ?? [],
    mirrors: parts.mirrors ?? [],
    bridges: parts.bridges ?? [],
    fog: parts.fog ?? [],
    solution: parts.solution,
    seed: 1,
    grade: {
      tier: 'gentle',
      difficulty: 0,
      casualWins: 200,
      playouts: 200,
      carefulWins: 100,
      thumbWins: 100,
      solutions: 1,
      solutionsCapped: false,
      forcedSteps: 0,
      cells: land.filter((v) => v === 1).length,
    },
  };
  if (!isSolution(level, level.solution)) throw new Error('The test level has an invalid reference solution');
  return level;
}

/** 4 x 4, all land, keeper in the top-left corner, solved by a snake. Cells: row y, column x = y * 4 + x. */
export function openLevel(): Level {
  return makeLevel({
    w: 4,
    h: 4,
    start: 0,
    solution: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12],
  });
}

/** Tiles of 100 pixels with cell 0 at the origin, so the centre of cell (x, y) is (100x + 50, 100y + 50). */
export function gridLayout(w: number, h: number): BoardLayout {
  return { dpr: 1, w, h, tile: 100, x: 0, y: 0 };
}

export function centre(layout: BoardLayout, cell: number): { x: number; y: number } {
  return {
    x: layout.x + (cell % layout.w) * layout.tile + layout.tile / 2,
    y: layout.y + Math.floor(cell / layout.w) * layout.tile + layout.tile / 2,
  };
}

export type Heard =
  | { kind: 'step'; cell: number; batch: number }
  | { kind: 'undo'; removed: number[]; source: UndoSource }
  | { kind: 'refused'; cell: number; reason: string | null }
  | { kind: 'nudge'; cell: number };

/** A sink that writes down everything it hears. */
export function recorder(): { sink: StrokeSink; heard: Heard[] } {
  const heard: Heard[] = [];
  const sink: StrokeSink = {
    stepped(effects: StepEffects, batch: number): void {
      heard.push({ kind: 'step', cell: effects.cell, batch });
    },
    undone(removed: PopEffects[], source: UndoSource): void {
      heard.push({ kind: 'undo', removed: removed.map((r) => r.cell), source });
    },
    refused(cell: number, verdict: Verdict): void {
      heard.push({ kind: 'refused', cell, reason: verdict.reason });
    },
    nudged(cell: number): void {
      heard.push({ kind: 'nudge', cell });
    },
  };
  return { sink, heard };
}

export function runOf(level: Level, path?: number[]): LevelRun {
  const run = new LevelRun(level);
  if (path) {
    for (const cell of path.slice(1)) {
      if (!run.step(cell).ok) throw new Error(`The test path is illegal at ${cell}`);
    }
  }
  return run;
}

/**
 * A clock for tests that are not about time: every reading is a second after the one before, so
 * no undo is ever taken for a slip of the finger (run.ts forgives only 0.8 s).
 */
export function slowClock(): () => number {
  let ms = 0;
  return () => (ms += 1000);
}

/** A clock that stands still until the test moves it. */
export function handClock(): { now: () => number; ms: number } {
  const clock = { ms: 0, now: () => clock.ms };
  return clock;
}
