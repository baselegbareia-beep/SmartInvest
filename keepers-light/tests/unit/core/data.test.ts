import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GAME, type Mechanic } from '../../../src/config/game';
import { packLevel, unpackLevel, type PackedLevel } from '../../../src/core/codec';
import { dailiesFromText, rangesFault, versionOfNight, type DailiesFile, type NightRange } from '../../../src/core/dailiesFile';
import { casualWins, gradeLevel, TIERS } from '../../../src/core/difficulty';
import { generateLevel, mechanicMet, withoutMechanic } from '../../../src/core/generator';
import { PACK_ORDER } from '../../../src/core/levelSource';
import { dailyMechanics, dailyRecipe, dailySeed, MAX_CASUAL_WINS, weekdayOf } from '../../../src/core/recipes';
import { Board, isSolution, Line, mechanicsOf } from '../../../src/core/rules';
import { solve } from '../../../src/core/solver';
import type { Level } from '../../../src/core/types';
import dailiesFile from '../../../src/data/dailies.json';
import packFile from '../../../src/data/first-nights.json';
import { eyeLines, walksOf } from './lines';

const NIGHTS = (dailiesFile as DailiesFile).nights;
const VERSIONS = (dailiesFile as DailiesFile).versions;
const PACK = (packFile as { boards: PackedLevel[] }).boards;

const dailies: Level[] = NIGHTS.map(unpackLevel);
const pack: Level[] = PACK.map(unpackLevel);

/** The file as it is on disk; its board lines, night 1 first, without the commas between them. */
const DAILIES_TEXT = readFileSync(new URL('../../../src/data/dailies.json', import.meta.url), 'utf8');
const LINES = dailiesFromText(DAILIES_TEXT).lines;

/**
 * A stored night can be made again, and compared, only while the generator is the one that made
 * it. Nights recorded under an older generator version are published boards that stay as they
 * are: for those the tests below check what must hold for any stored board, and the pins.
 */
const madeByThisGenerator = (night: number): boolean => versionOfNight(VERSIONS, night) === GAME.generatorVersion;

interface Pin extends NightRange {
  /** SHA-256 of the board lines of nights from..to as they are in the file, joined by line feeds. */
  sha256: string;
}

/**
 * The nights that are published, pinned. `npm run gen:dailies -- --check` prints the hash of every
 * range of the file. A published night never changes, so after launch a pin is only ever added
 * (for the nights --extend appended), never edited. Before the first public release nothing is
 * published: when the generator changes, the nights are made again and this pin is replaced.
 */
const PINNED: readonly Pin[] = [{ from: 1, to: 400, generatorVersion: 1, sha256: 'cccdef68c16a454f2c515744e7505a77963f7f1ab9a1057d60c41e1aec416390' }];

/**
 * What the pins find wrong with a file: a pinned night that is missing, recorded under another
 * generator version or changed, and a night of an older generator version that no pin covers.
 */
function pinFaults(pins: readonly Pin[], lines: readonly string[], versions: readonly NightRange[], generatorVersion: number): string[] {
  const faults: string[] = [];
  for (const pin of pins) {
    const name = `nights ${pin.from} to ${pin.to}`;
    if (pin.to > lines.length) {
      faults.push(`${name}: pinned, and the file ends at night ${lines.length}`);
      continue;
    }
    for (let night = pin.from; night <= pin.to; night++) {
      if (versionOfNight(versions, night) !== pin.generatorVersion) {
        faults.push(`${name}: pinned under generator version ${pin.generatorVersion}, and night ${night} is recorded under ${versionOfNight(versions, night)}`);
        break;
      }
    }
    const sha256 = createHash('sha256')
      .update(lines.slice(pin.from - 1, pin.to).join('\n'))
      .digest('hex');
    if (sha256 !== pin.sha256) faults.push(`${name}: pinned as ${pin.sha256}, and the file has ${sha256}`);
  }
  for (let night = 1; night <= lines.length; night++) {
    const version = versionOfNight(versions, night);
    if (version !== null && version < generatorVersion && !pins.some((pin) => night >= pin.from && night <= pin.to)) {
      faults.push(`night ${night} is of generator version ${version}, older than ${generatorVersion}, and is not pinned`);
      break;
    }
  }
  return faults;
}

/** A board is sound when its stored line is a solution and the solver, not shown that line, finds one too. */
function soundness(level: Level): string | null {
  if (!isSolution(level, level.solution)) return `${level.id}: the stored solution is not a solution`;
  const proof = solve({ ...level, solution: [level.start] }, { maxSolutions: 1 });
  if (proof.first === null || !isSolution(level, proof.first)) return `${level.id}: the solver finds no line`;
  return null;
}

function tiles(level: Level): number {
  return level.land.reduce((sum, tile) => sum + tile, 0);
}

describe('src/data/dailies.json', () => {
  it('belongs to this launch date and records which generator version made which nights', () => {
    expect(dailiesFile.epochUtcMs).toBe(GAME.launchEpochUtcMs);
    expect(NIGHTS).toHaveLength(GAME.pregeneratedNights);
    expect(rangesFault(VERSIONS, NIGHTS.length)).toBeNull();
    for (const range of VERSIONS) expect(range.generatorVersion, `nights from ${range.from}`).toBeLessThanOrEqual(GAME.generatorVersion);
    console.info(`dailies: ${VERSIONS.map((range) => `nights ${range.from} to ${range.to} made by generator version ${range.generatorVersion}`).join('; ')}; the generator is version ${GAME.generatorVersion}`);
  });

  it('is written one range and one board per line, in the canonical packed form', () => {
    const lines = DAILIES_TEXT.split('\n');
    const ranges = VERSIONS.map((range, i) => JSON.stringify({ from: range.from, to: range.to, generatorVersion: range.generatorVersion }) + (i < VERSIONS.length - 1 ? ',' : ''));
    const header = ['{', `"epochUtcMs": ${GAME.launchEpochUtcMs},`, '"versions": [', ...ranges, '],', '"nights": ['];
    expect(lines.slice(0, header.length)).toEqual(header);
    expect(lines.slice(-3)).toEqual([']', '}', '']);
    const boards = lines.slice(header.length, -3);
    expect(boards).toHaveLength(NIGHTS.length);
    boards.forEach((line, i) => {
      expect(line).toBe(JSON.stringify(packLevel(dailies[i]!)) + (i < boards.length - 1 ? ',' : ''));
      expect(LINES[i]).toBe(JSON.stringify(NIGHTS[i]));
    });
  });

  it('holds every pinned night unchanged, and no night of an older generator version without a pin', () => {
    expect(pinFaults(PINNED, LINES, VERSIONS, GAME.generatorVersion)).toEqual([]);
  });

  it('the pins notice a published night that was changed, whichever night it is', () => {
    expect(PINNED.length).toBeGreaterThan(0);
    for (const pin of PINNED) {
      for (const night of [pin.from, Math.floor((pin.from + pin.to) / 2), pin.to]) {
        // The night's solution with its first move changed.
        const altered = LINES.slice();
        altered[night - 1] = LINES[night - 1]!.replace(/"sol":"(.)/, (_, move: string) => `"sol":"${move === 'N' ? 'S' : 'N'}`);
        expect(altered[night - 1]).not.toBe(LINES[night - 1]);
        expect(pinFaults(PINNED, altered, VERSIONS, GAME.generatorVersion), `night ${night}`).toHaveLength(1);
      }
    }
  });

  it('the pins do their work on a file of their own: quiet when the generator moves on, loud for a changed, relabelled, dropped or unpinned old night', () => {
    const lines = [1, 2, 3, 4, 5, 6].map((night) => `{"id":"daily-${night}"}`);
    const sha = (of: readonly string[], from: number, to: number): string =>
      createHash('sha256')
        .update(of.slice(from - 1, to).join('\n'))
        .digest('hex');
    // Nights 1 to 4 were made by generator version 1 and are pinned; nights 5 and 6 were appended by version 2.
    const versions: NightRange[] = [
      { from: 1, to: 4, generatorVersion: 1 },
      { from: 5, to: 6, generatorVersion: 2 },
    ];
    const pins: Pin[] = [{ from: 1, to: 4, generatorVersion: 1, sha256: sha(lines, 1, 4) }];

    // While version 2 is the generator, its own nights need no pin: they are compared with fresh generation.
    expect(pinFaults(pins, lines, versions, 2)).toEqual([]);
    expect(pinFaults(pins, lines.slice(0, 4), versions.slice(0, 1), 1)).toEqual([]);
    expect(pinFaults(pins, lines.slice(0, 4), versions.slice(0, 1), 2)).toEqual([]);
    // Once the generator is version 3, the nights of version 2 are old nights too, and must be pinned.
    expect(pinFaults(pins, lines, versions, 3)).toEqual(['night 5 is of generator version 2, older than 3, and is not pinned']);
    expect(pinFaults([...pins, { from: 5, to: 6, generatorVersion: 2, sha256: sha(lines, 5, 6) }], lines, versions, 3)).toEqual([]);
    expect(pinFaults([], lines, versions, 2)).toEqual(['night 1 is of generator version 1, older than 2, and is not pinned']);
    expect(pinFaults([], lines.slice(0, 4), versions.slice(0, 1), 1)).toEqual([]);

    // A pinned night changed, or two of them swapped.
    const altered = lines.slice();
    altered[2] = '{"id":"daily-3","changed":true}';
    expect(pinFaults(pins, altered, versions, 2)).toEqual([`nights 1 to 4: pinned as ${pins[0]!.sha256}, and the file has ${sha(altered, 1, 4)}`]);
    expect(pinFaults(pins, [lines[1]!, lines[0]!, ...lines.slice(2)], versions, 2)).toHaveLength(1);
    // A night outside every pin is not the pins' business (fresh generation covers it).
    const newer = lines.slice();
    newer[5] = '{"id":"daily-6","changed":true}';
    expect(pinFaults(pins, newer, versions, 2)).toEqual([]);
    // Pinned nights made again by the newer generator, or only relabelled as its work.
    expect(pinFaults(pins, lines, [{ from: 1, to: 6, generatorVersion: 2 }], 2)).toEqual(['nights 1 to 4: pinned under generator version 1, and night 1 is recorded under 2']);
    expect(pinFaults(pins, lines, [{ from: 1, to: 3, generatorVersion: 1 }, { from: 4, to: 6, generatorVersion: 2 }], 2)).toEqual(['nights 1 to 4: pinned under generator version 1, and night 4 is recorded under 2']);
    // Pinned nights dropped from the file.
    expect(pinFaults(pins, lines.slice(0, 3), [{ from: 1, to: 3, generatorVersion: 1 }], 2)).toEqual(['nights 1 to 4: pinned, and the file ends at night 3']);
  });

  it('every night unpacks to a sound board named after its night', () => {
    dailies.forEach((level, i) => expect(level.id).toBe(`daily-${i + 1}`));
    expect(dailies.map(soundness).filter((fault) => fault !== null)).toEqual([]);
  });

  it('every night has the box, the size and the mechanics of the calendar', () => {
    dailies.forEach((level, i) => {
      const night = i + 1;
      const recipe = dailyRecipe(night);
      expect([level.w, level.h], level.id).toEqual([recipe.w, recipe.h]);
      expect(tiles(level), level.id).toBeLessThanOrEqual(42);
      expect(mechanicsOf(level), level.id).toEqual(dailyMechanics(night));
      expect(level.lanterns.length, level.id).toBeGreaterThanOrEqual(2);
      expect(level.lanterns.length, level.id).toBeLessThanOrEqual(7);
      // How a night's seed is derived belongs to the generator, so only its own nights are held to it.
      if (madeByThisGenerator(night)) expect(level.seed, level.id).toBe(dailySeed(night));
    });
  });

  it('no fog before night 8, no mirror before night 15, no bridge before night 22', () => {
    for (const mechanic of ['mirror', 'fog', 'bridge'] as Mechanic[]) {
      const first = dailies.findIndex((level) => mechanicsOf(level).includes(mechanic)) + 1;
      expect(first).toBe(GAME.mechanicDebutNight[mechanic]);
    }
  });

  it('the debut boards are small, gentle or easy, held to Monday\'s caps, and built around a newcomer that matters and that the line meets', () => {
    const debuts: [number, Mechanic, (level: Level) => number, number][] = [
      [8, 'fog', (level) => level.fog.length, 3],
      [15, 'mirror', (level) => level.mirrors.length, 2],
      [22, 'bridge', (level) => level.bridges.length, 1],
    ];
    for (const [night, mechanic, count, minimum] of debuts) {
      const level = dailies[night - 1]!;
      expect([level.w, level.h]).toEqual([4, 5]);
      expect(['gentle', 'easy']).toContain(level.grade.tier);
      expect(level.grade.carefulWins, level.id).toBeLessThanOrEqual(dailyRecipe(1).maxCareful!);
      expect(level.grade.thumbWins, level.id).toBeLessThanOrEqual(dailyRecipe(1).maxThumb!);
      expect(mechanicsOf(level)).toEqual([mechanic]);
      expect(count(level)).toBeGreaterThanOrEqual(minimum);
      // "Matters" by the definition: strictly fewer solutions with the mechanic than with it taken off.
      const withIt = solve(level, { maxSolutions: 1_000_000, nodeBudget: 5_000_000 });
      const withoutIt = solve(withoutMechanic(level, mechanic), { maxSolutions: 1_000_000, nodeBudget: 5_000_000 });
      expect(withIt.capped || withIt.exhausted || withoutIt.capped || withoutIt.exhausted).toBe(false);
      expect(withIt.solutions).toBeGreaterThanOrEqual(1);
      expect(withIt.solutions).toBeLessThan(withoutIt.solutions);
      // "Met": somewhere along the reference line, the mechanic's own rule refuses a free tile beside the head.
      expect(mechanicMet(level, mechanic), level.id).toBe(true);
    }
  });

  it('the week climbs: average difficulty never falls from Monday to Sunday, and nearly every board is in a wanted tier', () => {
    const sums = new Array<number>(7).fill(0);
    const sizes = new Array<number>(7).fill(0);
    const counts = new Array<number>(7).fill(0);
    let wanted = 0;
    dailies.forEach((level, i) => {
      const dow = weekdayOf(i + 1);
      sums[dow] = sums[dow]! + level.grade.difficulty;
      sizes[dow] = sizes[dow]! + tiles(level);
      counts[dow] = counts[dow]! + 1;
      if (dailyRecipe(i + 1).tiers.includes(level.grade.tier)) wanted++;
    });
    const average = sums.map((sum, dow) => sum / counts[dow]!);
    const size = sizes.map((sum, dow) => sum / counts[dow]!);
    console.info(`dailies: average difficulty Mon..Sun ${average.map((a) => a.toFixed(1)).join(' ')}; average tiles ${size.map((a) => a.toFixed(1)).join(' ')}; in a wanted tier ${wanted} of ${dailies.length}`);
    for (let dow = 1; dow < 7; dow++) {
      expect(average[dow]!, `weekday ${dow}`).toBeGreaterThan(average[dow - 1]!);
      expect(size[dow]!, `weekday ${dow}`).toBeGreaterThanOrEqual(size[dow - 1]!);
    }
    expect(wanted / dailies.length).toBeGreaterThanOrEqual(0.9);
  });

  it('no night is a corridor: the casual walker, run again on every board of this generator, lights none more than nine times in ten', () => {
    const corridors: string[] = [];
    dailies.forEach((level, i) => {
      // The walker is part of the generator: a night of an older version keeps the count it was stored with.
      if (madeByThisGenerator(i + 1)) expect(casualWins(level), level.id).toBe(level.grade.casualWins);
      if (level.grade.casualWins > MAX_CASUAL_WINS) corridors.push(`${level.id}: ${level.grade.casualWins}`);
    });
    expect(corridors).toEqual([]);
  });

  it('every night has a moment of thought: the corners-first habit lights none 95 times in 100, and every night of this generator keeps the caps of its recipe', () => {
    const flat: string[] = [];
    dailies.forEach((level, i) => {
      const night = i + 1;
      expect(level.grade.thumbWins, level.id).toBeLessThan(95);
      if (!madeByThisGenerator(night)) return;
      const recipe = dailyRecipe(night);
      if ((recipe.maxCareful !== undefined && level.grade.carefulWins > recipe.maxCareful) || (recipe.maxThumb !== undefined && level.grade.thumbWins > recipe.maxThumb)) {
        flat.push(`${level.id}: careful ${level.grade.carefulWins}, thumb ${level.grade.thumbWins}`);
      }
    });
    expect(flat).toEqual([]);
  });

  it('the stored grade of a sample of the nights of this generator (every tenth) is what grading gives now', () => {
    for (let night = 5; night <= NIGHTS.length; night += 10) {
      const level = dailies[night - 1]!;
      if (madeByThisGenerator(night)) expect(gradeLevel(level), level.id).toEqual(level.grade);
    }
  });

  it('the first 60 nights of this generator, and a spread of its later ones, equal fresh generation: the runtime generator continues the file', () => {
    const own = dailies.map((_, i) => i + 1).filter(madeByThisGenerator);
    const nights = own.filter((_, i) => i < 60 || (i - 66) % 9 === 0);
    for (const night of nights) {
      const fresh = generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`);
      expect(fresh, `night ${night}`).toEqual(dailies[night - 1]);
      expect(packLevel(fresh), `night ${night}`).toEqual(NIGHTS[night - 1]);
    }
  });
});

/** The land of a board as text, the smallest of its eight rotations and reflections: equal for boards of the same silhouette. */
function silhouette(level: Level): string {
  const { w, h, land } = level;
  const variants: string[] = [];
  for (let turn = 0; turn < 8; turn++) {
    const swap = turn >= 4;
    const flipX = (turn & 1) === 1;
    const flipY = (turn & 2) === 2;
    const rows: string[] = [];
    for (let y = 0; y < (swap ? w : h); y++) {
      let row = '';
      for (let x = 0; x < (swap ? h : w); x++) {
        const sx = swap ? y : x;
        const sy = swap ? x : y;
        const cx = flipX ? w - 1 - sx : sx;
        const cy = flipY ? h - 1 - sy : sy;
        row += land[cy * w + cx] === 1 ? '.' : '~';
      }
      rows.push(row);
    }
    variants.push(rows.join('/'));
  }
  return variants.sort()[0]!;
}

describe('src/data/first-nights.json', () => {
  it('holds exactly 24 sound boards under the base rules, in the canonical packed form: the first night, the openers, the peaks', () => {
    expect(pack).toHaveLength(24);
    expect(pack.map((level) => level.id)).toEqual(['ftue-1', 'ftue-2', 'ftue-3', 'ftue-4', ...Array.from({ length: 17 }, (_, i) => `pack-${i + 4}`), 'peak-1', 'peak-2', 'peak-3']);
    expect(pack.map(soundness).filter((fault) => fault !== null)).toEqual([]);
    for (const level of pack) expect(mechanicsOf(level), level.id).toEqual([]);
    pack.forEach((level, i) => expect(packLevel(level)).toEqual(PACK[i]));
  });

  it('every stored grade is what grading gives now', () => {
    for (const level of pack) expect(gradeLevel(level), level.id).toEqual(level.grade);
  });

  it('board 1 cannot be lost: the whole 3x3 box, the keeper in the centre, one lantern on the first step, never the last tile', () => {
    const level = pack[0]!;
    expect([level.w, level.h, tiles(level)]).toEqual([3, 3, 9]);
    expect(level.start).toBe(4);
    // The lantern beside the cottage, on the ghost's first step: it lights long before the win.
    expect(level.lanterns).toEqual([1]);
    expect(level.solution[1]).toBe(1);
    expect(level.grade.casualWins).toBe(200);

    // Every walk from the centre, whatever the player does, ends with the whole island covered, and
    // on a corner: the lantern (an edge tile) is never the last tile.
    const line = new Line(new Board(level));
    let walks = 0;
    const ends = new Set<number>();
    const explore = (): void => {
      if (line.isComplete()) {
        walks++;
        ends.add(line.head);
        return;
      }
      const moves = line.legalMoves();
      expect(moves.length).toBeGreaterThan(0);
      for (const to of moves) {
        line.push(to);
        explore();
        line.pop();
      }
    };
    explore();
    expect(walks).toBe(8);
    expect([...ends].sort((a, b) => a - b)).toEqual([0, 2, 6, 8]);
  });

  /**
   * Review finding playtest-1 (results/review-playtest.md). Board 2 is shown with no button and no
   * caption, before Undo has been taught. On the board it replaces, the line a newcomer's eye draws
   * (onto the lantern under the keeper, across to the other one) could never be finished, one of
   * the two first steps led to a single solution, and a walker taking any legal step finished 31
   * times in 100. The measurements are in ./lines.ts.
   */
  describe('board 2 cannot be lost either, and still looks like an island', () => {
    const level = pack[1]!;
    const walks = walksOf(level);
    const eye = eyeLines(level);

    it('is a 4x4 island of at least 12 tiles with two lanterns', () => {
      expect([level.w, level.h]).toEqual([4, 4]);
      expect(tiles(level)).toBeGreaterThanOrEqual(12);
      expect(tiles(level)).toBeLessThanOrEqual(16);
      expect(level.lanterns).toHaveLength(2);
    });

    it('every legal first step begins a solution', () => {
      expect(walks.firstSteps.length).toBeGreaterThanOrEqual(2);
      expect(walks.finishableFirstSteps).toEqual(walks.firstSteps);
    });

    it('every line of the eye begins a solution: to a lantern by a shortest way, on to the other, in both orders', () => {
      expect(eye.lines.length).toBeGreaterThanOrEqual(2);
      for (const line of eye.lines) {
        expect(walks.canBeFinished(line), line.join(',')).toBe(true);
        // Each really is such a line: it starts at the keeper and lights both lanterns.
        expect(line[0]).toBe(level.start);
        for (const lantern of level.lanterns) expect(line, line.join(',')).toContain(lantern);
      }
    });

    it('every walk finishes, so a walker who takes any legal step lights it every time', () => {
      expect(walks.ends).toBe(walks.solutions);
      expect(walks.randomSuccess).toBe(1);
      expect(walks.solutions).toBe(level.grade.solutions);
      expect(level.grade.casualWins).toBe(level.grade.playouts);
    });

    it('the reference line, which the ghost traces on the untouched board, is a line of the eye to the nearer lantern first', () => {
      const [first, second] = level.lanterns as [number, number];
      const near = eye.distance[0]! < eye.distance[1]! ? first : second;
      const far = near === first ? second : first;
      // One lantern is plainly the nearer one, so "the nearer lantern first" names one order.
      expect(eye.distance[0]).not.toBe(eye.distance[1]);
      const followed = eye.lines.filter((line) => line.every((cell, i) => level.solution[i] === cell));
      expect(followed).toHaveLength(1);
      expect(followed[0]!.indexOf(near)).toBeLessThan(followed[0]!.indexOf(far));
      expect(followed[0]!.indexOf(near)).toBe(Math.min(...eye.distance));
    });

    it('is an island and not a corridor: most tiles lie in a 2x2 block of land, and the keeper has land beside it in its row and its column', () => {
      const board = new Board(level);
      const inBlock = new Set<number>();
      for (let y = 0; y < level.h - 1; y++) {
        for (let x = 0; x < level.w - 1; x++) {
          const block = [y * level.w + x, y * level.w + x + 1, (y + 1) * level.w + x, (y + 1) * level.w + x + 1];
          if (block.every((cell) => board.land[cell] === 1)) for (const cell of block) inBlock.add(cell);
        }
      }
      expect(inBlock.size * 2).toBeGreaterThan(tiles(level));
      const [north, east, south, west] = [0, 1, 2, 3].map((dir) => board.neighbours[level.start * 4 + dir]!);
      expect(Math.max(east!, west!)).toBeGreaterThanOrEqual(0);
      expect(Math.max(north!, south!)).toBeGreaterThanOrEqual(0);
    });
  });

  it('the measurements see what was wrong with the board that board 2 replaces', () => {
    const old = unpackLevel({ id: 'ftue-2', w: 4, h: 4, rows: ['....', 'K~~.', 'o..o', '....'], sol: 'NEEESSSWNWSWN', seed: 9, grade: [0, 12, 176, 200, 5, 0, 9, 100, 100] });
    const walks = walksOf(old);
    expect([walks.solutions, walks.ends]).toEqual([5, 28]);
    expect(walks.randomSuccess).toBe(0.3125);
    expect(walks.finishableFirstSteps).toEqual(walks.firstSteps);
    // The one line of the eye: down onto the lantern, across to the other. Nothing finishes it.
    expect(eyeLines(old).lines).toEqual([[4, 8, 9, 10, 11]]);
    expect(walks.canBeFinished([4, 8, 9, 10, 11])).toBe(false);
    expect(walks.canBeFinished([4, 8])).toBe(true);
    expect(walks.canBeFinished([4, 8, 9])).toBe(false);
  });

  it('board 1 and board 3 by the same measurements: one cannot be lost, the other keeps its tempting dead end', () => {
    const first = walksOf(pack[0]!);
    expect([first.solutions, first.ends, first.randomSuccess]).toEqual([8, 8, 1]);
    expect(first.finishableFirstSteps).toEqual(first.firstSteps);

    const third = walksOf(pack[2]!);
    expect([third.solutions, third.ends]).toEqual([2, 88]);
    expect(third.finishableFirstSteps).toHaveLength(1);
    expect(third.firstSteps).toHaveLength(2);
    expect(third.randomSuccess).toBeLessThan(0.05);
    // Every line of the eye on board 3 runs into the dead end: that is the lesson, and it has Undo and a caption.
    for (const line of eyeLines(pack[2]!).lines) expect(third.canBeFinished(line), line.join(',')).toBe(false);
  });

  it('board 3 has a tempting dead end: a mistake is likely, and the board is still small', () => {
    const level = pack[2]!;
    expect(level.w).toBe(4);
    expect([4, 5]).toContain(level.h);
    expect([2, 3]).toContain(level.lanterns.length);
    expect(level.grade.casualWins).toBeGreaterThanOrEqual(50);
    expect(level.grade.casualWins).toBeLessThanOrEqual(110);
    // The dead end: a lantern on a spit two steps from the keeper. Lighting it first ends the line there;
    // the spit is where the line has to finish.
    const board = new Board(level);
    const landSides = (cell: number): number[] => [0, 1, 2, 3].map((dir) => board.neighbours[cell * 4 + dir]!).filter((n) => n >= 0);
    const spit = level.lanterns.find((cell) => landSides(cell).length === 1);
    expect(spit).toBeDefined();
    const door = landSides(spit!)[0]!;
    const line = new Line(board);
    expect(line.legalMoves()).toContain(door);
    line.push(door);
    line.push(spit!);
    expect(line.isStuck()).toBe(true);
    expect(level.solution[level.solution.length - 1]).toBe(spit);
  });

  it('board 4 is the first real puzzle: one way through, ending on a corner, that neither two moves of care nor the corners-first habit finds every time', () => {
    const level = pack[3]!;
    expect(level.id).toBe('ftue-4');
    expect([level.w, level.h, tiles(level)]).toEqual([4, 5, 16]);
    expect(level.lanterns).toHaveLength(3);
    const walks = walksOf(level);
    expect(walks.solutions).toBe(1);
    expect(level.grade.solutions).toBe(1);
    expect(level.solution[level.solution.length - 1]).toBe(0);
    expect(walks.randomSuccess).toBeLessThan(0.5);
    // Casual 34%, two-ahead 45%, corners-first 0%: the numbers of the design (H17), run again by the grade test above.
    expect([level.grade.casualWins, level.grade.carefulWins, level.grade.thumbWins]).toEqual([68, 45, 0]);
  });

  it('the three peaks need a plan: one way through, and the look-ahead players fail most of the time', () => {
    const peaks = pack.slice(21);
    expect(peaks.map((level) => level.id)).toEqual(['peak-1', 'peak-2', 'peak-3']);
    for (const level of peaks) {
      expect(walksOf(level).solutions, level.id).toBe(1);
      expect(level.grade.tier, level.id).toBe('medium');
      expect(level.grade.carefulWins, level.id).toBeLessThanOrEqual(45);
      expect(level.grade.thumbWins, level.id).toBeLessThanOrEqual(30);
    }
    // The numbers of the design (H24): casual 27%, 25.5% and 28%; two-ahead 26, 24 and 28; corners-first 25, 21 and 22.
    expect(peaks.map((level) => [level.grade.casualWins, level.grade.carefulWins, level.grade.thumbWins])).toEqual([
      [54, 26, 25],
      [51, 24, 21],
      [56, 28, 22],
    ]);
  });

  it('Night Watch boards 1 to 20 come in four laps of five: easier boards that ask more and more care, a peak, a rest', () => {
    const byId = new Map(pack.map((level) => [level.id, level]));
    const watch = PACK_ORDER.map((id) => byId.get(id)!);
    for (let lap = 0; lap < 4; lap++) {
      const [first, second, ramp, peak, rest] = watch.slice(lap * 5, lap * 5 + 5).map((level) => level.grade);
      const name = `lap ${lap + 1}`;
      // The careful player's wins fall from the first board to the third (ties broken by the casual walker's).
      for (const [a, b] of [[first!, second!], [second!, ramp!]] as const) {
        expect(a.carefulWins, name).toBeGreaterThanOrEqual(b.carefulWins);
        if (a.carefulWins === b.carefulWins) expect(a.casualWins, name).toBeGreaterThanOrEqual(b.casualWins);
      }
      // The peak is the board of the lap that care gets through least often, and never below medium.
      for (const other of [first!, second!, ramp!, rest!]) expect(peak!.carefulWins, name).toBeLessThan(other.carefulWins);
      expect(TIERS.indexOf(peak!.tier), name).toBeGreaterThanOrEqual(TIERS.indexOf('medium'));
      expect(rest!.tier, name).toBe('gentle');
    }
    // The lap ends on a rest, so the first generated board (the first of a lap) follows naturally.
    expect(watch[19]!.grade.tier).toBe('gentle');
    // Every board of Night Watch's opening is an opener or a peak in a 4x4 to 5x5 box, with 2 to 4 lanterns.
    for (const level of watch) {
      expect(level.id.startsWith('pack-') || level.id.startsWith('peak-'), level.id).toBe(true);
      expect(Math.min(level.w, level.h), level.id).toBeGreaterThanOrEqual(4);
      expect(Math.max(level.w, level.h), level.id).toBeLessThanOrEqual(5);
      expect(level.lanterns.length, level.id).toBeGreaterThanOrEqual(2);
      expect(level.lanterns.length, level.id).toBeLessThanOrEqual(4);
    }
  });

  it('only boards 1 and 2 cannot be lost: the casual walker, run again, loses every other board sometimes, and boards 4 to 24 at least one time in ten', () => {
    const wins = pack.map((level) => casualWins(level));
    pack.forEach((level, i) => expect(wins[i], level.id).toBe(level.grade.casualWins));
    expect(wins.slice(0, 2)).toEqual([200, 200]);
    pack.slice(2).forEach((level, i) => expect(wins[i + 2], level.id).toBeLessThan(200));
    pack.slice(3).forEach((level, i) => expect(wins[i + 3], level.id).toBeLessThanOrEqual(MAX_CASUAL_WINS));
    // The rests of the four laps are a rest, not a corridor: won six to nine times in ten.
    for (const lap of [0, 1, 2, 3]) {
      const rest = pack.findIndex((level) => level.id === PACK_ORDER[lap * 5 + 4]);
      expect(wins[rest], PACK_ORDER[lap * 5 + 4]).toBeGreaterThanOrEqual(120);
      expect(wins[rest], PACK_ORDER[lap * 5 + 4]).toBeLessThanOrEqual(MAX_CASUAL_WINS);
    }
  });

  it('boards 4 to 24 are all different silhouettes, none a plain rectangle', () => {
    const openers = pack.slice(3);
    expect(new Set(openers.map(silhouette)).size).toBe(openers.length);
    for (const level of openers) expect(tiles(level), level.id).toBeLessThan(level.w * level.h);
  });
});
