import { afterEach, describe, expect, it, vi } from 'vitest';
import { unpackLevel, type PackedLevel } from '../../../src/core/codec';
import type { DailiesFile } from '../../../src/core/dailiesFile';
import {
  carefulWins,
  carefulWinsSteps,
  casualWins,
  casualWinsSteps,
  countForcedSteps,
  difficultyOf,
  gradeLevel,
  LOOKAHEAD_PLAYOUTS,
  PLAYOUTS,
  SOLUTION_CAP,
  thumbWins,
  thumbWinsSteps,
  tierOf,
  TIERS,
} from '../../../src/core/difficulty';
import { hash32, mulberry32, randInt } from '../../../src/core/rng';
import { Board, Line } from '../../../src/core/rules';
import type { Steps } from '../../../src/core/steps';
import type { Level } from '../../../src/core/types';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';
import { drawn } from './helpers';

const pack: Level[] = (packFile as { boards: PackedLevel[] }).boards.map(unpackLevel);
const dailies: Level[] = (dailiesFile as DailiesFile).nights.slice(0, 42).map(unpackLevel);
const OPEN = ['K....', '.....', '.....', '.....', '.....'];

/** Runs the work to its end and counts its pieces. */
function inPieces(steps: Steps<number>): { wins: number; pieces: number } {
  let pieces = 1;
  for (;;) {
    const step = steps.next();
    if (step.done) return { wins: step.value, pieces };
    pieces++;
  }
}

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
  const open = OPEN;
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

/**
 * The two look-ahead players as difficulty.ts describes them, written out again with nothing
 * remembered between looks: the reference their memo must agree with. Legal moves come from the
 * rules (Line.legalMoves, push, pop) and the stranding test is rule 2 of the walker as its comment
 * states it, so the reference shares no code with the players beyond the rules. The seeds are the
 * players' own: hash32(level seed, salt, 2).
 */
const reference = {
  strands(line: Line): boolean {
    const board = line.board;
    if (line.isComplete()) return false;
    if (line.legalMoves().length === 0) return true;
    // Every uncovered tile must still be reachable from the head through uncovered tiles.
    const reached = new Set<number>([line.head]);
    const stack = [line.head];
    while (stack.length > 0) {
      const cell = stack.pop()!;
      for (let d = 0; d < 4; d++) {
        const n = board.neighbours[cell * 4 + d]!;
        if (n >= 0 && !line.visited[n] && !reached.has(n)) {
          reached.add(n);
          stack.push(n);
        }
      }
    }
    if (reached.size - 1 !== board.landCount - line.length) return true;
    // At most one uncovered tile may have fewer than two neighbours that are uncovered or the head.
    let deadEnds = 0;
    for (const cell of reached) {
      if (cell === line.head) continue;
      let open = 0;
      for (let d = 0; d < 4; d++) if (reached.has(board.neighbours[cell * 4 + d]!)) open++;
      if (open < 2) deadEnds++;
    }
    return deadEnds > 1;
  },

  survives(line: Line, depth: number): boolean {
    if (line.isComplete()) return true;
    if (reference.strands(line)) return false;
    if (depth === 0) return true;
    for (const to of line.legalMoves()) {
      line.push(to);
      const survives = reference.survives(line, depth - 1);
      line.pop();
      if (survives) return true;
    }
    return false;
  },

  wins(level: Level, cornersFirst: boolean, playouts: number = LOOKAHEAD_PLAYOUTS): number {
    const line = new Line(new Board(level));
    const rng = mulberry32(hash32(level.seed, cornersFirst ? 0x5741524e : 0x6b4c5741, 2));
    let wins = 0;
    for (let playout = 0; playout < playouts; playout++) {
      while (line.pop() !== null) {
        /* back to the keeper */
      }
      for (;;) {
        if (line.isComplete()) {
          wins++;
          break;
        }
        let kept: number[] = [];
        let fewest = Infinity;
        for (const to of line.legalMoves()) {
          line.push(to);
          const survives = reference.survives(line, 2);
          let free = 0;
          for (let d = 0; d < 4; d++) {
            const n = line.board.neighbours[to * 4 + d]!;
            if (n >= 0 && !line.visited[n]) free++;
          }
          line.pop();
          if (!survives) continue;
          if (cornersFirst && free > fewest) continue;
          if (cornersFirst && free < fewest) {
            fewest = free;
            kept = [];
          }
          kept.push(to);
        }
        if (kept.length === 0) break;
        line.push(kept[randInt(rng, kept.length)]!);
      }
    }
    return wins;
  },
};

describe('the two-ahead and the corners-first players', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('win every playout where two moves of care are enough, and none where there is no solution', () => {
    for (const rows of [['o..', '.K.', '...'], ['K..', '...'], ['K....', '~~~~.', '.....'], ['K..', '.~.', '...']]) {
      expect(carefulWins(drawn(rows)), rows.join('/')).toBe(LOOKAHEAD_PLAYOUTS);
      expect(thumbWins(drawn(rows)), rows.join('/')).toBe(LOOKAHEAD_PLAYOUTS);
    }
    for (const rows of [['~.~', 'K..', '~.~'], ['.K.', '...', '...'], ['K...', '.~..', '....', '....']]) {
      expect(carefulWins(drawn(rows)), rows.join('/')).toBe(0);
      expect(thumbWins(drawn(rows)), rows.join('/')).toBe(0);
    }
  });

  it('the two-ahead player sees a mirror two moves away, where the casual walker falls for it half the time', () => {
    const mirrored = drawn(['K..', '.\\.', '...'], { seed: 3 });
    expect(casualWins(mirrored)).toBe(101);
    expect(carefulWins(mirrored)).toBe(LOOKAHEAD_PLAYOUTS);
  });

  it('on an open box two moves of care fail about half the time and the corners-first habit never does; on board 4 of the first night the habit always fails', () => {
    for (const seed of [5, 6, 7]) {
      const open = drawn(OPEN, { seed });
      expect(casualWins(open)).toBeLessThan(PLAYOUTS / 5);
      expect(carefulWins(open)).toBeGreaterThan(40);
      expect(carefulWins(open)).toBeLessThan(60);
      expect(thumbWins(open)).toBe(LOOKAHEAD_PLAYOUTS);
    }
    // Board 4's corner move is the trap: the corners-first player takes it every time.
    const four = pack[3]!;
    expect(four.id).toBe('ftue-4');
    expect([carefulWins(four), thumbWins(four)]).toEqual([45, 0]);
  });

  it('are deterministic: the count depends only on the board and its seed', () => {
    const open = drawn(OPEN, { seed: 5 });
    const careful = carefulWins(open);
    expect(carefulWins(drawn(OPEN, { seed: 5 }))).toBe(careful);
    expect(thumbWins(drawn(['K.....', '......', '......', '......'], { seed: 11 }))).toBe(thumbWins(drawn(['K.....', '......', '......', '......'], { seed: 11 })));
    const others = [6, 7, 8, 9].map((seed) => carefulWins(drawn(OPEN, { seed })));
    expect(others.some((other) => other !== careful)).toBe(true);
  });

  it('give the known counts on the 24 hand-checked boards (the old pack as the audit measured it, the new boards as the design gives them)', () => {
    // [id, casual of 200, two-ahead of 100, corners-first of 100]. ftue-1 to ftue-3 and pack-4 to
    // pack-20 are the boards the audit measured with its own players (analyze.mts lookaheadWins(2),
    // warnsdorffWins(2)): the same counts. ftue-4 and the peaks are the numbers of H17 and H24.
    const known: [string, number, number, number][] = [
      ['ftue-1', 200, 100, 100],
      ['ftue-2', 200, 100, 100],
      ['ftue-3', 80, 100, 100],
      ['ftue-4', 68, 45, 0],
      ['pack-4', 149, 91, 100],
      ['pack-5', 131, 100, 100],
      ['pack-6', 82, 100, 100],
      ['pack-7', 97, 72, 37],
      ['pack-8', 53, 28, 100],
      ['pack-9', 31, 100, 100],
      ['pack-10', 161, 100, 100],
      ['pack-11', 92, 90, 100],
      ['pack-12', 108, 100, 100],
      ['pack-13', 45, 56, 100],
      ['pack-14', 16, 19, 100],
      ['pack-15', 160, 92, 100],
      ['pack-16', 97, 92, 100],
      ['pack-17', 110, 100, 100],
      ['pack-18', 44, 75, 100],
      ['pack-19', 12, 100, 100],
      ['pack-20', 168, 90, 100],
      ['peak-1', 54, 26, 25],
      ['peak-2', 51, 24, 21],
      ['peak-3', 56, 28, 22],
    ];
    expect(pack.map((level) => [level.id, casualWins(level), carefulWins(level), thumbWins(level)])).toEqual(known);
  });

  it('remember positions without changing a count: the same counts as the reference that looks at every position again', () => {
    // On a mirror board a position is more than its covered tiles: the heading decides where the
    // line may leave. Night 9 of the data the audit measured is such a board (its own memo, keyed
    // without the heading, counted 77 for the two-ahead player).
    const oldNine = drawn(['~/o..', '~...o', '~o/..', './...', '.o.~K'], { seed: 3504042943 });
    expect(carefulWins(oldNine)).toBe(82);
    const boards = [oldNine, drawn(OPEN, { seed: 5 }), drawn(['K..', '.\\.', '...'], { seed: 3 }), ...pack.filter((_, i) => i % 3 === 0), ...dailies.filter((level) => level.mirrors.length + level.bridges.length + level.fog.length > 0).slice(0, 12)];
    let mechanics = 0;
    for (const level of boards) {
      expect(carefulWins(level), level.id).toBe(reference.wins(level, false));
      expect(thumbWins(level), level.id).toBe(reference.wins(level, true));
      if (level.mirrors.length > 0 || level.bridges.length > 0 || level.fog.length > 0) mechanics++;
    }
    expect(mechanics).toBeGreaterThanOrEqual(12);
  });

  it('take their moves from Line.check alone: a check that allows only the reference line makes all three walk it every time, one that allows nothing leaves them nowhere to go', () => {
    const level = pack[21]!;
    expect([casualWins(level), carefulWins(level), thumbWins(level)]).toEqual([54, 26, 25]);
    const check = Line.prototype.check;
    const spy = vi.spyOn(Line.prototype, 'check').mockImplementation(function (this: Line, to: number) {
      return to === level.solution[this.length] ? check.call(this, to) : { ok: false, reason: 'far', must: null };
    });
    expect([casualWins(level), carefulWins(level), thumbWins(level)]).toEqual([PLAYOUTS, LOOKAHEAD_PLAYOUTS, LOOKAHEAD_PLAYOUTS]);
    expect(spy).toHaveBeenCalled();
    spy.mockImplementation(() => ({ ok: false, reason: 'far', must: null }));
    const easy = drawn(['o..', '.K.', '...']);
    expect([casualWins(easy), carefulWins(easy), thumbWins(easy)]).toEqual([0, 0, 0]);
  });

  it('run fewer playouts when asked', () => {
    expect(carefulWins(drawn(['K..', '...']), 10)).toBe(10);
    expect(thumbWins(drawn(['K..', '...']), 7)).toBe(7);
    expect(carefulWins(drawn(OPEN, { seed: 5 }), 0)).toBe(0);
  });
});

describe('the look-ahead players with a window (the generator only needs to know whether a board stays under its cap)', () => {
  const boards = [
    drawn(['.K.', '...', '...']),
    drawn(['K..', '.\\.', '...'], { seed: 3 }),
    ...[5, 6].map((seed) => drawn(OPEN, { seed })),
    drawn(['K.....', '......', '......', '......'], { seed: 11 }),
    pack[3]!,
    pack[21]!,
    ...dailies.slice(20, 23),
  ];
  const players = [
    { name: 'two-ahead', wins: carefulWins, steps: carefulWinsSteps },
    { name: 'corners-first', wins: thumbWins, steps: thumbWinsSteps },
  ];

  it('the boards of this test cover the range of counts', () => {
    const careful = boards.map((board) => carefulWins(board));
    const thumb = boards.map((board) => thumbWins(board));
    expect(Math.min(...careful, ...thumb)).toBe(0);
    expect(Math.max(...careful, ...thumb)).toBe(LOOKAHEAD_PLAYOUTS);
    expect(new Set([...careful, ...thumb]).size).toBeGreaterThanOrEqual(8);
  });

  it('a count inside the window is exact; outside, the answer is outside on the same side and never past the full count', () => {
    for (const player of players) {
      boards.forEach((board, i) => {
        const wins = player.wins(board);
        expect(inPieces(player.steps(board)).wins).toBe(wins);
        const windows: [number, number][] = [
          [wins, wins],
          [Math.min(LOOKAHEAD_PLAYOUTS, wins + 1), LOOKAHEAD_PLAYOUTS],
          [0, Math.max(0, wins - 1)],
        ];
        for (let least = 0; least <= LOOKAHEAD_PLAYOUTS; least += 13) {
          for (let most = least; most <= LOOKAHEAD_PLAYOUTS; most += 17) windows.push([least, most]);
        }
        for (const [least, most] of windows) {
          const got = inPieces(player.steps(board, LOOKAHEAD_PLAYOUTS, least, most)).wins;
          const label = `${player.name}, board ${i} (${wins} wins), window ${least}..${most}`;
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
    }
  });

  it('stop as soon as the window is out of reach, and pause after every two playouts', () => {
    const always = drawn(['K..', '...']);
    const never = drawn(['.K.', '...', '...']);
    for (const player of players) {
      const whole = inPieces(player.steps(always)).pieces;
      expect(whole).toBe(LOOKAHEAD_PLAYOUTS / 2);
      // 100 wins of 100: past a ceiling of 19 after 20 playouts.
      expect(inPieces(player.steps(always, LOOKAHEAD_PLAYOUTS, 6, 19))).toEqual({ wins: 20, pieces: 10 });
      // 0 wins: a floor of 60 is out of reach once 41 playouts are lost.
      expect(inPieces(player.steps(never, LOOKAHEAD_PLAYOUTS, 60, 90))).toEqual({ wins: 0, pieces: 21 });
      expect(inPieces(player.steps(never, LOOKAHEAD_PLAYOUTS, 0, 0)).pieces).toBe(whole);
    }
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
      carefulWins: 100,
      thumbWins: 100,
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
