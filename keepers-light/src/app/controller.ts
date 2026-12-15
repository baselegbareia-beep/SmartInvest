import { GAME, MS_PER_DAY, type Mechanic } from '../config/game';
import { GLASSES, glassById } from '../content/cosmetics';
import { DISCOVERIES } from '../content/discoveries';
import {
  CAPTIONS,
  CHALLENGE,
  CONTROLS,
  DAILY_DONE,
  DEBUG,
  FIRST_NIGHT_END,
  HEADER,
  INTERLUDE,
  REMINDER,
  SHARE,
  TOASTS,
  TONIGHT,
  WATCH,
} from '../content/strings';
import type { EventName, EventProps, LevelRef, NightWatchSource, PlayMode, ShareType } from '../contracts/events';
import type { WatchKey } from '../contracts/levels';
import type { RunSnapshot, StreakState } from '../contracts/save';
import type { ShareLink } from '../contracts/services';
import { mechanicsOf } from '../core/rules';
import { LevelRun } from '../core/run';
import type { Hint, Level } from '../core/types';
import type { BoardOptions, GameView, GameViewEvents } from '../game/contract';
import { clockTimeText, formatTime, nightAt, nightStartMs, parseTime, weekdayName, weekdayOfNight } from '../meta/calendar';
import { lessonCap, lessonNight, lessonsDue } from '../meta/lessons';
import type { DailyOutcome } from '../meta/progress';
import {
  addPlayTime,
  dailiesLit,
  dailyResult,
  discover,
  discoveredMechanics,
  equipGlass,
  lastLitNight,
  markPageRead,
  noteSessionStart,
  rareLanternFor,
  recordDaily,
  recordWatchSkipped,
  recordWatchSolved,
  undiscovered,
} from '../meta/progress';
import { recordReminderDecision, recordReminderPrompt, reminderIsOn, shouldOfferReminder } from '../meta/reminderPolicy';
import { MECHANICS, type SaveStore } from '../meta/save';
import { challengeReplyText, dailyShareText, gameLinkText, watchChallengeText } from '../meta/share';
import { reconcileStreak, startFresh } from '../meta/streak';
import { breakNoteDue, recordSurvey, recordSurveyShown, surveyDue } from '../meta/wellbeing';
import type { App, AppDeps, Shortcut, TestApi } from './ports';
import type {
  AppState,
  ControlId,
  ControlVM,
  DebugAction,
  DebugVM,
  HeaderVM,
  Intent,
  LapVM,
  PlayVM,
  SettingKey,
  Sheet,
  SheetAction,
  TabId,
  ToastVM,
} from './state';
import {
  boardLook,
  celebrationFor,
  challengeDoneSheet,
  control,
  dailyClosing,
  dailyDoneSheet,
  effectiveReduceMotion,
  hudVM,
  islandVM,
  journalVM,
  lapFinished,
  lapVM,
  lessonWords,
  levelRef,
  licencesVM,
  lookVM,
  moreVM,
  progressPct,
  refusalCaption,
  reminderSheet,
  repairPending,
  seconds,
  storyShown,
  streakChipVM,
  streakRepairSheet,
  surveySheet,
} from './viewModels';

/**
 * The controller: it owns the one AppState, decides what happens when the player or the board does
 * something, and is the only place that talks to the save, the services, the level source and
 * the canvas at once. Every flow of DESIGN.md section 6 and every event of section 7 lives here.
 *
 * It touches no DOM and no global: time, timers, the browser and the canvas all arrive as
 * dependencies (see ./ports.ts), so the whole game can be played through in a unit test.
 */

/** Play time and run time are counted this often. */
const TICK_MS = 250;
/** A tick that arrives later than this was held back (a frozen tab, a debugger); it is not play. */
const MAX_TICK_MS = 2_000;
/** Play time stops counting this long after the player last did anything. */
const IDLE_AFTER_MS = 60_000;
/** Counted play time is written to the save this often, and whenever it matters. */
const PLAY_COMMIT_MS = 10_000;
const DEBUG_REFRESH_MS = 1_000;
/** A Night Watch board that takes longer than this to arrive gets a quiet caption. */
const WATCH_WAIT_CAPTION_MS = 150;
/** The first night's boards. The last is its first real puzzle, with the controls of a daily. */
const FTUE_BOARDS = 4;
/** The first-night board that brings Undo, and words for a stuck line. Before it there is nothing but the board. */
const FTUE_UNDO_BOARD = 3;
/** The star bells of a lit board ring one by one, this far apart (H15), as the interface shows the stars. */
const STAR_GAP_MS = 180;
/** After tonight's house is lit on the island, the done sheet rises this much later (H16). */
const INTERLUDE_HOLD_MS = 1_600;
/** The island interlude ends by itself this long after it began if the house never reported itself lit (a hidden page, a canvas that failed). */
const INTERLUDE_SAFETY_MS = 3_000;
/** Toasts that come with a Night Watch win wait this long after `celebrated`, until the lighthouse's beam has passed (H29). */
const WATCH_NOTES_AFTER_MS = 1_000;
/** Toasts that come with tonight's puzzle wait this long after its done sheet opens, after the sheet's star bells (H29). */
const DAILY_NOTES_AFTER_MS = 600;
/** Until this many dailies are lit, a hard daily says before its first move that it is one. */
const NEWCOMER_DAILIES = 3;
const ERROR_MESSAGE_MAX = 120;
/** A page stuck in an error loop must not flood the event log. */
const MAX_ERRORS_PER_SESSION = 20;
/** A page that was asked to reload and is still here after this long was refused: it carries on. */
const RELOAD_GRACE_MS = 2_000;
/** The licence notices every build carries next to its index.html (public/licenses.txt). */
const LICENCES_FILE = 'licenses.txt';

type Entrance = BoardOptions['entrance'];
/** A caption as the flows set it. Its serial (PlayVM.caption.said) is stamped on when the play screen is composed. */
type Caption = Omit<PlayVM['caption'], 'said'>;
/** A hint that marks the tile to step back to. */
type StepBack = Extract<Hint, { kind: 'step_back' }>;
/** What a Night Watch board does once another has taken its place on the table: it is reported skipped or left. */
type GiveWay = (board: Slot) => void;
/** The play screen before its caption has that serial. */
type PlayDraft = Omit<PlayVM, 'caption'> & { caption: Caption };

/** An ordinary line under the board: shown, not read out. */
const calm = (text: string): Caption => ({ text, tone: 'calm', spoken: false });
/** An answer to something the player did (a refused move, a stuck line): read out as well. */
const notice = (text: string): Caption => ({ text, tone: 'notice', spoken: true });

const NO_CAPTION: Caption = calm('');
const EMPTY_PLAY: PlayDraft = { hud: null, caption: NO_CAPTION, controls: [], locked: null, done: null, result: null };

/**
 * One board and its run, as a tab holds it.
 * `playing`: the line can change. `lit`: the last tile is covered and the celebration is running.
 * `done`: the celebration is over (or the board is only being looked back at).
 */
interface Slot {
  mode: PlayMode;
  level: Level;
  /** One run for the slot's whole life: a step-back mark kept on the slot belongs to this run. */
  readonly run: LevelRun;
  /** The level id in analytics events. */
  eventId: string;
  /** Daily: the night this puzzle belongs to. */
  night: number;
  /** First night: board 1..4. */
  board: number;
  /** Night Watch and challenges. */
  key: WatchKey | null;
  /** A friend's island: its code, as the link carried it and the save keeps it. */
  code: string | null;
  /** A lesson: the mechanic this small island is for. */
  mechanic: Mechanic | null;
  rare: { cell: number; glassId: string } | null;
  ghost: BoardOptions['ghost'];
  review: boolean;
  spotlight: Mechanic[];
  /**
   * The mechanic this board teaches in its opening line: the first, in the order they debuted, of
   * those on it that the player had not met when it first came on screen (they are met from then).
   */
  teach: Mechanic | null;
  phase: 'playing' | 'lit' | 'done';
  /** False until the board has been on screen once: the challenge note comes then, and its new mechanics are met. */
  introduced: boolean;
  /** Tiles the line has cut off, as the board last reported them (GameViewEvents.stranded). */
  stranded: number;
  /** The words for cut-off tiles were first shown on this board: they stay its words while tiles are cut off (H21). */
  strandedTold: boolean;
  /** A refusal or a way on, shown until the line next changes. */
  caption: Caption | null;
  /**
   * The step-back hint whose mark is on the board, or null. Its caption lives exactly as long as
   * the mark does (GameView.showHint): until the line is no longer than its `keepLength`, or
   * grows, or the board is restarted or replaced. The same run put back on screen (a return to
   * its tab) is not replaced: the mark goes back with it (BoardOptions.hint) and the words stay.
   */
  stepBack: StepBack | null;
  result: PlayVM['result'];
  outcome: DailyOutcome | null;
  /** Toasts held back until the win is over (sayNotes). */
  notes: string[];
  /** A lamp glass was won on this board, and the figure that goes with it has not sounded yet. */
  glassWon: boolean;
  /** The "a new night has begun, this one still counts" toast was shown for this board. */
  toldOfNewNight: boolean;
  /** That toast's id, which the late sheet takes back if it is still waiting or on screen (openDailyDone). */
  keptToast: number | null;
}

interface Session {
  n: number;
  daysSinceInstall: number;
  /** Time the page was visible in this session, without the current stretch. */
  visibleMs: number;
  visibleSince: number;
  playMs: number;
  levelsStarted: number;
  levelsCompleted: number;
  /** Levels whose level_start was sent in this session. */
  started: Set<string>;
  /** Levels whose level_abandon was sent in this session. */
  abandoned: Set<string>;
  followUpShown: boolean;
  breakNoteShown: boolean;
  /** "Skip to tonight's puzzle" was chosen: no lesson is offered again in this session. */
  lessonsSkipped: boolean;
  /** Lessons begun in this session: at most lessonCap(firstNightThisVisit) of them. */
  lessonsStarted: number;
  /** The first night ended in this session: one lesson at most follows it. */
  firstNightThisVisit: boolean;
  errors: number;
}

interface OpenSheet {
  sheet: Sheet;
  act: (action: SheetAction, value: string | undefined) => void;
  /**
   * Tonight's done-for-today sheet: the night of the board it closes. Its closing line counts down
   * to the night after, with the Tonight tab's note (refreshClosing).
   */
  closingNight?: number;
}

interface QueuedToast {
  vm: ToastVM;
  run: (() => void) | null;
  /** Shown before every other toast, and during the first-night boards too. */
  urgent: boolean;
}

/** Count this visit as a session. Call once, before the services are created (they need the number). */
export function countSession(saves: SaveStore, nowMs: number): { session: number; daysSinceInstall: number } {
  let counted = { session: 1, daysSinceInstall: 0 };
  saves.update((save) => {
    counted = noteSessionStart(save, nowMs);
  });
  return counted;
}

/** The night of a daily level id ('daily-12' -> 12), or null for any other id. */
export function dailyNightOf(levelId: string): number | null {
  const match = /^daily-(\d+)$/.exec(levelId);
  return match ? Number(match[1]) : null;
}

/** Long enough to read, in proportion to the text; never so long that it lingers. */
export function toastDurationMs(text: string): number {
  return Math.min(9_000, 3_200 + text.length * 45);
}

export function createApp(deps: AppDeps): App {
  const { services, saves, levels, computeHint, port, timers } = deps;
  const { clock, analytics, config, platform, reminders, sfx, haptics } = services;
  const tunables = config.tunables;
  /** The same object for the life of the store, also across erase(). Changed only inside saves.update. */
  const save = saves.data;
  const showsStreak = tunables.streak.mode !== 'none';

  // --- The model: everything the state is composed from --------------------------------------------

  let view: GameView | null = null;
  let viewReady = false;
  let destroyed = false;
  let ready = false;
  /**
   * The page is in the background. A copy that is loaded there (a link opened in a new tab, a
   * restored window) is told so by pageHidden() before start(), as any page is that is hidden
   * before its first board is ready: its session begins when it is first in front.
   */
  let hidden = false;
  /** Real time (no debug offset) at which the page was hidden. */
  let hiddenAt = 0;
  /**
   * Page time (timers.now, ms) the page spent hidden before its first board was ready, and when
   * the hidden stretch still running began (null when in front, or once ready). Waiting unseen is
   * no part of loading: load_time and the first night's t_ms leave it out (sinceOpenMs). It is
   * counted from the page's first moment (deps.unseen), not from the moment this was made: the
   * pageHidden() that main.ts calls at once for a hidden page keeps the earlier start.
   */
  let unseenBeforeReadyMs = deps.unseen.ms;
  let unseenSince: number | null = deps.unseen.since;

  let tab: TabId = 'tonight';
  /** The board tab whose play screen is composed while another tab is open. */
  let playTab: 'tonight' | 'watch' = 'tonight';
  let bare = false;
  /**
   * The night the game is in. Every tick compares it with the clock's (checkNight), so a new night
   * is noticed within a tick of 00:00 UTC; while something holds it back, it stays the old one.
   */
  let currentNight = nightAt(clock.now());

  let tonightSlot: Slot | null = null;
  let watchSlot: Slot | null = null;
  /** A Night Watch board has been asked for and has not arrived. */
  let watchPending: PlayMode | null = null;
  let watchSlow = false;
  let watchTicket = 0;
  /**
   * A board could not be prepared and no board was there to stay on the table: the tab offers to
   * ask again, and this asks. Null otherwise.
   */
  let watchRetry: (() => void) | null = null;
  /**
   * What the board that was on the Night Watch table when the request in flight was made does once
   * it has really given way (requestWatch): it is reported and written skipped (skipBoard), or
   * reported left. Null when there is nothing to report or no request is in flight.
   */
  let departure: (() => void) | null = null;
  let pendingChallenge: { key: WatchKey; code: string } | null = null;
  let lastChallengeCode: string | null = null;
  /**
   * The device's share sheet refused in this visit, for a reason other than the player closing
   * it: it is not offered again, and copying takes its place.
   */
  let systemShareRefused = false;
  /** The licence notices under About: open or not, and the file once it was read (null: it could not be). */
  let licencesOpen = false;
  let licencesFile: string | null | undefined;
  let licencesReading = false;

  const sheets: OpenSheet[] = [];
  const toasts: QueuedToast[] = [];
  let toastSeq = 0;
  let badges: TabId[] = [];
  let islandSelected: number | null = null;
  /** The house lit since the island was last opened: it gets its lighting animation once. */
  let houseJustLit: number | null = null;
  /** The house whose lighting animation belongs to the island visit in progress. */
  let islandJustLit: number | null = null;
  /** The island caption after "Continue tomorrow" mentions that tonight's puzzle is waiting. */
  let firstNightCaption = false;
  /**
   * Tonight's island on the stage after the daily's win (H16), from `celebrated` until the done
   * sheet that rises over it is closed. `waiting`: the interlude is running and the sheet has not
   * opened; `lit`: the island has reported the house's window lit; `cancel` stops the timer that
   * opens the sheet. Null otherwise.
   */
  let islandStage: { slot: Slot; house: number; waiting: boolean; lit: boolean; cancel: () => void } | null = null;
  /** The notes of a won board that wait for the end of its win (H29), and the timer that will say them. */
  let heldNotes: { slot: Slot; cancel: () => void } | null = null;
  /** Stops the star bells of the last lit board that have not rung yet (H15). */
  let stopBells: (() => void) | null = null;
  /** clockTimeText of the last night start asked for: it is composed with every state of the Tonight tab's end screen. */
  let clockMemo: { ms: number; text: string } | null = null;
  let repairOfferDue = false;
  let portalMuted = false;
  let ftueFirstMoveSent = false;
  let gameplayOn = false;
  /**
   * PlayVM.caption.said: how many times since the page opened the app has answered the player
   * with a caption that is to be spoken (a refused move, a hint). Raised by spoke(); a state that
   * differs in nothing else is still published, so the interface can say the same words again.
   * The words for a stuck line need no count: they are new words whenever they appear.
   */
  let said = 0;

  /** The first screen has been chosen: from here a challenge link that turns up is followed at once. */
  let booted = false;
  /**
   * platform.init() has settled. Only then are the launch parameters final: a portal hands its
   * invite link's code and source over with its SDK, which may arrive after the first board.
   */
  let initSettled = false;
  /** This page load's session_start has been sent. */
  let sessionAnnounced = false;
  /** Cancels the wait after a reload was asked for, while one is running. */
  let cancelReloadWait: (() => void) | null = null;
  /**
   * True from "Erase progress" until the page has reloaded. What this page still does in that
   * moment (the reset first night, its own closing) belongs to neither the erased player nor the
   * new one, so none of it is reported.
   */
  let leaving = false;

  /** Read once at creation: debug mode cannot change while the page is open. */
  const debugMode = platform.launchParams().debug;
  let debugShown = debugMode;
  let debug: DebugVM | null = null;

  const readyQueue: Array<() => void> = [];
  let resolveReady: () => void = () => undefined;
  const readyPromise = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });

  let session = newSession(deps.session.session, deps.session.daysSinceInstall);

  let lastTickAt = timers.now();
  let lastActivityAt = timers.now();
  let uncommittedPlayMs = 0;
  let nextDebugAt = 0;

  function newSession(n: number, daysSinceInstall: number): Session {
    return {
      n,
      daysSinceInstall,
      visibleMs: 0,
      visibleSince: timers.now(),
      playMs: 0,
      levelsStarted: 0,
      levelsCompleted: 0,
      started: new Set(),
      abandoned: new Set(),
      followUpShown: false,
      breakNoteShown: false,
      lessonsSkipped: false,
      lessonsStarted: 0,
      firstNightThisVisit: false,
      errors: 0,
    };
  }

  /** The real time: the game clock without the debug day offset. */
  const realNow = (): number => clock.now() - clock.dayOffset() * MS_PER_DAY;
  const track = <K extends EventName>(name: K, props: EventProps[K]): void => {
    if (!leaving) analytics.track(name, props);
  };
  const prefersReducedMotion = (): boolean => port.prefersReducedMotion();

  // --- The store -----------------------------------------------------------------------------------

  const listeners = new Set<(state: AppState, previous: AppState) => void>();
  let stale = true;
  let header: HeaderVM = { subtitle: '', streak: null, lap: null };
  let play: PlayVM = composePlay();
  let interlude: AppState['interlude'] = null;
  let journal = journalVM(save, tunables, currentNight);
  let island = islandVM(save, tunables, null, false);
  let more = composeMore();
  let look = lookVM(save, prefersReducedMotion());
  let state: AppState = compose();
  let publishing = false;
  let publishAgain = false;

  function composeMore(): AppState['more'] {
    return moreVM({
      save,
      tunables,
      nowMs: clock.now(),
      devicePrefersReducedMotion: prefersReducedMotion(),
      capability: reminders.capability(),
      permission: reminders.permission(),
      canInstall: platform.canInstall(),
      // Asked whenever this is composed, never once at start: a portal has its link only once its SDK has answered.
      canShareGame: platform.shareUrl('game_link').url !== '',
      licences: licencesVM(licencesOpen, licencesFile),
      progressIsSaved: saves.persistent,
      remoteSinks: analytics.remoteSinks(),
      fetchesFile: config.fetchesFile,
      portal: platform.id === 'crazygames',
    });
  }

  /** Keeps the old object when nothing in it changed, so the interface can compare by identity. */
  function keep<T>(previous: T, next: T): T {
    return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
  }

  function compose(): AppState {
    header = keep(header, composeHeader());
    play = keep(play, composePlay());
    interlude = keep(interlude, islandStage !== null && islandStage.waiting ? { text: DAILY_DONE.house(islandStage.house), skipLabel: INTERLUDE.skip } : null);
    if (stale) {
      stale = false;
      journal = keep(journal, journalVM(save, tunables, currentNight));
      island = keep(island, islandVM(save, tunables, islandSelected, firstNightCaption));
      more = keep(more, composeMore());
      look = keep(look, lookVM(save, prefersReducedMotion()));
    }
    const top = sheets[sheets.length - 1];
    return {
      ready,
      bare,
      tab,
      header,
      play,
      journal,
      island,
      more,
      sheet: top ? top.sheet : null,
      interlude,
      // Nothing but the board during the first-night boards: toasts wait until they are over,
      // except the one that says this copy no longer saves.
      toast: ready && toasts[0] && (!bare || toasts[0].urgent) ? toasts[0].vm : null,
      look,
      badges,
      debug: debugShown ? debug : null,
    };
  }

  function sameState(a: AppState, b: AppState): boolean {
    return (Object.keys(a) as Array<keyof AppState>).every((key) => a[key] === b[key]);
  }

  /** Recompose the state and tell the listeners if anything changed. Safe to call from a listener. */
  function publish(): void {
    if (destroyed) return;
    if (publishing) {
      publishAgain = true;
      return;
    }
    publishing = true;
    try {
      do {
        publishAgain = false;
        const next = compose();
        if (sameState(next, state)) continue;
        const previous = state;
        state = next;
        for (const listener of Array.from(listeners)) listener(state, previous);
      } while (publishAgain);
    } finally {
      publishing = false;
    }
  }

  /** Something outside the play screen changed (the save, a setting, the night): recompute the slow parts. */
  function invalidate(): void {
    stale = true;
  }

  // --- Composing the header and the play screen ------------------------------------------------------

  function composeHeader(): HeaderVM {
    return { subtitle: subtitle(), streak: bare || !showsStreak ? null : streakChipVM(save.streak), lap: lapHeader() };
  }

  /** The lap marks of the player's own Night Watch board, beside its subtitle (H25). A friend's island is in no lap. */
  function lapHeader(): LapVM | null {
    if (bare || tab !== 'watch') return null;
    if (watchSlot) return watchSlot.mode === 'watch' && watchSlot.key ? lapVM(watchSlot.key.index, watchSlot.key.curve) : null;
    if (watchPending === 'challenge' || watchLocked()) return null;
    return lapVM(save.watch.level, tunables.watch.curve);
  }

  function subtitle(): string {
    if (bare) return HEADER.firstNight;
    if (tab === 'journal') return HEADER.journal;
    if (tab === 'island') return HEADER.island;
    if (tab === 'more') return HEADER.more;
    if (tab === 'watch') {
      if (watchSlot) return watchSlot.mode === 'challenge' ? HEADER.challenge : HEADER.watch(watchNumber(watchSlot));
      if (watchPending === 'challenge') return HEADER.challenge;
      return watchLocked() ? HEADER.watchPlain : HEADER.watch(save.watch.level + 1);
    }
    if (tonightSlot && tonightSlot.mechanic !== null) return lessonWords(tonightSlot.mechanic).subtitle;
    const night = tonightSlot && tonightSlot.mode === 'daily' ? tonightSlot.night : currentNight;
    return night < currentNight ? HEADER.lateNight(night, currentNight - night) : HEADER.night(night, weekdayName(night));
  }

  function composePlay(): PlayVM {
    const draft = draftPlay();
    return { ...draft, caption: { ...draft.caption, said } };
  }

  function draftPlay(): PlayDraft {
    if (playTab === 'watch') {
      if (watchSlot) return slotPlay(watchSlot);
      if (watchPending) return { ...EMPTY_PLAY, caption: calm(watchSlow ? CAPTIONS.loadingWatch : '') };
      if (watchRetry) {
        return { ...EMPTY_PLAY, caption: notice(CAPTIONS.watchUnprepared), controls: [control('next_watch', CONTROLS.tryAgain, 'primary')] };
      }
      if (watchLocked()) {
        return {
          ...EMPTY_PLAY,
          locked: { title: WATCH.lockedTitle, body: WATCH.lockedBody, action: control('go_tonight', CONTROLS.goTonight, 'primary') },
        };
      }
      return EMPTY_PLAY;
    }
    return tonightSlot ? slotPlay(tonightSlot) : EMPTY_PLAY;
  }

  function slotPlay(slot: Slot): PlayDraft {
    const run = slot.run;
    const playing = slot.phase === 'playing';
    const atKeeper = run.line.length <= 1;
    const stuck = playing && run.stuck;
    // Stepping back is the way on from a stuck line, and from one that has cut tiles off (H21).
    const undo = control('undo', CONTROLS.undo, 'plain', { glow: stuck || (playing && slot.stranded > 0), disabled: atKeeper });

    if (slot.mode === 'ftue' && slot.board < FTUE_BOARDS) {
      // Boards one and two show nothing but the board. The third brings Undo, and a word when the line is stuck.
      if (slot.board < FTUE_UNDO_BOARD || !playing) return EMPTY_PLAY;
      return { ...EMPTY_PLAY, caption: stuck ? notice(CAPTIONS.stuckFirstNight) : NO_CAPTION, controls: [undo] };
    }

    const base: PlayDraft = { ...EMPTY_PLAY, hud: hudVM(run) };
    // A lit lesson has no result to show and nothing to offer: the next island follows it at once.
    if (slot.phase === 'lit' || (slot.mode === 'lesson' && slot.phase === 'done')) return base;

    if (slot.phase === 'done') {
      if (slot.mode === 'ftue') return firstNightEnd();
      if (slot.mode === 'daily') {
        // The island is on the stage (H16): the words under it are the house's.
        if (islandStage !== null && islandStage.slot === slot) {
          return { ...EMPTY_PLAY, caption: { ...calm(DAILY_DONE.house(islandStage.house)), spoken: true } };
        }
        // The puzzle after this board's night, not the next midnight after now: past 00:00 UTC it
        // is already waiting. The interface shows "next puzzle in ..." against the real clock, so
        // the debug offset comes off.
        const nextAtMs = nightStartMs(slot.night + 1) - clock.dayOffset() * MS_PER_DAY;
        return {
          ...base,
          done: { text: TONIGHT.done, nextAtMs, nextAtClock: clockText(nextAtMs) },
          // Both plain: Night Watch is an offer beside Share, never the highlighted way on.
          controls: [control('share_result', CONTROLS.share(tunables.share.wording)), control('go_watch', CONTROLS.goWatch)],
        };
      }
      if (slot.mode === 'challenge') return { ...base, result: slot.result, controls: [control('next_watch', CONTROLS.ownWatch, 'primary')] };
      return {
        ...base,
        result: slot.result,
        controls: [
          // Only where a friend could open the link: without one there is no island to send.
          ...(challengeLink(slot).url !== '' ? [control('challenge_friend', CONTROLS.challengeFriend)] : []),
          control('next_watch', CONTROLS.nextWatch, 'primary'),
        ],
      };
    }

    const controls = [
      undo,
      control('restart', CONTROLS.restart, 'plain', { disabled: atKeeper }),
      control('hint', CONTROLS.hint),
      ...(slot.mode === 'watch' ? [control('skip_watch', CONTROLS.skip, 'quiet')] : []),
      ...(slot.mode === 'lesson' ? [control('skip_lesson', CONTROLS.skipLesson, 'quiet')] : []),
      ...(slot.mode === 'challenge' ? [control('leave_challenge', CONTROLS.leaveChallenge, 'quiet')] : []),
    ];
    return { ...base, caption: boardCaption(slot).caption, controls };
  }

  /**
   * The first night's end, under its lit fourth board (H18): the story's first lines (in the
   * lantern-only arm one plain line) and the two ways on. The main one names what comes next: a
   * friend's island when one waits, else tonight's island while it is dark. When tonight's is lit
   * already the way on is Night Watch, and then neither button is highlighted.
   */
  function firstNightEnd(): PlayDraft {
    const caption: Caption = { text: storyShown(tunables) ? FIRST_NIGHT_END.story : FIRST_NIGHT_END.plain, tone: 'story', spoken: true };
    let next: ControlVM;
    let laterStyle: ControlVM['style'] = 'quiet';
    if (pendingChallenge) {
      next = control('first_night_next', FIRST_NIGHT_END.friendsIsland, 'primary');
    } else if (dailyResult(save, currentNight) !== null) {
      next = control('first_night_next', FIRST_NIGHT_END.another);
      laterStyle = 'plain';
    } else {
      next = control('first_night_next', FIRST_NIGHT_END.tonight, 'primary');
    }
    return { ...EMPTY_PLAY, caption, controls: [control('first_night_later', FIRST_NIGHT_END.tomorrow, laterStyle), next] };
  }

  /**
   * What the board says under it while it is played, first match: the answer to a refused move or
   * a hint, the words of a step-back mark, a stuck line, tiles cut off (where those words belong to
   * this board, H21), the opening line. `stranded`: the words for cut-off tiles are the ones shown.
   */
  function boardCaption(slot: Slot): { caption: Caption; stranded: boolean } {
    if (slot.caption !== null) return { caption: slot.caption, stranded: false };
    if (slot.stepBack !== null) return { caption: notice(CAPTIONS.hintStepBack), stranded: false };
    if (slot.run.stuck) return { caption: notice(slot.mode === 'ftue' ? CAPTIONS.stuckFirstNight : CAPTIONS.stuck), stranded: false };
    if (slot.stranded > 0 && strandedWordsHere(slot)) return { caption: notice(CAPTIONS.stranded), stranded: true };
    return { caption: openingCaption(slot, slot.run.line.length <= 1), stranded: false };
  }

  /**
   * The words for cut-off tiles are said once per player, and then belong to the board they were
   * said on, for as long as tiles are cut off there. The first night's teaching boards never say them.
   */
  function strandedWordsHere(slot: Slot): boolean {
    if (slot.strandedTold) return true;
    return !save.ftue.strandedTold && !(slot.mode === 'ftue' && slot.board < FTUE_BOARDS);
  }

  /** The time of day of `ms` on the player's own clock (clockTimeText): kept for the next asking, which is mostly for the same moment. */
  function clockText(ms: number): string {
    if (clockMemo === null || clockMemo.ms !== ms) clockMemo = { ms, text: clockTimeText(ms) };
    return clockMemo.text;
  }

  /**
   * The link that opens this Night Watch board for a friend; its `url` is '' where no friend could
   * open one (a sandboxed preview, a portal that has given no link). Asked each time, never kept:
   * on a portal the answer changes during the visit.
   */
  function challengeLink(slot: Slot): ShareLink {
    return slot.key ? platform.shareUrl('watch_challenge', levels.watchCode(slot.key)) : { url: '', portal: false };
  }

  /**
   * What a board says before the line leaves the keeper, first match.
   *
   * A lesson teaches its mechanic in one line. The first night's fourth board, its first real
   * puzzle, says that it needs a plan and that Undo is free.
   *
   * While a streak rests, a Night Watch island says that lighting it mends the streak, and the
   * daily puzzle says that a Night Watch island comes first: lighting the puzzle first starts a
   * fresh streak and ends the offer to mend (src/meta/streak.ts completeDaily). It is the one line
   * the player must act on before drawing, so it comes before any other.
   *
   * Then a board that carries a mechanic the player had not met teaches it (Slot.teach): the
   * refusal captions teach the rest in place, when a move is refused.
   *
   * The puzzle is the same for everyone, so a player who arrives at a weekend meets the hardest
   * islands of the week straight after the first night. They are told so, once the board is in
   * front of them and before they draw: honest, and a reminder that help costs nothing.
   */
  function openingCaption(slot: Slot, atKeeper: boolean): Caption {
    if (!atKeeper) return NO_CAPTION;
    if (slot.mechanic !== null) return calm(lessonWords(slot.mechanic).caption);
    if (slot.mode === 'ftue') return calm(CAPTIONS.boardFour);
    const resting = repairPending(save.streak, tunables.streak) !== null;
    // Any lit Night Watch island mends a streak that is waiting (recordWatchSolved): this one would.
    if ((slot.mode === 'watch' || slot.mode === 'challenge') && resting) return calm(CAPTIONS.mendHere);
    if (slot.mode === 'daily' && resting) return calm(CAPTIONS.restingStreak);
    if (slot.teach !== null) return calm(DISCOVERIES[slot.teach].teach);
    if (slot.mode !== 'daily') return NO_CAPTION;
    const tier = slot.run.level.grade.tier;
    if (tier !== 'hard' && tier !== 'expert') return NO_CAPTION;
    return Object.keys(save.daily.results).length < NEWCOMER_DAILIES ? calm(CAPTIONS.hardNight) : NO_CAPTION;
  }

  /** A caption that is to be spoken has just been given: the interface says it, also when the words are the same as last time. */
  function spoke(): void {
    said += 1;
  }

  // --- Toasts ----------------------------------------------------------------------------------------

  /**
   * Toasts are shown one at a time, in order. One with an action stays until it is answered, so it
   * lets the passing ones go first. Returns the toast's id (withdrawToast).
   */
  function toast(text: string, action?: { label: string; run: () => void }): number {
    const entry: QueuedToast = {
      vm: { id: ++toastSeq, text, action: action ? { label: action.label } : null, durationMs: action ? 0 : toastDurationMs(text) },
      run: action ? action.run : null,
      urgent: false,
    };
    const firstSticky = toasts.findIndex((queued) => queued.vm.durationMs === 0 && !queued.urgent);
    if (action || firstSticky === -1) toasts.push(entry);
    else toasts.splice(firstSticky, 0, entry);
    publish();
    return entry.vm.id;
  }

  /**
   * Take a toast back before its time, on screen or still waiting, because what it says is now
   * said elsewhere. Every other toast keeps its place; the one behind it is shown in its stead, for
   * its own full time (the interface times a toast from the moment it is shown). The caller publishes.
   */
  function withdrawToast(id: number): void {
    const index = toasts.findIndex((queued) => queued.vm.id === id);
    if (index !== -1) toasts.splice(index, 1);
  }

  // --- A copy that another copy has saved over ---------------------------------------------------------

  /**
   * Another copy of the game on this device has saved since this one did, so the store no longer
   * writes what happens here. A copy on screen says so and waits for the player: it must not
   * reload by itself, or two copies side by side would reload each other for ever. A hidden copy
   * says nothing; it reloads when it comes to the front (pageVisible).
   */
  function tellStale(): void {
    if (destroyed || hidden || toasts.some((queued) => queued.urgent)) return;
    toasts.unshift({
      vm: { id: ++toastSeq, text: TOASTS.staleCopy, action: { label: TOASTS.staleAction }, durationMs: 0 },
      run: () => port.reload(),
      urgent: true,
    });
    publish();
  }

  function whenReady(run: () => void): void {
    if (ready) run();
    else readyQueue.push(run);
  }

  // --- Sheets ----------------------------------------------------------------------------------------

  /** The board takes input only when nothing is over it and it is the board the tab is about. */
  function syncInput(): void {
    view?.setInputEnabled(sheets.length === 0 && !(tab === 'watch' && watchPending !== null));
  }

  function openSheet(sheet: Sheet, act: OpenSheet['act'], closingNight?: number): void {
    sheets.push({ sheet, act, closingNight });
    // No board can be played under a sheet: for the portal, play has stopped until the next step.
    stopGameplay();
    sfx.ui('open');
    syncInput();
    publish();
  }

  /**
   * Close the sheet on top. `next` may open the one that follows it; only when no sheet is left
   * does the board take input again and do the things that were waiting for a quiet moment happen:
   * a new night that began while a sheet was open comes now, not at the next tick.
   */
  function closeSheet(next?: () => void): void {
    if (sheets.pop()) sfx.ui('close');
    next?.();
    syncInput();
    if (sheets.length === 0) {
      checkNight();
      offerRepair();
    }
    publish();
  }

  // --- Boards ----------------------------------------------------------------------------------------

  function newSlot(mode: PlayMode, level: Level, run: LevelRun, eventId: string): Slot {
    return {
      mode,
      level,
      run,
      eventId,
      night: 0,
      board: 0,
      key: null,
      code: null,
      mechanic: null,
      rare: null,
      ghost: null,
      review: false,
      spotlight: [],
      teach: null,
      phase: 'playing',
      introduced: false,
      stranded: 0,
      strandedTold: false,
      caption: null,
      stepBack: null,
      result: null,
      outcome: null,
      notes: [],
      glassWon: false,
      toldOfNewNight: false,
      keptToast: null,
    };
  }

  /** A board that nothing may cover or replace unasked: a line is being drawn on it, or its celebration is running. */
  function inUse(slot: Slot | null): boolean {
    return slot !== null && (slot.phase === 'lit' || (slot.phase === 'playing' && slot.run.line.length > 1));
  }

  /** The slot whose board is on screen, or null on a tab without a board. */
  function shownSlot(): Slot | null {
    if (tab === 'tonight') return tonightSlot;
    if (tab === 'watch') return watchSlot;
    return null;
  }

  const ref = (slot: Slot): LevelRef => levelRef(slot.mode, slot.eventId, slot.level);
  const levelKey = (slot: Slot): string => `${slot.mode}:${slot.level.id}`;
  const watchNumber = (slot: Slot): number => (slot.key ? slot.key.index : save.watch.level) + 1;

  /**
   * The step-back mark of this slot that its board still needs, or null: the run is still being
   * played (a slot leaves play only once its run is lit, and a slot for looking back is lit from
   * the start) and its line, as it is now, is still past the marked tile. The board's events take
   * the mark away as the line changes (onUndo, onLineChanged); asking the run itself also covers a
   * line changed without them, such as the debug panel's solve.
   */
  function liveStepBack(slot: Slot): StepBack | null {
    const hint = slot.stepBack;
    if (hint === null || slot.run.complete) return null;
    return slot.run.line.length > hint.keepLength ? hint : null;
  }

  function showBoard(slot: Slot, entrance: Entrance): void {
    // This slot's own run put back on screen keeps a mark it still needs, and the mark's words
    // with it (GameView.showHint): nothing is told or counted again. Any other mark goes, and its words too.
    slot.stepBack = liveStepBack(slot);
    if (!view) return;
    view.show('board');
    view.loadBoard({
      run: slot.run,
      look: boardLook(save, tunables, prefersReducedMotion()),
      rare: slot.rare ? { cell: slot.rare.cell, color: glassById(slot.rare.glassId).color } : null,
      ghost: slot.ghost,
      entrance,
      review: slot.review,
      spotlight: slot.spotlight,
      hint: slot.stepBack,
      celebration: celebrationFor(slot.mode),
    });
    syncInput();
    // The panel names the board on screen at once; its other lines catch up about once a second.
    if (debugMode) refreshDebug();
  }

  /** Put a tab's board on screen. The first time, what belongs before it comes with it: a friend's note, and its new mechanics are met. */
  function present(slot: Slot, entrance: Entrance): void {
    showBoard(slot, entrance);
    if (slot.introduced) {
      // The player left while the celebration was running: it is over now.
      if (slot.phase === 'lit') celebrate(slot);
      return;
    }
    slot.introduced = true;
    if (!slot.review) meetMechanics(slot);
    const code = slot.code;
    // An island the player has already begun (it is the one in the save) comes back without its note.
    if (slot.mode === 'challenge' && code !== null && save.watch.challenge?.code !== code) {
      const intro: Sheet = { kind: 'challenge_intro', title: CHALLENGE.introTitle, body: CHALLENGE.introBody, primary: CHALLENGE.introPrimary };
      openSheet(intro, () => {
        keepChallenge(code);
        closeSheet();
      });
    }
  }

  /**
   * The board on screen carries mechanics the player has not met (H19). They are met now, with no
   * sheet before the board: the first of them in the order they debuted is taught by the board's
   * opening line (Slot.teach), the new tiles pulse until the first move (Slot.spotlight), a refused
   * move explains itself, and the keeper's note on each waits in the journal.
   */
  function meetMechanics(slot: Slot): void {
    const fresh = undiscovered(save, mechanicsOf(slot.level)).sort((a, b) => GAME.mechanicDebutNight[a] - GAME.mechanicDebutNight[b]);
    if (fresh.length === 0) return;
    slot.teach = fresh[0] ?? null;
    saves.update((s) => {
      for (const mechanic of fresh) discover(s, mechanic, clock.now());
    });
    for (const mechanic of fresh) track('discovery', { id: mechanic, mode: slot.mode });
    badges = Array.from(new Set<TabId>([...badges, 'journal']));
    invalidate();
  }

  /**
   * Keep the line of a board that is kept between visits: tonight's puzzle, the player's own
   * watch and a friend's island that was begun. A first-night board and a lesson start again
   * after a reload, so nothing is written for them.
   */
  function storeLine(slot: Slot): void {
    if (slot.mode === 'daily') {
      saves.update((s) => {
        s.daily.progress = slot.run.snapshot();
      });
    } else if (slot.mode === 'watch') {
      saves.update((s) => {
        s.watch.progress = slot.run.snapshot();
      });
    } else if (slot.mode === 'challenge') {
      saves.update((s) => {
        // Beside its own code only: a line is nothing without its board. The player's own watch is not touched.
        if (s.watch.challenge && s.watch.challenge.code === slot.code) s.watch.challenge.progress = slot.run.snapshot();
      });
    }
  }

  function saveLine(slot: Slot): void {
    if (slot.review || slot.phase !== 'playing' || !slot.run.started || slot.run.complete) return;
    storeLine(slot);
  }

  function noteLevelStarted(slot: Slot): void {
    const key = levelKey(slot);
    if (session.started.has(key)) return;
    session.started.add(key);
    session.levelsStarted += 1;
    track('level_start', ref(slot));
  }

  /** The portal hears "play began" and "play stopped" strictly in turn, however often the game notices either. */
  function startGameplay(): void {
    if (gameplayOn) return;
    gameplayOn = true;
    platform.gameplayStart();
  }

  function stopGameplay(): void {
    if (!gameplayOn) return;
    gameplayOn = false;
    platform.gameplayStop();
  }

  /**
   * The player is drawing on this board. The canvas says so with `first_move` after every load; a step
   * says it again for a board that stayed on screen across a pause or a session boundary.
   */
  function notePlaying(slot: Slot): void {
    noteLevelStarted(slot);
    startGameplay();
  }

  /** level_abandon, once per level per session. A skip counts even before the first move. */
  function abandon(slot: Slot, reason: EventProps['level_abandon']['reason']): void {
    const key = levelKey(slot);
    if (slot.phase !== 'playing' || slot.review || session.abandoned.has(key)) return;
    if (reason !== 'skipped' && !session.started.has(key)) return;
    session.abandoned.add(key);
    track('level_abandon', { ...ref(slot), time_s: seconds(slot.run.activeMs), progress_pct: progressPct(slot.run), reason });
  }

  // --- The first night -------------------------------------------------------------------------------

  function startFtue(board: number, entrance: Entrance): void {
    const level = levels.ftue(board as 1 | 2 | 3 | 4);
    const slot = newSlot('ftue', level, new LevelRun(level), `ftue-${board}`);
    slot.board = board;
    // The keeper's lamp shows the way on the first board at once, on the next two after a pause;
    // the fourth is the first real puzzle, with the hint of a daily instead.
    slot.ghost = board === 1 ? { afterIdleMs: 0 } : board < FTUE_BOARDS ? { afterIdleMs: tunables.ftue.idleHintMs } : null;
    tonightSlot = slot;
    present(slot, entrance);
    if (board === 1) whenReady(() => track('ftue_step_1', { t_ms: sinceOpenMs() }));
    publish();
  }

  /**
   * A first-night board is lit. The first night itself is done only when one of the two ways on
   * under the lit fourth board is taken (finishFirstNight): a page closed during the last
   * celebration, or with the first night's end on screen, comes back to that end (resumeFirstNightEnd).
   */
  function completeFtue(slot: Slot): void {
    saves.update((s) => {
      s.ftue.boardsDone = Math.max(s.ftue.boardsDone, slot.board);
    });
    const t_ms = sinceOpenMs();
    if (slot.board === 1) track('ftue_step_3', { t_ms });
    else if (slot.board === 2) track('ftue_step_4', { t_ms });
    else if (slot.board === 3) track('ftue_step_5', { t_ms });
    else track('ftue_step_6', { t_ms });
    stopGameplay();
    saves.flush();
  }

  /** The lit fourth board stays, and under it the first night ends (firstNightEnd): no sheet. */
  function endFirstNight(slot: Slot): void {
    slot.review = true;
    sfx.ui('page');
  }

  /** Every first-night board was lit on an earlier visit and neither way on was taken: the end again, under the last board, lit. */
  function resumeFirstNightEnd(entrance: Entrance): void {
    const level = levels.ftue(FTUE_BOARDS);
    const slot = newSlot('ftue', level, LevelRun.finished(level, null), `ftue-${FTUE_BOARDS}`);
    slot.board = FTUE_BOARDS;
    slot.review = true;
    slot.phase = 'done';
    tonightSlot = slot;
    present(slot, entrance === 'first' ? 'restore' : entrance);
    sfx.ui('page');
  }

  /**
   * One of the two ways on under the first night's end. Either one ends the first night; then
   * `next` opens what the button named (a friend's island, tonight's puzzle, or Night Watch when
   * tonight's is lit already), and "Continue tomorrow" goes to the island, whose caption says that
   * tonight's puzzle is waiting. The prologue's page waits in the journal, whose tab says so.
   */
  function finishFirstNight(next: boolean): void {
    saves.update((s) => {
      s.ftue.done = true;
    });
    saves.flush();
    bare = false;
    tonightSlot = null;
    session.firstNightThisVisit = true;
    if (storyShown(tunables) && !save.chapter.read.includes(0)) badges = Array.from(new Set<TabId>([...badges, 'journal']));
    invalidate();
    if (!next) {
      firstNightCaption = true;
      goTab('island');
    } else if (pendingChallenge) {
      sfx.ui('tap');
      beginChallenge('next');
    } else if (dailyResult(save, currentNight) !== null) {
      goTab('watch', 'ftue');
    } else {
      sfx.ui('tap');
      loadTonight('next');
    }
  }

  // --- Tonight ---------------------------------------------------------------------------------------

  /** A line of an earlier night that left the keeper and was never finished: that night may still be lit. */
  function lateNightInSave(): number | null {
    const progress = save.daily.progress;
    if (!progress || progress.path.length <= 1) return null;
    const night = dailyNightOf(progress.levelId);
    return night !== null && night < currentNight && !dailyResult(save, night) ? night : null;
  }

  /**
   * While an earlier night's puzzle is still being finished the streak is not settled: that night
   * has to be recorded first, or a freeze would be spent on a night the player is about to light.
   */
  function lateDailyPending(): boolean {
    if (tonightSlot && tonightSlot.mode === 'daily') return tonightSlot.night < currentNight && tonightSlot.phase === 'playing';
    return lateNightInSave() !== null;
  }

  function loadTonight(entrance: Entrance): void {
    const progress = save.daily.progress;
    let night = currentNight;
    let snapshot: RunSnapshot | null = null;
    if (progress) {
      const late = lateNightInSave();
      if (late !== null) {
        night = late;
        snapshot = progress;
      } else if (dailyNightOf(progress.levelId) === currentNight && !dailyResult(save, currentNight)) {
        snapshot = progress;
      } else if ((dailyNightOf(progress.levelId) ?? 0) <= currentNight) {
        saves.update((s) => {
          s.daily.progress = null;
        });
      }
      // A line of a night that is still to come (the clock was put back) is left as it is stored:
      // it is that night's line again when the clock gets there, unless a new line replaces it first.
    }

    const level = levels.daily(night);
    const lesson = lessonBefore(level, night);
    if (lesson !== null) {
      startLesson(lesson, entrance);
      return;
    }
    const lit = dailyResult(save, night) !== null;
    const ownLine = save.daily.lastLine && save.daily.lastLine.night === night ? save.daily.lastLine.path : null;
    const run = lit ? LevelRun.finished(level, ownLine) : restoredRun(level, snapshot);
    const slot = newSlot('daily', level, run, `daily-${night}`);
    slot.night = night;
    if (lit) {
      slot.review = true;
      slot.phase = 'done';
    } else {
      slot.spotlight = undiscovered(save, mechanicsOf(level));
    }
    tonightSlot = slot;
    present(slot, lit || snapshot ? (entrance === 'next' ? 'next' : 'restore') : entrance);
    publish();
  }

  /**
   * A board with the line the save keeps for it. On a night that was made again since the line was
   * drawn, the line replays as far as it is legal (LevelRun) and may then cover the whole board:
   * nobody drew that line on this board, so it is no win. The board starts from the keeper instead.
   */
  function restoredRun(level: Level, snapshot: RunSnapshot | null): LevelRun {
    if (snapshot === null) return new LevelRun(level);
    const run = new LevelRun(level, snapshot);
    return run.complete ? new LevelRun(level) : run;
  }

  // --- Lessons: a late joiner meets one mechanic at a time ---------------------------------------------

  /**
   * The lesson that comes before this daily puzzle, if any: the first mechanic on it that the
   * player has not met (meta/lessons), and the small island that mechanic first appeared on.
   * Asked whenever tonight's board is loaded, so a lesson that is lit leads to the next one, or
   * to the puzzle itself. None once "Skip to tonight's puzzle" was chosen in this session, and
   * none past the session's few (lessonCap): tonight's board teaches the next mechanic itself.
   */
  function lessonBefore(puzzle: Level, night: number): { mechanic: Mechanic; level: Level } | null {
    if (session.lessonsSkipped || session.lessonsStarted >= lessonCap(session.firstNightThisVisit)) return null;
    for (const mechanic of lessonsDue(save, puzzle, night)) {
      const level = levels.daily(lessonNight(mechanic));
      // A lesson teaches a mechanic on a board that carries it. A board without it teaches nothing.
      if (mechanicsOf(level).includes(mechanic)) return { mechanic, level };
    }
    return null;
  }

  /**
   * A lesson is a board on the Tonight tab like a first-night board: it is followed at once by
   * the next one. It is not a daily puzzle: nothing of it is kept in the save but the discovery
   * made when it comes on screen, so it lights no house, opens no page and counts for no streak.
   */
  function startLesson(lesson: { mechanic: Mechanic; level: Level }, entrance: Entrance): void {
    const slot = newSlot('lesson', lesson.level, new LevelRun(lesson.level), `lesson-${lesson.mechanic}`);
    slot.mechanic = lesson.mechanic;
    slot.spotlight = undiscovered(save, mechanicsOf(lesson.level));
    session.lessonsStarted += 1;
    tonightSlot = slot;
    present(slot, entrance);
    publish();
  }

  /** The lesson's celebration is over, or it was skipped: the next lesson, or tonight's puzzle, glides in. */
  function afterLesson(): void {
    tonightSlot = null;
    // Midnight passed while the island was being lit: what follows is the puzzle of the night it now is.
    checkNight();
    loadTonight('next');
  }

  function completeDaily(slot: Slot): void {
    const run = slot.run;
    commitPlayTime();
    let outcome!: DailyOutcome;
    saves.update((s) => {
      outcome = recordDaily(
        s,
        {
          night: slot.night,
          stars: run.stars(),
          attempts: run.attempts,
          undos: run.undos,
          hints: run.hints,
          timeMs: Math.round(run.activeMs),
          lanterns: run.lanterns,
          cells: run.board.landCount,
          path: run.line.path.slice(),
          nowMs: clock.now(),
        },
        tunables.streak,
      );
    });
    saves.flush();
    slot.outcome = outcome;

    const time_s = seconds(run.activeMs);
    track('level_complete', { ...ref(slot), time_s, moves: run.moves, undos: run.undos, hints: run.hints, stars: run.stars(), attempts: run.attempts });
    track('daily_complete', {
      day: slot.night,
      attempts: run.attempts,
      stars: run.stars(),
      time_s,
      streak: outcome.streakAfter.current,
      weekday: weekdayOfNight(slot.night),
    });
    for (const id of outcome.glasses) track('cosmetic_unlock', { id, source: 'milestone' });
    slot.glassWon = outcome.glasses.length > 0;
    if (outcome.freezesUsed > 0) announceFreeze(outcome.freezesUsed, outcome.streakAfter);
    platform.happytime();
    stopGameplay();
    syncReminders();

    const fresh: TabId[] = [];
    if (outcome.page !== null && storyShown(tunables)) fresh.push('journal');
    if (outcome.house !== null) {
      fresh.push('island');
      houseJustLit = outcome.house;
    }
    badges = Array.from(new Set([...badges, ...fresh]));
  }

  /**
   * The done-for-today sheet. `houseSaid`: it rises over the island, whose interlude said the
   * house line (H16). Its stars ring in one by one as the interface shows them, and the toasts that
   * came with the win follow its bells (H29). Closed, it leaves the island for the lit board, or for
   * Night Watch; sharing keeps it open over the island.
   */
  function openDailyDone(slot: Slot, houseSaid: boolean): void {
    const outcome = slot.outcome;
    if (!outcome) return;
    const late = slot.night < currentNight;
    // The late sheet says what the toast for a line in progress at 00:00 UTC said: that toast goes,
    // if it is still waiting or on screen, so the player gets one message, not two (DESIGN section 6).
    if (late && slot.keptToast !== null) {
      withdrawToast(slot.keptToast);
      slot.keptToast = null;
    }
    track('done_for_today_shown', { day: slot.night, streak: outcome.streakAfter.current });
    if (outcome.page !== null && storyShown(tunables)) sfx.ui('page');
    const first = Object.keys(save.daily.results).every((key) => key === String(slot.night));
    const sheet = dailyDoneSheet({
      outcome,
      tunables,
      houses: save.chapter.houses,
      nowMs: clock.now(),
      late,
      first,
      houseSaid,
      stagger: winAnimated(),
      nextAtClock: nextNightClock(slot.night),
    });
    /** The sheet is closed for good: the island gives the stage back, and what the win still had to say is said. */
    const leave = (): void => {
      leaveWin();
      islandStage = null;
    };
    openSheet(
      sheet,
      (action) => {
        if (action === 'secondary') {
          shareDaily(slot.night);
        } else if (late) {
          leave();
          closeSheet(() => afterLateDaily());
        } else if (action === 'tertiary') {
          leave();
          closeSheet(() => goTab('watch', 'done_screen'));
        } else {
          const onIsland = islandStage !== null;
          leave();
          // Tonight's lit board under the burning lighthouse.
          if (onIsland) view?.show('board');
          closeSheet(() => followUp());
        }
      },
      late ? undefined : slot.night,
    );
    if (winAnimated()) {
      ringStars(outcome.result.stars);
      holdNotes(slot, DAILY_NOTES_AFTER_MS);
    }
  }

  /** When the night after `night` begins, on the player's own clock, as the wall clock shows it (the debug offset taken off). */
  function nextNightClock(night: number): string {
    return clockText(nightStartMs(night + 1) - clock.dayOffset() * MS_PER_DAY);
  }

  /**
   * An open done-for-today sheet says how long until the next puzzle, and so does the Tonight tab
   * behind it, which the interface redraws as each minute passes. The sheet's line is composed
   * again on the same tick, so the two never disagree for longer than a tick; past 00:00 UTC both
   * say the next puzzle is ready.
   */
  function refreshClosing(): void {
    const open = sheets[sheets.length - 1];
    if (!open || open.closingNight === undefined || open.sheet.kind !== 'daily_done') return;
    const closing = dailyClosing(open.closingNight, clock.now(), nextNightClock(open.closingNight));
    if (closing === open.sheet.closing) return;
    open.sheet = { ...open.sheet, closing };
    publish();
  }

  /** An earlier night's puzzle is lit at last: settle the streak for tonight and bring tonight's board. */
  function afterLateDaily(): void {
    tonightSlot = null;
    settleStreak();
    toast(TOASTS.nowTonight(currentNight));
    if (tab === 'tonight') loadTonight('next');
    invalidate();
  }

  /**
   * At most one follow-up in a session: the reminder offer if it is due, else the monthly question.
   * The browser's permission is read now, at every follow-up: an offer held back while it blocked
   * notifications comes after a later daily, once they are allowed again. A stale copy asks
   * neither (DESIGN section 6): no answer given there could be kept.
   */
  function followUp(): void {
    if (session.followUpShown || saves.isStale()) return;
    if (shouldOfferReminder(save, tunables.reminders, reminders.capability(), reminders.permission())) {
      session.followUpShown = true;
      openReminderOffer();
    } else if (surveyDue(save, clock.now(), tunables.wellbeing)) {
      session.followUpShown = true;
      openSurvey();
    }
  }

  // --- Night Watch -----------------------------------------------------------------------------------

  /**
   * The `afterDaily` arm: Night Watch opens once tonight's puzzle is lit. A streak waiting to be
   * mended keeps it open (mending is done there), and so does a friend's island waiting to be
   * played. One that was begun and is kept in the save never gets as far as this question:
   * enterWatch puts it on the table before it asks.
   */
  function watchClosed(): boolean {
    return (
      tunables.watch.access === 'afterDaily' &&
      pendingChallenge === null &&
      dailyResult(save, currentNight) === null &&
      repairPending(save.streak, tunables.streak) === null
    );
  }

  /**
   * With no board of the watch on the table (every caller has looked): does the tab show the
   * locked view? Not while a board is on its way. A board that is on the table when the watch
   * closes is put away by closeWatchIfDue, so that this is asked again.
   */
  function watchLocked(): boolean {
    return watchPending === null && watchClosed();
  }

  /**
   * Something that kept the watch open is over (the night changed, a streak is no longer waiting
   * to be mended) and it is closed again: the player's own board is put away. Its line is in the
   * save (saveLine keeps it there) and comes back when the watch opens. A friend's island stays,
   * and so does a board whose celebration is still running.
   */
  function closeWatchIfDue(): void {
    if (!watchClosed()) return;
    // The tab shows that it is closed, not an offer to ask for a board.
    watchRetry = null;
    const ownBoard = watchSlot !== null && watchSlot.mode === 'watch' && watchSlot.phase !== 'lit';
    if (!ownBoard && watchPending !== 'watch') return;
    leaveWin();
    watchTicket += 1;
    // A board set aside for one that will now never come does not come back either: it has given way.
    depart();
    watchSlot = null;
    watchPending = null;
    watchSlow = false;
    if (tab === 'watch') {
      stopGameplay();
      view?.show('none');
      syncInput();
    }
  }

  /** The player's own board as the save has it; `skipping`: the one after it, as recordWatchSkipped will leave the save. */
  function ownWatch(skipping: boolean): { key: WatchKey; snapshot: RunSnapshot | null } {
    const progress = skipping ? null : save.watch.progress;
    if (progress) {
      const key = progress.levelId.startsWith('watch-') ? levels.parseWatchCode(progress.levelId.slice('watch-'.length)) : null;
      if (key) return { key, snapshot: progress };
      saves.update((s) => {
        s.watch.progress = null;
      });
    }
    const key: WatchKey = {
      seedBase: save.watch.seedBase,
      index: save.watch.level + (skipping ? 1 : 0),
      mechanics: discoveredMechanics(save),
      curve: tunables.watch.curve,
    };
    return { key, snapshot: null };
  }

  /** Report the board that has given way as `departure` says, once. */
  function depart(): void {
    const report = departure;
    departure = null;
    report?.();
  }

  /**
   * Ask for a board. `use` runs when it arrives, unless another board was asked for meanwhile.
   *
   * The board on the table is out of play while the next one is prepared, and is reported skipped
   * or left (`giveWay`) only once that one has arrived and taken its place (DESIGN section 7), so a
   * board that comes back is never called abandoned. A later request, or a watch that closes,
   * means it will not come back: it is reported then.
   *
   * A board that cannot be made is reported once, and the player keeps something that works: the
   * board that was on the table comes back as it was, with its controls (whose button asks again),
   * and a toast says so; with none, the tab offers to ask again (watchRetry). `refused`, when
   * given, runs then and returns what asking again does; by default the same request is made again.
   */
  function requestWatch(key: WatchKey, mode: PlayMode, use: (level: Level) => void, giveWay?: GiveWay, refused?: () => () => void): void {
    depart();
    const ticket = ++watchTicket;
    const previous = watchSlot;
    departure = previous && giveWay ? () => giveWay(previous) : null;
    watchSlot = null;
    watchPending = mode;
    watchSlow = false;
    watchRetry = null;
    // The board still in the canvas is no longer the one this tab is about.
    syncInput();
    const cancelCaption = timers.after(() => {
      if (ticket !== watchTicket || watchPending === null) return;
      watchSlow = true;
      publish();
    }, WATCH_WAIT_CAPTION_MS);
    let request: Promise<Level>;
    try {
      request = levels.watch(key);
    } catch (error) {
      request = Promise.reject(error);
    }
    void request.then(
      (level) => {
        cancelCaption();
        if (destroyed || ticket !== watchTicket) return;
        watchPending = null;
        watchSlow = false;
        // Only now has the board that was on the table given way.
        depart();
        use(level);
        syncInput();
        publish();
      },
      (error: unknown) => {
        cancelCaption();
        if (destroyed || ticket !== watchTicket) return;
        watchPending = null;
        watchSlow = false;
        // Nothing has taken its place: the board that was on the table is still in play.
        departure = null;
        reportError(error instanceof Error ? error.message : String(error), 'levels.watch');
        const again = refused ? refused() : () => requestWatch(key, mode, use);
        const here = tab === 'watch';
        if (previous) {
          watchSlot = previous;
          if (here) {
            showBoard(previous, 'restore');
            toast(TOASTS.watchUnprepared);
          }
        } else if (here) {
          watchRetry = again;
        }
        syncInput();
        publish();
      },
    );
  }

  /**
   * Put the player's own board on the table. `skipping`: the one there is passed over, so the
   * board after it is asked for (ownWatch). `giveWay`: what the board on the table does once it has
   * given way; a skipped board is written skipped only then (skipBoard), so that if the next board
   * cannot be made the skipped one stays, and Skip asks for the same next board again.
   */
  function loadOwnWatch(entrance: Entrance, skipping = false, giveWay?: GiveWay): void {
    const { key, snapshot } = ownWatch(skipping);
    requestWatch(
      key,
      'watch',
      (level) => {
        const slot = newSlot('watch', level, restoredRun(level, snapshot), `watch-${key.index + 1}`);
        slot.key = key;
        slot.spotlight = undiscovered(save, mechanicsOf(level));
        slot.rare = rareLanternFor(save, key, level.lanterns, tunables.watch);
        watchSlot = slot;
        if (tab === 'watch') present(slot, snapshot && entrance !== 'next' ? 'restore' : entrance);
        levels.prefetchWatch({ ...key, index: key.index + 1, mechanics: discoveredMechanics(save) });
      },
      giveWay,
    );
  }

  function enterWatch(source: NightWatchSource): void {
    // Entering asks for the board afresh: an offer to ask again is not needed for that.
    watchRetry = null;
    if (pendingChallenge) {
      view?.show('none');
      beginChallenge('restore');
      return;
    }
    if (watchSlot) {
      track('night_watch_start', { source, level: watchNumber(watchSlot) });
      // Sent to mend a streak, the player finds an island that can still be lit: a lit one gives
      // way at once, as if "Next watch" had been tapped.
      if (source === 'streak_repair' && watchSlot.phase === 'done') nextWatch();
      else present(watchSlot, 'restore');
      return;
    }
    // Until the board arrives (or while the watch is closed) the canvas rests: the scene of the tab just left is not this tab's.
    view?.show('none');
    if (watchPending) return;
    // A friend's island that was begun and neither lit nor left comes before the player's own board.
    const kept = keptChallenge();
    if (kept) {
      track('night_watch_start', { source, level: kept.key.index + 1 });
      loadChallenge(kept, 'restore');
      return;
    }
    if (watchLocked()) return;
    track('night_watch_start', { source, level: save.watch.level + 1 });
    loadOwnWatch('restore');
  }

  /**
   * A board of the player's own watch that was skipped has given way: the next board took its
   * place, a newer request took over, or a closing watch put it away. It is reported and written
   * skipped in the same moment, so a board reported skipped never comes back. The save moves on by
   * one, to the board ownWatch(true) asked for when Skip was pressed: in between nothing else moves
   * it, as no board of the watch is on the table to be lit or skipped.
   */
  function skipBoard(board: Slot): void {
    abandon(board, 'skipped');
    saves.update((s) => recordWatchSkipped(s));
  }

  /**
   * On to the player's own next board: after a lit one, a skipped one (`skipping`: skipBoard), or
   * a friend's island (`leave`: what it does as it gives way). Either gives way once the next board
   * has taken its place; a closed watch takes it at once. Skip is offered only with its board on
   * the table (onControl), so that board's giveWay writes the skip, here as everywhere, once.
   */
  function nextWatch(skipping = false, leave?: GiveWay): void {
    leaveWin();
    const giveWay: GiveWay | undefined = skipping ? skipBoard : leave;
    if (watchLocked()) {
      if (watchSlot) giveWay?.(watchSlot);
      watchSlot = null;
      view?.show('none');
      return;
    }
    track('night_watch_start', { source: 'next', level: save.watch.level + (skipping ? 2 : 1) });
    loadOwnWatch('next', skipping, giveWay);
  }

  function completeWatch(slot: Slot): void {
    const run = slot.run;
    const stars = run.stars();
    const own = slot.mode === 'watch';
    commitPlayTime();
    let outcome!: ReturnType<typeof recordWatchSolved>;
    saves.update((s) => {
      outcome = recordWatchSolved(s, {
        stars,
        undos: run.undos,
        hints: run.hints,
        rareGlassId: own && slot.rare ? slot.rare.glassId : null,
        tonight: currentNight,
        ownRun: own,
      });
      // A friend's island that is lit is no longer one to come back to.
      if (!own && s.watch.challenge?.code === slot.code) s.watch.challenge = null;
    });
    saves.flush();
    track('level_complete', {
      ...ref(slot),
      time_s: seconds(run.activeMs),
      moves: run.moves,
      undos: run.undos,
      hints: run.hints,
      stars,
      attempts: run.attempts,
    });
    if (outcome.glassUnlocked !== null) {
      track('cosmetic_unlock', { id: outcome.glassUnlocked, source: 'rare_lantern' });
      platform.happytime();
      slot.glassWon = true;
      slot.notes.push(TOASTS.rareGlass(glassById(outcome.glassUnlocked).name));
    }
    if (outcome.streakMended !== null) {
      track('streak_repair', { choice: 'mended', previous: outcome.streakMended });
      if (showsStreak) slot.notes.push(TOASTS.streakMended(outcome.streakMended));
      repairOfferDue = false;
    }
    stopGameplay();
    // The lap's last board says the lap is done in place of "Watch N kept." (H25).
    const lap = own && slot.key ? lapFinished(slot.key.index, slot.key.curve) : null;
    const text = !own ? WATCH.challengeResult : lap !== null ? WATCH.lapDone(stars, run, lap) : WATCH.result(stars, run, watchNumber(slot));
    // The stars come one by one, with their bells (celebrate), unless the win is played out at once.
    slot.result = { stars, text, stagger: winAnimated() };
  }

  // --- A friend's challenge ----------------------------------------------------------------------------

  /**
   * Take the challenge code out of the address, so a reload does not replay it. Where that works
   * the same code turning up again is a link followed anew; where the code cannot be taken away
   * (a portal's invite parameter) it stays remembered and is read only once.
   */
  function clearChallengeLink(): void {
    port.clearChallengeLink();
    if (platform.launchParams().watchCode === null) lastChallengeCode = null;
  }

  /** Read the challenge code in the address (or the portal's invite), once per code. */
  function readChallengeLink(): boolean {
    const code = platform.launchParams().watchCode;
    if (code === null || code === lastChallengeCode) return false;
    lastChallengeCode = code;
    const key = levels.parseWatchCode(code);
    if (key === null) {
      clearChallengeLink();
      // On a first night nothing but the board is shown, and by its end the link is old news.
      if (!bare) toast(TOASTS.challengeUnreadable);
      return false;
    }
    pendingChallenge = { key, code: levels.watchCode(key) };
    return true;
  }

  /**
   * A challenge link turned up after the first screen was chosen: a portal's invite arriving with
   * its SDK, or a link followed while the game is open. On the Night Watch tab it is played at
   * once, unless a sheet is open or the board there is in use; otherwise it waits in Night
   * Watch, with a badge and a word, until that tab is tapped.
   */
  function followChallengeLink(): void {
    if (!readChallengeLink()) return;
    // During the first night nothing but the board is shown: its end offers the friend's island,
    // and says so at once if it is on screen already (firstNightEnd).
    if (!ready || bare) {
      publish();
      return;
    }
    if (tab === 'watch' && sheets.length === 0 && !inUse(watchSlot)) {
      beginChallenge('next');
    } else {
      badges = Array.from(new Set<TabId>([...badges, 'watch']));
      toast(TOASTS.challengeWaiting);
    }
    publish();
  }

  /**
   * The friend's island the save keeps: one the player began (its note was answered) and has
   * neither lit nor left. Null when there is none. A code that no longer names a board (the
   * generator moved on since) is dropped without a word: there is nothing to come back to.
   */
  function keptChallenge(): { key: WatchKey; code: string } | null {
    const kept = save.watch.challenge;
    if (!kept) return null;
    const key = levels.parseWatchCode(kept.code);
    if (key === null) {
      saves.update((s) => {
        s.watch.challenge = null;
      });
      return null;
    }
    return { key, code: kept.code };
  }

  /**
   * The player has answered the note of a friend's island: from here it is kept, with its line,
   * until it is lit or left. It takes the place of an island kept before. The address has done
   * its work, so the code leaves it, unless a newer link is waiting there for its own turn.
   */
  function keepChallenge(code: string): void {
    saves.update((s) => {
      s.watch.challenge = { code, progress: null };
    });
    saves.flush();
    if (pendingChallenge === null) clearChallengeLink();
  }

  /**
   * Put a friend's island on the table. One that is kept in the save comes back with its line.
   * `onShown` runs once it is there; `giveWay` and `refused` as requestWatch has them.
   */
  function loadChallenge(
    challenge: { key: WatchKey; code: string },
    entrance: Entrance,
    onShown?: () => void,
    giveWay?: GiveWay,
    refused?: () => () => void,
  ): void {
    requestWatch(
      challenge.key,
      'challenge',
      (level) => {
        const kept = save.watch.challenge;
        const snapshot = kept && kept.code === challenge.code ? kept.progress : null;
        const slot = newSlot('challenge', level, restoredRun(level, snapshot), `challenge-${challenge.code}`);
        slot.key = challenge.key;
        slot.code = challenge.code;
        slot.spotlight = undiscovered(save, mechanicsOf(level));
        watchSlot = slot;
        if (tab === 'watch') present(slot, snapshot && entrance !== 'next' ? 'restore' : entrance);
        onShown?.();
      },
      giveWay,
      refused,
    );
  }

  /**
   * Follow the link that was read. The code stays in the address until the island's note is
   * answered and the island is in the save (keepChallenge), so a page reloaded with the note open
   * shows the note again. A link to the island that is already kept is that island, with its line
   * and without its note.
   *
   * An island that cannot be made goes back to waiting in Night Watch, as it was before it was
   * opened: its link counts as unread again and the tab, with its badge, offers it again. It counts
   * as a start of Night Watch only once it has arrived, and only then has another friend's island
   * that was on the table been left; until then that one is still in play, and stays if this one
   * cannot be made.
   */
  function beginChallenge(entrance: Entrance, onShown?: () => void): void {
    const challenge = pendingChallenge;
    if (!challenge) return;
    leaveWin();
    const read = lastChallengeCode;
    pendingChallenge = null;
    if (save.watch.challenge?.code === challenge.code) clearChallengeLink();
    tab = 'watch';
    playTab = 'watch';
    badges = badges.filter((id) => id !== 'watch');
    loadChallenge(
      challenge,
      entrance,
      () => {
        whenReady(() => track('night_watch_start', { source: 'challenge_link', level: challenge.key.index + 1 }));
        onShown?.();
      },
      // Another friend's island gives way: it is left, as far as it was played in this session.
      // The player's own board is not: its line waits in the save (DESIGN section 6, Friend challenge).
      (board) => {
        if (board.mode === 'challenge' && board.code !== challenge.code) abandon(board, 'left');
      },
      () => {
        // A newer link read meanwhile keeps its place.
        pendingChallenge ??= challenge;
        if (lastChallengeCode === read) lastChallengeCode = null;
        badges = Array.from(new Set<TabId>([...badges, 'watch']));
        // As the first screen, the tab that says so and offers to ask again is what the page shows.
        onShown?.();
        return () => beginChallenge('next');
      },
    );
    publish();
  }

  /**
   * Put the friend's island on the table away for good and go back to the player's own watch,
   * which is as it was left. The island is left, and forgotten, once the own board has taken its
   * place: if that board cannot be prepared, the island stays on the table as it was, still kept.
   */
  function leaveChallenge(): void {
    sfx.ui('tap');
    stopGameplay();
    nextWatch(false, (island) => {
      abandon(island, 'left');
      saves.update((s) => {
        if (s.watch.challenge?.code === island.code) s.watch.challenge = null;
      });
    });
  }

  function openChallengeDone(slot: Slot): void {
    openSheet(challengeDoneSheet(slot.run, slot.run.stars()), (action) => {
      if (action === 'secondary') {
        const link = platform.shareUrl('challenge_reply');
        openShare('challenge_reply', challengeReplyText({ stars: slot.run.stars(), attempts: slot.run.attempts, url: link.url }), link.portal);
      } else if (action === 'tertiary') {
        closeSheet(() => nextWatch());
      } else {
        closeSheet();
      }
    });
  }

  // --- What the board reports --------------------------------------------------------------------------

  function active(): void {
    lastActivityAt = timers.now();
  }

  function onFirstMove(): void {
    const slot = shownSlot();
    if (!slot || slot.phase !== 'playing') return;
    active();
    notePlaying(slot);
    if (slot.mode === 'ftue' && slot.board === 1 && !ftueFirstMoveSent) {
      ftueFirstMoveSent = true;
      track('ftue_step_2', { t_ms: sinceOpenMs() });
    }
  }

  /**
   * The line changed: a caption gives way to it, and the step-back mark's goes when the mark does
   * (GameView.showHint). The words for tiles it has cut off may come on screen now, though the board
   * counted them before this event, behind the caption that has just gone.
   */
  function onLineChanged(slot: Slot, markGone: boolean): void {
    active();
    slot.caption = null;
    if (markGone) slot.stepBack = null;
    saveLine(slot);
    noteStrandedWords(slot);
    publish();
  }

  /** The board counts the tiles its line has cut off, whenever that changes (H21). */
  function onStranded(payload: GameViewEvents['stranded']): void {
    const slot = shownSlot();
    if (!slot || slot.phase !== 'playing') return;
    slot.stranded = payload.count;
    noteStrandedWords(slot);
    publish();
  }

  /**
   * The words for cut-off tiles are on screen for the first time (boardCaption): from now they are
   * this board's, and the player has been told, which the save keeps at once: they are said once
   * per player.
   */
  function noteStrandedWords(slot: Slot): void {
    if (slot.strandedTold || slot.phase !== 'playing' || !boardCaption(slot).stranded) return;
    slot.strandedTold = true;
    saves.update((s) => {
      s.ftue.strandedTold = true;
    });
    saves.flush();
  }

  function onStep(): void {
    const slot = shownSlot();
    if (!slot) return;
    if (slot.phase === 'playing') notePlaying(slot);
    onLineChanged(slot, true);
  }

  function onUndo(payload: GameViewEvents['undo']): void {
    const slot = shownSlot();
    if (!slot) return;
    onLineChanged(slot, payload.source === 'restart' || (slot.stepBack !== null && payload.length <= slot.stepBack.keepLength));
  }

  function onRefused(payload: GameViewEvents['refused']): void {
    const slot = shownSlot();
    if (!slot || slot.phase !== 'playing') return;
    active();
    const text = refusalCaption(payload.reason, payload.must);
    if (text === null) return;
    slot.caption = notice(text);
    spoke();
    publish();
  }

  function complete(slot: Slot): void {
    if (slot.mode === 'daily') {
      // The night by the clock at this very moment, not as of the last minute's check: a puzzle
      // finished just after 00:00 UTC belongs to the night before, and its sheet must say so.
      // The sheet tells the player; the toast for a line in progress would only say it twice.
      slot.toldOfNewNight = true;
      checkNight();
      // The clock went back past this board's night meanwhile: it was put away, there is nothing to record.
      if (tonightSlot !== slot) return;
    }
    slot.phase = 'lit';
    slot.caption = null;
    session.levelsCompleted += 1;
    if (slot.mode === 'ftue' || slot.mode === 'lesson') {
      const run = slot.run;
      track('level_complete', {
        ...ref(slot),
        time_s: seconds(run.activeMs),
        moves: run.moves,
        undos: run.undos,
        hints: run.hints,
        stars: run.stars(),
        attempts: run.attempts,
      });
      if (slot.mode === 'ftue') completeFtue(slot);
      // A lit lesson counts as play, like a first-night board, and for nothing else: no result is kept.
      else stopGameplay();
    } else if (slot.mode === 'daily') {
      completeDaily(slot);
    } else {
      completeWatch(slot);
    }
    // What was just lit is not being saved: say so again if the notice was put away.
    if (saves.isStale()) tellStale();
    invalidate();
  }

  function onComplete(): void {
    const slot = shownSlot();
    if (!slot || slot.phase !== 'playing' || !slot.run.complete) return;
    active();
    complete(slot);
    publish();
  }

  /**
   * The win beat is over: now the next board, the island, the sheets and the result may come.
   *
   * What came with the win (a lamp glass's figure, the toasts of Slot.notes) waits until the win
   * is over (H29): on Night Watch until the beam has passed, on tonight's puzzle until its done
   * sheet's bells have rung (openDailyDone). Where the win is not played out in time it is said now.
   * (Only those two kinds of board win anything.)
   */
  function celebrate(slot: Slot): void {
    if (slot.phase !== 'lit') return;
    slot.phase = 'done';
    const animated = winAnimated();
    if (!animated) sayNotes(slot);
    if (slot.mode === 'ftue') {
      if (slot.board < FTUE_BOARDS) startFtue(slot.board + 1, 'next');
      else endFirstNight(slot);
    } else if (slot.mode === 'lesson') {
      afterLesson();
    } else if (slot.mode === 'daily') {
      // Tonight's house lights on the island before the sheet; a late night has its own sheet at once.
      const house = slot.outcome?.house ?? null;
      if (house !== null && slot.night >= currentNight && !slot.review) beginInterlude(slot, house);
      else openDailyDone(slot, false);
    } else {
      if (animated) {
        // The stars appear one by one (PlayVM.result.stagger), each with its bell (H15).
        ringStars(slot.run.stars());
        holdNotes(slot, WATCH_NOTES_AFTER_MS);
      }
      if (slot.mode === 'challenge') openChallengeDone(slot);
    }
    publish();
  }

  /** The win is played out in time: neither reduced motion nor the 'minimal' arm, where it is shown at once (design Appendix C). */
  function winAnimated(): boolean {
    return !effectiveReduceMotion(save, prefersReducedMotion()) && tunables.juice !== 'minimal';
  }

  /** The star bells of a lit board (H15): one per star, STAR_GAP_MS apart, the first now. */
  function ringStars(stars: number): void {
    stopBells?.();
    sfx.star(1);
    const pending: Array<() => void> = [];
    for (let i = 2; i <= stars; i++) pending.push(timers.after(() => sfx.star(i), (i - 1) * STAR_GAP_MS));
    stopBells = () => {
      for (const stop of pending) stop();
    };
  }

  /** Say what came with a win: the lamp glass's figure, then the notes as toasts. Each only once. */
  function sayNotes(slot: Slot): void {
    if (slot.glassWon) sfx.ui('unlock');
    slot.glassWon = false;
    for (const note of slot.notes.splice(0)) toast(note);
  }

  /** Keep what came with a win back for `ms` (H29). A board left sooner says it then (leaveWin): nothing is lost. */
  function holdNotes(slot: Slot, ms: number): void {
    releaseNotes();
    if (slot.notes.length === 0 && !slot.glassWon) return;
    heldNotes = { slot, cancel: timers.after(releaseNotes, ms) };
  }

  function releaseNotes(): void {
    const held = heldNotes;
    if (held === null) return;
    heldNotes = null;
    held.cancel();
    sayNotes(held.slot);
  }

  /**
   * The lit board is left (another board, another tab, its done sheet closed): its bells stop, and
   * what it still had to say is said now. Its stars have appeared one by one; shown again, they are
   * simply there.
   */
  function leaveWin(): void {
    stopBells?.();
    stopBells = null;
    releaseNotes();
    const lit = watchSlot;
    if (lit !== null && lit.phase === 'done' && lit.result?.stagger) lit.result = { ...lit.result, stagger: false };
  }

  // --- Tonight's island after the daily's win (H16) -------------------------------------------------

  /**
   * The stage turns to the island, where tonight's house lights up; the done sheet rises over it a
   * moment after the window is lit (house_lit), or at once on a tap (interlude_skip). The tab is
   * still Tonight's, so no house card opens (islandSelected stays null). The player sees the house
   * now: the island tab has nothing new to show for it.
   */
  function beginInterlude(slot: Slot, house: number): void {
    houseJustLit = null;
    islandJustLit = house;
    badges = badges.filter((id) => id !== 'island');
    islandStage = { slot, house, waiting: true, lit: false, cancel: timers.after(endInterlude, INTERLUDE_SAFETY_MS) };
    pushIsland();
    view?.show('island');
  }

  /** The island scene reports tonight's window lit: three bells, and the sheet a moment later. */
  function onHouseLit(payload: GameViewEvents['house_lit']): void {
    const stage = islandStage;
    if (stage === null || !stage.waiting || stage.lit || payload.house !== stage.house) return;
    stage.lit = true;
    stage.cancel();
    sfx.house();
    stage.cancel = timers.after(endInterlude, INTERLUDE_HOLD_MS);
  }

  /** The interlude is over, by its timer or a tap: the done sheet rises over the island, which stays until it is closed. */
  function endInterlude(): void {
    const stage = islandStage;
    if (stage === null || !stage.waiting) return;
    stage.waiting = false;
    stage.cancel();
    openDailyDone(stage.slot, true);
  }

  function onCelebrated(): void {
    const slot = shownSlot();
    if (slot) celebrate(slot);
  }

  /** A board that is complete without the canvas having played it out (restored, or solved from the debug panel). */
  function settleCompleted(slot: Slot): void {
    noteLevelStarted(slot);
    complete(slot);
    celebrate(slot);
  }

  // --- Controls ----------------------------------------------------------------------------------------

  function onControl(id: ControlId, from: 'button' | 'key' = 'button'): void {
    if (sheets.length > 0 || (tab !== 'tonight' && tab !== 'watch')) return;
    const offered = [...state.play.controls, ...(state.play.locked ? [state.play.locked.action] : [])].find((item) => item.id === id);
    if (!offered || offered.disabled) return;
    const slot = shownSlot();

    switch (id) {
      case 'undo':
        view?.undo(from);
        return;
      case 'restart':
        if (slot && slot.run.line.length > 1) {
          track('restart', { ...ref(slot), time_s: seconds(slot.run.activeMs), progress_pct: progressPct(slot.run) });
          view?.restart();
        }
        return;
      case 'hint':
        if (slot) showHint(slot);
        return;
      case 'share_result':
        if (slot) shareDaily(slot.night);
        return;
      case 'go_watch':
        goTab('watch', 'done_screen');
        return;
      case 'first_night_next':
      case 'first_night_later':
        // Offered only under the first night's last board, once it is lit (firstNightEnd).
        finishFirstNight(id === 'first_night_next');
        return;
      case 'go_tonight':
        goTab('tonight');
        return;
      case 'next_watch':
        sfx.ui('tap');
        // On an empty tab whose island could not be prepared, the same island is asked for again.
        if (!slot && watchRetry) watchRetry();
        else nextWatch();
        publish();
        return;
      case 'challenge_friend':
        if (slot && slot.mode === 'watch') {
          // Asked again now: the sheet shows the link as it is at this moment.
          const link = challengeLink(slot);
          if (link.url === '') return;
          openShare('watch_challenge', watchChallengeText({ stars: slot.run.stars(), url: link.url, wording: tunables.share.wording }), link.portal);
        }
        return;
      case 'skip_watch':
        if (slot && slot.mode === 'watch' && slot.phase === 'playing') {
          sfx.ui('tap');
          stopGameplay();
          // Reported and written skipped once it has given way (skipBoard): if the next board cannot
          // be prepared, this one stays, and nothing is reported or written.
          nextWatch(true);
          publish();
        }
        return;
      case 'skip_lesson':
        if (slot && slot.mode === 'lesson' && slot.phase === 'playing') {
          sfx.ui('tap');
          abandon(slot, 'skipped');
          stopGameplay();
          // Every lesson still to come is left as well: tonight's board teaches what is new on it.
          session.lessonsSkipped = true;
          afterLesson();
          publish();
        }
        return;
      case 'leave_challenge':
        if (slot && slot.mode === 'challenge' && slot.phase === 'playing') {
          leaveChallenge();
          publish();
        }
        return;
    }
  }

  function showHint(slot: Slot): void {
    if (slot.phase !== 'playing') return;
    const hint = computeHint(slot.run, tunables.hint.steps);
    if (hint === null) return;
    sfx.ui('tap');
    slot.run.noteHint();
    view?.showHint(hint);
    track('hint_used', { ...ref(slot), progress_pct: progressPct(slot.run), hint_n: slot.run.hints, kind: hint.kind });
    // The hint answers a key or a button, so its words are spoken, also the calm ones that point the way on.
    // The way on gives way to the next change of the line; the step-back words stay with their mark (slotPlay).
    slot.caption = hint.kind === 'forward' ? { ...calm(CAPTIONS.hintForward), spoken: true } : null;
    slot.stepBack = hint.kind === 'step_back' ? hint : null;
    spoke();
    // A hint asked for before the first move is still part of this line's story.
    if (!slot.run.started) storeLine(slot);
    else saveLine(slot);
    publish();
  }

  // --- Sharing -----------------------------------------------------------------------------------------

  /** May the text be handed to the device's own share sheet? Asked each time a share sheet opens. */
  function systemShareOffered(): boolean {
    return platform.capabilities.webShare && !systemShareRefused && port.canShare();
  }

  /**
   * Every share opens one sheet first: the text exactly as it will go out, link included, and the
   * ways to send it. Opening it sends nothing and reports nothing; `share_click` tells of the
   * action taken on it.
   *
   *   the device's share sheet took it      web_share   the sheet closes
   *   the player closed that share sheet    nothing     the sheet stays: a choice, not a failure
   *   that share sheet failed otherwise     nothing     the sheet stays, and for the rest of the
   *                                                     visit copying takes the share button's place
   *   copied                                clipboard   the sheet closes, a toast says "Copied"
   *   copying refused                       manual      the sheet stays and says, once, that the text
   *                                                     can be selected and copied by hand
   *
   * `viaPortal`: the link in the text is the portal's own invite link (the platform says so with
   * the link, ShareLink.portal), so whatever way the text goes out is reported as `portal`.
   */
  function openShare(type: ShareType, text: string, viaPortal: boolean): void {
    const wording = tunables.share.wording;
    const sent = (method: EventProps['share_click']['method']): void =>
      track('share_click', { type, method: viaPortal ? 'portal' : method, wording });
    let offersShare = systemShareOffered();
    let note: string | null = null;
    /** The browser is answering: one request at a time, and a second tap meanwhile does nothing. */
    let busy = false;
    const compose = (): Sheet => ({
      kind: 'share',
      title: SHARE.title(type, wording),
      text,
      note,
      shareLabel: offersShare ? SHARE.share : null,
      copyLabel: SHARE.copy,
      closeLabel: SHARE.close,
    });
    /** The sheet as the stack holds it, or null once the player has closed it (the browser may still be answering). */
    const open = (): OpenSheet | null => {
      const top = sheets[sheets.length - 1];
      return top && top.act === answer ? top : null;
    };
    const redraw = (): void => {
      const entry = open();
      if (!entry) return;
      entry.sheet = compose();
      publish();
    };
    const close = (): void => {
      if (open()) closeSheet();
    };

    const shareOut = (): void => {
      busy = true;
      void port.share(text).then((outcome) => {
        busy = false;
        if (destroyed) return;
        if (outcome === 'shared') {
          sent('web_share');
          close();
        } else if (outcome === 'failed') {
          systemShareRefused = true;
          offersShare = false;
          redraw();
        }
      });
    };
    const copy = (): void => {
      busy = true;
      void port.copy(text).then((copied) => {
        busy = false;
        if (destroyed) return;
        if (copied) {
          sent('clipboard');
          close();
          toast(TOASTS.copied);
        } else if (open() && note === null) {
          note = SHARE.copyRefused;
          sent('manual');
          redraw();
        }
      });
    };

    function answer(action: SheetAction): void {
      if (action === 'dismiss') closeSheet();
      else if (busy) return;
      else if (action === 'primary') (offersShare ? shareOut : copy)();
      // Copy stands beside Share only while there is a Share button; alone, it is the primary one.
      else if (action === 'secondary' && offersShare) copy();
    }

    openSheet(compose(), answer);
  }

  function shareDaily(night: number): void {
    const result = dailyResult(save, night);
    if (!result) return;
    const link = platform.shareUrl('daily_result');
    const text = dailyShareText({
      night,
      lanterns: result.lanterns,
      stars: result.stars,
      attempts: result.attempts,
      url: link.url,
      wording: tunables.share.wording,
    });
    openShare('daily_result', text, link.portal);
  }

  // --- The licence notices --------------------------------------------------------------------------------

  /**
   * The disclosure under About. The file is read when it is first opened, not before: most
   * visits never ask for it. One that could not be read is asked for again the next time the
   * block is opened; one that was read is kept for the visit.
   */
  function toggleLicences(): void {
    licencesOpen = !licencesOpen;
    invalidate();
    if (!licencesOpen || licencesReading || typeof licencesFile === 'string') return;
    licencesFile = undefined;
    licencesReading = true;
    void port.readText(LICENCES_FILE).then((file) => {
      licencesReading = false;
      if (destroyed) return;
      // A file with nothing in it is no notice at all.
      licencesFile = file !== null && file.trim() !== '' ? file : null;
      invalidate();
      publish();
    });
  }

  // --- Streak ------------------------------------------------------------------------------------------

  function announceFreeze(used: number, streak: StreakState): void {
    whenReady(() => {
      track('streak_freeze_used', { count: used, streak: streak.current, freezes_left: streak.freezes });
      if (showsStreak) toast(TOASTS.freezeUsed(used, streak.current));
    });
  }

  /** Settle the nights missed before tonight: spend freezes, or let the streak rest. */
  function settleStreak(): void {
    if (lateDailyPending()) return;
    const settled = reconcileStreak(save.streak, currentNight, tunables.streak);
    if (settled.freezesUsed === 0 && !settled.broke) return;
    saves.update((s) => {
      s.streak = settled.streak;
    });
    invalidate();
    if (settled.freezesUsed > 0) announceFreeze(settled.freezesUsed, settled.streak);
    if (settled.broke && settled.streak.broken) repairOfferDue = true;
  }

  /** The repair sheet opens by itself once per break, at a quiet moment: never over a line in progress. */
  function offerRepair(): void {
    if (!repairOfferDue || !ready || bare || hidden || sheets.length > 0) return;
    if (repairPending(save.streak, tunables.streak) === null) {
      repairOfferDue = false;
      return;
    }
    if (inUse(shownSlot())) return;
    repairOfferDue = false;
    openRepair();
  }

  function openRepair(): void {
    const broken = repairPending(save.streak, tunables.streak);
    if (!broken || sheets.length > 0) return;
    openSheet(streakRepairSheet(save.streak), (action) => {
      if (action === 'primary') {
        closeSheet(() => goMend());
      } else if (action === 'secondary') {
        saves.update((s) => {
          s.streak = startFresh(s.streak);
        });
        track('streak_repair', { choice: 'fresh', previous: broken.previous });
        toast(TOASTS.streakFresh(Math.max(save.streak.best, broken.previous)));
        invalidate();
        // Nothing is left to mend, which was what kept the watch open in the `afterDaily` arm.
        closeSheet(() => closeWatchIfDue());
      } else {
        closeSheet();
      }
    });
  }

  /**
   * The repair sheet's way to an island that mends the streak. From another tab, Night Watch is
   * entered (enterWatch moves on from a lit board). Already there, a lit board gives way to the
   * next as "Next watch" would; a board still to be lit is the one.
   */
  function goMend(): void {
    if (tab !== 'watch') goTab('watch', 'streak_repair');
    else if (watchSlot !== null && watchSlot.phase === 'done') nextWatch();
  }

  // --- Reminders ---------------------------------------------------------------------------------------

  /**
   * Hand the worker this copy's reminder setting and last lit night. A stale copy hands it nothing,
   * whoever asks (DESIGN section 8, Two copies): its picture is older than the stored save, and
   * would tell the worker that a night lit in the other copy is not lit, or that a reminder
   * switched on there is off. erase() makes a copy current again before its own sync.
   */
  function syncReminders(): void {
    if (saves.isStale()) return;
    const { enabled, hour, minute } = save.settings.reminders;
    reminders.sync({ enabled, hour, minute, lastCompletedNight: lastLitNight(save) });
  }

  /**
   * A stale copy leaves the reminder alone: the save that counts is the other copy's, so its
   * switch, calendar entry and time change nothing (no call to the browser, no download, nothing
   * in the save, no event) and bring the notice back, as a board lit there does. True where the
   * reminder may be changed.
   */
  function mayChangeReminder(): boolean {
    if (!saves.isStale()) return true;
    tellStale();
    return false;
  }

  function openReminderOffer(): void {
    const capability = reminders.capability();
    // The offer is made once, and being on screen is what counts: written at once, so a page
    // closed with the sheet still open does not bring it back.
    saves.update((s) => recordReminderPrompt(s, clock.now()));
    saves.flush();
    track('notif_prompt_shown', { dailies: dailiesLit(save), capability });
    openSheet(reminderSheet(save, capability), (action, value) => {
      if (action === 'primary') {
        const time = parseTime(value ?? '') ?? { hour: save.settings.reminders.hour, minute: save.settings.reminders.minute };
        // Still inside the tap: the browser's own permission dialog and the file download both need it.
        switchRemindersOn(time, true);
        closeSheet();
      } else {
        declineReminders();
        closeSheet();
      }
    });
  }

  function declineReminders(): void {
    saves.update((s) => recordReminderDecision(s, 'declined', clock.now()));
    track('notif_prompt_declined', { dailies: dailiesLit(save) });
  }

  function switchRemindersOn(time: { hour: number; minute: number }, fromOffer: boolean): void {
    // Also the offer's own button, for an offer that was on screen when another copy saved.
    if (!mayChangeReminder()) return;
    const capability = reminders.capability();
    let fileSaved = true;
    if (capability === 'calendar') {
      const file = reminders.calendarFile(time.hour, time.minute);
      fileSaved = file !== null && port.download(file, REMINDER.calendarFilename);
    }
    void reminders.enable(time.hour, time.minute).then((answer) => {
      if (destroyed) return;
      if (answer === 'enabled' && fileSaved) {
        const wasOn = save.settings.reminders.enabled;
        saves.update((s) => recordReminderDecision(s, 'accepted', clock.now(), time, capability));
        if (fromOffer) track('notif_prompt_accepted', { hour: time.hour, capability });
        // A calendar entry switches nothing on in the game, so there is no change of setting to report.
        if (!wasOn && save.settings.reminders.enabled) track('settings_change', { key: 'reminders', value: 'on' });
        syncReminders();
        const at = formatTime(time.hour, time.minute);
        toast(capability === 'calendar' ? TOASTS.calendarReady : capability === 'exact' ? TOASTS.reminderExact(at) : TOASTS.reminderSet(at));
      } else {
        if (fromOffer) declineReminders();
        toast(!fileSaved ? TOASTS.calendarFailed : answer === 'denied' ? TOASTS.reminderDenied : TOASTS.reminderUnsupported);
      }
      invalidate();
      publish();
    });
  }

  function switchRemindersOff(): void {
    if (!mayChangeReminder() || !save.settings.reminders.enabled) return;
    saves.update((s) => {
      s.settings.reminders.enabled = false;
    });
    void reminders.disable();
    syncReminders();
    track('settings_change', { key: 'reminders', value: 'off' });
    toast(TOASTS.reminderOff);
    invalidate();
  }

  /**
   * The browser's permission for notifications or for the background wake-up changed while the
   * page is open: allowed or blocked in its settings (the page need not be hidden for that), or
   * the game was installed; or the browser's first answer granted the wake-up. More shows it at
   * once, and a reminder that is on registers its wake-up again now that it can (sync() does so
   * only while the wake-up is granted and notifications are allowed). Every open copy hears it: a
   * stale one shows it in More too, and syncs nothing (syncReminders).
   */
  function remindersChanged(): void {
    if (destroyed) return;
    invalidate();
    publish();
    syncReminders();
  }

  function setReminderTime(text: string): void {
    if (!mayChangeReminder()) return;
    const time = parseTime(text);
    const current = save.settings.reminders;
    if (!time || (time.hour === current.hour && time.minute === current.minute)) return;
    saves.update((s) => {
      s.settings.reminders.hour = time.hour;
      s.settings.reminders.minute = time.minute;
    });
    syncReminders();
    track('settings_change', { key: 'reminders', value: formatTime(time.hour, time.minute) });
    invalidate();
    // A time typed just before the page went is sent as it goes (src/ui/index.ts), and a browser
    // may give the interface the page's last event after src/main.ts has had the save written for
    // the last time: written now, so that it is kept.
    if (hidden) saves.flush();
  }

  // --- Wellbeing ---------------------------------------------------------------------------------------

  function openSurvey(): void {
    // Asked once a month, and being on screen is what counts: written at once, so a page closed or
    // reloaded with the question open, or a copy that falls behind before it is answered, does not
    // ask it again within the month.
    saves.update((s) => recordSurveyShown(s, clock.now()));
    saves.flush();
    openSheet(surveySheet(), (action, value) => {
      // Another copy saved while the question was open: no answer given here could be kept, so
      // none is sent or thanked for, and the notice comes back (as for "Remind me" on an open offer).
      if (saves.isStale()) {
        tellStale();
        closeSheet();
        return;
      }
      const answer = action === 'primary' && (value === 'yes' || value === 'unsure' || value === 'no') ? value : 'skipped';
      if (answer !== 'skipped') saves.update((s) => recordSurvey(s, answer, clock.now()));
      track('wellbeing_survey', { answer });
      // Points at More's switch only while it shows the reminder on there.
      if (answer === 'no') toast(TOASTS.surveyNo(reminderIsOn(save, reminders.capability(), reminders.permission())));
      else if (answer !== 'skipped') toast(TOASTS.surveyThanks);
      closeSheet();
    });
  }

  function commitPlayTime(): void {
    if (uncommittedPlayMs <= 0) return;
    const ms = Math.round(uncommittedPlayMs);
    uncommittedPlayMs = 0;
    saves.update((s) => addPlayTime(s, ms, clock.now()));
  }

  function tick(): void {
    const now = timers.now();
    const elapsed = now - lastTickAt;
    lastTickAt = now;
    if (destroyed || hidden || !ready) return;

    if (elapsed > 0 && elapsed <= MAX_TICK_MS && now - lastActivityAt <= IDLE_AFTER_MS) {
      uncommittedPlayMs += elapsed;
      session.playMs += elapsed;
      const slot = shownSlot();
      // A board under a sheet cannot be played, so its clock rests.
      if (slot && slot.phase === 'playing' && sheets.length === 0) slot.run.tick(elapsed);
      if (uncommittedPlayMs >= PLAY_COMMIT_MS) commitPlayTime();
      if (breakNoteDue(session.playMs, session.breakNoteShown, tunables.wellbeing)) {
        session.breakNoteShown = true;
        toast(TOASTS.breakNote(tunables.wellbeing.breakReminderMinutes));
      }
    }
    // The night is a whole number read from the clock: comparing it costs nothing, so a new night
    // is known within a tick of 00:00 UTC (and a clock moved back, within a tick of the move).
    if (nightAt(clock.now()) !== currentNight) checkNight();
    refreshClosing();
    if (debugShown && now >= nextDebugAt) {
      nextDebugAt = now + DEBUG_REFRESH_MS;
      refreshDebug();
      publish();
    }
  }

  // --- A new night -------------------------------------------------------------------------------------

  /**
   * Has the night changed? A line in progress is left alone and still counts for its own night; an
   * untouched or finished board gives way to the new night's puzzle.
   *
   * An open sheet, tonight's board being lit or the island after its win holds the change back:
   * nothing is replaced under them. Every tick asks again, and so do the last sheet's closing and
   * a lesson's end (which then chooses tonight's board), so the new night comes at once when
   * nothing holds it back, and at once, or within a tick, when what held it back is over.
   *
   * A clock that went BACK (a device clock corrected, the debug panel) is not a new night: the
   * board of the night it now is comes without a word, the streak is not touched, and a line
   * drawn for a night that is now still to come stays in the save for when that night arrives.
   */
  function checkNight(): void {
    const night = nightAt(clock.now());
    if (night === currentNight) return;
    if (sheets.length > 0 || islandStage !== null || (tonightSlot !== null && tonightSlot.phase === 'lit')) return;
    const forwards = night > currentNight;
    currentNight = night;

    const slot = tonightSlot;
    if (slot && slot.mode === 'daily') {
      const inProgress = slot.phase === 'playing' && slot.run.line.length > 1;
      if (inProgress && slot.night <= night) {
        if (forwards && !slot.toldOfNewNight) {
          slot.toldOfNewNight = true;
          slot.keptToast = toast(TOASTS.newNightKept);
        }
      } else if (forwards) {
        abandon(slot, 'left');
        if (slot.phase === 'playing') {
          saves.update((s) => {
            // This board's own line only: one kept for a later night while the clock was back stays.
            if (s.daily.progress?.levelId === slot.run.level.id) s.daily.progress = null;
          });
        }
        tonightSlot = null;
        toast(TOASTS.newNight);
        if (tab === 'tonight') loadTonight('next');
      } else {
        tonightSlot = null;
        if (tab === 'tonight') {
          stopGameplay();
          loadTonight('next');
        }
      }
    } else if (!bare && forwards) {
      // No puzzle is on the table, or a lesson is. A lesson belongs to no night: it stays, and the
      // puzzle that follows it is the one of the night it then is.
      toast(TOASTS.newNight);
    }

    if (forwards) settleStreak();
    closeWatchIfDue();
    invalidate();
    publish();
    offerRepair();
  }

  // --- Tabs --------------------------------------------------------------------------------------------

  /** The same `justLit` for a whole visit: the map plays a house's lighting once and is not cut short by a later update. */
  function pushIsland(): void {
    const currentLook = boardLook(save, tunables, prefersReducedMotion());
    view?.setIsland({
      lit: Math.min(save.chapter.houses, GAME.chapterLength),
      total: GAME.chapterLength,
      glass: currentLook.glass,
      justLit: islandJustLit,
      towerLit: save.chapter.houses >= GAME.chapterLength,
      selected: islandSelected,
      highContrast: currentLook.highContrast,
      // In the 'minimal' arm tonight's house after its win is shown lit at once, as with reduced motion.
      reduceMotion: currentLook.reduceMotion || (islandStage !== null && tunables.juice === 'minimal'),
    });
  }

  function goTab(next: TabId, source: NightWatchSource = 'tab'): void {
    if (bare || !ready) return;
    if (next === tab && !(next === 'watch' && pendingChallenge)) return;
    leaveWin();
    stopGameplay();
    commitPlayTime();
    sfx.ui('tap');
    tab = next;
    islandSelected = null;
    islandJustLit = null;
    badges = badges.filter((id) => id !== next);
    invalidate();

    if (next === 'tonight') {
      playTab = 'tonight';
      if (tonightSlot) present(tonightSlot, 'restore');
      else loadTonight('restore');
    } else if (next === 'watch') {
      playTab = 'watch';
      enterWatch(source);
    } else if (next === 'island') {
      islandJustLit = houseJustLit;
      houseJustLit = null;
      pushIsland();
      view?.show('island');
      track('map_view', { houses_lit: save.chapter.houses });
    } else {
      view?.show('none');
    }
    publish();
    offerRepair();
  }

  function selectHouse(house: number | null): void {
    if (tab !== 'island') return;
    islandSelected = house !== null && Number.isInteger(house) && house >= 1 && house <= GAME.chapterLength ? house : null;
    if (islandSelected !== null) sfx.ui('tap');
    pushIsland();
    invalidate();
    publish();
  }

  // --- Journal -----------------------------------------------------------------------------------------

  function onPageRead(intent: Extract<Intent, { type: 'page_read' }>): void {
    // The lantern-only arm shows no journal page, in a sheet or in the journal: there is none to have read.
    if (intent.source !== 'discovery' && !storyShown(tunables)) return;
    track('journal_page_view', { id: intent.id, read_time_s: seconds(intent.readMs), source: intent.source, expanded: intent.expanded });
    const page = intent.id === 'prologue' ? 0 : /^page-(\d+)$/.test(intent.id) ? Number(intent.id.slice('page-'.length)) : null;
    if (page === null) return;
    let fresh = false;
    saves.update((s) => {
      fresh = markPageRead(s, page);
    });
    if (fresh) invalidate();
  }

  // --- Settings ----------------------------------------------------------------------------------------

  function applySettings(): void {
    const settings = save.settings;
    sfx.configure({ sound: settings.sound, ambience: settings.ambience, muted: portalMuted });
    haptics.configure({ enabled: settings.haptics });
    analytics.setEnabled(settings.analytics);
  }

  /** The look changed (glass, contrast, motion): the canvas and the body classes follow. */
  function applyLook(): void {
    view?.setLook(boardLook(save, tunables, prefersReducedMotion()));
    if (tab === 'island') pushIsland();
    invalidate();
  }

  function onSetting(key: SettingKey, on: boolean): void {
    const settings = save.settings;
    let value: string;
    switch (key) {
      case 'sound':
        if (settings.sound === on) return;
        saves.update((s) => {
          s.settings.sound = on;
        });
        value = on ? 'on' : 'off';
        break;
      case 'ambience':
        if (settings.ambience === on) return;
        saves.update((s) => {
          s.settings.ambience = on;
        });
        value = on ? 'on' : 'off';
        break;
      case 'haptics':
        if (settings.haptics === on) return;
        saves.update((s) => {
          s.settings.haptics = on;
        });
        value = on ? 'on' : 'off';
        break;
      case 'contrast':
        if ((settings.contrast === 'high') === on) return;
        saves.update((s) => {
          s.settings.contrast = on ? 'high' : 'normal';
        });
        value = on ? 'high' : 'normal';
        break;
      case 'text_size':
        if ((settings.textSize === 'large') === on) return;
        saves.update((s) => {
          s.settings.textSize = on ? 'large' : 'standard';
        });
        value = on ? 'large' : 'standard';
        break;
      case 'reduce_motion':
        // The switch shows the effective value; a tap always stores an explicit choice.
        if (settings.reduceMotion === on) return;
        saves.update((s) => {
          s.settings.reduceMotion = on;
        });
        value = on ? 'on' : 'off';
        break;
      case 'analytics':
        if (settings.analytics === on) return;
        saves.update((s) => {
          s.settings.analytics = on;
        });
        value = on ? 'on' : 'off';
        break;
    }
    // Applied before the event is sent: switching statistics off must stop this very event from leaving.
    applySettings();
    applyLook();
    sfx.ui('toggle');
    track('settings_change', { key, value });
    publish();
  }

  function onEquipGlass(id: string): void {
    if (save.cosmetics.equipped === id) return;
    let worn = false;
    saves.update((s) => {
      worn = equipGlass(s, id);
    });
    if (!worn) return;
    applyLook();
    sfx.ui('toggle');
    track('settings_change', { key: 'glass', value: id });
    publish();
  }

  // --- Starting, and starting over -----------------------------------------------------------------------

  /** Choose and show the first screen. `onShown` runs once its board is in the canvas. */
  function firstScreen(entrance: Entrance, onShown: () => void): void {
    booted = true;
    bare = !save.ftue.done && tunables.ftue.enabled;
    readChallengeLink();
    if (bare) {
      tab = 'tonight';
      playTab = 'tonight';
      if (save.ftue.boardsDone < FTUE_BOARDS) startFtue(save.ftue.boardsDone + 1, entrance);
      else resumeFirstNightEnd(entrance);
      onShown();
      return;
    }
    if (!save.ftue.done) {
      saves.update((s) => {
        s.ftue.done = true;
        s.ftue.skipped = !tunables.ftue.enabled;
      });
    }
    if (pendingChallenge) {
      beginChallenge(entrance, onShown);
      return;
    }
    tab = 'tonight';
    playTab = 'tonight';
    loadTonight(entrance);
    onShown();
  }

  function sendSessionStart(source: string): void {
    track('session_start', {
      session_n: session.n,
      days_since_install: session.daysSinceInstall,
      platform: platform.id,
      installed: port.runsInstalled(),
      source,
      first_source: save.firstSource,
    });
    for (const [key, variant] of Object.entries(config.variants)) track('experiment_exposure', { key, variant });
  }

  /**
   * This page load's session_start, sent once: when the first board is ready AND platform.init()
   * has settled, because where the visit came from is final only then. On the web that is the
   * moment the board is ready. A page that is hidden or destroyed while a portal is still
   * answering sends it then, with what is known, so that no session ends without having begun.
   *
   * A page whose first board became ready in the background has shown nobody anything: its
   * session begins when it comes to the front (comeToFront), and never if it is closed unseen.
   *
   * With it go notif_open and, on the very first visit, the record of where the player came
   * from; after it the source is taken out of the address, so that a reload or a restored tab is
   * not counted as coming from the reminder or the campaign again.
   */
  function announceSession(): void {
    if (sessionAnnounced) return;
    sessionAnnounced = true;
    const arrival = platform.launchParams();
    if (saves.loaded.fresh) {
      saves.update((s) => {
        s.firstSource = arrival.source;
      });
    }
    sendSessionStart(arrival.source);
    if (arrival.fromNotification) track('notif_open', { day: currentNight });
    port.clearLaunchSource();
  }

  /** A hidden stretch before the first board was ready is over: it is added up. Hidden time after that is not left out. */
  function endUnseen(): void {
    if (unseenSince === null) return;
    unseenBeforeReadyMs += Math.max(0, timers.now() - unseenSince);
    unseenSince = null;
  }

  /** Milliseconds since the page opened, less the time it waited unseen before its first board was ready. */
  function sinceOpenMs(): number {
    return Math.round(timers.now() - unseenBeforeReadyMs);
  }

  /** The first board is in the canvas and takes input. */
  function markReady(): void {
    if (ready) return;
    // Ready while hidden: the wait so far is left out; from here on the page is loaded, seen or not.
    endUnseen();
    ready = true;
    platform.loadingStop();
    track('load_time', { ms: sinceOpenMs(), cached: port.servedByWorker() });
    if (initSettled && !hidden) announceSession();
    for (const run of readyQueue.splice(0)) run();
    if (saves.loaded.future) toast(TOASTS.newerSave);
    // Only now: the remote file matters to the next session, the first board to this one.
    void config.refresh();
    lastTickAt = timers.now();
    active();
    invalidate();
    publish();
    resolveReady();
    offerRepair();
  }

  function boot(): void {
    if (destroyed || ready) return;
    firstScreen('first', markReady);
    // The page that follows "Erase progress" says that it worked. A first night says so by being
    // there, and by its end the erase is old news: nothing is kept for later.
    if (deps.erased && !bare) toast(TOASTS.erased);
    publish();
  }

  /**
   * "Erase progress": a new player in this browser. The store keeps what the player said about
   * themselves (every setting, the answer to the reminder offer, where they first came from) and
   * renews everything else. The page then reloads, so that the statistics identity, the session
   * number and every object in memory belong to the new player; what is done here first leaves a
   * correct first night on screen where the browser will not reload. The page that follows says
   * that progress was erased (boot): this one is on its way out and would only flash the words.
   *
   * Where the save is not kept between page loads there is no reload: it would bring back the
   * default settings, the statistics switch among them (or, where the erased save could not be
   * written, the old progress). There this page goes on as the new player.
   */
  function eraseProgress(): void {
    saves.erase();
    const reloads = saves.persistent;
    saves.update((s) => {
      // The same experiment arms as before: this session's tunables do not change mid-play.
      s.ab = { ...deps.assignments };
      // The new player's first session is counted by the page load that follows, or here where none does.
      if (!reloads) noteSessionStart(s, clock.now());
    });
    if (reloads) {
      // Nothing more is reported from this page: the statistics services still know it by the
      // erased player's number. A browser that will not reload gets its voice back after a moment,
      // in the page's own log; forget() has let the statistics services go for the rest of this
      // page, and the next page load starts them again for the new player.
      leaving = true;
      timers.after(() => {
        leaving = false;
      }, RELOAD_GRACE_MS);
    }
    analytics.forget();
    session = newSession(1, 0);
    analytics.setSession(session.n);

    watchTicket += 1;
    tonightSlot = null;
    watchSlot = null;
    watchPending = null;
    watchSlow = false;
    watchRetry = null;
    // The erased player's board is not reported to the new player's statistics.
    departure = null;
    pendingChallenge = null;
    sheets.length = 0;
    toasts.length = 0;
    badges = [];
    islandSelected = null;
    houseJustLit = null;
    islandJustLit = null;
    islandStage?.cancel();
    islandStage = null;
    // The erased player's win says nothing more.
    stopBells?.();
    stopBells = null;
    heldNotes?.cancel();
    heldNotes = null;
    firstNightCaption = false;
    repairOfferDue = false;
    ftueFirstMoveSent = false;
    uncommittedPlayMs = 0;
    currentNight = nightAt(clock.now());
    stopGameplay();

    applySettings();
    applyLook();
    syncReminders();
    syncInput();
    firstScreen('next', () => {
      // Said here only where no page load follows to say it.
      if (!bare && !reloads) toast(TOASTS.erased);
    });
    invalidate();
    publish();
    saves.flush();
    if (reloads) port.reload();
  }

  // --- Debug mode and the test hook ----------------------------------------------------------------------

  function refreshDebug(): void {
    const slot = shownSlot();
    const level = slot?.level;
    const variants = Object.entries(config.variants).map(([key, variant]) => `${key}=${variant}`);
    debug = {
      night: currentNight,
      dayOffset: clock.dayOffset(),
      level: level ? `${level.id} · ${level.w}x${level.h} · seed ${level.seed}` : DEBUG.noLevel,
      grade: level ? `${level.grade.tier} · difficulty ${level.grade.difficulty} · ${level.grade.casualWins}/${level.grade.playouts} casual wins` : '',
      variants: variants.length > 0 ? variants.join(' ') : DEBUG.noVariants,
      sinks: analytics.sinks().join(', '),
      fps: view ? view.fps() : 0,
      events: analytics.recent(),
    };
  }

  function moveClock(days: number): void {
    clock.setDayOffset(days);
    checkNight();
    invalidate();
    publish();
  }

  /** Finish the board on screen with its reference solution, then do everything a real finish does. */
  function solve(): void {
    const slot = shownSlot();
    if (!slot || slot.phase !== 'playing' || slot.review || sheets.length > 0) return;
    const run = slot.run;
    // Straight to the keeper without counting an undo: this is the debug panel, not the player.
    while (run.line.pop()) {
      /* keep stepping back */
    }
    for (const cell of slot.level.solution.slice(1)) run.step(cell);
    if (!run.complete) return;
    showBoard(slot, 'restore');
    // As a drawn line would have: the level counts as started and the portal hears play begin, then end.
    notePlaying(slot);
    settleCompleted(slot);
    publish();
  }

  function unlockAll(): void {
    saves.update((s) => {
      s.ftue.done = true;
      s.chapter.pages = GAME.chapterLength;
      s.chapter.houses = GAME.chapterLength;
      for (const mechanic of MECHANICS) discover(s, mechanic, clock.now());
      for (const glass of GLASSES) if (!s.cosmetics.owned.includes(glass.id)) s.cosmetics.owned.push(glass.id);
    });
    if (tab === 'island') pushIsland();
    invalidate();
  }

  function onDebug(action: DebugAction): void {
    if (!debugMode) return;
    switch (action) {
      case 'day_plus':
        moveClock(clock.dayOffset() + 1);
        break;
      case 'day_minus':
        moveClock(clock.dayOffset() - 1);
        break;
      case 'day_reset':
        moveClock(0);
        break;
      case 'solve':
        solve();
        break;
      case 'reset_save':
        eraseProgress();
        break;
      case 'unlock_all':
        unlockAll();
        break;
      case 'toggle':
        debugShown = !debugShown;
        break;
    }
    refreshDebug();
    publish();
  }

  function testApi(): TestApi {
    return {
      ready: readyPromise,
      state: () => state,
      level: () => shownSlot()?.level ?? null,
      path: () => shownSlot()?.run.line.path.slice() ?? [],
      cellCenter: (cell) => (view ? view.cellCenter(cell) : null),
      events: () => analytics.recent(),
      setDayOffset: (days) => moveClock(days),
      solve,
      save: () => JSON.parse(JSON.stringify(save)) as typeof save,
    };
  }

  // --- Intents -------------------------------------------------------------------------------------------

  function onSheet(action: SheetAction, value: string | undefined): void {
    const top = sheets[sheets.length - 1];
    if (top) top.act(action, value);
  }

  function dispatch(intent: Intent): void {
    if (destroyed || !ready) return;
    active();
    switch (intent.type) {
      case 'tab':
        // Not under a sheet, nor while tonight's island has the stage.
        if (sheets.length === 0 && islandStage === null) goTab(intent.tab);
        break;
      case 'interlude_skip':
        endInterlude();
        break;
      case 'control':
        onControl(intent.id);
        break;
      case 'sheet':
        onSheet(intent.action, intent.value);
        break;
      case 'page_read':
        onPageRead(intent);
        break;
      case 'setting':
        onSetting(intent.key, intent.on);
        break;
      case 'reminder_toggle':
        if (intent.on) switchRemindersOn({ hour: save.settings.reminders.hour, minute: save.settings.reminders.minute }, false);
        else switchRemindersOff();
        break;
      case 'reminder_time':
        setReminderTime(intent.time);
        break;
      case 'reminder_calendar':
        switchRemindersOn({ hour: save.settings.reminders.hour, minute: save.settings.reminders.minute }, false);
        break;
      case 'equip_glass':
        onEquipGlass(intent.id);
        break;
      case 'streak_chip':
        openRepair();
        break;
      case 'house':
        selectHouse(intent.house);
        break;
      case 'share_game': {
        // Asked again now: where no friend could open a link there is nothing to share, and More stops offering it.
        const link = platform.shareUrl('game_link');
        invalidate();
        if (link.url !== '' && sheets.length === 0) openShare('game_link', gameLinkText(link.url), link.portal);
        break;
      }
      case 'licences':
        toggleLicences();
        break;
      case 'install':
        void platform.promptInstall().then((accepted) => {
          if (destroyed) return;
          if (accepted) toast(TOASTS.installed);
          invalidate();
          publish();
        });
        break;
      case 'erase_progress':
        eraseProgress();
        break;
      case 'toast_action':
        if (state.toast) toasts.shift()?.run?.();
        break;
      case 'toast_dismiss':
        if (state.toast) toasts.shift();
        break;
      case 'debug':
        onDebug(intent.action);
        break;
    }
    publish();
  }

  // --- The page ------------------------------------------------------------------------------------------

  function pageHidden(): void {
    // Hidden again while a reload was awaited: the next time it comes to the front it asks anew.
    cancelReloadWait?.();
    cancelReloadWait = null;
    if (destroyed || hidden) return;
    hidden = true;
    hiddenAt = realNow();
    if (!ready) unseenSince ??= timers.now();
    session.visibleMs += Math.max(0, timers.now() - session.visibleSince);
    commitPlayTime();
    if (ready) {
      for (const slot of [tonightSlot, watchSlot]) {
        if (!slot) continue;
        saveLine(slot);
        abandon(slot, 'session_end');
      }
      stopGameplay();
      // A portal that is still answering: the session begins with what is known, before it ends.
      announceSession();
      track('session_end', {
        duration_s: Math.round(session.visibleMs / 1000),
        levels_completed: session.levelsCompleted,
        levels_started: session.levelsStarted,
      });
    }
    saves.flush();
    // A copy that another copy has saved over leaves the stored event log to that copy: after an
    // erase there, the log in storage is a new player's, and this one's history must not return.
    analytics.flush({ localLog: !saves.isStale() });
    view?.show('none');
  }

  function pageVisible(): void {
    if (destroyed || !hidden) return;
    if (saves.isStale()) {
      // Another copy of the game saved while this one was away: show the game as that copy left it.
      // Nothing else is done, so that the page which replaces this one starts its own session cleanly.
      port.reload();
      cancelReloadWait?.();
      cancelReloadWait = timers.after(() => {
        cancelReloadWait = null;
        comeToFront();
        tellStale();
      }, RELOAD_GRACE_MS);
      return;
    }
    comeToFront();
  }

  /** The page is in front and stays: time counts again, and whatever changed while it was away is caught up with. */
  function comeToFront(): void {
    if (destroyed || !hidden) return;
    hidden = false;
    endUnseen();
    const away = realNow() - hiddenAt;
    session.visibleSince = timers.now();
    lastTickAt = timers.now();
    active();
    if (!ready) return;

    if (!sessionAnnounced) {
      // In front for the first time with a board: the session this page load was counted as begins
      // here, however long the page waited in the background. It is not a second one.
      if (initSettled) announceSession();
    } else if (away > GAME.sessionGapMs) {
      let counted = { session: session.n + 1, daysSinceInstall: session.daysSinceInstall };
      saves.update((s) => {
        counted = noteSessionStart(s, clock.now());
      });
      session = newSession(counted.session, counted.daysSinceInstall);
      analytics.setSession(session.n);
      sendSessionStart('resume');
    }

    checkNight();
    if (tab === 'island' || islandStage !== null) {
      view?.show('island');
    } else if (shownSlot()) {
      view?.show('board');
    }
    invalidate();
    publish();
    offerRepair();
  }

  function reportError(message: string, where: string): void {
    if (destroyed || session.errors >= MAX_ERRORS_PER_SESSION) return;
    session.errors += 1;
    const firstLine = String(message).split('\n')[0] ?? '';
    track('error', { message: firstLine.slice(0, ERROR_MESSAGE_MAX), where });
  }

  // --- Wiring --------------------------------------------------------------------------------------------

  const unsubscribes: Array<() => void> = [];

  function start(gameView: GameView): void {
    if (view || destroyed) return;
    view = gameView;
    unsubscribes.push(
      gameView.on('ready', () => {
        viewReady = true;
        boot();
      }),
      gameView.on('first_move', onFirstMove),
      gameView.on('step', onStep),
      gameView.on('undo', onUndo),
      gameView.on('refused', onRefused),
      gameView.on('stuck', () => publish()),
      gameView.on('stranded', onStranded),
      gameView.on('complete', onComplete),
      gameView.on('celebrated', onCelebrated),
      gameView.on('house_lit', onHouseLit),
      gameView.on('house', (payload) => {
        active();
        selectHouse(payload.house);
      }),
    );

    // In the background: none of this may hold up the first board.
    void platform.init().then(() => {
      if (destroyed) return;
      initSettled = true;
      if (ready && !hidden) announceSession();
      // A portal hands its invite code over late. Before the first screen is chosen nothing needs
      // doing: choosing it reads the link.
      if (booted) followChallengeLink();
      // What can be shared is final only now: a portal's link comes with its SDK.
      invalidate();
      publish();
    });
    levels.prefetchWatch(ownWatch(false).key);
    // A friend's island that was begun waits in Night Watch: have its board ready as well.
    const kept = keptChallenge();
    if (kept) levels.prefetchWatch(kept.key);
  }

  function storageChanged(key: string | null): void {
    if (destroyed) return;
    // Only the save is shared between copies. null: the whole storage was cleared, which the store tells apart itself.
    if (key !== null && key !== GAME.storage.save) return;
    if (saves.isStale()) tellStale();
  }

  function linkChanged(): void {
    if (destroyed || !booted) return;
    followChallengeLink();
  }

  function destroy(): void {
    if (destroyed) return;
    commitPlayTime();
    // Torn down while a portal was still answering: the session that was played is still reported
    // as begun. One that nobody saw (the page never came to the front) is not.
    if (ready && !hidden) announceSession();
    saves.flush();
    cancelReloadWait?.();
    cancelReloadWait = null;
    destroyed = true;
    stopTicking();
    for (const unsubscribe of unsubscribes.splice(0)) unsubscribe();
    listeners.clear();
    view = null;
  }

  // Before the first board: tell the portal, keep the experiment arms, apply the saved settings, settle the streak.
  platform.loadingStart();
  if (JSON.stringify(save.ab) !== JSON.stringify(deps.assignments)) {
    saves.update((s) => {
      s.ab = { ...deps.assignments };
    });
  }
  applySettings();
  syncReminders();
  const context: Record<string, string> = { app_version: GAME.version, platform: platform.id };
  for (const [key, variant] of Object.entries(config.variants)) context[`ab_${key}`] = variant;
  analytics.setContext(context);
  settleStreak();

  platform.onMuteChange((muted) => {
    portalMuted = muted;
    applySettings();
  });
  platform.onInstallAvailable(() => {
    invalidate();
    publish();
  });
  saves.onStale(tellStale);
  unsubscribes.push(reminders.onChange(remindersChanged));
  platform.onUpdateReady((apply) => {
    toast(TOASTS.updateReady, {
      label: TOASTS.updateAction,
      run: () => {
        commitPlayTime();
        saves.flush();
        apply();
      },
    });
  });

  const stopTicking = timers.every(tick, TICK_MS);
  if (debugMode) refreshDebug();
  state = compose();

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch,
    start,
    shortcut(key: Shortcut): void {
      if (destroyed || !ready || !viewReady) return;
      active();
      onControl(key, 'key');
      publish();
    },
    pageHidden,
    pageVisible,
    storageChanged,
    linkChanged,
    reportError,
    testApi,
    destroy,
  };
}
