import type { BrowserContext, CDPSession, Frame, Page } from '@playwright/test';
import type { CaptionTone, Sheet, SheetAction, TabId } from '../../../src/app/state';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import type { Mechanic } from '../../../src/config/game';
import { CAPTIONS } from '../../../src/content/strings';
import type { Dir } from '../../../src/core/types';
import type { EventName, LoggedEvent } from '../../../src/contracts/events';
import type { SaveData } from '../../../src/contracts/save';
import { ADDRESS } from './addresses';

/**
 * Driving the real game the way a player does: opening it, dragging lines with a mouse or a
 * finger, answering sheets. Everything is read through the test hook `window.__kl` (present with
 * `?e2e=1`, DESIGN.md section 10) and the DOM around the canvas; nothing here reaches into the game.
 */

/** A page, or the frame the game runs in (the sandboxed preview). */
export type Surface = Page | Frame;

function pageOf(surface: Surface): Page {
  return 'mouse' in surface ? surface : surface.page();
}

// --- The calendar -----------------------------------------------------------------------------------

export interface TimeOfDay {
  hour?: number;
  minute?: number;
  second?: number;
}

/** The moment `time` (UTC) on night `night`. Night 1 is the launch Monday. */
export function nightAt(night: number, time: TimeOfDay = {}): number {
  return GAME.launchEpochUtcMs + (night - 1) * MS_PER_DAY + ((time.hour ?? 10) * 60 + (time.minute ?? 0)) * 60_000 + (time.second ?? 0) * 1000;
}

/**
 * The night every test plays unless it pins its own: the Wednesday of launch week, which brings no
 * new mechanic and no lesson. The fixtures pin it on every context they make
 * (tests/e2e/helpers/fixtures.ts), so a test that pins nothing meets the same night on any date.
 */
export const DEFAULT_NIGHT = 3;

/** The pinned clock of a page, as `pinNight` leaves it. */
interface PinnedClock {
  /** Milliseconds added to the real time. */
  shift: number;
  /** Which pin set it: 0 the fixtures' default, then 1, 2 ... in the order the test pinned. */
  rank: number;
  night: number;
}

declare global {
  interface Window {
    /** Put there by `pinNight`. */
    __e2eClock?: PinnedClock;
    /** Put there by `pinNight`: moves the page's clock on by `ms` without a page load. */
    __e2eAdvanceClock?: (ms: number) => void;
  }
}

/** Pins made by the tests of this worker: a later one outranks an earlier one and the default. */
let pinsMade = 0;

async function installClock(context: BrowserContext, night: number, time: TimeOfDay, rank: number): Promise<void> {
  await context.addInitScript(
    (pin: PinnedClock) => {
      // Playwright does not promise an order between init scripts, so each pin knows its rank: the
      // highest one sets the clock, whichever runs first, and the Date in the page is replaced once.
      const existing = window.__e2eClock;
      if (existing) {
        if (existing.rank < pin.rank) Object.assign(existing, pin);
        return;
      }
      const clock: PinnedClock = { ...pin };
      window.__e2eClock = clock;
      const RealDate = Date;
      const now = (): number => RealDate.now() + clock.shift;
      window.Date = new Proxy(RealDate, {
        construct: (target, args: unknown[]) => (args.length === 0 ? new target(now()) : Reflect.construct(target, args)),
        apply: (target) => new target(now()).toString(),
        get: (target, key, receiver) => (key === 'now' ? now : (Reflect.get(target, key, receiver) as unknown)),
      });
      window.__e2eAdvanceClock = (ms) => {
        clock.shift += ms;
      };
    },
    { shift: nightAt(night, time) - Date.now(), rank, night },
  );
}

/**
 * Makes it `night` (at 10:00 UTC unless `time` says otherwise) in every page of the context, from
 * now on: the pages' `Date` runs on from that moment at its real pace, across reloads. Without
 * this a test would meet a different puzzle every day it runs, and another set of rules from one
 * week to the next. A test's own pin wins over the default night of the fixtures, and a later pin
 * over an earlier one. `__kl.setDayOffset(days)` then moves whole days from there.
 */
export async function pinNight(context: BrowserContext, night: number, time: TimeOfDay = {}): Promise<void> {
  pinsMade += 1;
  await installClock(context, night, time, pinsMade);
}

/** The fixtures' default: DEFAULT_NIGHT, outranked by any pin of the test's own. */
export async function pinDefaultNight(context: BrowserContext): Promise<void> {
  await installClock(context, DEFAULT_NIGHT, {}, 0);
}

/** Moves the clock of this page on by `ms`, as if that much time had passed. Lost at the next page load. */
export async function advanceClock(surface: Surface, ms: number): Promise<void> {
  await surface.evaluate((by) => window.__e2eAdvanceClock!(by), ms);
}

/** Moves the clock of this page on to the moment `at` (epoch ms), which must still be to come. Lost at the next page load. */
export async function advanceClockTo(surface: Surface, at: number): Promise<void> {
  const left = await surface.evaluate((target) => {
    const by = target - Date.now();
    if (by > 0) window.__e2eAdvanceClock!(by);
    return by;
  }, at);
  if (left <= 0) throw new Error(`the page's clock was already ${-left} ms past ${new Date(at).toISOString()}`);
}

/** Run in the page: the night its clock was pinned to, or null. */
const clockNight = (): number | null => window.__e2eClock?.night ?? null;

/** The night the page's clock was pinned to; null when it was not pinned. */
export async function pinnedNight(surface: Surface): Promise<number | null> {
  return surface.evaluate(clockNight);
}

/**
 * `pinnedNight` for a page that must not have had a user gesture yet. Playwright's `evaluate`,
 * which `pinnedNight` is built on, counts as one; this asks through a DevTools session of the
 * page (`context.newCDPSession(page)`) with `userGesture: false`, so the page stays untouched.
 */
export async function pinnedNightWithoutGesture(cdp: CDPSession): Promise<number | null> {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression: `(${clockNight.toString()})()`,
    returnByValue: true,
    userGesture: false,
  });
  if (exceptionDetails !== undefined) throw new Error(`the pinned night could not be read: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return typeof result.value === 'number' ? result.value : null;
}

// --- Opening the game -------------------------------------------------------------------------------

export interface OpenOptions {
  /** Which build: an address from ./addresses. Default: the web build. */
  base?: string;
  /** Further query parameters; `e2e=1` is always there. */
  query?: Record<string, string>;
  /** The fragment without '#', e.g. 'watch-ABCD'. */
  hash?: string;
}

export function gameUrl(options: OpenOptions = {}): string {
  const url = new URL(options.base ?? ADDRESS.web);
  url.searchParams.set('e2e', '1');
  for (const [name, value] of Object.entries(options.query ?? {})) url.searchParams.set(name, value);
  if (options.hash) url.hash = options.hash;
  return url.href;
}

/**
 * Thrown by `ready`, `boardShown`, `sheetShown` and sound.spec.ts's `openUntouched` for a game
 * opened on whatever date the machine has.
 */
export const UNPINNED =
  'The game was opened without a pinned night, so it plays whatever night today is. Open it in a context the ' +
  'fixtures made (tests/e2e/helpers/fixtures.ts pins the default night) or call pinNight (tests/e2e/helpers/game.ts) first.';

/**
 * Waits until the first board is on screen and takes input, and stops a game opened without a
 * pinned night. Every way the suite opens a game it plays meets this check: `openGame`, `reload`
 * and `openFrame` (helpers/frame.ts) pass here; a test that opens the game with `page.goto` calls
 * `ready` itself or meets the same check in `boardShown` and `sheetShown`; and sound.spec.ts's
 * `openUntouched`, which may evaluate nothing in the page before the first touch, asks
 * `pinnedNightWithoutGesture`. Only boot.spec.ts's tests of a start that fails wait on none of
 * them: they read the note the page shows, which no night changes.
 */
export async function ready(surface: Surface): Promise<void> {
  await surface.waitForFunction(() => window.__kl !== undefined);
  if ((await pinnedNight(surface)) === null) throw new Error(UNPINNED);
  await surface.evaluate(() => window.__kl!.ready);
}

export async function openGame(page: Page, options: OpenOptions = {}): Promise<void> {
  await page.goto(gameUrl(options));
  await ready(page);
}

export async function reload(page: Page): Promise<void> {
  await page.reload();
  await ready(page);
}

/**
 * What `document.visibilityState` says from now on in this page, announced with the event a
 * browser sends when a tab goes to the background or comes back. Lost at the next page load.
 */
export async function setVisibility(page: Page, state: 'visible' | 'hidden'): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

/** Counts the page's loads (its first one included, if counting starts before it). */
export function countLoads(page: Page): { readonly count: number } {
  const counter = { count: 0 };
  page.on('load', () => {
    counter.count += 1;
  });
  return counter;
}

// --- Reading the game -------------------------------------------------------------------------------

export interface Snapshot {
  tab: TabId;
  bare: boolean;
  subtitle: string;
  streak: number | null;
  sheet: Sheet['kind'] | null;
  toast: string | null;
  caption: string;
  captionTone: CaptionTone;
  /** Ids of the controls under the board, left to right. */
  controls: string[];
  glowing: string[];
  disabled: string[];
  hud: { lit: number; lanterns: number; covered: number; total: number } | null;
  done: boolean;
  result: { stars: number; text: string } | null;
  locked: boolean;
  badges: TabId[];
  level: { id: string; w: number; h: number; tier: string; cells: number; lanterns: number } | null;
  path: number[];
}

export async function snapshot(surface: Surface): Promise<Snapshot> {
  return surface.evaluate(() => {
    const kl = window.__kl!;
    const state = kl.state();
    const level = kl.level();
    return {
      tab: state.tab,
      bare: state.bare === true,
      subtitle: state.header.subtitle,
      streak: state.header.streak ? state.header.streak.nights : null,
      sheet: state.sheet ? state.sheet.kind : null,
      toast: state.toast ? state.toast.text : null,
      caption: state.play.caption.text,
      captionTone: state.play.caption.tone,
      controls: state.play.controls.map((control) => control.id),
      glowing: state.play.controls.filter((control) => control.glow).map((control) => control.id),
      disabled: state.play.controls.filter((control) => control.disabled).map((control) => control.id),
      hud: state.play.hud,
      done: state.play.done !== null,
      result: state.play.result,
      locked: state.play.locked !== null,
      badges: state.badges,
      level: level
        ? { id: level.id, w: level.w, h: level.h, tier: level.grade.tier, cells: level.solution.length, lanterns: level.lanterns.length }
        : null,
      path: kl.path(),
    };
  });
}

export async function sheet(surface: Surface): Promise<Sheet | null> {
  return surface.evaluate(() => window.__kl!.state().sheet);
}

export async function save(surface: Surface): Promise<SaveData> {
  return surface.evaluate(() => window.__kl!.save());
}

/**
 * Until this copy has nothing left to write: the stored save is the one it holds. A copy that
 * writes after a second copy has loaded makes that second copy stale (DESIGN.md section 8), so a
 * test that means the second copy to be the live one waits for this before opening it.
 */
export async function allWritten(page: Page): Promise<void> {
  await page.waitForFunction((key) => localStorage.getItem(key) === JSON.stringify(window.__kl!.save()), GAME.storage.save);
}

export async function events(surface: Surface): Promise<LoggedEvent[]> {
  return surface.evaluate(() => window.__kl!.events());
}

export async function eventsNamed<K extends EventName>(surface: Surface, name: K): Promise<Array<LoggedEvent<K>>> {
  return (await events(surface)).filter((event): event is LoggedEvent<K> => event.name === name);
}

export async function eventNames(surface: Surface): Promise<EventName[]> {
  return (await events(surface)).map((event) => event.name);
}

/**
 * Changes the stored save and reloads: the open copy is stale from the write on (it will not
 * write over the change), and the page that follows starts from it.
 */
export async function rewriteSave(page: Page, change: (data: SaveData) => void): Promise<void> {
  const data = await save(page);
  change(data);
  await page.evaluate(({ key, text }) => localStorage.setItem(key, text), { key: GAME.storage.save, text: JSON.stringify(data) });
  await reload(page);
}

/** Moves the game's clock by whole days from the pinned night and applies the new-night rules. */
export async function setDayOffset(surface: Surface, days: number): Promise<void> {
  await surface.evaluate((offset) => window.__kl!.setDayOffset(offset), days);
}

// --- Drawing ----------------------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

/** Centres of tiles of the board on screen, in the viewport's CSS pixels. */
export async function centres(surface: Surface, cells: readonly number[]): Promise<Point[]> {
  const points = await surface.evaluate((wanted) => wanted.map((cell) => window.__kl!.cellCenter(cell)), cells);
  return points.map((point, index) => {
    if (point === null) throw new Error(`no board on screen: tile ${cells[index]} has no place`);
    return point;
  });
}

export interface DragOptions {
  /** Pointer positions per tile. A finger sends several; 2 is a quick drag. Default 4. */
  samples?: number;
}

/**
 * One stroke with the mouse: press on the first tile, move through the others, lift. The pointer
 * passes through several positions per tile, as a finger does.
 */
export async function drag(surface: Surface, cells: readonly number[], options: DragOptions = {}): Promise<void> {
  const mouse = pageOf(surface).mouse;
  const points = await centres(surface, cells);
  const first = points[0];
  if (first === undefined) return;
  await mouse.move(first.x, first.y);
  await mouse.down();
  for (const point of points.slice(1)) await mouse.move(point.x, point.y, { steps: options.samples ?? 4 });
  await mouse.up();
}

/** A fingertip, moved through the DevTools protocol: real touch events, which a mouse cannot make. */
export interface Finger {
  down(at: Point): Promise<void>;
  move(to: Point): Promise<void>;
  up(): Promise<void>;
  cancel(): Promise<void>;
  /** One stroke through the centres of `cells` of the board on `surface`. */
  stroke(surface: Surface, cells: readonly number[], options?: DragOptions): Promise<void>;
}

export async function finger(page: Page): Promise<Finger> {
  const session = await page.context().newCDPSession(page);
  let at: Point = { x: 0, y: 0 };
  const touch = (type: 'touchStart' | 'touchMove', point: Point): Promise<unknown> =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x: point.x, y: point.y, id: 1 }] });
  const self: Finger = {
    async down(point) {
      at = point;
      await touch('touchStart', point);
    },
    async move(to) {
      at = to;
      await touch('touchMove', to);
    },
    async up() {
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    async cancel() {
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    },
    async stroke(surface, cells, options = {}) {
      const points = await centres(surface, cells);
      const first = points[0];
      if (first === undefined) return;
      const samples = options.samples ?? 4;
      await self.down(first);
      for (const point of points.slice(1)) {
        const from = at;
        for (let step = 1; step <= samples; step++) {
          await self.move({ x: from.x + ((point.x - from.x) * step) / samples, y: from.y + ((point.y - from.y) * step) / samples });
        }
      }
      await self.up();
    },
  };
  return self;
}

/**
 * Drags the rest of the reference solution from the head of the line, with the mouse, up to the
 * tile at index `upTo` of the solution (default: the last, which lights the board). The line on
 * the board must lie on the reference solution.
 */
export async function dragSolution(surface: Surface, upTo?: number, options: DragOptions = { samples: 2 }): Promise<void> {
  const cells = await surface.evaluate((limit) => {
    const kl = window.__kl!;
    const level = kl.level();
    if (level === null) throw new Error('no board on screen');
    const path = kl.path();
    if (path.some((cell, index) => level.solution[index] !== cell)) throw new Error(`the line ${path.join(',')} is off the reference solution`);
    return level.solution.slice(path.length - 1, limit === null ? undefined : limit + 1);
  }, upTo ?? null);
  await drag(surface, cells, options);
}

// --- Waiting for what the game does next ------------------------------------------------------------

/** The board with this id is on screen with its line at the keeper (or already drawn, for a restored line). */
export async function boardShown(surface: Surface, id: string | RegExp): Promise<void> {
  const [source, flags] = typeof id === 'string' ? [null, ''] : [id.source, id.flags];
  const outcome = await surface.waitForFunction(
    ({ wanted, pattern, patternFlags }) => {
      const kl = window.__kl;
      if (kl !== undefined && window.__e2eClock === undefined) return 'unpinned';
      const level = kl?.level();
      if (!kl || !level || kl.state().sheet !== null) return false;
      return (pattern === null ? level.id === wanted : new RegExp(pattern, patternFlags).test(level.id)) && 'shown';
    },
    { wanted: typeof id === 'string' ? id : '', pattern: source, patternFlags: flags },
  );
  if ((await outcome.jsonValue()) === 'unpinned') throw new Error(UNPINNED);
}

export async function sheetShown(surface: Surface, kind: Sheet['kind']): Promise<void> {
  const outcome = await surface.waitForFunction((wanted) => {
    const kl = window.__kl;
    if (kl !== undefined && window.__e2eClock === undefined) return 'unpinned';
    return kl?.state().sheet?.kind === wanted && 'shown';
  }, kind);
  if ((await outcome.jsonValue()) === 'unpinned') throw new Error(UNPINNED);
  // Drawn as well: the state changes a frame before the sheet is in the document.
  await surface.locator(`.sheet-layer:not(.is-leaving)[data-sheet="${kind}"]`).waitFor();
}

export async function noSheet(surface: Surface): Promise<void> {
  await surface.waitForFunction(() => window.__kl?.state().sheet === null);
}

/** Presses a button of the open sheet. `dismiss` is the close mark in its head. */
export async function answerSheet(surface: Surface, action: SheetAction): Promise<void> {
  const kind = await surface.evaluate(() => window.__kl!.state().sheet?.kind ?? null);
  if (kind === null) throw new Error('no sheet is open');
  const layer = surface.locator(`.sheet-layer:not(.is-leaving)[data-sheet="${kind}"]`);
  const button = action === 'dismiss' ? layer.locator('.sheet__close') : layer.locator(`.sheet__foot [data-action="${action}"]`);
  await button.first().click();
}

/**
 * Opens a tab by its button, until the game has it open and has drawn it. The interface draws a
 * change of state at the next frame, and a busy machine can be slow to give one, so text read
 * straight after the state turned would still be that of the tab before.
 */
export async function openTab(surface: Surface, tab: TabId): Promise<void> {
  await surface.locator(`button[data-tab="${tab}"]`).click();
  await surface.waitForFunction((wanted) => window.__kl!.state().tab === wanted, tab);
  await settled(surface);
}

export async function pressControl(surface: Surface, id: string): Promise<void> {
  await surface.locator(`[data-control="${id}"]`).click();
}

/** Until the toast with this text is on screen. */
export async function toastShown(surface: Surface, text: string): Promise<void> {
  await surface.waitForFunction((wanted) => window.__kl?.state().toast?.text === wanted, text);
}

// --- Whole stretches of play ------------------------------------------------------------------------

/**
 * Lights the board on screen by dragging its reference solution and waits for what follows the
 * celebration: a sheet, or another board with its line at the keeper.
 */
export async function lightBoard(surface: Surface): Promise<void> {
  const before = await surface.evaluate(() => window.__kl!.level()?.id ?? null);
  await dragSolution(surface);
  await surface.waitForFunction((previous) => {
    const kl = window.__kl!;
    const state = kl.state();
    const level = kl.level();
    if (state.sheet !== null || state.play.result !== null || state.play.done !== null) return true;
    return level !== null && level.id !== previous && kl.path().length === 1;
  }, before);
}

/** Plays the three first-night boards by dragging, up to the sheet that follows them. */
export async function playFirstNightBoards(surface: Surface): Promise<void> {
  for (const board of [1, 2, 3]) {
    await boardShown(surface, `ftue-${board}`);
    await lightBoard(surface);
  }
  await sheetShown(surface, 'prologue');
}

/**
 * The whole first night. 'primary' is "One more night" (tonight's puzzle, or what comes before
 * it), 'secondary' is "Continue tomorrow" (the island tab).
 */
export async function playFirstNight(surface: Surface, answer: 'primary' | 'secondary'): Promise<void> {
  await playFirstNightBoards(surface);
  await answerSheet(surface, answer);
  await surface.waitForFunction(() => {
    const state = window.__kl!.state();
    return state.bare !== true && state.sheet?.kind !== 'prologue';
  });
}

/**
 * Lights the board on screen with the debug hook instead of a drag, for the nights a test only
 * needs to have been lit. Everything a real finish does happens, without the celebration.
 */
export async function solveQuietly(surface: Surface): Promise<void> {
  await surface.evaluate(() => window.__kl!.solve());
}

/**
 * The first night without drawing, for tests about what comes after it: the three boards are lit
 * with the debug hook and the prologue is answered ('primary': "One more night").
 */
export async function passFirstNight(surface: Surface, answer: 'primary' | 'secondary' = 'primary'): Promise<void> {
  for (const board of [1, 2, 3]) {
    await boardShown(surface, `ftue-${board}`);
    await solveQuietly(surface);
  }
  await sheetShown(surface, 'prologue');
  await answerSheet(surface, answer);
  await surface.waitForFunction(() => {
    const state = window.__kl!.state();
    return state.bare !== true && state.sheet?.kind !== 'prologue';
  });
}

/** The slip of the finger lasts 0.8 s (src/core/run.ts): a step back after this long is an undo. */
export const PAST_SLIP_GRACE_MS = 900;

/** Directions in the order up, right, down, left (src/core/types.ts). */
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

/**
 * A walk that never thinks ahead, on a board without mirrors or bridges: from the keeper, always
 * the first free land neighbour in `order` (0 up, 1 right, 2 down, 3 left), until there is none.
 */
export async function blindWalk(surface: Surface, order: readonly number[]): Promise<{ walk: number[]; land: number }> {
  const level = await surface.evaluate(() => window.__kl!.level()!);
  if (level.mirrors.length + level.bridges.length > 0) throw new Error(`${level.id} has mirrors or bridges: a blind walk does not know them`);
  const walk = [level.start];
  for (;;) {
    const head = walk[walk.length - 1]!;
    const x = head % level.w;
    const y = Math.floor(head / level.w);
    const next = order
      .map((dir) => ({ x: x + DX[dir]!, y: y + DY[dir]! }))
      .filter((at) => at.x >= 0 && at.y >= 0 && at.x < level.w && at.y < level.h)
      .map((at) => at.y * level.w + at.x)
      .find((cell) => level.land[cell] === 1 && !walk.includes(cell));
    if (next === undefined) return { walk, land: level.land.filter((tile) => tile === 1).length };
    walk.push(next);
  }
}

export interface WrongStep {
  /** Draw the reference line up to this index of the solution first. */
  upTo: number;
  /** Then try to step onto this tile. */
  cell: number;
  /** The one-line notice the refusal must show. */
  caption: string;
}

/**
 * A step that `mechanic` forbids, found on the reference line of the board on screen:
 *  - mirror: on a mirror, any free tile other than the one it turns the line to;
 *  - bridge: on a bridge, any free tile to its side;
 *  - fog: before the first lantern is lit (so all fog is still down), a fogged neighbour of the head.
 */
export async function wrongStep(surface: Surface, mechanic: Mechanic): Promise<WrongStep> {
  const level = await surface.evaluate(() => window.__kl!.level()!);
  const { w, solution } = level;
  const dirBetween = (from: number, to: number): Dir => {
    if (to === from - w) return 0;
    if (to === from + 1) return 1;
    if (to === from + w) return 2;
    return 3;
  };
  const neighbours = (cell: number): number[] => {
    const x = cell % w;
    const out = [cell - w, cell + w].filter((next) => next >= 0 && next < level.land.length);
    if (x > 0) out.push(cell - 1);
    if (x < w - 1) out.push(cell + 1);
    return out.filter((next) => level.land[next] === 1);
  };
  const special = (cell: number): boolean => level.mirrors.some((m) => m.cell === cell) || level.bridges.some((b) => b.cell === cell);
  const firstLantern = solution.findIndex((cell) => level.lanterns.includes(cell));
  for (let upTo = 0; upTo < solution.length - 1; upTo++) {
    const head = solution[upTo]!;
    const drawn = solution.slice(0, upTo + 1);
    const free = neighbours(head).filter((cell) => !drawn.includes(cell) && cell !== solution[upTo + 1]);
    const cell = free[0];
    if (cell === undefined) continue;
    if (mechanic === 'mirror' && upTo > 0 && level.mirrors.some((m) => m.cell === head)) {
      return { upTo, cell, caption: CAPTIONS.mirror(dirBetween(head, solution[upTo + 1]!)) };
    }
    if (mechanic === 'bridge' && upTo > 0 && level.bridges.some((b) => b.cell === head)) {
      return { upTo, cell, caption: CAPTIONS.bridgeExit(dirBetween(solution[upTo - 1]!, head)) };
    }
    if (mechanic === 'fog' && upTo < firstLantern && !special(head)) {
      const fogged = free.find((next) => level.fog.includes(next) && !special(next));
      if (fogged !== undefined) return { upTo, cell: fogged, caption: CAPTIONS.fog };
    }
  }
  throw new Error(`no step that ${mechanic} forbids was found along the reference line of ${level.id}`);
}

/** A line on the board on screen that ends with its head stuck and tiles left over: some blind walk that falls short. */
export async function deadWalk(surface: Surface): Promise<number[]> {
  const orders = [
    [0, 1, 2, 3],
    [1, 2, 3, 0],
    [2, 3, 0, 1],
    [3, 0, 1, 2],
    [3, 2, 1, 0],
    [0, 3, 2, 1],
    [1, 0, 3, 2],
    [2, 1, 0, 3],
  ];
  for (const order of orders) {
    const { walk, land } = await blindWalk(surface, order);
    if (walk.length < land && walk.length >= 3) return walk;
  }
  throw new Error('every blind walk lights this board: no dead line to draw');
}

/**
 * Lights tonight's puzzle on screen with the debug hook, closes its done-for-today sheet with
 * "Done for today", and closes unanswered the one follow-up a session may bring (the reminder
 * offer, the monthly question).
 */
export async function finishTonightQuietly(surface: Surface): Promise<void> {
  await solveQuietly(surface);
  await sheetShown(surface, 'daily_done');
  await answerSheet(surface, 'primary');
  await surface.waitForFunction(() => window.__kl!.state().sheet?.kind !== 'daily_done');
  const followUp = await surface.evaluate(() => window.__kl!.state().sheet?.kind ?? null);
  if (followUp === 'reminder_prompt' || followUp === 'survey') {
    await sheetShown(surface, followUp);
    await answerSheet(surface, 'dismiss');
    await noSheet(surface);
  }
}

/**
 * A player with `dailies` nights lit, one a night from night `from`, ending on the last of those
 * nights with its done-for-today sheet closed. The page must show tonight's dark puzzle of night
 * `from`; `pinned` is the night `pinNight` set. Mechanics' notes are confirmed as they come. The
 * nights are lit with the debug hook.
 */
export async function lightNights(surface: Surface, from: number, dailies: number, pinned: number): Promise<void> {
  for (let night = from; night < from + dailies; night++) {
    if (night !== from) await setDayOffset(surface, night - pinned);
    await surface.waitForFunction((wanted) => window.__kl!.level()?.id === `daily-${wanted}`, night);
    while ((await surface.evaluate(() => window.__kl!.state().sheet?.kind ?? null)) === 'discovery') {
      await sheetShown(surface, 'discovery');
      await answerSheet(surface, 'primary');
      await surface.waitForFunction(() => document.querySelector('.sheet-layer.is-leaving') === null);
    }
    await finishTonightQuietly(surface);
  }
}

/**
 * Lights the Night Watch board on screen with the debug hook, presses "Next watch" and waits for
 * the next board with its line at the keeper. Returns that board's id.
 */
export async function nextWatchBoard(surface: Surface): Promise<string> {
  const previous = await surface.evaluate(() => window.__kl!.level()!.id);
  await solveQuietly(surface);
  await surface.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'next_watch'));
  await surface.locator('[data-control="next_watch"]').click();
  const next = await surface.waitForFunction((id) => {
    const kl = window.__kl!;
    const level = kl.level();
    return level !== null && level.id !== id && kl.path().length === 1 && kl.state().sheet === null ? level.id : false;
  }, previous);
  return (await next.jsonValue()) as string;
}

/** Two animation frames: what the game does in response to a state is on screen by then. */
export async function settled(surface: Surface): Promise<void> {
  await surface.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/**
 * Until what `selectors` match has come to rest: neither those elements nor any of their ancestors
 * has a transition or a finite animation still to run (a tab bar fading in, a sheet rising, a
 * toast arriving). An endless one, such as a button's breathing glow, is not waited for. Styles,
 * boxes and pixels read after this are the ones a player sees once the screen is still. Waits two
 * frames first, so that what the last change of state starts has started.
 */
export async function stillDrawn(surface: Surface, selectors: string | readonly string[]): Promise<void> {
  await settled(surface);
  await surface.waitForFunction(
    (wanted) => {
      const moving = new Set<Element>();
      for (const animation of document.getAnimations()) {
        if (!animation.pending && animation.playState !== 'running') continue;
        const effect = animation.effect;
        if (!(effect instanceof KeyframeEffect) || effect.target === null) continue;
        if (effect.getComputedTiming().endTime === Infinity) continue;
        moving.add(effect.target);
      }
      if (moving.size === 0) return true;
      for (const selector of wanted) {
        for (const element of document.querySelectorAll(selector)) {
          for (let at: Element | null = element; at !== null; at = at.parentElement) if (moving.has(at)) return false;
        }
      }
      return true;
    },
    typeof selectors === 'string' ? [selectors] : [...selectors],
  );
}
