/**
 * The analytics event catalogue. This is the complete list from the plan (section 10) plus five
 * extras the design needs (marked EXTRA). Every event the game sends goes through
 * Analytics.track(name, props) with exactly these property shapes. No event may carry anything
 * that identifies a person: no names, no free text typed by the player, no precise location.
 */

/** 'lesson': the small board that introduces a mechanic to a player who joined after its first night. */
export type PlayMode = 'ftue' | 'daily' | 'watch' | 'challenge' | 'lesson';
export type DifficultyTier = 'gentle' | 'easy' | 'medium' | 'hard' | 'expert';
export type ShareType = 'daily_result' | 'watch_challenge' | 'challenge_reply' | 'game_link';
export type ShareMethod = 'web_share' | 'clipboard' | 'manual' | 'portal';
export type NightWatchSource = 'tab' | 'done_screen' | 'ftue' | 'challenge_link' | 'streak_repair' | 'next';

/** Properties common to every level_* event. */
export interface LevelRef {
  mode: PlayMode;
  /** 'ftue-1', 'daily-12', 'watch-7', 'challenge-<code>', 'lesson-mirror'. */
  id: string;
  /** 0..100, higher is harder (100 minus the casual-walker success percentage). */
  difficulty: number;
  tier: DifficultyTier;
  seed: number;
  cells: number;
  /** Mechanics on the board, sorted and joined with '+', or 'base'. */
  mechanics: string;
}

export interface EventProps {
  // --- Session ---------------------------------------------------------------------------
  /** `source`: LaunchParams.source of this visit. `first_source`: the source of the player's very first visit. */
  session_start: { session_n: number; days_since_install: number; platform: string; installed: boolean; source: string; first_source: string };
  session_end: { duration_s: number; levels_completed: number; levels_started: number };

  // --- First-time experience: 1 board shown, 2 first move, 3-6 boards one to four lit ------
  ftue_step_1: { t_ms: number };
  ftue_step_2: { t_ms: number };
  ftue_step_3: { t_ms: number };
  ftue_step_4: { t_ms: number };
  ftue_step_5: { t_ms: number };
  /** EXTRA: the first night's fourth board, its first real puzzle, is lit. Reported beside the plan's FTUE gate, not in it (DESIGN 7). */
  ftue_step_6: { t_ms: number };

  // --- Levels ----------------------------------------------------------------------------
  level_start: LevelRef;
  level_complete: LevelRef & { time_s: number; moves: number; undos: number; hints: number; stars: number; attempts: number };
  level_abandon: LevelRef & { time_s: number; progress_pct: number; reason: 'left' | 'skipped' | 'session_end' };
  restart: LevelRef & { time_s: number; progress_pct: number };
  hint_used: LevelRef & { progress_pct: number; hint_n: number; kind: 'forward' | 'step_back' };

  // --- Daily ritual, streak, story --------------------------------------------------------
  daily_complete: { day: number; attempts: number; stars: number; time_s: number; streak: number; weekday: number };
  streak_freeze_used: { count: number; streak: number; freezes_left: number };
  journal_page_view: { id: string; read_time_s: number; source: 'reward' | 'journal' | 'discovery'; expanded: boolean };
  map_view: { houses_lit: number };
  done_for_today_shown: { day: number; streak: number };
  night_watch_start: { source: NightWatchSource; level: number };
  cosmetic_unlock: { id: string; source: 'rare_lantern' | 'milestone' };

  // --- Sharing and reminders --------------------------------------------------------------
  share_click: { type: ShareType; method: ShareMethod; wording: string };
  notif_prompt_shown: { dailies: number; capability: string };
  notif_prompt_accepted: { hour: number; capability: string };
  notif_prompt_declined: { dailies: number };
  notif_open: { day: number };

  // --- Settings, health -------------------------------------------------------------------
  /** One event per changed setting. `key` is sound, ambience, haptics, reminders, contrast, text_size, reduce_motion, analytics or glass. */
  settings_change: { key: string; value: string };
  error: { message: string; where: string };
  load_time: { ms: number; cached: boolean };

  // --- EXTRA: needed by the design, not in the plan's list --------------------------------
  /** Logged once per session per enabled experiment, so results can be split by variant. */
  experiment_exposure: { key: string; variant: string };
  /** The monthly one-question survey ("Does Keeper's Light make your day a little better?"). */
  wellbeing_survey: { answer: 'yes' | 'unsure' | 'no' | 'skipped' };
  /** A broken streak was mended by playing, or the player chose to start fresh. */
  streak_repair: { choice: 'mended' | 'fresh'; previous: number };
  /** First time the player meets a mechanic. */
  discovery: { id: string; mode: PlayMode };
}

export type EventName = keyof EventProps;

export interface LoggedEvent<K extends EventName = EventName> {
  name: K;
  props: EventProps[K];
  /** Milliseconds since the Unix epoch. */
  at: number;
  session: number;
}

/** The plan's own list, used by tests to prove every planned event is reachable. */
export const PLANNED_EVENTS: EventName[] = [
  'session_start', 'session_end',
  'ftue_step_1', 'ftue_step_2', 'ftue_step_3', 'ftue_step_4', 'ftue_step_5',
  'level_start', 'level_complete', 'level_abandon', 'restart', 'hint_used',
  'daily_complete', 'streak_freeze_used', 'journal_page_view', 'map_view',
  'share_click', 'notif_prompt_shown', 'notif_prompt_accepted', 'notif_prompt_declined', 'notif_open',
  'settings_change', 'done_for_today_shown', 'night_watch_start', 'cosmetic_unlock', 'error', 'load_time',
];
