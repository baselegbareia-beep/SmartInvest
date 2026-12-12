import { describe, expect, it } from 'vitest';
import { CLEAN_LINE_MAX_UNDOS_FOR_TWO_STARS, FORGIVEN_SLIPS, LevelRun, SLIP_GRACE_MS } from '../../../src/core/run';
import { drawn } from './helpers';

//  K . .      cells 0 1 2
//  . . .            3 4 5
const level = drawn(['K..', '...'], { sol: 'EESWW', id: 'run-test' });
const SOLUTION = [0, 1, 2, 5, 4, 3];

function runThrough(run: LevelRun, cells: number[]): void {
  for (const cell of cells) expect(run.step(cell).ok).toBe(true);
}

describe('LevelRun steps', () => {
  it('starts on the keeper with one attempt and nothing counted', () => {
    const run = new LevelRun(level);
    expect(run.line.path).toEqual([0]);
    expect([run.moves, run.undos, run.hints, run.attempts]).toEqual([0, 0, 0, 1]);
    expect(run.started).toBe(false);
    expect(run.progress).toBe(0);
    expect(run.lanterns).toBe(0);
  });

  it('counts every tile the line grows by and refuses illegal steps without changing anything', () => {
    const run = new LevelRun(level);
    const refused = run.step(5);
    expect(refused).toMatchObject({ ok: false, cell: 5 });
    if (!refused.ok) expect(refused.verdict.reason).toBe('far');
    expect(run.moves).toBe(0);
    runThrough(run, [1, 2]);
    expect(run.moves).toBe(2);
    expect(run.started).toBe(true);
    expect(run.progress).toBeCloseTo(0.4);
  });

  it('completes on the last tile and then accepts neither steps nor undos', () => {
    const run = new LevelRun(level);
    runThrough(run, SOLUTION.slice(1));
    expect(run.complete).toBe(true);
    expect(run.progress).toBe(1);
    expect(run.step(4).ok).toBe(false);
    expect(run.undo('button')).toBeNull();
    expect(run.rewindTo(1)).toEqual([]);
    expect(run.restart()).toEqual([]);
    expect(run.line.length).toBe(6);
  });

  it('reports a stuck line', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 4, 3]);
    expect(run.stuck).toBe(true);
    expect(run.complete).toBe(false);
  });
});

describe('LevelRun undo counting', () => {
  it('counts each press of the button or key once', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5]);
    expect(run.undo('button')).toMatchObject({ cell: 5 });
    expect(run.undo('key')).toMatchObject({ cell: 2 });
    expect(run.undos).toBe(2);
    expect(run.moves).toBe(3);
  });

  it('counts one continuous backward drag once, however many tiles it removes', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5, 4]);
    run.undo('drag');
    run.undo('drag');
    run.undo('drag');
    expect(run.undos).toBe(1);
    expect(run.line.path).toEqual([0, 1]);
  });

  it('counts a new backward drag after the line has moved forward again', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5]);
    run.undo('drag');
    run.undo('drag');
    runThrough(run, [2]);
    run.undo('drag');
    expect(run.undos).toBe(2);
  });

  it('lifting the finger ends a backward drag: the next one counts again, and without the lift it would not', () => {
    const lifted = new LevelRun(level);
    runThrough(lifted, [1, 2, 5, 4]);
    lifted.undo('drag');
    lifted.endDrag();
    lifted.undo('drag');
    expect(lifted.undos).toBe(2);

    const held = new LevelRun(level);
    runThrough(held, [1, 2, 5, 4]);
    held.undo('drag');
    held.undo('drag');
    expect(held.undos).toBe(1);
  });

  it('a button press ends the open drag, so the next drag counts again', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5, 4]);
    run.undo('drag');
    run.undo('button');
    run.undo('drag');
    expect(run.undos).toBe(3);
  });

  it('counts a tap on an earlier tile (rewindTo) once and returns the removed tiles last first', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5, 4]);
    const removed = run.rewindTo(2);
    expect(removed.map((r) => r.cell)).toEqual([4, 5, 2]);
    expect(run.undos).toBe(1);
    expect(run.line.path).toEqual([0, 1]);
    expect(run.rewindTo(2)).toEqual([]);
    expect(run.undos).toBe(1);
  });

  it('never rewinds past the keeper', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2]);
    run.rewindTo(0);
    expect(run.line.path).toEqual([0]);
  });

  it('counts a restart once if the line had left the keeper, and not at all otherwise', () => {
    const run = new LevelRun(level);
    expect(run.restart()).toEqual([]);
    expect([run.undos, run.attempts]).toEqual([0, 1]);
    runThrough(run, [1, 2, 5]);
    expect(run.restart().length).toBe(3);
    expect([run.undos, run.attempts]).toEqual([1, 2]);
  });

  it('returns null when there is nothing to undo', () => {
    const run = new LevelRun(level);
    expect(run.undo('button')).toBeNull();
    expect(run.undos).toBe(0);
  });
});

describe('LevelRun slips of the finger', () => {
  it('forgives taking back the tile just drawn within the grace time: no undo, no new attempt, still three stars', () => {
    const run = new LevelRun(level);
    expect(run.step(1, 1000).ok).toBe(true);
    expect(run.undo('drag', 1000 + SLIP_GRACE_MS)).toMatchObject({ cell: 1 });
    expect([run.undos, run.attempts, run.moves]).toEqual([0, 1, 1]);
    expect(run.line.path).toEqual([0]);
    expect(run.stars()).toBe(3);
  });

  it('counts the undo once the grace time has passed', () => {
    const run = new LevelRun(level);
    run.step(1, 1000);
    run.undo('drag', 1000 + SLIP_GRACE_MS + 1);
    expect([run.undos, run.attempts]).toEqual([1, 2]);
  });

  it('forgives only the newest tile: the next step back counts', () => {
    const run = new LevelRun(level);
    run.step(1, 1000);
    run.step(2, 1100);
    run.undo('drag', 1200);
    expect(run.undos).toBe(0);
    run.undo('drag', 1250);
    expect(run.undos).toBe(1);
    expect(run.line.path).toEqual([0]);
  });

  it('forgives a slip from any source, and a slip ends an open backward drag', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2, 5]);
    run.undo('drag');
    expect(run.undos).toBe(1);
    run.step(5, 2000);
    run.undo('button', 2100);
    expect(run.undos).toBe(1);
    run.step(5, 3000);
    run.undo('drag', 3100);
    run.undo('drag', 3200);
    expect(run.undos).toBe(2);
  });

  it('forgives nothing when either time is missing or the clock ran backwards', () => {
    const untimedStep = new LevelRun(level);
    untimedStep.step(1);
    untimedStep.undo('button', 5);
    expect(untimedStep.undos).toBe(1);

    const untimedUndo = new LevelRun(level);
    untimedUndo.step(1, 1000);
    untimedUndo.undo('button');
    expect(untimedUndo.undos).toBe(1);

    const backwards = new LevelRun(level);
    backwards.step(1, 1000);
    backwards.undo('button', 900);
    expect(backwards.undos).toBe(1);
  });

  it('forgives only so many slips on one board: after that a quick step back is an undo', () => {
    const run = new LevelRun(level);
    let now = 1000;
    for (let i = 0; i < FORGIVEN_SLIPS; i++) {
      run.step(1, now);
      run.undo('drag', now + 100);
      run.endDrag();
      now += 1000;
    }
    expect([run.slips, run.undos, run.attempts, run.stars()]).toEqual([FORGIVEN_SLIPS, 0, 1, 3]);

    run.step(1, now);
    run.undo('drag', now + 100);
    expect([run.slips, run.undos, run.attempts, run.stars()]).toEqual([FORGIVEN_SLIPS, 1, 2, 2]);
  });

  it('a restart does not hand the forgiven slips back', () => {
    const run = new LevelRun(level);
    for (let i = 0; i < FORGIVEN_SLIPS; i++) {
      run.step(1, 1000 * i);
      run.undo('button', 1000 * i + 50);
    }
    runThrough(run, [1, 2]);
    run.restart();
    expect(run.undos).toBe(1);
    run.step(3, 9000);
    run.undo('button', 9050);
    expect(run.undos).toBe(2);
  });

  it('keeps the count of forgiven slips in the snapshot, and leaves it out while there are none', () => {
    const run = new LevelRun(level);
    expect('slips' in run.snapshot()).toBe(false);
    run.step(1, 1000);
    run.undo('drag', 1100);
    run.step(1, 2000);
    expect(run.snapshot().slips).toBe(1);

    const restored = new LevelRun(level, run.snapshot());
    expect(restored.slips).toBe(1);
    expect(new LevelRun(level, { ...run.snapshot(), slips: -4 }).slips).toBe(0);
    expect(new LevelRun(level, { ...run.snapshot(), slips: Number.NaN }).slips).toBe(0);
  });

  it('a tap on an earlier tile is never a slip, and uses up the time of the last step', () => {
    const run = new LevelRun(level);
    run.step(1, 1000);
    run.step(2, 1010);
    run.step(5, 1020);
    run.rewindTo(3);
    expect(run.undos).toBe(1);
    run.undo('button', 1030);
    expect(run.undos).toBe(2);
  });
});

describe('LevelRun attempts', () => {
  it('adds one each time the line is sent all the way back to the keeper', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2]);
    run.undo('button');
    expect(run.attempts).toBe(1);
    run.undo('button');
    expect(run.attempts).toBe(2);
    runThrough(run, [3]);
    run.undo('drag');
    expect(run.attempts).toBe(3);
    runThrough(run, [1, 2]);
    run.rewindTo(1);
    expect(run.attempts).toBe(4);
  });
});

describe('LevelRun stars', () => {
  it('gives three stars for a clean line', () => {
    const run = new LevelRun(level);
    runThrough(run, SOLUTION.slice(1));
    expect(run.stars()).toBe(3);
  });

  it('gives two stars for up to three undos and one star beyond', () => {
    const run = new LevelRun(level);
    for (let i = 0; i < CLEAN_LINE_MAX_UNDOS_FOR_TWO_STARS; i++) {
      runThrough(run, [1]);
      run.undo('button');
    }
    expect(run.stars()).toBe(2);
    runThrough(run, [1]);
    run.undo('button');
    expect(run.undos).toBe(4);
    expect(run.stars()).toBe(1);
  });

  it('gives one star once a hint was shown, and does not count hints after completion', () => {
    const run = new LevelRun(level);
    run.noteHint();
    runThrough(run, SOLUTION.slice(1));
    expect(run.stars()).toBe(1);
    run.noteHint();
    expect(run.hints).toBe(1);
  });
});

describe('LevelRun time, snapshots and review', () => {
  it('counts play time only between the first move and completion', () => {
    const run = new LevelRun(level);
    run.tick(500);
    expect(run.activeMs).toBe(0);
    runThrough(run, [1]);
    run.tick(400);
    run.tick(-50);
    expect(run.activeMs).toBe(400);
    runThrough(run, SOLUTION.slice(2));
    run.tick(1000);
    expect(run.activeMs).toBe(400);
  });

  it('restores a snapshot of the same level and ignores one of another level', () => {
    const run = new LevelRun(level);
    runThrough(run, [1, 2]);
    run.undo('button');
    run.noteHint();
    run.tick(1234.4);
    const snapshot = run.snapshot();
    expect(snapshot).toEqual({ levelId: 'run-test', path: [0, 1], undos: 1, hints: 1, attempts: 1, moves: 2, activeMs: 1234 });

    const restored = new LevelRun(level, snapshot);
    expect(restored.line.path).toEqual([0, 1]);
    expect([restored.moves, restored.undos, restored.hints, restored.attempts, restored.activeMs]).toEqual([2, 1, 1, 1, 1234]);

    const other = new LevelRun(level, { ...snapshot, levelId: 'something-else' });
    expect(other.line.path).toEqual([0]);
    expect(other.moves).toBe(0);
  });

  it('a snapshot with an illegal path restores as far as it is legal', () => {
    const run = new LevelRun(level, { levelId: 'run-test', path: [0, 1, 5], undos: 0, hints: 0, attempts: 0, moves: 2, activeMs: 0 });
    expect(run.line.path).toEqual([0, 1]);
    expect(run.attempts).toBe(1);
  });

  it('finished() shows the given line when it is a full solution and the reference solution otherwise', () => {
    const own = [0, 3, 4, 5, 2, 1];
    expect(LevelRun.finished(level, own).line.path).toEqual(own);
    expect(LevelRun.finished(level, [0, 1, 2]).line.path).toEqual(SOLUTION);
    expect(LevelRun.finished(level, [0, 1, 4, 3, 2, 5]).line.path).toEqual(SOLUTION);
    expect(LevelRun.finished(level).line.path).toEqual(SOLUTION);
    expect(LevelRun.finished(level, null).complete).toBe(true);
  });
});
