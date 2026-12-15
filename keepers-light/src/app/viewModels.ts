import { GAME, type Mechanic } from '../config/game';
import type { Tunables } from '../config/tunables';
import { GLASSES, glassById } from '../content/cosmetics';
import { DISCOVERIES, DISCOVERY_ORDER } from '../content/discoveries';
import { CHAPTER_ONE, journalPage } from '../content/journal';
import {
  CAPTIONS,
  CHALLENGE,
  CONTROLS,
  DAILY_DONE,
  HEADER,
  ISLAND,
  JOURNAL,
  MORE,
  REMINDER,
  resultSummary,
  STREAK_CHIP,
  STREAK_REPAIR,
  SURVEY,
} from '../content/strings';
import type { LevelRef, PlayMode } from '../contracts/events';
import type { WatchKey } from '../contracts/levels';
import type { DailyResult, SaveData, Stars, StreakState } from '../contracts/save';
import type { ReminderCapability } from '../contracts/services';
import { watchLapSlot } from '../core/recipes';
import type { Refusal } from '../core/rules';
import { mechanicsOf } from '../core/rules';
import type { LevelRun } from '../core/run';
import type { Dir, Level } from '../core/types';
import type { BoardLook, Celebration } from '../game/contract';
import { cssColor } from '../game/palette';
import { formatCountdown, formatTime, nightStartMs } from '../meta/calendar';
import type { DailyOutcome } from '../meta/progress';
import { dailyResult, resultForHouse, seasonFill } from '../meta/progress';
import { notificationsBlocked, reminderIsOn, type ReminderPermission } from '../meta/reminderPolicy';
import { statRows } from '../meta/stats';
import type {
  AppState,
  ControlId,
  ControlVM,
  DiscoveryVM,
  GlassVM,
  HudVM,
  IslandVM,
  JournalVM,
  LapVM,
  MoreVM,
  PageVM,
  SeasonVM,
  SettingKey,
  Sheet,
  StreakChipVM,
  ToggleVM,
} from './state';

/**
 * Pure functions from the save, the tunables and a run to what the interface shows. No clock, no
 * services, no state of their own: the controller passes everything in.
 */

// --- Small pieces -----------------------------------------------------------------------------------

export function control(id: ControlId, label: string, style: ControlVM['style'] = 'plain', flags: Partial<Pick<ControlVM, 'glow' | 'disabled'>> = {}): ControlVM {
  return { id, label, style, glow: flags.glow ?? false, disabled: flags.disabled ?? false };
}

/**
 * The season bar with `houses` lit. `housesBefore`: the houses lit before a house that was lit just
 * now, so that the bar fills from there (SeasonVM.fillFrom); null when nothing grows.
 */
export function seasonVM(houses: number, housesBefore: number | null = null): SeasonVM {
  const total = GAME.chapterLength;
  const clamp = (n: number): number => Math.min(total, Math.max(0, n));
  const fill = (n: number): number => seasonFill(clamp(n), total, GAME.seasonBarHeadStart);
  const lit = clamp(houses);
  return { lit, total, fill: fill(lit), fillFrom: housesBefore === null ? null : fill(housesBefore), label: JOURNAL.season(lit, total) };
}

/** Page `n` of the journal (0 = prologue) as a card, or null past the end of the chapter. */
export function pageVM(n: number, fresh: boolean, label?: string): PageVM | null {
  const page = journalPage(n);
  if (!page) return null;
  return { n, label: label ?? (n === 0 ? JOURNAL.prologueLabel : JOURNAL.pageLabel(n)), short: page.short, more: page.more, fresh };
}

export function discoveryVM(mechanic: Mechanic): DiscoveryVM {
  const note = DISCOVERIES[mechanic];
  return { id: note.id, title: note.title, text: note.text, rule: note.rule };
}

/** A lesson island in words: the line under the title, and what the board says before the first move (the mechanic's teach line). */
export function lessonWords(mechanic: Mechanic): { subtitle: string; caption: string } {
  const note = DISCOVERIES[mechanic];
  return { subtitle: HEADER.lesson(note.title), caption: note.teach };
}

export function hudVM(run: LevelRun): HudVM {
  return { lit: run.lit, lanterns: run.lanterns, covered: run.line.length, total: run.board.landCount };
}

/** The one-line explanation of a refused step, or null for refusals that need no words. */
export function refusalCaption(reason: Refusal, must: Dir | null): string | null {
  if (reason === 'mirror') return CAPTIONS.mirror(must);
  if (reason === 'bridge_exit') return CAPTIONS.bridgeExit(must);
  if (reason === 'bridge_side') return CAPTIONS.bridgeSide;
  if (reason === 'fog') return CAPTIONS.fog;
  return null;
}

// --- Analytics shapes -------------------------------------------------------------------------------

/** 'bridge+fog+mirror', or 'base' for a board with base rules only. */
export function mechanicsLabel(level: Level): string {
  const names = mechanicsOf(level).slice().sort();
  return names.length === 0 ? 'base' : names.join('+');
}

export function levelRef(mode: PlayMode, id: string, level: Level): LevelRef {
  return {
    mode,
    id,
    difficulty: level.grade.difficulty,
    tier: level.grade.tier,
    seed: level.seed,
    cells: level.grade.cells > 0 ? level.grade.cells : level.land.reduce((sum, tile) => sum + (tile ? 1 : 0), 0),
    mechanics: mechanicsLabel(level),
  };
}

/** Seconds with one decimal, for the `time_s` properties. */
export function seconds(ms: number): number {
  return Math.round(Math.max(0, ms) / 100) / 10;
}

export function progressPct(run: LevelRun): number {
  return Math.round(run.progress * 100);
}

// --- Look -------------------------------------------------------------------------------------------

/** The setting when the player has chosen, else what the device asks for. */
export function effectiveReduceMotion(save: SaveData, devicePrefers: boolean): boolean {
  return save.settings.reduceMotion ?? devicePrefers;
}

export function lookVM(save: SaveData, devicePrefersReducedMotion: boolean): AppState['look'] {
  return {
    highContrast: save.settings.contrast === 'high',
    largeText: save.settings.textSize === 'large',
    reduceMotion: effectiveReduceMotion(save, devicePrefersReducedMotion),
    glassCss: cssColor(glassById(save.cosmetics.equipped).color),
  };
}

export function boardLook(save: SaveData, tunables: Tunables, devicePrefersReducedMotion: boolean): BoardLook {
  return {
    glass: glassById(save.cosmetics.equipped).color,
    highContrast: save.settings.contrast === 'high',
    reduceMotion: effectiveReduceMotion(save, devicePrefersReducedMotion),
    juice: tunables.juice,
  };
}

/** How a board's win plays out: first-night boards and lessons brief, Night Watch and a friend's island quick, a night's puzzle (a late one too) in full. */
export function celebrationFor(mode: PlayMode): Celebration {
  if (mode === 'daily') return 'daily';
  return mode === 'watch' || mode === 'challenge' ? 'watch' : 'brief';
}

// --- Header -----------------------------------------------------------------------------------------

/** Boards in a Night Watch lap: LapSlot.at counts 1 to 5 (src/core/recipes.ts watchLapSlot). */
const LAP_BOARDS = 5;

/** The lap marks for the Night Watch board at `index` of a run on `curve`, or null where the board is in no lap. */
export function lapVM(index: number, curve: WatchKey['curve']): LapVM | null {
  const slot = watchLapSlot(index, curve);
  return slot === null ? null : { at: slot.at, peak: slot.peak, label: HEADER.lapLabel(slot.at, slot.peak) };
}

/** The lap (1, 2, ...) that the Night Watch board at `index` finishes, or null when it is not a lap's last board. */
export function lapFinished(index: number, curve: WatchKey['curve']): number | null {
  const slot = watchLapSlot(index, curve);
  return slot !== null && slot.at === LAP_BOARDS ? Math.floor(index / LAP_BOARDS) + 1 : null;
}

/** A broken streak that can still be mended, when the streak is shown at all. */
export function repairPending(streak: StreakState, rules: Tunables['streak']): StreakState['broken'] {
  return rules.mode === 'none' ? null : streak.broken;
}

export function streakChipVM(streak: StreakState): StreakChipVM {
  if (streak.current > 0) {
    return { nights: streak.current, cold: false, detail: STREAK_CHIP.live(streak.current, streak.freezes, streak.best) };
  }
  if (streak.broken) return { nights: 0, cold: true, detail: STREAK_CHIP.resting(streak.broken.previous, streak.best) };
  return { nights: 0, cold: true, detail: streak.best > 0 ? STREAK_CHIP.ended(streak.best) : STREAK_CHIP.none };
}

// --- Journal ----------------------------------------------------------------------------------------

/** False in the lantern-only arm: the daily lights a house and the journal stays shut. */
export function storyShown(tunables: Tunables): boolean {
  return tunables.daily.reward === 'journal';
}

export function journalVM(save: SaveData, tunables: Tunables, tonight: number): JournalVM {
  const story = storyShown(tunables);
  const chapter = save.chapter;
  const pages: PageVM[] = [];
  if (story && save.ftue.done) {
    for (let n = 0; n <= Math.min(chapter.pages, GAME.chapterLength); n++) {
      const page = pageVM(n, !chapter.read.includes(n));
      if (page) pages.push(page);
    }
  }
  const complete = story && chapter.pages >= GAME.chapterLength;
  let emptyNote: string | null = null;
  if (!story) emptyNote = JOURNAL.emptyNoStory;
  else if (!save.ftue.done) emptyNote = JOURNAL.emptyBeforeFirstNight;

  let teaser: string | null = null;
  if (story && save.ftue.done && !complete) {
    teaser = dailyResult(save, tonight) ? JOURNAL.teaserTomorrow : JOURNAL.teaserTonight;
  }

  return {
    chapter: CHAPTER_ONE.title,
    season: seasonVM(chapter.houses),
    pages,
    teaser,
    completeNote: complete ? CHAPTER_ONE.complete : null,
    discoveries: DISCOVERY_ORDER.filter((mechanic) => save.discoveries[mechanic] !== undefined).map(discoveryVM),
    emptyNote,
  };
}

// --- Island -----------------------------------------------------------------------------------------

export function houseVM(save: SaveData, tunables: Tunables, house: number): NonNullable<IslandVM['selected']> | null {
  if (!Number.isInteger(house) || house < 1 || house > GAME.chapterLength) return null;
  const title = ISLAND.houseTitle(house);
  if (house > save.chapter.houses) return { house, title, detail: ISLAND.houseDark, page: null };
  const result = resultForHouse(save, house);
  return {
    house,
    title,
    detail: result ? ISLAND.houseLit(result) : ISLAND.houseLitNoRecord,
    page: storyShown(tunables) && house <= save.chapter.pages ? house : null,
  };
}

export function islandVM(save: SaveData, tunables: Tunables, selected: number | null, firstNightCaption: boolean): IslandVM {
  const houses = save.chapter.houses;
  let caption: string;
  if (houses >= GAME.chapterLength) caption = ISLAND.captionAll;
  else if (houses > 0) caption = ISLAND.caption(houses);
  else caption = firstNightCaption ? ISLAND.captionFirstNight : ISLAND.captionNone;
  return {
    name: CHAPTER_ONE.island,
    season: seasonVM(houses),
    caption,
    selected: selected === null ? null : houseVM(save, tunables, selected),
  };
}

// --- More -------------------------------------------------------------------------------------------

const TOGGLE_ORDER: SettingKey[] = ['sound', 'ambience', 'haptics', 'contrast', 'text_size', 'reduce_motion', 'analytics'];

function settingOn(save: SaveData, key: SettingKey, devicePrefersReducedMotion: boolean): boolean {
  const settings = save.settings;
  switch (key) {
    case 'sound':
      return settings.sound;
    case 'ambience':
      return settings.ambience;
    case 'haptics':
      return settings.haptics;
    case 'contrast':
      return settings.contrast === 'high';
    case 'text_size':
      return settings.textSize === 'large';
    case 'reduce_motion':
      return effectiveReduceMotion(save, devicePrefersReducedMotion);
    case 'analytics':
      return settings.analytics;
  }
}

export function togglesVM(save: SaveData, devicePrefersReducedMotion: boolean): ToggleVM[] {
  return TOGGLE_ORDER.map((key) => ({
    key,
    label: MORE.toggles[key].label,
    help: MORE.toggles[key].help,
    on: settingOn(save, key, devicePrefersReducedMotion),
  }));
}

export function glassesVM(save: SaveData): GlassVM[] {
  return GLASSES.map((glass) => ({
    id: glass.id,
    name: glass.name,
    color: cssColor(glass.color),
    owned: save.cosmetics.owned.includes(glass.id),
    equipped: save.cosmetics.equipped === glass.id,
    hint: glass.hint,
  }));
}

/**
 * The statistics service whose own code adds facts about the browser and the device to what the
 * game sends. Every other remote sink is sent the game's own fields and nothing else.
 */
const SINK_ADDING_DEVICE_FACTS = 'gameanalytics';

export interface PrivacyInput {
  /** Analytics.remoteSinks(): the statistics services built into this copy, whatever the switch says. */
  remoteSinks: readonly string[];
  /** The player's "anonymous statistics" switch. */
  statisticsOn: boolean;
  /** RemoteConfig.fetchesFile. */
  fetchesFile: boolean;
  capability: ReminderCapability;
  /** The game runs inside a games portal, whose own code is on the page beside it. */
  portal: boolean;
}

/**
 * The privacy note, one paragraph per entry. It says what this copy of the game does, not what
 * the game could do: a copy built without a statistics service says that nothing is sent, and a
 * place where reminders cannot be offered does not mention them. Inside a portal "nothing" is
 * only what the game itself sends, and what the game tells the portal is said in full.
 */
export function privacyLines(input: PrivacyInput): string[] {
  // Beside a portal's own code the game can promise only what it does itself.
  const lines = [input.portal ? MORE.privacyDevicePortal : MORE.privacyDevice];
  if (input.remoteSinks.length === 0) {
    lines.push(input.portal ? MORE.privacyNothingSentByGame : MORE.privacyNothingSent);
  } else {
    const facts = input.remoteSinks.includes(SINK_ADDING_DEVICE_FACTS) ? MORE.privacyDeviceFacts : MORE.privacyNoDeviceFacts;
    lines.push(`${MORE.privacyStatistics} ${facts}`, MORE.privacyAddress, MORE.privacySwitch);
    if (!input.statisticsOn) lines.push(MORE.privacyOffNow);
  }
  if (input.portal) lines.push(MORE.privacyPortal);
  if (input.fetchesFile) lines.push(MORE.privacySettingsFile);
  if (input.capability === 'calendar') lines.push(MORE.privacyCalendar);
  else if (input.capability !== 'none') lines.push(MORE.privacyReminders);
  lines.push(MORE.privacyNothingForSale);
  return lines;
}

/**
 * The licence notices under About. `file`: the text of `licenses.txt` once it was read, null when
 * there was nothing to read, undefined while it is still being asked for.
 */
export function licencesVM(open: boolean, file: string | null | undefined): MoreVM['licences'] {
  if (!open) return { state: 'closed', text: '' };
  if (file === undefined) return { state: 'loading', text: MORE.licencesLoading };
  if (file === null) return { state: 'missing', text: MORE.licencesMissing };
  return { state: 'ready', text: file };
}

export interface MoreInput {
  save: SaveData;
  tunables: Tunables;
  nowMs: number;
  devicePrefersReducedMotion: boolean;
  capability: ReminderCapability;
  /**
   * The browser's own answer; a reminder that was switched on is only shown as on while it stands,
   * and while it blocks notifications the note says so.
   */
  permission: ReminderPermission;
  canInstall: boolean;
  /** A link to the game exists here that a friend could open. */
  canShareGame: boolean;
  /** licencesVM(): the licence notices under About. */
  licences: MoreVM['licences'];
  progressIsSaved: boolean;
  /** Analytics.remoteSinks(). */
  remoteSinks: readonly string[];
  /** RemoteConfig.fetchesFile. */
  fetchesFile: boolean;
  /** The game runs inside a games portal. */
  portal: boolean;
}

export function moreVM(input: MoreInput): MoreVM {
  const { save, tunables, capability } = input;
  const reminders = save.settings.reminders;
  const discovered = DISCOVERY_ORDER.filter((mechanic) => save.discoveries[mechanic] !== undefined);

  return {
    glasses: glassesVM(save),
    collectionNote: MORE.collectionNote,
    stats: statRows(save, input.nowMs, tunables.streak.mode !== 'none'),
    toggles: togglesVM(save, input.devicePrefersReducedMotion),
    reminder:
      capability === 'none'
        ? null
        : {
            capability,
            // A background reminder needs the browser's permission as well as the player's switch.
            // A calendar entry is the player's own: here the game has nothing switched on.
            enabled: reminderIsOn(save, capability, input.permission),
            time: formatTime(reminders.hour, reminders.minute),
            // The switch stays: once the player allows notifications in the browser's settings it works.
            note: notificationsBlocked(capability, input.permission) ? REMINDER.settingsNoteBlocked : REMINDER.settingsNote(capability),
          },
    canInstall: input.canInstall,
    canShareGame: input.canShareGame,
    progressIsSaved: input.progressIsSaved,
    howToPlay: [
      ...MORE.howToPlay,
      // The arm without a streak says nothing about one.
      ...(tunables.streak.mode === 'none' ? [] : [MORE.howToPlayStreak(tunables.streak.maxFreezes)]),
      ...discovered.map((mechanic) => DISCOVERIES[mechanic].rule),
      MORE.keyboard,
    ],
    privacy: privacyLines({
      remoteSinks: input.remoteSinks,
      statisticsOn: save.settings.analytics,
      fetchesFile: input.fetchesFile,
      capability,
      portal: input.portal,
    }),
    credits: MORE.credits.slice(),
    licences: input.licences,
    version: MORE.version,
  };
}

// --- Sheets -----------------------------------------------------------------------------------------

export interface DailyDoneInput {
  outcome: DailyOutcome;
  tunables: Tunables;
  /** Houses lit in the chapter after this daily. */
  houses: number;
  /** The game clock now, for "how long until the next puzzle". */
  nowMs: number;
  /** True when this daily belonged to an earlier night and tonight's puzzle is still to come. */
  late: boolean;
  /** No other night's result is kept: this is the player's first lit daily. */
  first: boolean;
  /** The island interlude said the house line already (the sheet rises over the island). */
  houseSaid: boolean;
  /** The win is played out: neither reduced motion nor the 'minimal' arm (the controller's winAnimated). */
  stagger: boolean;
  /** When the night after this one begins, on the player's own clock (src/meta/calendar.ts clockTimeText). */
  nextAtClock: string;
}

/** Null on the night a streak starts: one night is no news, and the sheet stays short. */
function streakLine(outcome: DailyOutcome): string | null {
  const current = outcome.streakAfter.current;
  if (!outcome.streakCounted) return DAILY_DONE.streakUnchanged(current);
  if (current === 1) return null;
  const line = DAILY_DONE.streakRow(current);
  return outcome.earnedFreeze ? `${line} ${DAILY_DONE.freezeEarned}` : line;
}

/**
 * The done-for-today sheet. The player's first lit daily (not a late one) has the first layout:
 * "Done for today" and "Another island" side by side and equally plain, one line saying what
 * Night Watch is, and Share as a quiet line (SheetAction: primary Done, tertiary Another island,
 * secondary Share). Every other has the usual one.
 */
export function dailyDoneSheet(input: DailyDoneInput): Sheet {
  const { outcome, tunables, late } = input;
  const result: DailyResult = outcome.result;
  const story = storyShown(tunables);
  const first = input.first && !late;
  return {
    kind: 'daily_done',
    title: DAILY_DONE.title(result.night),
    stars: result.stars,
    summary: resultSummary(result),
    streakLine: tunables.streak.mode === 'none' ? null : streakLine(outcome),
    houseLine: input.houseSaid ? null : outcome.house === null ? DAILY_DONE.housesAllLit : DAILY_DONE.house(outcome.house),
    // The bar grows to tonight's house from where it stood before it.
    season: seasonVM(input.houses, outcome.house === null ? null : input.houses - 1),
    page: story && outcome.page !== null ? pageVM(outcome.page, true, DAILY_DONE.pageLabel(outcome.page)) : null,
    unlocks: outcome.glasses.map((id) => DAILY_DONE.glass(glassById(id).name)),
    chapterComplete: outcome.chapterComplete ? CHAPTER_ONE.complete : null,
    shareLabel: CONTROLS.share(tunables.share.wording),
    watchLabel: late ? null : first ? DAILY_DONE.another : DAILY_DONE.watchOffer,
    doneLabel: late ? DAILY_DONE.lateDone : DAILY_DONE.done,
    closing: late ? DAILY_DONE.lateClosing(result.night) : dailyClosing(result.night, input.nowMs, input.nextAtClock),
    layout: first ? 'first' : 'usual',
    watchNote: first ? DAILY_DONE.watchNote : null,
    stagger: input.stagger,
    overIsland: input.houseSaid,
  };
}

/**
 * The last line of the done-for-today sheet of `night`'s puzzle at `nowMs` (the game clock). It
 * counts to the start of the night after that one, not to the next midnight after now: a sheet
 * left open past 00:00 UTC says the next puzzle is ready, as the Tonight tab's line does
 * (nextPuzzleText, src/ui/lib/time.ts). In whole minutes, rounded up, as that line counts, so the
 * two agree at every minute. `nextAtClock`: that start on the player's own clock ('01:00').
 */
export function dailyClosing(night: number, nowMs: number, nextAtClock: string): string {
  const left = nightStartMs(night + 1) - nowMs;
  return left > 0 ? DAILY_DONE.closing(nextAtClock, formatCountdown(left)) : DAILY_DONE.closingReady(night);
}

export function challengeDoneSheet(run: { attempts: number; undos: number; hints: number }, stars: Stars): Sheet {
  return {
    kind: 'challenge_done',
    title: CHALLENGE.doneTitle,
    stars,
    summary: resultSummary(run),
    shareLabel: CHALLENGE.reply,
    watchLabel: CHALLENGE.goWatch,
    closeLabel: CHALLENGE.close,
  };
}

export function streakRepairSheet(streak: StreakState): Sheet {
  const previous = streak.broken?.previous ?? 0;
  return {
    kind: 'streak_repair',
    title: STREAK_REPAIR.title,
    body: STREAK_REPAIR.body(previous, Math.max(streak.best, previous)),
    mendLabel: STREAK_REPAIR.mend,
    freshLabel: STREAK_REPAIR.fresh,
  };
}

export function reminderSheet(save: SaveData, capability: ReminderCapability): Sheet {
  return {
    kind: 'reminder_prompt',
    title: REMINDER.title,
    body: REMINDER.body(capability),
    capability,
    defaultTime: formatTime(save.settings.reminders.hour, save.settings.reminders.minute),
    note: REMINDER.note(capability),
    acceptLabel: REMINDER.accept(capability),
    declineLabel: REMINDER.decline,
  };
}

export function surveySheet(): Sheet {
  return { kind: 'survey', question: SURVEY.question, yes: SURVEY.yes, unsure: SURVEY.unsure, no: SURVEY.no, skip: SURVEY.skip };
}
