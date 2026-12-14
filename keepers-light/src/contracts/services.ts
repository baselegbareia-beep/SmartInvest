import type { Tunables } from '../config/tunables';
import type { EventName, EventProps, LoggedEvent, ShareType } from './events';

/**
 * Interfaces between the game and the outside world. Gameplay, UI and app code depend on these
 * interfaces only; implementations live in src/services and src/game and are wired in src/main.ts.
 * Every implementation must be safe to call when its backing browser feature is missing or
 * refuses (sandboxed iframes, private mode, old browsers): fail quietly, never throw into the game.
 */

// --- Time -------------------------------------------------------------------------------------

/** All "what day is it" logic reads this clock, so tests and the debug panel can move time. */
export interface Clock {
  /** Milliseconds since the Unix epoch, including any debug offset. */
  now(): number;
  /** Shift the clock by whole days (debug and tests only). Persisted across reloads. */
  setDayOffset(days: number): void;
  dayOffset(): number;
}

// --- Storage ----------------------------------------------------------------------------------

export interface KeyValueStore {
  /**
   * false when the browser refused storage and values live in memory for this visit only. Where
   * the browser still lets the game READ what an earlier visit stored, the memory copy starts
   * from those values, so the visit continues from the real save and only its changes are lost.
   */
  readonly persistent: boolean;
  get(key: string): string | null;
  /** Returns false if the value could not be persisted (it is still kept in memory). */
  set(key: string, value: string): boolean;
  remove(key: string): void;
}

// --- Analytics --------------------------------------------------------------------------------

export interface Analytics {
  track<K extends EventName>(name: K, props: EventProps[K]): void;
  /**
   * The player's "anonymous statistics" switch. When off, nothing leaves the device; the local
   * ring buffer (used by the debug panel) still fills.
   */
  setEnabled(on: boolean): void;
  /** Properties attached to every later event (experiment variants, app version, platform). */
  setContext(context: Record<string, string | number | boolean>): void;
  /** A new session began without a page load: the number stamped on every later event. */
  setSession(session: number): void;
  /**
   * The page is being hidden or closed: store the local event log and let every sink send what it
   * holds. `{ localLog: false }` leaves the stored log alone: a copy of the game that has become
   * stale (another copy wrote a newer save, or erased the progress) must not put its own history
   * back into storage.
   */
  flush(options?: { localLog?: boolean }): void;
  /** The most recent events, oldest first. */
  recent(): LoggedEvent[];
  /** Names of the sinks events go to right now, for example ['local', 'console', 'posthog']. */
  sinks(): string[];
  /**
   * Names of the remote sinks built into this copy of the game: a key was given at build time and
   * the browser's own privacy signal allows them, whatever the player's switch says right now.
   * Empty where nothing can ever leave the device. The privacy text is written from this, so it
   * must be the truth for the whole visit.
   */
  remoteSinks(): string[];
  /**
   * The player erased their progress: empty the local event log, its stored copy included.
   * Nothing of the erased player may stay on the device under a statistics SDK's own names
   * either (GameAnalytics keeps `GA::<game key>::...` entries in localStorage): they are gone
   * before any statistics SDK is started for the next player. Every remote sink is let go for the
   * rest of the page: a running SDK is switched off (setEnabled(false)) and hears nothing more,
   * whatever the switch says later; a file still on its way is not started when it arrives.
   */
  forget(): void;
}

// --- Remote config and experiments ------------------------------------------------------------

export interface RemoteConfig {
  /**
   * Effective values for this player: defaults, overridden by the cached remote file, overridden
   * by the player's experiment variants. Frozen for the whole session.
   */
  readonly tunables: Tunables;
  /** Variant name for each ENABLED experiment this player is in. */
  readonly variants: Readonly<Record<string, string>>;
  /** True when this copy of the game fetches a settings file from an address built into it. */
  readonly fetchesFile: boolean;
  /** Fetch the remote file and cache it for the NEXT session. Never changes `tunables` mid-session. */
  refresh(): Promise<void>;
}

// --- Platform (plain web / PWA, CrazyGames portal, Claude artifact preview) ---------------------

export type PlatformId = 'web' | 'crazygames' | 'artifact';

export interface LaunchParams {
  /** A Night Watch challenge code from the link the game was opened with, or null. */
  watchCode: string | null;
  /** True when the game was opened by tapping a reminder notification. */
  fromNotification: boolean;
  debug: boolean;
  /** `?e2e=1`: the end-to-end tests ask for the test hook (window.__kl). */
  e2e: boolean;
  /**
   * Where the visit came from, for acquisition analytics. Either one of the game's own values
   * ('direct', 'notification', 'installed', 'crazygames', and the four marks the game puts on the
   * links it shares: 'share_daily', 'share_watch', 'share_reply', 'share_game'), or a campaign
   * token read from the link (`?source=`, `?utm_source=` or `?ref=`, in that order): lower-case
   * letters, digits, '_' and '-', at most 24 characters. Anything else is 'direct'. Never free
   * text, never an address.
   */
  source: string;
}

export interface PlatformCapabilities {
  serviceWorker: boolean;
  notifications: boolean;
  fileDownload: boolean;
  externalLinks: boolean;
  webShare: boolean;
}

/** A link the game hands out with a share. */
export interface ShareLink {
  /** '' where there is no address a friend could open. */
  url: string;
  /**
   * True when `url` is the portal's own invite link: it opens the portal's page for the game,
   * not an address of the game itself. A share whose text carries one is reported as `portal`.
   * Always false when `url` is ''.
   */
  portal: boolean;
}

export interface Platform {
  readonly id: PlatformId;
  readonly capabilities: PlatformCapabilities;
  /** Resolves when the platform SDK (if any) is ready. Never rejects. */
  init(): Promise<void>;
  launchParams(): LaunchParams;

  // Portal lifecycle hooks. No-ops on the plain web.
  loadingStart(): void;
  loadingStop(): void;
  gameplayStart(): void;
  gameplayStop(): void;
  /** A moment of delight (a daily puzzle lit, a rare lantern kept). */
  happytime(): void;

  /**
   * A link that opens the game, marked with the kind of share it travels in (so that a visit
   * arriving through it can be told from a direct one), optionally straight into a Night Watch
   * challenge, and whose link it is. `url` is '' where there is no address a friend could open
   * (the sandboxed preview, a portal that gives no invite link): the share text then goes out
   * without a link, and "Share the game" is not offered.
   */
  shareUrl(kind: ShareType, watchCode?: string): ShareLink;
  /** The portal asks the game to mute or unmute. */
  onMuteChange(listener: (muted: boolean) => void): void;

  // Install and update (PWA). canInstall() is false wherever installing is impossible.
  canInstall(): boolean;
  promptInstall(): Promise<boolean>;
  onInstallAvailable(listener: () => void): void;
  /** A new version is downloaded and waiting; call `apply` to reload into it. */
  onUpdateReady(listener: (apply: () => void) => void): void;
}

// --- Daily reminders --------------------------------------------------------------------------

/**
 * exact: the platform can fire at the chosen minute (native wrapper).
 * best_effort: the browser may wake the service worker around the chosen time, not guaranteed.
 * calendar: no background notifications; offer a calendar file with a daily entry instead.
 * none: nothing can be offered here; hide the feature.
 */
export type ReminderCapability = 'exact' | 'best_effort' | 'calendar' | 'none';

export interface ReminderState {
  enabled: boolean;
  hour: number;
  minute: number;
  /** Night number of the last daily puzzle lit, so no reminder is shown once tonight's is done. */
  lastCompletedNight: number | null;
}

export interface Reminders {
  capability(): ReminderCapability;
  permission(): 'granted' | 'denied' | 'default' | 'unsupported';
  /**
   * Calls `listener` whenever what capability() or permission() answers may have changed: the
   * browser's permission for notifications or for Periodic Background Sync changed, or its first
   * answer about Periodic Background Sync granted it. (Where enable() finds that the browser will
   * not wake the worker after all, capability() changes too; enable() says so itself, by
   * answering 'unsupported'.) Returns a function that stops the calls.
   */
  onChange(listener: () => void): () => void;
  /** Ask the browser for permission (must be called from a tap) and schedule one reminder a day. */
  enable(hour: number, minute: number): Promise<'enabled' | 'denied' | 'unsupported'>;
  disable(): Promise<void>;
  /** For 'calendar': an .ics file holding one daily event at the chosen local time, else null. */
  calendarFile(hour: number, minute: number): Blob | null;
  /** Keep the background worker's copy of the state current. Cheap; call after every change. */
  sync(state: ReminderState): void;
}

// --- Sound and touch --------------------------------------------------------------------------

/** The chord a win resolves to: G major, or E minor 7 (successive Night Watch wins alternate). */
export type WinVoicing = 'major' | 'minor';

/** All sound is synthesised in code. There are no audio files. */
export interface Sfx {
  /** Call from every gesture listener. Until audio first runs, the first stroke's sounds are kept and played back once (DESIGN 8). */
  unlock(): void;
  configure(options: { sound: boolean; ambience: boolean; muted: boolean }): void;
  /** One tile added. `progress` 0..1: the island covered after the step. A note of G major pentatonic, G4..B5. */
  step(progress: number): void;
  /** Lantern `n` (1-based, in lighting order) of `total` lit. The last lantern always sounds G5. `muted`: lit into a dead end. */
  lantern(n: number, total: number, options?: { muted?: boolean }): void;
  rareLantern(): void;
  mirror(): void;
  bridge(): void;
  fogLift(): void;
  fogReturn(): void;
  /** Lantern `n` of `total` rung again softly as the win's light passes it. Dropped, never kept, while audio is not live. */
  echo(n: number, total: number): void;
  /** Every lantern of the board together, each at min(0.05, 0.15 / total): the close of tonight's puzzle. */
  chord(total: number): void;
  /** Star `i` (1..3) of a result appearing: D5, E5, G5. */
  star(i: number): void;
  /** Tonight's house lit on the island: G5, B5, D6. */
  house(): void;
  /** Tiles taken off; `progress` 0..1 is the island covered before the undo. */
  undo(progress: number): void;
  /** A refused move. */
  bump(): void;
  /** The line has just cut tiles off: they can no longer be reached. Soft and low, never an alarm. */
  stranded(): void;
  /** The win's resolution. `voicing` alternates on Night Watch; absent means 'major'. */
  win(stars: number, voicing?: WinVoicing): void;
  ui(kind: 'tap' | 'open' | 'close' | 'toggle' | 'page' | 'unlock'): void;
}

export interface Haptics {
  configure(options: { enabled: boolean }): void;
  /** From the page's gesture listeners: plays a win pattern refused for want of a gesture, if at most 3000 ms old and activation is now granted. */
  unlock(): void;
  /** A light tick for every step (12 ms). */
  step(): void;
  lantern(): void;
  bump(): void;
  /** Tiles were just cut off by the line: one light double tap. */
  stranded(): void;
  /** One undo: a 10 ms tick. */
  undo(): void;
  /** The win: 3 stars [18,237,22,233,30], 2 [18,237,30], 1 [18,152,30]. */
  win(stars: number): void;
}

// --- The bundle handed to the app ---------------------------------------------------------------

export interface Services {
  clock: Clock;
  store: KeyValueStore;
  analytics: Analytics;
  config: RemoteConfig;
  platform: Platform;
  reminders: Reminders;
  sfx: Sfx;
  haptics: Haptics;
}
