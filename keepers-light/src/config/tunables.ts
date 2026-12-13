/**
 * Everything that can be tuned without shipping new code: defaults live here, a remote JSON file
 * (VITE_REMOTE_CONFIG_URL) may override them, and experiments (./experiments.ts) may override them
 * per player. Read them through the RemoteConfig service, never import DEFAULT_TUNABLES directly
 * from gameplay code.
 *
 * The remote file tunes; it cannot change the player-first rules. The RemoteConfig service drops
 * any value outside the bounds that keep them (no reminder offer before three daily puzzles, at
 * least one streak freeze, a streak that can be mended, a wellbeing check about once a month).
 */

export interface Tunables {
  ftue: {
    /** false = skip the scripted first-minute boards and go straight to tonight's puzzle. */
    enabled: boolean;
    /** During the first boards, show the ghost finger after this long without movement. */
    idleHintMs: number;
  };
  /** 'minimal' turns off particles, shake, slow motion and the warm wash (A/B: full vs minimal juice). */
  juice: 'full' | 'minimal';
  watch: {
    /** Difficulty curve of Night Watch from its 18th board on: laps of three easy boards, one hard and a breather ('saw'), or a steady climb with no laps ('linear'). */
    curve: 'saw' | 'linear';
    /** 'afterDaily' locks Night Watch until tonight's puzzle is lit. */
    access: 'always' | 'afterDaily';
    /** Chance (0..1) that a Night Watch board carries a rare lantern, while glass remains to find. */
    rareLanternChance: number;
    /** No rare lantern before this many boards have been solved. */
    rareLanternMinSolved: number;
  };
  daily: {
    /** 'lantern' = the daily lights a house but shows no journal page (A/B: page vs lantern only). */
    reward: 'journal' | 'lantern';
  };
  share: {
    /** Copy variant of the share button and sheet. */
    wording: 'a' | 'b';
  };
  streak: {
    /** 'none' hides the streak entirely (A/B: streak with freeze vs no streak). */
    mode: 'freeze' | 'none';
    maxFreezes: number;
    /** A freeze is earned back every time the streak reaches a multiple of this. */
    freezeEveryNights: number;
    /** A broken streak can be mended if at most this many nights were missed beyond the freezes. */
    repairMaxMissedNights: number;
  };
  wellbeing: {
    /** One gentle note after this many minutes of continuous play. 0 = off (a build-time choice only; the remote file cannot go below 10). */
    breakReminderMinutes: number;
    /** Days between one-question wellbeing surveys. 0 = off (a build-time choice only; the remote file cannot go below 28). */
    surveyIntervalDays: number;
    /** No survey before this many daily puzzles have been solved. */
    surveyMinDailies: number;
  };
  reminders: {
    /** The reminder offer appears once, and only after this many daily puzzles have been solved. */
    minDailiesBeforePrompt: number;
  };
  hint: {
    /** How many steps ahead a hint shows. */
    steps: number;
  };
}

export const DEFAULT_TUNABLES: Tunables = {
  ftue: { enabled: true, idleHintMs: 5000 },
  juice: 'full',
  watch: { curve: 'saw', access: 'always', rareLanternChance: 0.16, rareLanternMinSolved: 2 },
  daily: { reward: 'journal' },
  share: { wording: 'a' },
  streak: { mode: 'freeze', maxFreezes: 2, freezeEveryNights: 7, repairMaxMissedNights: 7 },
  wellbeing: { breakReminderMinutes: 30, surveyIntervalDays: 30, surveyMinDailies: 5 },
  reminders: { minDailiesBeforePrompt: 3 },
  hint: { steps: 3 },
};

/** A dotted path into Tunables, for example 'watch.curve'. */
export type TunablePath = string;
export type TunableOverrides = Record<TunablePath, string | number | boolean>;
