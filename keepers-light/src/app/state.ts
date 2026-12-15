import type { Mechanic } from '../config/game';
import type { Stars } from '../contracts/save';
import type { ReminderCapability } from '../contracts/services';
import type { LoggedEvent } from '../contracts/events';

/**
 * The contract between the app (src/app: decides what happens) and the DOM interface (src/ui:
 * shows it). The app owns one AppState object and replaces it on every change; the interface
 * renders whatever state it is given and reports what the player did as Intents. The interface
 * holds no game logic and never reads save data or services directly.
 *
 * All text in these view models is final, player-facing English produced by the app from
 * src/content. The interface adds no wording of its own beyond fixed labels of its own controls.
 */

export type TabId = 'tonight' | 'watch' | 'journal' | 'island' | 'more';

// --- Header -------------------------------------------------------------------------------------

export interface StreakChipVM {
  nights: number;
  /** True when there is no live streak (never started, or resting after a break). Drawn hollow. */
  cold: boolean;
  /** Full sentence for the popover, e.g. "2 streak freezes ready. Best: 12 nights." */
  detail: string;
}

/** Night Watch: where the board on screen stands in its lap of five. */
export interface LapVM {
  /** 1..5 */
  at: number;
  /** 1..5: the lap's harder board, drawn as a diamond. */
  peak: number;
  /** Spoken: "Island 2 of 5 in this lap. Island 4 asks a little more." */
  label: string;
}

export interface HeaderVM {
  /** Under the title: "Night 6 · Saturday", "First night", "A small island first · Mirrors", "Night Watch · watch 4", "A friend's challenge". */
  subtitle: string;
  /** Null hides the chip (first night, or the no-streak experiment arm). */
  streak: StreakChipVM | null;
  /** The lap marks of a Night Watch board; null hides them (every other board, and a watch with no laps). */
  lap: LapVM | null;
}

// --- Play screen (Tonight and Night Watch share it) -----------------------------------------------

export type ControlId =
  | 'undo'
  | 'restart'
  | 'hint'
  | 'share_result'
  | 'go_watch'
  | 'go_tonight'
  | 'next_watch'
  | 'challenge_friend'
  | 'skip_watch'
  | 'skip_lesson'
  /** On a friend's island in play: put it away for good and go back to the player's own watch. */
  | 'leave_challenge'
  /** The first night's end: go on (tonight's island, a friend's island, or Night Watch when tonight is lit). */
  | 'first_night_next'
  /** The first night's end: stop here and come back tomorrow. */
  | 'first_night_later';

export interface ControlVM {
  id: ControlId;
  label: string;
  style: 'plain' | 'primary' | 'quiet';
  /** Pulse gently to draw the eye (the undo button when the line is stuck). */
  glow: boolean;
  disabled: boolean;
}

export interface HudVM {
  lit: number;
  lanterns: number;
  covered: number;
  total: number;
}

/** `story`: the first night's closing lines, in the journal's serif. */
export type CaptionTone = 'calm' | 'notice' | 'story';

export interface PlayVM {
  /** Null hides the counters (the first two boards show nothing but the board). */
  hud: HudVM | null;
  /**
   * One line under the board. `notice` is drawn as an answer to something the player did (a refused
   * move, a line that is stuck, a hint that points back).
   * `spoken`: this caption must reach a screen reader (every refusal, a stuck line, the hint's
   * words); ordinary calm captions are not spoken.
   * `said`: a serial that rises every time the app answers the player with a spoken caption (a
   * refused move, a hint), also when its words are the same as last time, so that the interface
   * can say them again. It never falls during a page's life and is not saved.
   */
  caption: { text: string; tone: CaptionTone; spoken: boolean; said: number };
  /** Buttons in the thumb zone, left to right. May be empty. */
  controls: ControlVM[];
  /** When set, the board is replaced by this message (Night Watch locked until tonight's puzzle is lit). */
  locked: { title: string; body: string; action: ControlVM } | null;
  /**
   * Shown when tonight's puzzle is already lit. `nextAtMs` is the real time of the next puzzle
   * (00:00 UTC); `nextAtClock` is that time on the player's own clock: "02:00", "4:00 PM", or
   * "00:00 UTC" where the browser cannot say.
   */
  done: { text: string; nextAtMs: number; nextAtClock: string } | null;
  /**
   * A finished Night Watch or challenge board: stars and one line ("Clean line. Watch 4 kept.").
   * Shown in place of the caption, with no sheet, so the next board is one tap away.
   * `stagger`: the stars appear one by one, then the line and the buttons; false shows them at once.
   */
  result: { stars: Stars; text: string; stagger: boolean } | null;
}

// --- Journal ------------------------------------------------------------------------------------

export interface PageVM {
  /** 0 = prologue. */
  n: number;
  label: string;
  short: string;
  more: string;
  /** Unlocked in this session and not opened yet. */
  fresh: boolean;
}

export interface DiscoveryVM {
  id: Mechanic;
  title: string;
  /** In the keeper's voice. */
  text: string;
  /** The rule, stated plainly in one sentence. */
  rule: string;
}

export interface SeasonVM {
  lit: number;
  total: number;
  /** 0..1 width of the bar. Starts at 0.1 with nothing lit (the head start), 1 when complete. */
  fill: number;
  /** 0..1: the bar animates from here to `fill` (tonight's house). Null: no animation. */
  fillFrom: number | null;
  label: string;
}

export interface JournalVM {
  chapter: string;
  season: SeasonVM;
  /** Unlocked pages, oldest first, prologue included once the first night is done. */
  pages: PageVM[];
  /** One line about the next page, or null when the chapter is complete or the story is hidden. */
  teaser: string | null;
  /** Shown when all pages are unlocked. */
  completeNote: string | null;
  discoveries: DiscoveryVM[];
  /** Shown instead of pages before the first night is finished, or in the lantern-only experiment arm. */
  emptyNote: string | null;
}

// --- Island -------------------------------------------------------------------------------------

export interface IslandVM {
  name: string;
  season: SeasonVM;
  caption: string;
  /** Details of the tapped house, or null. */
  selected: { house: number; title: string; detail: string; page: number | null } | null;
}

// --- More: collection, stats, settings ------------------------------------------------------------

export interface GlassVM {
  id: string;
  name: string;
  /** CSS colour. */
  color: string;
  owned: boolean;
  equipped: boolean;
  hint: string;
}

export interface StatVM {
  label: string;
  value: string;
  /** The personal best gets a quiet highlight. */
  highlight: boolean;
}

export type SettingKey = 'sound' | 'ambience' | 'haptics' | 'contrast' | 'text_size' | 'reduce_motion' | 'analytics';

export interface ToggleVM {
  key: SettingKey;
  label: string;
  help: string;
  on: boolean;
}

export interface ReminderVM {
  capability: ReminderCapability;
  enabled: boolean;
  /** 'HH:MM', 24-hour local time. */
  time: string;
  /** Plain statement of what the player gets here, e.g. that web reminders are best effort. */
  note: string;
}

export interface MoreVM {
  glasses: GlassVM[];
  collectionNote: string;
  stats: StatVM[];
  toggles: ToggleVM[];
  /** Null where reminders cannot be offered at all. */
  reminder: ReminderVM | null;
  canInstall: boolean;
  /** False where no friend could open a link to the game: "Share the game" is not offered there. */
  canShareGame: boolean;
  /** False when the browser refused storage: progress lasts for this visit only. */
  progressIsSaved: boolean;
  howToPlay: string[];
  privacy: string[];
  credits: string[];
  /**
   * The licence notices of the code and type the game is built with (the file `licenses.txt` that
   * every build carries), under About, closed until the player opens them. `text` is what the open
   * block shows: one quiet line while `loading`, the file as it is when `ready`, and one sentence
   * saying where the notices are when the file could not be read (`missing`). '' while `closed`.
   */
  licences: { state: 'closed' | 'loading' | 'ready' | 'missing'; text: string };
  version: string;
}

// --- Sheets (one at a time, over the board) -------------------------------------------------------

export type Sheet =
  /** End of the first-night boards: the first journal page and "One more night?" / "Continue tomorrow". */
  | { kind: 'prologue'; title: string; page: PageVM; primary: string; secondary: string }
  /** Tonight's puzzle is lit: the done-for-today screen. */
  | {
      kind: 'daily_done';
      title: string;
      stars: Stars;
      /** "1 try · clean line" */
      summary: string;
      /** Null in the no-streak arm. */
      streakLine: string | null;
      /** Null when the island interlude already said it. */
      houseLine: string | null;
      season: SeasonVM;
      /** Null in the lantern-only arm or when the chapter has no more pages. */
      page: PageVM | null;
      /** Lines such as "New lamp glass: Harbour green." */
      unlocks: string[];
      chapterComplete: string | null;
      shareLabel: string;
      /** False where Night Watch should not be offered here. */
      watchLabel: string | null;
      doneLabel: string;
      /** "The next island arrives at 02:00, in 5 h 12 min." */
      closing: string;
      /** 'first': the player's first lit daily (Done for today and Another island, equal and plain; Share quiet). 'usual': as before. */
      layout: 'first' | 'usual';
      /** One line above the buttons on the first layout: "Night Watch has more islands, as many as you like." */
      watchNote: string | null;
      /**
       * The win is played out (H15, H20): when the sheet first opens its stars come one by one with
       * their bells and the season bar rises. False with reduced motion or in the 'minimal' arm, where
       * all of it is there at once and nothing rings.
       */
      stagger: boolean;
      /** The sheet rises over tonight's island, which has just said its house (H16): it takes the lighter scrim. */
      overIsland: boolean;
    }
  | { kind: 'challenge_intro'; title: string; body: string; primary: string }
  | { kind: 'challenge_done'; title: string; stars: Stars; summary: string; shareLabel: string; watchLabel: string; closeLabel: string }
  /** First meeting with a mechanic. */
  | { kind: 'discovery'; discovery: DiscoveryVM; primary: string }
  /** The streak outlasted the freezes: mend it by playing, or start fresh. No timer. */
  | { kind: 'streak_repair'; title: string; body: string; mendLabel: string; freshLabel: string }
  /** The reminder offer, only after three daily puzzles. */
  | { kind: 'reminder_prompt'; title: string; body: string; capability: ReminderCapability; defaultTime: string; note: string; acceptLabel: string; declineLabel: string }
  /** The monthly one-question check-in. */
  | { kind: 'survey'; question: string; yes: string; unsure: string; no: string; skip: string }
  /**
   * What is about to be shared, shown exactly as it will go out. Every share opens this first.
   * `text`: the complete text with its link; selectable, and shown with its line breaks.
   * `note`: null, or one calm sentence once copying was refused (the text can be copied by hand).
   * `shareLabel`: null where there is no system share sheet to hand the text to.
   */
  | { kind: 'share'; title: string; text: string; note: string | null; shareLabel: string | null; copyLabel: string; closeLabel: string };

/**
 * What the player chose on a sheet. `primary` is the filled button, except on daily_done's 'first'
 * layout, where no button is filled. Per sheet kind:
 *
 *   prologue         primary = `primary` (One more night)      secondary = `secondary` (Continue tomorrow)
 *   daily_done       primary = doneLabel (Done for today)      secondary = shareLabel      tertiary = watchLabel
 *   challenge_intro  primary = `primary`
 *   challenge_done   primary = closeLabel                      secondary = shareLabel      tertiary = watchLabel
 *   discovery        primary = `primary`
 *   streak_repair    primary = mendLabel                       secondary = freshLabel
 *   reminder_prompt  primary = acceptLabel, with value 'HH:MM' secondary = declineLabel
 *   survey           primary with value 'yes' | 'unsure' | 'no' (three equal buttons); `skip` is dismiss
 *   share            primary = shareLabel (the system share sheet), or copyLabel where shareLabel is null
 *                    secondary = copyLabel, only while shareLabel is set      `closeLabel` is dismiss
 *
 * `dismiss` (Escape, a tap on the scrim, the close mark) is always possible; the app decides what
 * it means for each sheet (usually the gentlest choice).
 */
export type SheetAction = 'primary' | 'secondary' | 'tertiary' | 'dismiss';

// --- Toast and debug --------------------------------------------------------------------------------

export interface ToastVM {
  /** Changes for every new toast, so the same text can be shown twice. */
  id: number;
  text: string;
  /** Optional button, e.g. "Reload" for an update. */
  action: { label: string } | null;
  /** 0 = stays until dismissed. */
  durationMs: number;
}

export interface DebugVM {
  night: number;
  dayOffset: number;
  level: string;
  grade: string;
  variants: string;
  sinks: string;
  fps: number;
  events: LoggedEvent[];
}

// --- The whole state --------------------------------------------------------------------------------

/** The island after tonight's puzzle: tonight's house lights up; any touch or key goes on to the sheet. */
export interface InterludeVM {
  /** "The first house on Skerry Wick is lit." Also the caption under the island (spoken). */
  text: string;
  /** The name of the full-screen button that goes on: "Continue". */
  skipLabel: string;
}

export interface AppState {
  /** False until the first board is on screen. */
  ready: boolean;
  /**
   * True during the first-night boards: the tab bar is hidden so that nothing competes with the
   * board. Absent or false everywhere else.
   */
  bare?: boolean;
  tab: TabId;
  header: HeaderVM;
  play: PlayVM;
  journal: JournalVM;
  island: IslandVM;
  more: MoreVM;
  sheet: Sheet | null;
  /** The island after tonight's puzzle, before its sheet opens; null at every other time. */
  interlude: InterludeVM | null;
  toast: ToastVM | null;
  /** Applied to <body> as classes by the interface. */
  look: { highContrast: boolean; largeText: boolean; reduceMotion: boolean; glassCss: string };
  /** Tabs that show a small "new" dot (a fresh journal page, a newly lit house). */
  badges: TabId[];
  /** Null unless the game was opened in debug mode. */
  debug: DebugVM | null;
}

// --- What the player did ------------------------------------------------------------------------------

export type DebugAction = 'day_plus' | 'day_minus' | 'day_reset' | 'solve' | 'reset_save' | 'unlock_all' | 'toggle';

export type Intent =
  | { type: 'tab'; tab: TabId }
  | { type: 'control'; id: ControlId }
  | { type: 'sheet'; action: SheetAction; /** reminder time 'HH:MM', or the survey answer */ value?: string }
  /** A journal page (or discovery card) left the screen after being visible for `readMs`. */
  | { type: 'page_read'; id: string; readMs: number; expanded: boolean; source: 'reward' | 'journal' | 'discovery' }
  | { type: 'setting'; key: SettingKey; on: boolean }
  | { type: 'reminder_toggle'; on: boolean }
  | { type: 'reminder_time'; time: string }
  | { type: 'reminder_calendar' }
  | { type: 'equip_glass'; id: string }
  | { type: 'streak_chip' }
  | { type: 'house'; house: number | null }
  | { type: 'share_game' }
  /** The "Open-source licences" disclosure in More was opened or closed. */
  | { type: 'licences' }
  | { type: 'install' }
  | { type: 'erase_progress' }
  | { type: 'toast_action' }
  | { type: 'toast_dismiss' }
  /** A touch or key during the island interlude: go on to the sheet at once. */
  | { type: 'interlude_skip' }
  | { type: 'debug'; action: DebugAction };

export type Dispatch = (intent: Intent) => void;

export interface AppStore {
  getState(): AppState;
  /** Calls `listener` after every state change. Returns an unsubscribe function. */
  subscribe(listener: (state: AppState, previous: AppState) => void): () => void;
}

/**
 * Implemented in src/ui/index.ts.
 * `stage` is the element the Phaser canvas mounts into; the interface sizes and shows or hides it
 * (visible on the Tonight, Night Watch and Island tabs).
 */
export interface Ui {
  readonly stage: HTMLElement;
  destroy(): void;
}

export type CreateUi = (root: HTMLElement, store: AppStore, dispatch: Dispatch) => Ui;
