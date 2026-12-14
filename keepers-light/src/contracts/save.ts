import type { Mechanic } from '../config/game';

/**
 * Everything the game remembers, kept on this device only (localStorage, with an in-memory
 * fallback when storage is unavailable). There is no account and no server copy.
 * Bump `v` and add a migration in src/meta/save.ts whenever a field changes meaning.
 */

export type Stars = 1 | 2 | 3;

export interface DailyResult {
  /** 1-based night number since GAME.launchEpochUtcMs. */
  night: number;
  stars: Stars;
  /** 1 + the number of times the line was sent back to the keeper after leaving it. */
  attempts: number;
  undos: number;
  hints: number;
  timeMs: number;
  lanterns: number;
  cells: number;
  completedAt: number;
}

/** A level the player left unfinished, so a reload or a tab switch does not lose the line. */
export interface RunSnapshot {
  levelId: string;
  path: number[];
  undos: number;
  hints: number;
  attempts: number;
  moves: number;
  activeMs: number;
  /** Slips of the finger already forgiven on this board (LevelRun.slips). Left out while there are none. */
  slips?: number;
}

export interface StreakState {
  current: number;
  best: number;
  /** Night number of the last completed daily, or null before the first. */
  lastNight: number | null;
  freezes: number;
  /** Set when an absence outlasted the freezes: the streak that can still be mended. */
  broken: { previous: number; noticedOnNight: number } | null;
}

export interface Settings {
  sound: boolean;
  ambience: boolean;
  haptics: boolean;
  contrast: 'normal' | 'high';
  textSize: 'standard' | 'large';
  /** null = follow the device's "reduce motion" preference. */
  reduceMotion: boolean | null;
  /** Anonymous play statistics. */
  analytics: boolean;
  reminders: { enabled: boolean; hour: number; minute: number };
}

export interface SaveData {
  v: 1;
  /** Random, anonymous. Used only for experiment buckets and to count returning players. */
  playerId: string;
  createdAt: number;
  lastSeenAt: number;
  /** LaunchParams.source of the very first visit ('direct' for saves made before it was kept). */
  firstSource: string;

  ftue: {
    /** First-night boards lit, 0..4 (was 0..3). A 3 from an older save means board 4 is next. */
    boardsDone: number;
    done: boolean;
    skipped: boolean;
    /** The words for stranded tiles were shown once. Added with takeAdded: absent = false; no version bump. */
    strandedTold: boolean;
  };

  daily: {
    /** Keyed by night number. */
    results: Record<string, DailyResult>;
    progress: RunSnapshot | null;
    /** The player's own finished line for the most recent lit night, to show when they look back at it. */
    lastLine: { night: number; path: number[] } | null;
  };

  streak: StreakState;

  /** Chapter progress is personal: one page and one house per daily puzzle lit, in order. */
  chapter: { pages: number; houses: number; read: number[] };

  /** Mechanic -> timestamp of first encounter. */
  discoveries: Partial<Record<Mechanic, number>>;

  watch: {
    /** Random per player, so everyone's endless run differs. */
    seedBase: number;
    /** Index of the next board in the personal run (0-based). */
    level: number;
    solved: number;
    clean: number;
    progress: RunSnapshot | null;
    /**
     * A friend's challenge the player has opened and not yet lit or left: its code, and the line
     * drawn so far. Kept so that a reload returns to it. Null when there is none.
     */
    challenge: { code: string; progress: RunSnapshot | null } | null;
  };

  cosmetics: { owned: string[]; equipped: string };

  settings: Settings;

  reminders: {
    /** When the offer was on screen (or declined). Not null means the offer is never shown again. */
    promptedAt: number | null;
    decision: 'accepted' | 'declined' | null;
    lastNotifiedNight: number | null;
  };

  stats: {
    playMs: number;
    sessions: number;
    levelsCompleted: number;
    cleanLines: number;
    undos: number;
    hints: number;
    /** UTC day numbers (ms / 86400000) on which anything was played; capped to the last 400. */
    daysPlayed: number[];
    /** Play time per UTC day number, for "Play time tonight" in the stats screen; capped to the last 14. */
    playMsByDay: Record<string, number>;
  };

  wellbeing: {
    /** When the monthly question was last on screen, or answered (the time of the answer); null before the first. */
    lastSurveyAt: number | null;
    answers: Array<{ at: number; answer: 'yes' | 'unsure' | 'no' }>;
  };

  /** Sticky experiment assignments: experiment key -> variant name. */
  ab: Record<string, string>;
}
