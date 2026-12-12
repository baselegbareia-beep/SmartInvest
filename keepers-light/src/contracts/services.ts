import type { Tunables } from '../config/tunables';
import type { EventName, EventProps, LoggedEvent } from './events';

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
  /** false when the browser refused storage and values live in memory for this visit only. */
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
  /** Send anything buffered now. Called when the page is being hidden. */
  flush(): void;
  /** The most recent events, oldest first. */
  recent(): LoggedEvent[];
  /** Names of the active sinks, for example ['local', 'console', 'posthog']. */
  sinks(): string[];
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
  /** Where the visit came from, for acquisition analytics: 'direct', 'share', 'notification', 'installed', 'crazygames', ... */
  source: string;
}

export interface PlatformCapabilities {
  serviceWorker: boolean;
  notifications: boolean;
  fileDownload: boolean;
  externalLinks: boolean;
  webShare: boolean;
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

  /** A link that opens the game, optionally straight into a Night Watch challenge. */
  shareUrl(watchCode?: string): string;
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
  /** Ask the browser for permission (must be called from a tap) and schedule one reminder a day. */
  enable(hour: number, minute: number): Promise<'enabled' | 'denied' | 'unsupported'>;
  disable(): Promise<void>;
  /** For 'calendar': an .ics file holding one daily event at the chosen local time, else null. */
  calendarFile(hour: number, minute: number): Blob | null;
  /** Keep the background worker's copy of the state current. Cheap; call after every change. */
  sync(state: ReminderState): void;
}

// --- Sound and touch --------------------------------------------------------------------------

/** All sound is synthesised in code. There are no audio files. */
export interface Sfx {
  /** Call from the first tap; browsers keep audio suspended until a user gesture. */
  unlock(): void;
  configure(options: { sound: boolean; ambience: boolean; muted: boolean }): void;
  /** A step onto a plain tile. `progress` is 0..1 through the board; pitch rises gently with it. */
  step(progress: number): void;
  /** The nth lantern lit by the current line (1-based): each one a step higher in the scale. */
  lantern(n: number): void;
  rareLantern(): void;
  mirror(): void;
  bridge(): void;
  fogLift(): void;
  fogReturn(): void;
  undo(): void;
  /** A refused move. */
  bump(): void;
  /** The line has just cut tiles off: they can no longer be reached. Soft and low, never an alarm. */
  stranded(): void;
  win(stars: number): void;
  ui(kind: 'tap' | 'open' | 'close' | 'toggle' | 'page' | 'unlock'): void;
}

export interface Haptics {
  configure(options: { enabled: boolean }): void;
  /** A light tick for every step. */
  step(): void;
  lantern(): void;
  bump(): void;
  /** Tiles were just cut off by the line: one light double tap. */
  stranded(): void;
  win(): void;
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
