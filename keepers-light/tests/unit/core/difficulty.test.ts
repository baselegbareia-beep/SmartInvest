import { describe, expect, it } from 'vitest';
import { casualWins, casualWinsSteps, countForcedSteps, difficultyOf, gradeLevel, PLAYOUTS, SOLUTION_CAP, tierOf, TIERS } from '../../../src/core/difficulty';
import type { Steps } from '../../../src/core/steps';
import { drawn } from './helpers';

describe('tiers', () => {
  it('follow the thresholds of the design: gentle 120+, easy 60-119, medium 20-59, hard 6-19, expert 0-5 of 200', () => {
    const edges: [number, string][] = [
      [200, 'gentle'], [120, 'gentle'], [119, 'easy'], [60, 'easy'], [59, 'medium'], [20, 'medium'], [19, 'hard'], [6, 'hard'], [5, 'expert'], [0, 'expert'],
    ];
    for (const [wins, tier] of edges) expect(tierOf(wins, 200), `${wins} wins`).toBe(tier);
  });

  it('scale with the number of playouts without leaving integers', () => {
    expect(tierOf(60, 100)).toBe('gentle');
    expect(tierOf(59, 100)).toBe('easy');
    expect(tierOf(3, 100)).toBe('hard');
    expect(tierOf(2, 100)).toBe('expert');
    expect(tierOf(1, 3)).toBe('easy');
  });

  it('are listed from gentle to expert', () => {
    expect(TIERS).toEqual(['gentle', 'easy', 'medium', 'hard', 'expert']);
  });

  it('difficulty is 100 minus the win percentage, rounded half up', () => {
    for (let wins = 0; wins <= 200; wins++) expect(difficultyOf(wins, 200)).toBe(100 - Math.round((100 * wins) / 200));
    expect(difficultyOf(1, 200)).toBe(99);
    expect(difficultyOf(1, 3)).toBe(67);
  });
});

describe('the casual walker', () => {
  it('cannot lose the first board of the game: a 3x3 island from its centre', () => {
    expect(casualWins(drawn(['o..', '.K.', '...']))).toBe(PLAYOUTS);
  });

  it('always wins where one step of foresight is enough', () => {
    // On a 3x2 island a blind walker strands a corner about one time in three; this one never does.
    expect(casualWins(drawn(['K..', '...']))).toBe(PLAYOUTS);
    expect(casualWins(drawn(['K....', '~~~~.', '.....']))).toBe(PLAYOUTS);
  });

  it('never wins a board that has no solution', () => {
    expect(casualWins(drawn(['~.~', 'K..', '~.~']))).toBe(0);
    expect(casualWins(drawn(['.K.', '...', '...']))).toBe(0);
  });

  it('wins some and loses some on an open board, and the count depends only on the board and its seed', () => {
    const open = ['K....', '.....', '.....', '.....', '.....'];
    const wins = casualWins(drawn(open, { seed: 5 }));
    expect(wins).toBeGreaterThan(0);
    expect(wins).toBeLessThan(PLAYOUTS);
    expect(casualWins(drawn(open, { seed: 5 }))).toBe(wins);
    const others = [6, 7, 8, 9].map((seed) => casualWins(drawn(open, { seed })));
    expect(others.some((other) => other !== wins)).toBe(true);
  });

  it('does not see where a mirror sends the line later', () => {
    //  K . .     Without the mirror every walk wins. With it, entering the mirror from the north
    //  . \ .     sends the line west into the first column while the east column is still dark:
    //  . . .     nothing looks wrong one step ahead, so the walker falls for it some of the time.
    const plain = casualWins(drawn(['K..', '...', '...'], { seed: 3 }));
    const mirrored = casualWins(drawn(['K..', '.\\.', '...'], { seed: 3 }));
    expect(mirrored).toBeLessThan(plain);
    expect(mirrored).toBeGreaterThan(0);
  });

  it('runs fewer playouts when asked', () => {
    expect(casualWins(drawn(['K..', '...']), 10)).toBe(10);
  });
});

describe('the casual walker with a window (the generator only needs the count when it could matter)', () => {
  /** Runs the work to its end and counts its pieces. */
  function inPieces(steps: Steps<number>): { wins: number; pieces: number } {
    let pieces = 1;
    for (;;) {
      const step = steps.next();
      if (step.done) return { wins: step.value, pieces };
      pieces++;
    }
  }

  const open = ['K....', '.....', '.....', '.....', '.....'];
  // Boards across the range: never won, rarely, sometimes, often, always.
  const boards = [
    drawn(['.K.', '...', '...']),
    drawn(['K..', '.\\.', '...'], { seed: 3 }),
    ...[5, 6, 7, 8].map((seed) => drawn(open, { seed })),
    drawn(['K.....', '......', '......', '......'], { seed: 11 }),
    drawn(['K..', '...']),
  ];
  const full = boards.map((board) => casualWins(board));

  it('the boards of this test cover the range of counts', () => {
    expect(Math.min(...full)).toBe(0);
    expect(Math.max(...full)).toBe(PLAYOUTS);
    expect(new Set(full).size).toBeGreaterThanOrEqual(5);
  });

  it('without a window, or with the widest one, the count is the full count', () => {
    boards.forEach((board, i) => {
      expect(inPieces(casualWinsSteps(board)).wins).toBe(full[i]);
      expect(inPieces(casualWinsSteps(board, PLAYOUTS, 0, PLAYOUTS)).wins).toBe(full[i]);
    });
  });

  it('a count inside the window is exact; outside, the answer is outside on the same side and never past the full count', () => {
    boards.forEach((board, i) => {
      const wins = full[i]!;
      const windows: [number, number][] = [
        [wins, wins],
        [Math.min(PLAYOUTS, wins + 1), PLAYOUTS],
        [0, Math.max(0, wins - 1)],
      ];
      for (let least = 0; least <= PLAYOUTS; least += 13) {
        for (let most = least; most <= PLAYOUTS; most += 17) windows.push([least, most]);
      }
      for (const [least, most] of windows) {
        const got = inPieces(casualWinsSteps(board, PLAYOUTS, least, most)).wins;
        const label = `board ${i} (${wins} wins), window ${least}..${most}`;
        if (wins >= least && wins <= most) expect(got, label).toBe(wins);
        else if (wins > most) {
          expect(got, label).toBeGreaterThan(most);
          expect(got, label).toBeLessThanOrEqual(wins);
        } else {
          expect(got, label).toBeLessThan(least);
          expect(got, label).toBeLessThanOrEqual(wins);
        }
      }
    });
  });

  it('stops as soon as the window is out of reach: one win past `most`, or too many losses to reach `least`', () => {
    const always = drawn(['K..', '...']);
    const never = drawn(['.K.', '...', '...']);
    const whole = inPieces(casualWinsSteps(always)).pieces;
    expect(whole).toBe(PLAYOUTS / 8);

    // 200 wins of 200: past a ceiling of 19 after 20 playouts.
    expect(inPieces(casualWinsSteps(always, PLAYOUTS, 6, 19))).toEqual({ wins: 20, pieces: 3 });
    // 0 wins: a floor of 60 is out of reach once 141 playouts are lost.
    expect(inPieces(casualWinsSteps(never, PLAYOUTS, 60, 180))).toEqual({ wins: 0, pieces: 18 });
    // A window nothing can leave never stops the walker.
    expect(inPieces(casualWinsSteps(never, PLAYOUTS, 0, 0)).pieces).toBe(whole);
    expect(inPieces(casualWinsSteps(always, PLAYOUTS, PLAYOUTS, PLAYOUTS)).pieces).toBe(whole);
  });
});

describe('gradeLevel', () => {
  it('grades a corridor: one solution, every step forced', () => {
    const level = drawn(['Ko..o'], { sol: 'EEEE' });
    expect(gradeLevel(level)).toEqual({
      tier: 'gentle',
      difficulty: 0,
      casualWins: 200,
      playouts: 200,
      solutions: 1,
      solutionsCapped: false,
      forcedSteps: 4,
      cells: 5,
    });
  });

  it('counts solutions exactly below the cap and flags the cap when it is reached', () => {
    const small = gradeLevel(drawn(['K..', '...', '...'], { sol: 'EESWWSEE' }));
    expect(small.solutions).toBe(8);
    expect(small.solutionsCapped).toBe(false);
    const rows = ['K.....', '......', '......', '......', '......', '......'];
    const large = gradeLevel(drawn(rows, { sol: 'EEEEESWWWWWSEEEEESWWWWWSEEEEESWWWWW' }));
    expect(large.solutions).toBe(SOLUTION_CAP);
    expect(large.solutionsCapped).toBe(true);
    expect(large.cells).toBe(36);
  });

  it('is repeatable and depends on the seed only through the playouts', () => {
    const rows = ['K....', '.....', '..~..', '.....', '.....'];
    const a = gradeLevel(drawn(rows, { seed: 10 }));
    expect(gradeLevel(drawn(rows, { seed: 10 }))).toEqual(a);
    const b = gradeLevel(drawn(rows, { seed: 11 }));
    expect([b.solutions, b.forcedSteps, b.cells]).toEqual([a.solutions, a.forcedSteps, a.cells]);
  });

  it('counts the forced steps of a path: those with exactly one legal move', () => {
    //  K . .    From the keeper two moves are legal; after the first step east the corridor forces the rest.
    //  . ~ .
    //  . . .
    const ring = drawn(['K..', '.~.', '...'], { sol: 'EESSWWN' });
    expect(countForcedSteps(ring, ring.solution)).toBe(6);
    expect(gradeLevel(ring).forcedSteps).toBe(6);
  });
});
