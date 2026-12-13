import type { LoggedEvent } from '../contracts/events';
import type { ComputeHint, LevelSource } from '../contracts/levels';
import type { SaveData } from '../contracts/save';
import type { Services } from '../contracts/services';
import type { Level } from '../core/types';
import type { GameView } from '../game/contract';
import type { SaveStore } from '../meta/save';
import type { AppState, AppStore, Dispatch } from './state';

/**
 * What the controller needs from outside itself. Everything arrives as a dependency, so the
 * controller runs in plain Node with fakes; src/main.ts supplies the real things.
 */

/**
 * The few browser features the controller uses directly. Every method must be safe where the
 * feature is missing or refused (sandboxed frames, old browsers): report failure, never throw.
 */
export interface BrowserPort {
  /**
   * The system share sheet. 'cancelled': the player closed it, which is a choice, not a failure.
   * 'failed': there is none here, or it refused.
   */
  share(text: string): Promise<'shared' | 'cancelled' | 'failed'>;
  /** True where this document may open the system share sheet at all. False in a frame that is not allowed to. */
  canShare(): boolean;
  /** Copy text to the clipboard. False when the browser would not. */
  copy(text: string): Promise<boolean>;
  /**
   * The text of a file that is served next to the game (`path` relative to the page; never
   * another host). Null on any failure: no network, no such file, a frame that may not fetch.
   */
  readText(path: string): Promise<string | null>;
  /** Hand a file to the player. Must be called inside a tap. False when it could not be offered. */
  download(file: Blob, filename: string): boolean;
  /** Remove the `watch-<code>` part of the address, so a reload does not replay the challenge. */
  clearChallengeLink(): void;
  /**
   * Remove `source`, `utm_source` and `ref` from the address, keeping every other parameter and
   * the fragment, so a reload or a restored tab is not counted as opened from a reminder or a
   * campaign again.
   */
  clearLaunchSource(): void;
  /** Reload the page. Returns normally where the browser will not; the caller must have left the game in a state that can go on. */
  reload(): void;
  /** The device's "reduce motion" preference. */
  prefersReducedMotion(): boolean;
  /** True when a service worker controls the page: this visit was served from the cache. */
  servedByWorker(): boolean;
  /** True when the game runs as an installed app (its own window, no browser bars). */
  runsInstalled(): boolean;
}

/** Timers and a stopwatch, so tests can run a session without waiting. */
export interface Timers {
  /** Monotonic milliseconds since the page was opened (performance.now()). For measuring, never for dates. */
  now(): number;
  /** Run once after `ms`. Returns a function that cancels it. */
  after(run: () => void, ms: number): () => void;
  /** Run every `ms`. Returns a function that stops it. */
  every(run: () => void, ms: number): () => void;
}

/**
 * The time the page spent hidden before the controller was made, from the page's first moment
 * (src/app/entry.ts, unseenBefore, reads the record the page's own script keeps). Page time, ms:
 * the clock of Timers.now().
 */
export interface UnseenBefore {
  /** Hidden time in stretches that are over. */
  ms: number;
  /** When the stretch the page is hidden in now began; null when it is in front. */
  since: number | null;
}

export interface AppDeps {
  services: Services;
  saves: SaveStore;
  levels: LevelSource;
  computeHint: ComputeHint;
  port: BrowserPort;
  timers: Timers;
  /** This session, as counted by countSession before the services were created. */
  session: { session: number; daysSinceInstall: number };
  /** Experiment assignments from createServices. The controller keeps them in the save, also after an erase. */
  assignments: Readonly<Record<string, string>>;
  /**
   * True on the page load that follows "Erase progress": the mark the erase left was found at
   * start (src/services/analytics/erase.ts), read before the services were created. Where the
   * first night is switched off, this page says that progress was erased.
   */
  erased: boolean;
  /**
   * How long the page was hidden before this was made. load_time and the first night's t_ms
   * leave out the time it was hidden before its first board was ready, and on a slow line most
   * of that time passes before the game's files have arrived. A page that is hidden now is told
   * so by pageHidden() at once, as always; the hidden stretch then counts from `since`.
   */
  unseen: UnseenBefore;
}

/** The hook the end-to-end tests drive the game through (DESIGN.md section 10). */
export interface TestApi {
  /** Resolves when the first board is on screen. */
  readonly ready: Promise<void>;
  state(): AppState;
  /** The board on screen, or null on a tab without one. */
  level(): Level | null;
  /** The line on that board, keeper first. */
  path(): number[];
  /** Centre of a tile in client coordinates. */
  cellCenter(cell: number): { x: number; y: number } | null;
  events(): LoggedEvent[];
  /** Move the game clock by whole days from the real date, then apply the new-night rules. */
  setDayOffset(days: number): void;
  /** Finish the board on screen with its reference solution. */
  solve(): void;
  /** A copy of the save as it is now. */
  save(): SaveData;
}

export type Shortcut = 'undo' | 'restart' | 'hint';

export interface App extends AppStore {
  readonly dispatch: Dispatch;
  /** Attach the canvas. The first board is loaded as soon as the view reports `ready`. */
  start(view: GameView): void;
  /** Z, Backspace, R and H. Ignored unless that control is on screen and enabled, and no sheet is open. */
  shortcut(key: Shortcut): void;
  /**
   * The page went to the background or is being closed. Safe to call twice in a row. A page that
   * is in the background when it is loaded is told so with this call before start(): the time
   * until it is first shown is then neither session time nor play time, and its session begins
   * when it comes to the front. Before the first board is ready, a hidden stretch that began
   * before the controller was made (AppDeps.unseen.since) counts from its own beginning.
   */
  pageHidden(): void;
  /**
   * The page is in front again. After a long absence this starts a new session; a page that was
   * never in front with a board begins the one it was loaded with. A copy that another copy of
   * the game has saved over meanwhile reloads instead, and does nothing else.
   */
  pageVisible(): void;
  /**
   * The window's `storage` event: another page of this origin changed `key` (null: storage was
   * cleared). When it is the save, this copy finds out whether it has been saved over; if so it
   * says so and stops saving, but never reloads by itself while it is on screen.
   */
  storageChanged(key: string | null): void;
  /** The address changed while the game is open (`hashchange`): a challenge link may have been followed. */
  linkChanged(): void;
  /** Record an uncaught error: first line only, trimmed, never a stack. */
  reportError(message: string, where: string): void;
  testApi(): TestApi;
  destroy(): void;
}
