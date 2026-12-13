import { describe, expect, it } from 'vitest';
import { axisOf, Board, isSolution, Line, mechanicsOf, mirrorExit, mirrorFor } from '../../../src/core/rules';
import type { Dir, MirrorKind } from '../../../src/core/types';
import { at, drawn } from './helpers';

const N: Dir = 0;
const E: Dir = 1;
const S: Dir = 2;
const W: Dir = 3;

function lineOn(rows: string[], fog?: number[]): Line {
  return new Line(new Board(drawn(rows, { fog })));
}

/** Walks the line through the cells given as [x, y] pairs. */
function walk(line: Line, ...cells: [number, number][]): void {
  for (const [x, y] of cells) line.push(y * line.board.w + x);
}

describe('mirror tables', () => {
  it("'/' sends east to north, north to east, west to south, south to west", () => {
    expect(([N, E, S, W] as Dir[]).map((d) => mirrorExit('/', d))).toEqual([E, N, W, S]);
  });

  it("'\\' sends east to south, south to east, west to north, north to west", () => {
    expect(([N, E, S, W] as Dir[]).map((d) => mirrorExit('\\', d))).toEqual([W, S, E, N]);
  });

  it('mirrorFor is the inverse of mirrorExit for every turn and null for straight or reversed travel', () => {
    for (const kind of ['/', '\\'] as MirrorKind[]) {
      for (const dir of [N, E, S, W] as Dir[]) expect(mirrorFor(dir, mirrorExit(kind, dir))).toBe(kind);
    }
    for (const dir of [N, E, S, W] as Dir[]) {
      expect(mirrorFor(dir, dir)).toBeNull();
      expect(mirrorFor(dir, ((dir + 2) % 4) as Dir)).toBeNull();
    }
  });

  it('axisOf names the bridge axis of a direction', () => {
    expect(([N, E, S, W] as Dir[]).map(axisOf)).toEqual(['v', 'h', 'v', 'h']);
  });
});

describe('moving on the bare island', () => {
  const rows = ['K..', '.~.', '...'];

  it('allows orthogonal steps onto uncovered land only', () => {
    const line = lineOn(rows);
    const level = line.board.level;
    expect(line.check(at(level, 1, 0)).ok).toBe(true);
    expect(line.check(at(level, 0, 1)).ok).toBe(true);
    expect(line.check(at(level, 2, 0))).toMatchObject({ ok: false, reason: 'far' });
    expect(line.check(at(level, 1, 1))).toMatchObject({ ok: false, reason: 'far' });
    expect(line.check(-1)).toMatchObject({ ok: false, reason: 'sea' });
    expect(line.check(99)).toMatchObject({ ok: false, reason: 'sea' });
    walk(line, [1, 0]);
    expect(line.check(at(level, 1, 1))).toMatchObject({ ok: false, reason: 'sea' });
    expect(line.check(at(level, 0, 0))).toMatchObject({ ok: false, reason: 'visited' });
  });

  it('does not wrap around the edge of the board', () => {
    const line = lineOn(['..K', '...']);
    // Cell 3 follows cell 2 in memory but lies at the start of the next row.
    expect(line.check(3)).toMatchObject({ ok: false, reason: 'far' });
  });

  it('push throws on an illegal step and leaves the line unchanged', () => {
    const line = lineOn(rows);
    expect(() => line.push(at(line.board.level, 2, 2))).toThrow(/Illegal step/);
    expect(line.path).toEqual([0]);
  });

  it('tracks head, previous, heading, length and completion', () => {
    const line = lineOn(rows);
    expect(line.heading).toBeNull();
    expect(line.previous).toBe(-1);
    walk(line, [1, 0], [2, 0], [2, 1]);
    expect(line.head).toBe(5);
    expect(line.previous).toBe(2);
    expect(line.heading).toBe(S);
    expect(line.length).toBe(4);
    expect(line.isComplete()).toBe(false);
    walk(line, [2, 2], [1, 2], [0, 2]);
    const last = line.push(3);
    expect(last.complete).toBe(true);
    expect(line.isComplete()).toBe(true);
  });

  it('pop returns null on the keeper and undoes one tile otherwise', () => {
    const line = lineOn(rows);
    expect(line.pop()).toBeNull();
    walk(line, [1, 0]);
    expect(line.pop()).toEqual({ cell: 1, lanternUnlit: false, fogReturned: [] });
    expect(line.path).toEqual([0]);
    expect(line.visited[1]).toBe(0);
  });

  it('legalMoves lists targets in the order north, east, south, west', () => {
    const line = lineOn(['...', '.K.', '...']);
    expect(line.legalMoves()).toEqual([1, 5, 7, 3]);
  });
});

describe('lanterns', () => {
  it('light in order as the line passes and go dark again when undone', () => {
    const line = lineOn(['Ko.', 'o..']);
    const first = line.push(1);
    expect(first.feature).toBe('lantern');
    expect(first.lanternOrdinal).toBe(1);
    expect(line.lit).toBe(1);
    expect(line.isLit(1)).toBe(true);
    expect(line.isLit(3)).toBe(false);
    walk(line, [2, 0], [2, 1], [1, 1]);
    expect(line.push(3).lanternOrdinal).toBe(2);
    expect(line.pop()).toMatchObject({ cell: 3, lanternUnlit: true });
    expect(line.lit).toBe(1);
  });
});

describe('mirrors', () => {
  //  . . .
  //  K / .
  //  . . .
  const slash = ['...', 'K/.', '...'];
  const backslash = ['...', 'K\\.', '...'];

  it("turn the line: entering '/' travelling east it must leave north", () => {
    const line = lineOn(slash);
    walk(line, [1, 1]);
    expect(line.requiredExit()).toBe(N);
    expect(line.check(at(line.board.level, 1, 0)).ok).toBe(true);
    expect(line.legalMoves()).toEqual([1]);
  });

  it('cannot be crossed straight, and the refusal names the way out', () => {
    const line = lineOn(slash);
    walk(line, [1, 1]);
    expect(line.check(at(line.board.level, 2, 1))).toEqual({ ok: false, reason: 'mirror', must: N });
    expect(line.check(at(line.board.level, 1, 2))).toEqual({ ok: false, reason: 'mirror', must: N });
  });

  it("entering '\\' travelling east leaves south", () => {
    const line = lineOn(backslash);
    walk(line, [1, 1]);
    expect(line.legalMoves()).toEqual([7]);
  });

  it('may be entered from every side, each with its own exit', () => {
    const exits: Record<MirrorKind, [number, number][]> = {
      // entered from the west, north, east, south neighbour -> the cell it must leave to
      '/': [[1, 0], [0, 1], [1, 2], [2, 1]],
      '\\': [[1, 2], [2, 1], [1, 0], [0, 1]],
    };
    const entries: [number, number][] = [[0, 1], [1, 0], [2, 1], [1, 2]];
    for (const kind of ['/', '\\'] as MirrorKind[]) {
      entries.forEach(([x, y], i) => {
        const rows = ['...', `.${kind}.`, '...'].map((row) => row.split(''));
        rows[y]![x] = 'K';
        const line = lineOn(rows.map((row) => row.join('')));
        walk(line, [1, 1]);
        const [ex, ey] = exits[kind][i]!;
        expect(line.legalMoves()).toEqual([ey * 3 + ex]);
      });
    }
  });

  it('may be the last tile of the line, even when its exit would be sea', () => {
    // East, then south onto the mirror, which would send the line west into the sea: it ends there.
    const level = drawn(['K.', '~/']);
    expect(isSolution(level, [0, 1, 3])).toBe(true);
  });

  it('is part of a solution only when the line turns the way it reflects', () => {
    const level = drawn(['K.', './']);
    // South, east onto '/', north: the mirror's turn.
    expect(isSolution(level, [0, 2, 3, 1])).toBe(true);
    // East, south onto '/', west: the mirror's turn from the other side.
    expect(isSolution(level, [0, 1, 3, 2])).toBe(true);
    const straight = drawn(['K/.']);
    expect(isSolution(straight, [0, 1, 2])).toBe(false);
  });

  it('strands the line when the forced exit is sea or already covered', () => {
    const line = lineOn(['K/', '..']);
    walk(line, [1, 0]);
    // Travelling east into '/', the exit is north: off the board.
    expect(line.legalMoves()).toEqual([]);
    expect(line.isStuck()).toBe(true);
  });
});

describe('bridges', () => {
  //  . . .
  //  K = .
  //  . . .
  const rows = ['...', 'K=.', '...'];

  it('are entered along their axis and left straight ahead', () => {
    const line = lineOn(rows);
    walk(line, [1, 1]);
    expect(line.requiredExit()).toBe(E);
    expect(line.legalMoves()).toEqual([5]);
    expect(line.check(at(line.board.level, 1, 0))).toEqual({ ok: false, reason: 'bridge_exit', must: E });
  });

  it('refuse an entry from the side', () => {
    const line = lineOn(rows);
    walk(line, [0, 0], [1, 0]);
    expect(line.check(at(line.board.level, 1, 1))).toEqual({ ok: false, reason: 'bridge_side', must: null });
  });

  it('work the same north to south', () => {
    const line = lineOn(['.K.', '.|.', '...']);
    walk(line, [1, 1]);
    expect(line.legalMoves()).toEqual([7]);
    const side = lineOn(['K..', '.|.', '...']);
    walk(side, [0, 1]);
    expect(side.check(4)).toMatchObject({ ok: false, reason: 'bridge_side' });
  });

  it('may be crossed in either direction and may be the last tile', () => {
    const level = drawn(['.=K']);
    expect(isSolution(level, [2, 1, 0])).toBe(true);
    const ending = drawn(['K=']);
    expect(isSolution(ending, [0, 1])).toBe(true);
  });
});

describe('fog', () => {
  //  K . .        fog on cells 2 and 5; the lantern at cell 4 has both in its glow
  //  . o .
  const rows = ['K..', '.o.'];
  const fog = [2, 5];

  it('refuses entry to a fogged tile until a lantern beside it is lit', () => {
    const line = lineOn(rows, fog);
    walk(line, [1, 0]);
    expect(line.isFogged(2)).toBe(true);
    expect(line.check(2)).toEqual({ ok: false, reason: 'fog', must: null });
    const lit = line.push(4);
    expect(lit.fogLifted).toEqual([2, 5]);
    expect(line.isFogged(2)).toBe(false);
    expect(line.check(5).ok).toBe(true);
  });

  it('comes back when the line is undone past the lantern', () => {
    const line = lineOn(rows, fog);
    walk(line, [1, 0], [1, 1], [2, 1]);
    expect(line.pop()).toMatchObject({ cell: 5, fogReturned: [] });
    expect(line.pop()).toEqual({ cell: 4, lanternUnlit: true, fogReturned: [2, 5] });
    expect(line.isFogged(5)).toBe(true);
    expect(line.check(2).ok).toBe(false);
  });

  it('reaches the eight tiles around the lantern and no further', () => {
    const level = drawn(['.....', '.....', '..o..', '.....', 'K....']);
    const board = new Board(level);
    expect(board.glow[0]!.slice().sort((a, b) => a - b)).toEqual([6, 7, 8, 11, 12, 13, 16, 17, 18]);
  });

  it('stays lifted while any lantern that covers the tile is lit (overlapping glows)', () => {
    //  K o . o .     the fogged cell 2 lies in the glow of both lanterns
    //  . . . . .
    const line = lineOn(['Ko.o.', '.....'], [2]);
    expect(line.push(1).fogLifted).toEqual([2]);
    walk(line, [2, 0]);
    expect(line.push(3).fogLifted).toEqual([]);
    expect(line.pop()).toMatchObject({ lanternUnlit: true, fogReturned: [] });
    expect(line.isFogged(2)).toBe(false);
    line.pop();
    expect(line.pop()).toMatchObject({ cell: 1, fogReturned: [2] });
    expect(line.isFogged(2)).toBe(true);
  });

  it('may sit on a lantern, which then needs another lantern to open it', () => {
    const line = lineOn(['Ko.', '.o.'], [4]);
    expect(line.check(3).ok).toBe(true);
    walk(line, [0, 1]);
    expect(line.check(4)).toMatchObject({ ok: false, reason: 'fog' });
    line.pop();
    walk(line, [1, 0]);
    expect(line.check(4).ok).toBe(true);
  });
});

describe('stranded tiles', () => {
  /** Can the line still be finished? Plain exhaustive search. */
  function finishable(line: Line): boolean {
    if (line.isComplete()) return true;
    for (const to of line.legalMoves()) {
      line.push(to);
      const yes = finishable(line);
      line.pop();
      if (yes) return true;
    }
    return false;
  }

  it('are the uncovered tiles the line has cut off from its head, in cell order', () => {
    //  K . .    0 1 2
    //  . . .    3 4 5
    //  . . .    6 7 8
    const line = lineOn(['K..', '...', '...']);
    expect(line.stranded()).toEqual([]);
    walk(line, [1, 0], [1, 1], [1, 2]);
    // Both sides still touch the head: the line is lost, but nothing is cut off yet.
    expect(line.stranded()).toEqual([]);
    walk(line, [2, 2]);
    expect(line.stranded()).toEqual([3, 6]);
    line.pop();
    expect(line.stranded()).toEqual([]);
    walk(line, [0, 2]);
    expect(line.stranded()).toEqual([2, 5, 8]);
  });

  it('are none on a complete line and none on a line that is merely stuck beside its last tiles', () => {
    const done = lineOn(['K.', '..']);
    walk(done, [1, 0], [1, 1], [0, 1]);
    expect(done.stranded()).toEqual([]);
    const stuck = lineOn(['K..', '...']);
    walk(stuck, [1, 0], [1, 1], [0, 1]);
    expect(stuck.isStuck()).toBe(true);
    expect(stuck.stranded()).toEqual([2, 5]);
  });

  it('look at covered tiles and sea only: fog, mirrors and bridges cut nothing off', () => {
    const foggy = lineOn(['K..', '..o'], [1, 2]);
    expect(foggy.stranded()).toEqual([]);
    const mirrored = lineOn(['K/.', '...']);
    walk(mirrored, [1, 0]);
    // The mirror turns the line north, into the sea: it is stuck, yet no tile is cut off from its head.
    expect(mirrored.isStuck()).toBe(true);
    expect(mirrored.stranded()).toEqual([]);
  });

  it('are a certain "no": a line with stranded tiles can never be finished', () => {
    const boards = [
      ['K...', '....', '....'],
      ['.K..', '..~.', '....', '.~..'],
      ['..o.', '.K/.', '....'],
      ['K.=.', '....', '.o..'],
    ];
    let seen = 0;
    for (const rows of boards) {
      const line = lineOn(rows);
      const explore = (depth: number): void => {
        if (line.stranded().length > 0) {
          seen++;
          expect(finishable(line)).toBe(false);
          return;
        }
        if (depth === 7) return;
        for (const to of line.legalMoves()) {
          line.push(to);
          explore(depth + 1);
          line.pop();
        }
      };
      explore(0);
    }
    expect(seen).toBeGreaterThan(50);
  });
});

describe('stuck detection, replay and isSolution', () => {
  it('a line with no legal move is stuck unless the board is complete', () => {
    const line = lineOn(['K..', '...']);
    walk(line, [1, 0], [1, 1], [0, 1]);
    expect(line.isStuck()).toBe(true);
    const done = lineOn(['K.', '..']);
    walk(done, [1, 0], [1, 1], [0, 1]);
    expect(done.isStuck()).toBe(false);
    expect(done.isComplete()).toBe(true);
  });

  it('replay stops at the first illegal step and reports how many tiles stand', () => {
    const line = lineOn(['K..', '...']);
    expect(line.replay([0, 1, 2, 4])).toBe(3);
    expect(line.path).toEqual([0, 1, 2]);
    const wrongStart = lineOn(['K..', '...']);
    expect(wrongStart.replay([1, 2])).toBe(1);
  });

  it('isSolution accepts exactly the complete legal lines', () => {
    const level = drawn(['K..', '...']);
    expect(isSolution(level, [0, 1, 2, 5, 4, 3])).toBe(true);
    expect(isSolution(level, [0, 3, 4, 5, 2, 1])).toBe(true);
    expect(isSolution(level, [0, 1, 2, 5, 4])).toBe(false);
    expect(isSolution(level, [0, 1, 4, 3, 2, 5])).toBe(false);
    expect(isSolution(level, [1, 0, 3, 4, 5, 2])).toBe(false);
  });

  it('replay and isSolution refuse a path that does not start on the keeper, even when the rest of it is a whole line from the keeper', () => {
    const level = drawn(['K..', '...']);
    // Tiles 1 and 3 are beside the keeper, 5 is across the island, -1 and 6 are not tiles at all.
    // What follows each of them is a complete line drawn from the keeper, and the length is right.
    for (const first of [1, 3, 5, -1, 6]) {
      const path = [first, 1, 2, 5, 4, 3];
      expect(isSolution(level, path), `first tile ${first}`).toBe(false);
      const line = lineOn(['K..', '...']);
      expect(line.replay(path), `first tile ${first}`).toBe(1);
      expect(line.path).toEqual([0]);
    }
    expect(isSolution(level, [0, 1, 2, 5, 4, 3])).toBe(true);
  });

  it('mechanicsOf lists what is on the board in the order mirror, fog, bridge', () => {
    expect(mechanicsOf(drawn(['K..', '...']))).toEqual([]);
    expect(mechanicsOf(drawn(['K=.', './o'], { fog: [2] }))).toEqual(['mirror', 'fog', 'bridge']);
  });

  it('Board precomputes features and land neighbours', () => {
    const board = new Board(drawn(['K=o', '~/|']));
    expect(board.landCount).toBe(5);
    expect([0, 1, 2, 4, 5].map((c) => board.feature(c))).toEqual(['plain', 'bridge', 'lantern', 'mirror', 'bridge']);
    expect(board.bridgeAxis(1)).toBe('h');
    expect(board.bridgeAxis(5)).toBe('v');
    expect(board.mirrorKind(4)).toBe('/');
    expect(board.neighbour(0, S)).toBe(-1);
    expect(board.neighbour(1, S)).toBe(4);
    expect(board.dirBetween(1, 4)).toBe(S);
    expect(board.dirBetween(2, 3)).toBe(-1);
  });
});
