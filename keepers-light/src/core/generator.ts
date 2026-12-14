import type { Mechanic } from '../config/game';
import type { DifficultyTier } from '../contracts/events';
import { ChainCheck, neighbourTable } from './chain';
import {
  asLevel,
  carefulWinsSteps,
  casualWinsSteps,
  gradeFromWinsSteps,
  gradeLevel,
  gradeLevelSteps,
  LOOKAHEAD_PLAYOUTS,
  PLAYOUTS,
  SOLUTION_CAP,
  SOLUTION_COUNT_NODE_BUDGET,
  thumbWinsSteps,
  tierOf,
  TIERS,
} from './difficulty';
import { landTarget, type Recipe } from './recipes';
import { hash32, mulberry32, pickWeighted, randInt, shuffle, type Rng } from './rng';
import { axisOf, Board, isSolution, Line, mechanicsOf, mirrorFor, type Refusal } from './rules';
import { solveSteps } from './solver';
import { finish, type Steps } from './steps';
import type { BridgeAxis, Dir, Level, MirrorKind } from './types';

/**
 * The board generator: path first, decorate after, prove, grade, aim.
 *
 *  1. Carve an island inside the recipe's box and find a line over all of it (the reference path).
 *  2. Decorate from that path, so it stays a solution: lanterns spread along it, mirrors where it
 *     turns, bridges where it runs straight, fog only inside the glow of a lantern it has already lit.
 *  3. Run the casual walker (difficulty.ts) to get the tier, then the independent solver
 *     (solver.ts) to prove the board solvable and to count its solutions.
 *  4. Rejection-sample: attempt 0, 1, 2, ... each with its own seed, until a board's tier is one
 *     the recipe wants and the walker does not win it more often than the recipe allows; after
 *     `recipe.attempts` keep the closest. The walker stops early on an attempt that can no longer
 *     replace the best board so far.
 *
 * DETERMINISM. Everything below is integer arithmetic on seeded generators, with fixed iteration
 * orders and stable, total-order selection. The same recipe and seed give the same board on every
 * engine. Any change to this file that changes a board for an existing seed needs
 * GAME.generatorVersion bumped and the procedure in CLAUDE.md ("Changing the generator") followed.
 *
 * IN PIECES. The work is written as Steps (see steps.ts): generateLevelSteps makes a board a
 * fraction of a millisecond at a time, and generateLevel runs those same pieces back to back.
 * There is no second implementation, so the board cannot depend on where the work was paused:
 * nothing here reads a clock, and every board in the making keeps its state to itself.
 */

const DRAFT_SALT = 0x4b4c4701;
const FALLBACK_SALT = 0x4b4c4702;

/** Positions the reference-path search may visit before the attempt is given up. */
const PATH_NODE_BUDGET = 3000;
/** Positions the reference-path search visits between two pauses: about a fifth of a millisecond on a desktop. */
const PATH_NODES_PER_PIECE = 512;
/** Different keepers tried on one island before it is given up. */
const PATH_START_TRIES = 6;
/** Islands carved in one attempt before the attempt is given up. */
const ISLAND_TRIES = 4;

/** A board that is decorated but not yet graded. */
type Draft = Omit<Level, 'grade'>;

interface Built {
  draft: Draft;
  /** Every lantern, mirror, bridge and fogged tile the recipe asked for was placed. */
  exact: boolean;
}

// ---------------------------------------------------------------------------------------------
// 1a. The island
// ---------------------------------------------------------------------------------------------

function landFromShape(shape: readonly string[], w: number, h: number): Uint8Array {
  if (shape.length !== h || shape.some((row) => row.length !== w)) {
    throw new Error(`Recipe shape must be ${h} rows of ${w} characters`);
  }
  const land = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) land[y * w + x] = shape[y]![x] === '~' ? 0 : 1;
  }
  return land;
}

/** Is the land still one piece once `without` is taken away? */
function staysConnected(w: number, h: number, land: Uint8Array, landCount: number, without: number, queue: Int16Array, seen: Uint8Array): boolean {
  const size = w * h;
  let from = -1;
  for (let c = 0; c < size; c++) {
    if (land[c] && c !== without) {
      from = c;
      break;
    }
  }
  if (from < 0) return false;
  seen.fill(0);
  seen[from] = 1;
  seen[without] = 1;
  queue[0] = from;
  let tail = 1;
  for (let at = 0; at < tail; at++) {
    const c = queue[at]!;
    const x = c % w;
    if (c >= w && land[c - w] && !seen[c - w]) (seen[c - w] = 1), (queue[tail++] = c - w);
    if (x < w - 1 && land[c + 1] && !seen[c + 1]) (seen[c + 1] = 1), (queue[tail++] = c + 1);
    if (c + w < size && land[c + w] && !seen[c + w]) (seen[c + w] = 1), (queue[tail++] = c + w);
    if (x > 0 && land[c - 1] && !seen[c - 1]) (seen[c - 1] = 1), (queue[tail++] = c - 1);
  }
  return tail === landCount - 1;
}

/** Land tiles with exactly one land neighbour: a line can only start or end on them. */
function countTips(w: number, h: number, land: Uint8Array, without: number): number {
  const size = w * h;
  let tips = 0;
  for (let c = 0; c < size; c++) {
    if (!land[c] || c === without) continue;
    const x = c % w;
    let n = 0;
    if (c >= w && land[c - w] && c - w !== without) n++;
    if (x < w - 1 && land[c + 1] && c + 1 !== without) n++;
    if (c + w < size && land[c + w] && c + w !== without) n++;
    if (x > 0 && land[c - 1] && c - 1 !== without) n++;
    if (n === 1) tips++;
  }
  return tips;
}

/**
 * Erode a full box down to `target` land tiles, one tile at a time.
 *
 * Each removal is drawn by weight: tiles on the coast, more so next to water already carved (so
 * bays grow instead of the edge fraying evenly) and at the box corners; with a pond planned, one
 * inland tile may go and the pond may grow by a tile or two. A removal is refused when it would
 * split the island, empty a row or column of the box, leave more than two tips (a line has only
 * two ends), or leave the two chequerboard colours too far apart for any line to alternate
 * between them. Returns null when the erosion gets stuck; the caller moves on to the next attempt.
 */
function carveIsland(w: number, h: number, target: number, rng: Rng): Uint8Array | null {
  const size = w * h;
  const land = new Uint8Array(size).fill(1);
  const removals = size - Math.min(size, Math.max(2, target));
  if (removals === 0) return land;

  /** 0 land, 1 open sea (reaches the edge of the box through water), 2 pond. */
  const water = new Uint8Array(size);
  const rowLand = new Int16Array(h).fill(w);
  const colLand = new Int16Array(w).fill(h);
  const weights = new Int32Array(size);
  const queue = new Int16Array(size);
  const seen = new Uint8Array(size);

  // The style of this island: how strongly bays keep growing and corners erode.
  const bayPull = [2, 5, 9][randInt(rng, 3)]!;
  const cornerPull = [0, 3, 8][randInt(rng, 3)]!;
  const pondPlanned = w >= 5 && h >= 5 && removals >= 3 && randInt(rng, 3) === 0;
  const pondMax = 1 + randInt(rng, 3);
  let pondSize = 0;

  let landCount = size;
  /** Tiles of colour 0 ((x + y) even) minus tiles of colour 1. A line alternates colours, so in the end this must be -1, 0 or 1. */
  let balance = size % 2;

  for (let left = removals; left > 0; left--) {
    for (let c = 0; c < size; c++) {
      weights[c] = 0;
      if (!land[c]) continue;
      const x = c % w;
      const y = (c - x) / w;
      const after = balance + ((x + y) % 2 === 0 ? -1 : 1);
      // The last removal must land on a balanced island; before that, one step of slack is fine.
      if (Math.abs(after) > (left === 1 ? 1 : 2)) continue;
      if (rowLand[y] === 1 || colLand[x] === 1) continue;

      let boxSides = 0;
      let seaSides = 0;
      let pondSides = 0;
      for (let d = 0; d < 4; d++) {
        const nx = x + (d === 1 ? 1 : d === 3 ? -1 : 0);
        const ny = y + (d === 2 ? 1 : d === 0 ? -1 : 0);
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) boxSides++;
        else if (water[ny * w + nx] === 1) seaSides++;
        else if (water[ny * w + nx] === 2) pondSides++;
      }

      let weight = 0;
      if (boxSides + seaSides === 0) {
        if (pondSides > 0) weight = pondSize < pondMax ? 8 : 0;
        else if (pondPlanned && pondSize === 0 && x > 1 && y > 1 && x < w - 2 && y < h - 2) weight = 3;
        else if (pondPlanned && pondSize === 0 && x > 0 && y > 0 && x < w - 1 && y < h - 1) weight = 1;
      } else if (pondSides === 0) {
        weight = 2 + bayPull * seaSides + (boxSides === 2 ? cornerPull : 0);
      }
      // Lean toward the colour that is ahead, so the balance rarely needs the hard limit above.
      if (weight > 0 && Math.abs(after) < Math.abs(balance)) weight *= 3;
      weights[c] = weight;
    }

    let chosen = -1;
    for (;;) {
      const c = pickWeighted(rng, weights);
      if (c < 0) return null;
      if (staysConnected(w, h, land, landCount, c, queue, seen) && countTips(w, h, land, c) <= 2) {
        chosen = c;
        break;
      }
      weights[c] = 0;
    }

    const x = chosen % w;
    const y = (chosen - x) / w;
    land[chosen] = 0;
    landCount--;
    rowLand[y] = rowLand[y]! - 1;
    colLand[x] = colLand[x]! - 1;
    balance += (x + y) % 2 === 0 ? -1 : 1;
    const inland =
      x > 0 && y > 0 && x < w - 1 && y < h - 1 && water[chosen - 1] !== 1 && water[chosen + 1] !== 1 && water[chosen - w] !== 1 && water[chosen + w] !== 1;
    water[chosen] = inland ? 2 : 1;
    if (inland) pondSize++;
  }
  return land;
}

// ---------------------------------------------------------------------------------------------
// 1b. The reference path
// ---------------------------------------------------------------------------------------------

/**
 * A line over every land tile, by randomised depth-first search. Moves are tried in Warnsdorff
 * order (fewest onward tiles first) with a random jitter of `spread` added to each key: 8 only
 * breaks ties at random, larger values make twistier paths. Null when the budget runs out.
 *
 * The search keeps its own stack instead of recursing, so that it can pause between two
 * positions (every PATH_NODES_PER_PIECE of them). The random numbers are drawn when a position is
 * first looked at, north to west, so pausing never changes which ones a position gets.
 */
function* searchPathSteps(neighbours: Int16Array, size: number, landCount: number, start: number, rng: Rng, spread: number): Steps<number[] | null> {
  const covered = new Uint8Array(size);
  const chain = new ChainCheck(size, neighbours);
  const path: number[] = [start];
  covered[start] = 1;
  /** The moves of the position at each path length, four slots per length, in the order they are tried. */
  const options = new Int16Array((landCount + 1) * 4);
  /** How many moves the position at each path length has, and how many of them have been tried. */
  const found = new Uint8Array(landCount + 1);
  const tried = new Uint8Array(landCount + 1);
  const keys: number[] = [0, 0, 0, 0];
  let nodes = 0;
  /** The position under the head has not been looked at yet. */
  let unseen = true;

  for (;;) {
    const length = path.length;
    if (unseen) {
      unseen = false;
      if (length === landCount) return path;
      if (++nodes > PATH_NODE_BUDGET) return null;
      if (nodes % PATH_NODES_PER_PIECE === 0) yield;
      found[length] = 0;
      tried[length] = 0;
      const head = path[length - 1]!;
      if (chain.feasible(covered, head, landCount - length)) {
        const base = length * 4;
        let count = 0;
        for (let d = 0; d < 4; d++) {
          const to = neighbours[head * 4 + d]!;
          if (to < 0 || covered[to]) continue;
          let open = 0;
          for (let e = 0; e < 4; e++) {
            const beyond = neighbours[to * 4 + e]!;
            if (beyond >= 0 && !covered[beyond]) open++;
          }
          const key = open * 8 + randInt(rng, spread);
          // Insertion sort by key; equal keys keep the direction order, so the order is total.
          let slot = count;
          while (slot > 0 && keys[slot - 1]! > key) {
            options[base + slot] = options[base + slot - 1]!;
            keys[slot] = keys[slot - 1]!;
            slot--;
          }
          options[base + slot] = to;
          keys[slot] = key;
          count++;
        }
        found[length] = count;
      }
    }

    const next = tried[length]!;
    if (next < found[length]!) {
      tried[length] = next + 1;
      const to = options[length * 4 + next]!;
      covered[to] = 1;
      path.push(to);
      unseen = true;
    } else if (length > 1) {
      covered[path.pop()!] = 0;
    } else {
      return null;
    }
  }
}

/** Chooses the keeper's tile and finds the reference path, or null when this island resists. */
function* findReferencePathSteps(w: number, h: number, land: Uint8Array, rng: Rng): Steps<number[] | null> {
  const size = w * h;
  const neighbours = neighbourTable(w, h, land);
  let landCount = 0;
  let balance = 0;
  const tips: number[] = [];
  const others: number[] = [];
  for (let c = 0; c < size; c++) {
    if (!land[c]) continue;
    landCount++;
    const x = c % w;
    balance += (x + (c - x) / w) % 2 === 0 ? 1 : -1;
    let n = 0;
    for (let d = 0; d < 4; d++) if (neighbours[c * 4 + d]! >= 0) n++;
    (n === 1 ? tips : others).push(c);
  }
  if (landCount < 2 || balance > 1 || balance < -1 || tips.length > 2) return null;

  // A line alternates the two colours, so it must start on the colour that has one tile more.
  const startColour = balance === 1 ? 0 : balance === -1 ? 1 : -1;
  const fits = (c: number): boolean => startColour < 0 || ((c % w) + (c - (c % w)) / w) % 2 === startColour;

  shuffle(rng, tips);
  shuffle(rng, others);
  // With two tips the line runs from one to the other; with one, starting there is the natural keeper's post half the time.
  let starts: number[];
  if (tips.length === 2) starts = tips;
  else if (tips.length === 1 && randInt(rng, 2) === 0) starts = tips.concat(others);
  else starts = others.concat(tips);
  starts = starts.filter(fits);

  const spread = [8, 8, 14, 22][randInt(rng, 4)]!;
  for (let i = 0; i < starts.length && i < PATH_START_TRIES; i++) {
    if (i > 0) yield;
    const path = yield* searchPathSteps(neighbours, size, landCount, starts[i]!, rng, spread);
    if (path) return path;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// 2. Decoration
// ---------------------------------------------------------------------------------------------

function dirBetween(w: number, from: number, to: number): Dir {
  const d = to - from;
  return d === -w ? 0 : d === 1 ? 1 : d === w ? 2 : 3;
}

function chebyshev(w: number, a: number, b: number): number {
  const ax = a % w;
  const bx = b % w;
  return Math.max(Math.abs(ax - bx), Math.abs((a - ax) / w - (b - bx) / w));
}

/**
 * Picks up to `count` of the candidate path indices by weight, keeping picks apart: a tile next to
 * a mirror or bridge already placed is used only when nothing else is left.
 */
function pickApart(rng: Rng, path: readonly number[], candidates: readonly number[], weightOf: (index: number) => number, count: number, taken: Uint8Array, crowded: Uint8Array, neighbours: Int16Array): number[] {
  const chosen: number[] = [];
  const weights = new Int32Array(candidates.length);
  for (let pass = 0; pass < 2 && chosen.length < count; pass++) {
    while (chosen.length < count) {
      for (let k = 0; k < candidates.length; k++) {
        const cell = path[candidates[k]!]!;
        weights[k] = taken[cell] || (pass === 0 && crowded[cell]) ? 0 : weightOf(candidates[k]!);
      }
      const k = pickWeighted(rng, weights);
      if (k < 0) break;
      const cell = path[candidates[k]!]!;
      chosen.push(candidates[k]!);
      taken[cell] = 1;
      for (let d = 0; d < 4; d++) {
        const n = neighbours[cell * 4 + d]!;
        if (n >= 0) crowded[n] = 1;
      }
    }
  }
  return chosen;
}

/**
 * Lantern positions as path indices: the last one within the final eighth of the path, so the
 * end of the line still has something to reach, and the others one per equal stretch before it,
 * kept out of each other's glow where the stretch allows.
 */
function placeLanterns(rng: Rng, w: number, path: readonly number[], count: number, taken: Uint8Array): number[] {
  const length = path.length;
  const free = (i: number): boolean => !taken[path[i]!];
  const chosen: number[] = [];

  let last = -1;
  const late = Math.max(1, Math.floor(length / 8));
  const lateOptions: number[] = [];
  for (let i = length - late; i < length; i++) if (i >= 1 && free(i)) lateOptions.push(i);
  if (lateOptions.length > 0) last = lateOptions[randInt(rng, lateOptions.length)]!;
  else for (let i = length - 1; i >= 1 && last < 0; i--) if (free(i)) last = i;
  if (last < 0 || count <= 0) return chosen;

  const others = Math.min(count - 1, last - 1);
  // Stretch j covers indices first + floor(j * span / others) up to the start of the next one.
  const first = last - 1 >= 2 * others + 1 ? 2 : 1;
  const span = last - first;
  for (let j = 0; j < others; j++) {
    const lo = first + Math.floor((j * span) / others);
    const hi = first + Math.floor(((j + 1) * span) / others);
    const clear: number[] = [];
    const any: number[] = [];
    for (let i = lo; i < hi; i++) {
      if (!free(i)) continue;
      any.push(i);
      if (chebyshev(w, path[i]!, path[last]!) > 1 && chosen.every((other) => chebyshev(w, path[i]!, path[other]!) > 1)) clear.push(i);
    }
    const pool = clear.length > 0 ? clear : any;
    if (pool.length > 0) chosen.push(pool[randInt(rng, pool.length)]!);
  }
  chosen.push(last);
  for (const i of chosen) taken[path[i]!] = 1;
  return chosen;
}

/**
 * Fogged cells. A tile qualifies when a lantern earlier on the reference path has it in its glow,
 * so the reference line always finds it clear. Tiles that touch the route BEFORE that lantern is
 * lit are preferred (the fog then closes a turn the player could otherwise take), and fog likes
 * to gather into a bank.
 */
function placeFog(rng: Rng, w: number, path: readonly number[], lanternIndices: readonly number[], count: number, neighbours: Int16Array, indexOf: Int16Array): number[] {
  const weights = new Int32Array(path.length);
  for (let j = 1; j < path.length; j++) {
    const cell = path[j]!;
    let lit = -1;
    for (const i of lanternIndices) {
      if (i < j && chebyshev(w, cell, path[i]!) <= 1 && (lit < 0 || i < lit)) lit = i;
    }
    if (lit < 0) continue;
    let tempting = false;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[cell * 4 + d]!;
      if (n >= 0 && indexOf[n]! < lit) tempting = true;
    }
    weights[j] = tempting ? 6 : 1;
  }

  const fog: number[] = [];
  while (fog.length < count) {
    const j = pickWeighted(rng, weights);
    if (j < 0) break;
    const cell = path[j]!;
    fog.push(cell);
    weights[j] = 0;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[cell * 4 + d]!;
      if (n >= 0 && weights[indexOf[n]!]! > 0) weights[indexOf[n]!] = weights[indexOf[n]!]! + 4;
    }
  }
  return fog;
}

function ascending(a: number, b: number): number {
  return a - b;
}

/** Turns an island and its reference path into a board. Null when a mechanic the recipe asks for cannot be placed at all. */
function decorate(recipe: Recipe, land: Uint8Array, path: number[], rng: Rng, seed: number, id: string): Built | null {
  const { w, h } = recipe;
  const size = w * h;
  const neighbours = neighbourTable(w, h, land);
  const indexOf = new Int16Array(size).fill(-1);
  path.forEach((cell, i) => {
    indexOf[cell] = i;
  });
  const dirs: Dir[] = [0];
  for (let i = 1; i < path.length; i++) dirs.push(dirBetween(w, path[i - 1]!, path[i]!));

  const landSides = (index: number): number => {
    let n = 0;
    for (let d = 0; d < 4; d++) if (neighbours[path[index]! * 4 + d]! >= 0) n++;
    return n;
  };

  const turns: number[] = [];
  const straights: number[] = [];
  for (let i = 1; i < path.length - 1; i++) (dirs[i] === dirs[i + 1] ? straights : turns).push(i);

  /** The keeper and every tile that already carries a lantern, mirror or bridge. */
  const taken = new Uint8Array(size);
  taken[path[0]!] = 1;
  const crowded = new Uint8Array(size);

  // A mirror on a tile with two land sides changes nothing (the line has to turn there anyway),
  // and a bridge in a one-tile-wide passage is scenery: both are last choices.
  const mirrorAt = pickApart(rng, path, turns, (i) => [0, 0, 1, 6, 12][landSides(i)]!, recipe.mirrors, taken, crowded, neighbours);
  const bridgeAt = pickApart(rng, path, straights, (i) => [0, 0, 2, 8, 8][landSides(i)]!, recipe.bridges, taken, crowded, neighbours);
  const lanternAt = placeLanterns(rng, w, path, recipe.lanterns, taken);
  const fog = placeFog(rng, w, path, lanternAt, recipe.fog, neighbours, indexOf);

  if (lanternAt.length === 0) return null;
  if (recipe.mirrors > 0 && mirrorAt.length === 0) return null;
  if (recipe.bridges > 0 && bridgeAt.length === 0) return null;
  if (recipe.fog > 0 && fog.length === 0) return null;

  const mirrors: { cell: number; kind: MirrorKind }[] = mirrorAt
    .map((i) => ({ cell: path[i]!, kind: mirrorFor(dirs[i]!, dirs[i + 1]!)! }))
    .sort((a, b) => a.cell - b.cell);
  const bridges: { cell: number; axis: BridgeAxis }[] = bridgeAt
    .map((i) => ({ cell: path[i]!, axis: axisOf(dirs[i]!) }))
    .sort((a, b) => a.cell - b.cell);

  const draft: Draft = {
    id,
    w,
    h,
    land: Array.from(land),
    start: path[0]!,
    lanterns: lanternAt.map((i) => path[i]!).sort(ascending),
    mirrors,
    bridges,
    fog: fog.sort(ascending),
    solution: path,
    seed: seed >>> 0,
  };
  const exact =
    lanternAt.length === recipe.lanterns && mirrorAt.length === recipe.mirrors && bridgeAt.length === recipe.bridges && fog.length === recipe.fog;
  return { draft, exact };
}

function* buildDraftSteps(recipe: Recipe, seed: number, attempt: number, id: string): Steps<Built | null> {
  const rng = mulberry32(hash32(DRAFT_SALT, seed, attempt));
  const { w, h } = recipe;
  // Many eroded islands admit no line at all, and the search finds that out in well under a
  // millisecond, so one attempt may carve a few islands before it gives up.
  for (let island = 0; island < ISLAND_TRIES; island++) {
    if (island > 0) yield;
    const land = recipe.shape ? landFromShape(recipe.shape, w, h) : carveIsland(w, h, landTarget(w, h, recipe.coverage), rng);
    if (!land) continue;
    const path = yield* findReferencePathSteps(w, h, land, rng);
    if (!path) continue;
    const built = decorate(recipe, land, path, rng, seed, id);
    if (built && isSolution(asLevel(built.draft), path)) return built;
  }
  return null;
}

/**
 * One attempt of a recipe, graded but not aimed: the pool generateLevel samples from. Null when
 * the attempt produces no board. For scripts/gen-pack.ts and for measuring recipes.
 */
export function generateCandidate(recipe: Recipe, seed: number, attempt: number, id: string): Level | null {
  const built = finish(buildDraftSteps(recipe, seed, attempt, id));
  if (!built) return null;
  const grade = gradeLevel(built.draft);
  return grade.solutions > 0 ? { ...built.draft, grade } : null;
}

/** The last resort when no attempt produced a board: the full box, walked row by row, lanterns only. */
function fallbackDraft(recipe: Recipe, seed: number, id: string): Draft {
  const { w, h } = recipe;
  const land = new Uint8Array(w * h).fill(1);
  const path: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let i = 0; i < w; i++) path.push(y * w + (y % 2 === 0 ? i : w - 1 - i));
  }
  const taken = new Uint8Array(w * h);
  taken[path[0]!] = 1;
  const lanternAt = placeLanterns(mulberry32(hash32(FALLBACK_SALT, seed)), w, path, Math.max(1, recipe.lanterns), taken);
  return {
    id,
    w,
    h,
    land: Array.from(land),
    start: path[0]!,
    lanterns: lanternAt.map((i) => path[i]!).sort(ascending),
    mirrors: [],
    bridges: [],
    fog: [],
    solution: path,
    seed: seed >>> 0,
  };
}

// ---------------------------------------------------------------------------------------------
// 3. Does a mechanic matter?
// ---------------------------------------------------------------------------------------------

/** The same board with one mechanic's decoration taken off. */
export function withoutMechanic(level: Level, mechanic: Mechanic): Level {
  return {
    ...level,
    mirrors: mechanic === 'mirror' ? [] : level.mirrors,
    fog: mechanic === 'fog' ? [] : level.fog,
    bridges: mechanic === 'bridge' ? [] : level.bridges,
  };
}

/**
 * True when the mechanic provably removes solutions. Every mechanic only forbids moves, so the
 * solutions with it are a subset of the solutions without it; it removes some exactly when a
 * solution of the stripped board breaks its rule. The solver lists up to SOLUTION_CAP stripped
 * solutions and each is replayed on the real board. False means "not shown within the budget".
 */
export function mechanicMatters(level: Level, mechanic: Mechanic): boolean {
  return finish(mechanicMattersSteps(level, mechanic));
}

function* mechanicMattersSteps(level: Level, mechanic: Mechanic): Steps<boolean> {
  const board = new Board(level);
  let matters = false;
  yield* solveSteps(withoutMechanic(level, mechanic), {
    maxSolutions: SOLUTION_CAP,
    nodeBudget: SOLUTION_COUNT_NODE_BUDGET,
    onSolution: (path) => {
      matters = new Line(board).replay(path) !== board.landCount;
      return matters;
    },
  });
  return matters;
}

/** The refusals that are a mechanic's own rule at work (rules.ts, Refusal). */
const OWN_REFUSALS: Record<Mechanic, readonly Refusal[]> = {
  mirror: ['mirror'],
  fog: ['fog'],
  bridge: ['bridge_exit', 'bridge_side'],
};

/**
 * True when the reference line meets the mechanic: somewhere along `level.solution`, a tile beside
 * the head, on the island and not yet covered, is refused by the mechanic's own rule (a mirror's
 * turn, a bridge's axis, fog). A mechanic can matter (it removes solutions) and still sit only
 * where the line has no other way on, so that whoever draws the line passes it without seeing it
 * do anything. A debut board is a newcomer's first sight of its mechanic, so it must not be like
 * that.
 */
export function mechanicMet(level: Level, mechanic: Mechanic): boolean {
  const board = new Board(level);
  const line = new Line(board);
  const own = OWN_REFUSALS[mechanic];
  for (let i = 0; i < level.solution.length; i++) {
    if (i > 0) line.push(level.solution[i]!);
    for (let dir = 0; dir < 4; dir++) {
      const to = board.neighbour(line.head, dir as Dir);
      if (to < 0) continue;
      const verdict = line.check(to);
      if (verdict.reason !== null && own.includes(verdict.reason)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// 4. Aim
// ---------------------------------------------------------------------------------------------

/** Steps from a tier to the nearest wanted tier: 0 when the tier is wanted. */
function tierMiss(tier: DifficultyTier, wanted: readonly DifficultyTier[]): number {
  const t = TIERS.indexOf(tier);
  let miss = TIERS.length;
  for (const want of wanted) miss = Math.min(miss, Math.abs(TIERS.indexOf(want) - t));
  return miss;
}

/** How good a candidate is. Compared field by field in this order; lower is better. */
interface Standing {
  /** 1 when a strict recipe's requirements are not met. */
  broken: number;
  /** 1 when the walker wins more often than the recipe's `maxWins`: a board with no wrong move to make. */
  corridor: number;
  /**
   * 1 when the two-ahead player wins more often than the recipe's `maxCareful` or the
   * corners-first player more often than its `maxThumb`: a board that care or habit walks through,
   * with no moment of thought.
   */
  flat: number;
  /** Steps from the board's tier to the nearest wanted tier. */
  miss: number;
  /** Position of the tier among the wanted tiers (0 = most wanted). */
  rank: number;
  /** Mechanics on the board that were not shown to matter. */
  idle: number;
}

interface Scored extends Standing {
  /** The board, graded. Its two look-ahead counts are final only where `careful` and `thumb` are not null. */
  level: Level;
  /** The look-ahead players' exact wins, or null where a run was cut short at a cap or not needed (see LookAt). */
  careful: number | null;
  thumb: number | null;
}

function beats(a: Standing, b: Standing): boolean {
  if (a.broken !== b.broken) return a.broken < b.broken;
  if (a.corridor !== b.corridor) return a.corridor < b.corridor;
  if (a.flat !== b.flat) return a.flat < b.flat;
  if (a.miss !== b.miss) return a.miss < b.miss;
  if (a.rank !== b.rank) return a.rank < b.rank;
  return a.idle < b.idle;
}

/**
 * Where a board with this many walker wins stands before it is proved: as if it met a strict
 * recipe and the recipe's caps, and none of its mechanics were idle.
 */
function standingOf(recipe: Recipe, wanted: readonly DifficultyTier[], wins: number): Standing {
  const tier = tierOf(wins, PLAYOUTS);
  const miss = tierMiss(tier, wanted);
  return {
    broken: 0,
    corridor: recipe.maxWins !== undefined && wins > recipe.maxWins ? 1 : 0,
    flat: 0,
    miss,
    rank: miss === 0 ? wanted.indexOf(tier) : wanted.length,
    idle: 0,
  };
}

/** The walker's counts a new board needs to replace the best so far: the lowest and the highest of them. */
interface WinsWindow {
  least: number;
  most: number;
}

/** Null when no count at all would do. With nothing found yet, every count does. */
function winsWindow(recipe: Recipe, wanted: readonly DifficultyTier[], best: Standing | null): WinsWindow | null {
  if (best === null) return { least: 0, most: PLAYOUTS };
  let least = 0;
  while (least <= PLAYOUTS && !beats(standingOf(recipe, wanted, least), best)) least++;
  if (least > PLAYOUTS) return null;
  let most = PLAYOUTS;
  while (!beats(standingOf(recipe, wanted, most), best)) most--;
  return { least, most };
}

/** What the look-ahead players said about a board, against the recipe's caps. */
interface LookAt {
  flat: number;
  /** Exact wins, or null: not run (no cap), or stopped once past the cap (`flat` is then 1). */
  careful: number | null;
  thumb: number | null;
}

/**
 * Runs the two-ahead player against `maxCareful` and the corners-first player against `maxThumb`,
 * each only as far as it takes to know whether the board stays under its cap: a count under the
 * cap is exact, one past it stops at once. The corners-first player is not asked once the
 * two-ahead player has made the board flat. A recipe without caps runs neither.
 */
function* lookSteps(recipe: Recipe, draft: Draft): Steps<LookAt> {
  let careful: number | null = null;
  if (recipe.maxCareful !== undefined) {
    yield;
    const wins = yield* carefulWinsSteps(draft, LOOKAHEAD_PLAYOUTS, 0, recipe.maxCareful);
    if (wins > recipe.maxCareful) return { flat: 1, careful: null, thumb: null };
    careful = wins;
  }
  let thumb: number | null = null;
  if (recipe.maxThumb !== undefined) {
    yield;
    const wins = yield* thumbWinsSteps(draft, LOOKAHEAD_PLAYOUTS, 0, recipe.maxThumb);
    if (wins > recipe.maxThumb) return { flat: 1, careful, thumb: null };
    thumb = wins;
  }
  return { flat: 0, careful, thumb };
}

/** Proves the board with the independent solver, counts its solutions and checks that its mechanics matter (and, for a strict recipe, that the line meets them). */
function* scoreSteps(recipe: Recipe, built: Built, wins: number, standing: Standing, look: LookAt): Steps<Scored | null> {
  // A look-ahead count still missing goes into the grade as 0 for now; countedSteps puts the real one in before the board leaves.
  const grade = yield* gradeFromWinsSteps(built.draft, { casual: wins, careful: look.careful ?? 0, thumb: look.thumb ?? 0 });
  // The solver must find a line of its own, whatever the reference path says.
  if (grade.solutions === 0) return null;
  const level: Level = { ...built.draft, grade };
  let idle = 0;
  let unmet = 0;
  for (const mechanic of mechanicsOf(level)) {
    yield;
    if (!(yield* mechanicMattersSteps(level, mechanic))) idle++;
    if (recipe.strict && !mechanicMet(level, mechanic)) unmet++;
  }
  const broken = recipe.strict && (!built.exact || idle > 0 || unmet > 0) ? 1 : 0;
  return { level, broken, corridor: standing.corridor, flat: look.flat, miss: standing.miss, rank: standing.rank, idle, careful: look.careful, thumb: look.thumb };
}

/** The chosen board with both look-ahead counts in its grade run to the end, so that the grade is what gradeLevel gives. */
function* countedSteps(chosen: Scored): Steps<Level> {
  const draft = chosen.level;
  const carefulWins = chosen.careful ?? (yield* carefulWinsSteps(draft));
  const thumbWins = chosen.thumb ?? (yield* thumbWinsSteps(draft));
  return { ...draft, grade: { ...draft.grade, carefulWins, thumbWins } };
}

/** Attempts that pass before the next wanted tier of a recipe becomes acceptable, unless the recipe says otherwise (`tierPatience`). */
const ATTEMPTS_PER_TIER = 2;

/**
 * Generates the board of a recipe and seed. Total: it always returns a solvable, graded board
 * (the one exception is a recipe whose `shape` does not fit its box, a programming error, which
 * throws).
 *
 * Attempts are tried in order and the best board so far is kept: one that meets a strict recipe
 * first, then one that is not a corridor (the walker wins it at most `recipe.maxWins` times), then
 * one that is not flat (the two-ahead player wins it at most `recipe.maxCareful` times and the
 * corners-first player at most `recipe.maxThumb` times), then the nearest to a wanted tier, then
 * the more wanted tier, then the one whose mechanics all matter; among equals the earlier attempt.
 * It is returned as soon as its tier is allowed: the most wanted tier from the start, the second
 * after ATTEMPTS_PER_TIER attempts (or the recipe's `tierPatience`), the third after twice as
 * many, and so on, so "most wanted first" shapes the mix of tiers without throwing good boards
 * away. For the first half of the attempts a board with an idle mechanic is held back in the hope
 * of the same tier with none. A corridor or a flat board is never returned early, whatever its
 * tier. When the attempts run out, the best wins, so a corridor or a flat board is returned only
 * when no attempt produced anything else (or, for a strict recipe, anything else that meets it).
 *
 * The players are the costly part of an attempt, and most attempts are thrown away. So the walker
 * is told which counts could still replace the best board (winsWindow) and stops as soon as an
 * attempt cannot reach one; the look-ahead players run only on an attempt that could still replace
 * the best board, and only as far as their caps; the solver runs only on an attempt that could
 * still replace it once the caps are known. That saves work and nothing else: an attempt cut short
 * is one that the full counts would have discarded too, and the board returned carries the full
 * counts (countedSteps).
 */
export function generateLevel(recipe: Recipe, seed: number, id: string): Level {
  return finish(generateLevelSteps(recipe, seed, id));
}

/**
 * generateLevel(), a piece at a time (see steps.ts). This is the one implementation: it pauses
 * between attempts, between the islands and keepers one attempt tries, every few playouts of the
 * players and every few hundred positions of a search, so that no piece is long enough to hold up
 * a frame even on a slow phone.
 */
export function* generateLevelSteps(recipe: Recipe, seed: number, id: string): Steps<Level> {
  const wanted = recipe.tiers.length > 0 ? recipe.tiers : TIERS;
  const patience = Math.ceil(recipe.attempts / 2);
  const perTier = recipe.tierPatience ?? ATTEMPTS_PER_TIER;
  let best: Scored | null = null;
  let open = winsWindow(recipe, wanted, best);

  for (let attempt = 0; attempt < recipe.attempts; attempt++) {
    if (attempt > 0) yield;
    const built = open === null ? null : yield* buildDraftSteps(recipe, seed, attempt, id);
    if (built && open !== null) {
      yield;
      const wins = yield* casualWinsSteps(built.draft, PLAYOUTS, open.least, open.most);
      const standing = standingOf(recipe, wanted, wins);
      // The look-ahead players and the solver are the expensive part: only for boards that could
      // still replace the best, that is, boards that would beat it if they met a strict recipe and
      // the caps, with no idle mechanic. A count the walker cut short lies outside the window, so
      // it never passes here.
      if (best === null || beats(standing, best)) {
        const look = yield* lookSteps(recipe, built.draft);
        const capped: Standing = { ...standing, flat: look.flat };
        if (best === null || beats(capped, best)) {
          yield;
          const scored = yield* scoreSteps(recipe, built, wins, capped, look);
          if (scored && (best === null || beats(scored, best))) {
            best = scored;
            open = winsWindow(recipe, wanted, best);
          }
        }
      }
    }
    if (best !== null && best.broken === 0 && best.corridor === 0 && best.flat === 0 && best.miss === 0) {
      const allowed = 1 + Math.floor((attempt + 1) / perTier);
      if (best.rank < allowed && (best.idle === 0 || attempt + 1 >= patience)) return yield* countedSteps(best);
    }
  }
  if (best !== null) return yield* countedSteps(best);

  const draft = fallbackDraft(recipe, seed, id);
  return { ...draft, grade: yield* gradeLevelSteps(draft) };
}
