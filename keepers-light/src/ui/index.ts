import { render } from 'lit-html';
import type { AppState, CreateUi, Intent, Sheet, SheetAction, TabId } from '../app/state';
import { liveStep, spokenIn } from './lib/announce';
import { fitInPlace, focusableIn, startShows, trapTab, watchHalfVisible } from './lib/dom';
import { stepHouse } from './lib/format';
import { createStepRunner, systemReducesMotion } from './lib/guard';
import { coarseMainPointer, trackInput } from './lib/inputKind';
import { interludeKey } from './lib/interlude';
import {
  besideBody,
  besideClose,
  bodyPartOf,
  coveredFoot,
  coverOfBody,
  fitsUnderHead,
  islandToastSpot,
  laidOutBox,
  NOTICE_ROOM,
  noticeStays,
  playToastSpot,
  raisedByRoom,
  roomUnderToast,
  sheetToastSpot,
  sheetToastTop,
  STAGE_TOP,
  TOAST_CLEAR,
  TOAST_TOP,
  toastSpotStyle,
  topWithin,
  withoutRoom,
} from './lib/notice';
import type { Box, ToastSpot } from './lib/notice';
import { popoverAfterState, popoverAfterTap } from './lib/popover';
import { pageReadId, Stopwatch, VisitLog } from './lib/reading';
import type { ReadReport } from './lib/reading';
import { gainedItsNote, lostItsFocus, sheetKey, sheetStep } from './lib/sheets';
import { isClockTime, msUntilNextPuzzleTextChanges } from './lib/time';
import { ENTRY_QUIET_MS, entryStep, fieldEvent, NO_ENTRY, sentTime, shownAfter } from './lib/timeEntry';
import type { Entry, FieldEvent } from './lib/timeEntry';
import { toastClock } from './lib/toastClock';
import { buildShell } from './shell';
import { headerView, tabsView } from './view/chrome';
import { expandedKey } from './view/context';
import type { CardScope, Handlers, LocalState } from './view/context';
import { islandBelowView } from './view/island';
import { journalView } from './view/journal';
import { moreView } from './view/more';
import { layerView } from './view/overlay';
import { pageLabelId } from './view/parts';
import { coverView, hudView, playBelowView } from './view/play';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/controls.css';
import './styles/journal.css';
import './styles/more.css';
import './styles/overlay.css';

const STAGE_LABELS = {
  board:
    'Puzzle board. Use the arrow keys or W, A, S and D to draw one line from the keeper over every tile. Z or Backspace steps back, R restarts, H shows a hint.',
  island: 'Map of the island. Use the Previous lit house and Next lit house buttons below the map to visit each lit house.',
} as const;

/** A tap that was already on its way when a sheet slid in must not dismiss it. */
const SCRIM_GUARD_MS = 300;
/** A double tap on "Erase progress" must not land on the "Erase" that takes its place. */
const ERASE_GUARD_MS = 400;
/** How long a closed sheet stays drawn while it fades (matches the CSS). */
const SHEET_LEAVE_MS = 180;
/** A focus that follows a press this soon came from the press (a tap or a click), not from the keyboard. */
const PRESS_FOCUS_MS = 800;

type SimpleIntent = Extract<Intent['type'], 'reminder_calendar' | 'install' | 'share_game' | 'licences' | 'toast_action' | 'toast_dismiss'>;
const SIMPLE_INTENTS: ReadonlySet<string> = new Set<SimpleIntent>([
  'reminder_calendar',
  'install',
  'share_game',
  'licences',
  'toast_action',
  'toast_dismiss',
]);

const BODY_CLASSES = { highContrast: 'hc', largeText: 'large-text', reduceMotion: 'reduce-motion' } as const;

/** The reading of the page a sheet shows, timed while the sheet is on top and the page in front. */
interface SheetRead {
  id: string;
  source: 'reward';
  watch: Stopwatch;
  expanded: boolean;
}

/**
 * A sheet the share sheet lies over. It is still open: its page is not being read meanwhile (the
 * stopwatch is stopped, nothing is reported), what was unfolded in it stays unfolded, and when it
 * is on top again it is as it was left, with the keyboard on the button that opened the share sheet.
 */
interface CoveredSheet {
  key: string;
  read: SheetRead | null;
  opener: SheetAction | null;
  /** How far its body was scrolled, CSS px. */
  scrollTop: number;
}

/** The page a sheet shows, if any: what to report as read when the sheet closes. Only tonight's done sheet carries one. */
function sheetReading(sheet: Sheet): { id: string; source: 'reward' } | null {
  if (sheet.kind === 'daily_done' && sheet.page !== null) return { id: pageReadId(sheet.page.n), source: 'reward' };
  return null;
}

function isStageTab(tab: TabId): tab is LocalState['stageTab'] {
  return tab !== 'journal' && tab !== 'more';
}

function dataOf(event: Event, name: string): string {
  return (event.currentTarget as HTMLElement).dataset[name] ?? '';
}

/**
 * The whole interface around the canvas: a pure view of the store's AppState. It keeps no game
 * state, reads no service, and reports everything the player does through `dispatch`.
 */
export const createUi: CreateUi = (root, store, dispatch) => {
  const shell = buildShell(root);
  /** The kind of the player's last input: every focus the interface moves goes through it (./lib/inputKind). */
  const input = trackInput(window, shell.el, coarseMainPointer(window));
  const local: LocalState = {
    expanded: new Set(),
    streakOpen: false,
    eraseArmed: false,
    debugOpen: false,
    promptTime: '',
    stageTab: 'tonight',
    sheetLeaving: false,
    sheetEntrance: false,
    litRose: false,
    nowMs: Date.now(),
  };

  let state = store.getState();
  let destroyed = false;
  let frame = 0;

  /** The room the scrolling tab on screen was last given under a notice that stays, in px. */
  let noticeRoom = 0;
  /** Where the stage began below the top of the layer when last measured, in px (-1: not yet). */
  let stageTop = -1;
  /** The place the toast row was last given beyond its class (see ToastSpot). */
  let toastSpot: ToastSpot = {};
  let doneTimer = 0;
  let eraseArmedAt = 0;
  /** When the last press anywhere began (performance.now()), -Infinity before the first. */
  let pressedAt = Number.NEGATIVE_INFINITY;
  /** More's reminder time field: the entry in it, the field while one waits, and its quiet clock (./lib/timeEntry). */
  let timeEntry: Entry = NO_ENTRY;
  let timeField: HTMLInputElement | null = null;
  let timeQuiet = 0;

  let openSheetKey: string | null = null;
  let shownSheet: Sheet | null = null;
  let sheetOpenedAt = 0;
  let sheetLeaveTimer = 0;
  let sheetRead: SheetRead | null = null;
  let beneath: CoveredSheet | null = null;
  /** The sheet button pressed last: the one that opened the share sheet, when one opens next. */
  let lastSheetAction: SheetAction | null = null;
  let returnFocus: Element | null = null;
  let focusSheet = false;
  /** The sheet button that takes the focus next, where that is not the one marked for it. */
  let sheetFocus: string | null = null;
  /** Where to scroll the sheet's body once it is drawn again, CSS px (past the end: to its end). */
  let sheetScroll: number | null = null;
  let restoreFocus = false;
  /** The island after tonight's win has just begun: its skip layer takes the focus once drawn. */
  let focusSkip = false;
  /** The island has just given way: if no sheet took the focus from its skip layer, the stage does. */
  let skipLeft = false;
  /** The key that skipped the island, while it is held: its repeats must not press what comes next. */
  let skipKey: string | null = null;
  /** The lit lanterns count last drawn; null between boards. */
  let shownLit: number | null = null;
  /** A selector inside the interface to focus after the next render, when the focused control was replaced. */
  let focusAfterRender: string | null = null;

  /** The journal element to bring into view when the tab is next drawn: an id, or the newest page. */
  let journalScroll: string | 'newest' | null = null;
  /** The page whose heading takes the keyboard focus once the Journal is drawn ("Read page N"). */
  let journalFocus: number | null = null;
  /** The state the live region was last brought in line with. */
  let drawn: AppState | null = null;
  let liveFrame = 0;
  let appliedLook: AppState['look'] | null = null;
  let stageLabel = '';
  let stageCovered = false;

  const visits = new VisitLog();
  const cardSource = new Map<string, 'journal' | 'discovery'>();

  const now = (): number => performance.now();
  // The CSS stops every transition under the system's setting too, so a closing sheet has no fade to wait for.
  const reducedMotion = (): boolean => state.look.reduceMotion || systemReducesMotion(window);
  /** Each step of a reaction to the state, and of a draw, runs on its own (see ./lib/guard). */
  const step = createStepRunner();

  const schedule = (): void => {
    if (frame === 0 && !destroyed) frame = requestAnimationFrame(renderNow);
  };

  const visitIntent = (report: ReadReport): Intent => ({
    type: 'page_read',
    id: report.id,
    readMs: report.readMs,
    expanded: report.expanded,
    source: cardSource.get(report.id) ?? 'journal',
  });

  /**
   * Intents that arise while the store is telling us about a change are sent just after, so the
   * app is never asked to change state in the middle of announcing a change.
   */
  const dispatchSoon = (intent: Intent): void => {
    queueMicrotask(() => {
      if (!destroyed) dispatch(intent);
    });
  };

  const watcher = watchHalfVisible(shell.journal, (el, visible) => {
    const id = el.dataset.readId;
    if (id === undefined) return;
    cardSource.set(id, el.dataset.readSource === 'discovery' ? 'discovery' : 'journal');
    const report = visits.setInView(id, visible, local.expanded.has(expandedKey('journal', id)), now());
    if (report) dispatch(visitIntent(report));
  });

  // --- What the player does -------------------------------------------------------------------------

  /**
   * An entry in More's reminder time field is finished: its time, if it holds one, goes to the
   * app, and the field shows the kept time where it holds something else: a clear, or a time that
   * was not kept (a copy that another copy has saved over keeps none). lit-html sets `.value` again
   * only when the state's time changes, so the field is put right here, from the state that
   * dispatch has just published.
   */
  const finishTimeEntry = (field: HTMLInputElement): void => {
    const time = sentTime(field.value);
    if (time !== null) dispatch({ type: 'reminder_time', time });
    const shown = shownAfter(field.value, state.more.reminder?.time ?? null);
    if (shown !== null) field.value = shown;
  };

  /** Something happened at More's reminder time field: one entry is one change (./lib/timeEntry). */
  const onTimeField = (field: HTMLInputElement, happened: FieldEvent): void => {
    const next = entryStep(timeEntry, happened);
    timeEntry = next.entry;
    const waiting = next.entry.pending ? field : null;
    // Heard only while an entry waits: a beforeunload listener keeps a page out of Firefox's
    // back-forward cache.
    if (waiting !== null && timeField === null) window.addEventListener('beforeunload', onLeaving, true);
    if (waiting === null && timeField !== null) window.removeEventListener('beforeunload', onLeaving, true);
    timeField = waiting;
    if (next.clock !== 'keep') {
      window.clearTimeout(timeQuiet);
      timeQuiet = 0;
    }
    if (next.clock === 'restart') {
      timeQuiet = window.setTimeout(() => {
        timeQuiet = 0;
        onTimeField(field, { kind: 'quiet' });
      }, ENTRY_QUIET_MS);
    }
    if (next.finish) finishTimeEntry(field);
  };

  const on: Handlers = {
    tab: (event) => dispatch({ type: 'tab', tab: dataOf(event, 'tab') as TabId }),
    control: (event) => {
      const control = [...state.play.controls, ...(state.play.locked ? [state.play.locked.action] : [])].find(
        (item) => item.id === dataOf(event, 'control'),
      );
      if (control && !control.disabled) dispatch({ type: 'control', id: control.id });
    },
    streak: () => {
      const wasOpen = local.streakOpen;
      // The app hears of the tap first: when it answers with a sheet, the sheet is the answer.
      if (!wasOpen) dispatch({ type: 'streak_chip' });
      local.streakOpen = popoverAfterTap(wasOpen, state.sheet !== null);
      schedule();
    },
    toggleCard: (event) => {
      const scope = dataOf(event, 'scope') as CardScope;
      const id = dataOf(event, 'card');
      const key = expandedKey(scope, id);
      const open = !local.expanded.has(key);
      if (open) local.expanded.add(key);
      else local.expanded.delete(key);
      if (scope === 'journal') visits.setExpanded(id, open);
      else if (open && sheetRead !== null) sheetRead.expanded = true;
      schedule();
    },
    sheetAction: (event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-action]') : null;
      const sheet = state.sheet;
      if (target === null || sheet === null) return;
      const action = target.dataset.action as SheetAction;
      let value = target.dataset.value;
      if (sheet.kind === 'reminder_prompt' && action === 'primary') {
        value = isClockTime(local.promptTime) ? local.promptTime : sheet.defaultTime;
      }
      lastSheetAction = action;
      dispatch(value === undefined ? { type: 'sheet', action } : { type: 'sheet', action, value });
    },
    scrim: () => {
      if (state.sheet !== null && now() - sheetOpenedAt >= SCRIM_GUARD_MS) dispatch({ type: 'sheet', action: 'dismiss' });
    },
    promptTime: (event) => {
      local.promptTime = (event.currentTarget as HTMLInputElement).value;
    },
    selectAll: (event) => {
      const field = event.currentTarget as HTMLTextAreaElement;
      field.select();
      // A phone's Safari selects nothing with select() alone.
      field.setSelectionRange(0, field.value.length);
      // Reached with the keyboard, the text shows from its start, below a toast that rests over the
      // body. The browser's own scrolling brings a field taller than the body in by its end. A press
      // lands where the player sees the field, and nothing moves under the finger.
      const body = field.closest<HTMLElement>('.sheet__body');
      if (event.type !== 'focus' || body === null || now() - pressedAt < PRESS_FOCUS_MS) return;
      const view = body.getBoundingClientRect();
      if (!startShows(field.getBoundingClientRect().top, view.top, view.bottom, toastSpot.cover ?? 0)) field.scrollIntoView({ block: 'start', inline: 'nearest' });
    },
    houseStep: (event) => {
      const delta = dataOf(event, 'step') === '-1' ? -1 : 1;
      const house = stepHouse(state.island.selected?.house ?? null, state.island.season.lit, delta);
      if (house !== null) dispatch({ type: 'house', house });
    },
    houseClose: () => dispatch({ type: 'house', house: null }),
    readPage: (event) => {
      const page = Number(dataOf(event, 'page'));
      journalScroll = `kl-journal-${pageReadId(page)}`;
      journalFocus = page;
      dispatch({ type: 'tab', tab: 'journal' });
    },
    glass: (event) => {
      const glass = state.more.glasses.find((item) => item.id === dataOf(event, 'glass'));
      if (glass && glass.owned && !glass.equipped) dispatch({ type: 'equip_glass', id: glass.id });
    },
    setting: (event) => {
      const toggle = state.more.toggles.find((item) => item.key === dataOf(event, 'key'));
      if (toggle) dispatch({ type: 'setting', key: toggle.key, on: !toggle.on });
    },
    reminderToggle: () => {
      if (state.more.reminder) dispatch({ type: 'reminder_toggle', on: !state.more.reminder.enabled });
    },
    reminderTime: (event) => {
      const happened = fieldEvent(event);
      if (happened !== null) onTimeField(event.currentTarget as HTMLInputElement, happened);
    },
    simple: (event) => {
      const type = dataOf(event, 'intent');
      if (SIMPLE_INTENTS.has(type)) dispatch({ type: type as SimpleIntent });
    },
    eraseArm: () => {
      if (!local.eraseArmed) {
        local.eraseArmed = true;
        eraseArmedAt = now();
        schedule();
      } else if (now() - eraseArmedAt >= ERASE_GUARD_MS) {
        local.eraseArmed = false;
        dispatch({ type: 'erase_progress' });
        schedule();
      }
    },
    eraseCancel: () => {
      local.eraseArmed = false;
      focusAfterRender = '[data-erase]';
      schedule();
    },
    debugToggle: () => {
      local.debugOpen = !local.debugOpen;
      schedule();
    },
    debugAction: (event) => dispatch({ type: 'debug', action: dataOf(event, 'debug') as Extract<Intent, { type: 'debug' }>['action'] }),
    interludeSkip: () => {
      if (state.interlude !== null) dispatch({ type: 'interlude_skip' });
    },
  };

  // --- Reacting to state ----------------------------------------------------------------------------

  /** A passing toast's time is up: it goes. Timed from when it is shown, also when the one before it was withdrawn. */
  const toastTimes = toastClock(
    { set: (run, ms) => window.setTimeout(run, ms), clear: (handle) => window.clearTimeout(handle) },
    () => (destroyed ? null : (state.toast?.id ?? null)),
    () => dispatch({ type: 'toast_dismiss' }),
  );

  /** A sheet with a page is over and done with: say how long the page was in front of the player. */
  const reportSheetReading = (read: SheetRead | null): void => {
    if (read === null) return;
    dispatchSoon({ type: 'page_read', id: read.id, readMs: Math.round(read.watch.elapsed(now())), expanded: read.expanded, source: read.source });
  };

  const syncSheet = (next: AppState): void => {
    const key = sheetKey(next.sheet);
    const before = shownSheet;
    if (next.sheet !== null) shownSheet = next.sheet;
    const step = sheetStep(openSheetKey, key, beneath?.key ?? null);
    if (step === 'stay') {
      if (lostItsFocus(before, next.sheet)) focusSheet = true;
      if (gainedItsNote(before, next.sheet)) sheetScroll = Number.MAX_SAFE_INTEGER;
      return;
    }
    const t = now();
    window.clearTimeout(sheetLeaveTimer);
    sheetLeaveTimer = 0;
    local.sheetLeaving = false;
    sheetFocus = null;
    sheetScroll = null;

    if (step === 'cover' && openSheetKey !== null) {
      sheetRead?.watch.stop(t);
      beneath = {
        key: openSheetKey,
        read: sheetRead,
        opener: lastSheetAction,
        scrollTop: shell.layer.querySelector<HTMLElement>('.sheet__body')?.scrollTop ?? 0,
      };
      sheetRead = null;
    } else if (step === 'uncover' && beneath !== null) {
      // As it was left: its stars and its season bar have had their entrance.
      local.sheetEntrance = false;
      sheetRead = beneath.read;
      if (document.visibilityState !== 'hidden') sheetRead?.watch.start(t);
      if (beneath.opener !== null) sheetFocus = `[data-action="${beneath.opener}"]`;
      sheetScroll = beneath.scrollTop;
      beneath = null;
    } else {
      reportSheetReading(sheetRead);
      reportSheetReading(beneath?.read ?? null);
      sheetRead = null;
      beneath = null;
      local.sheetEntrance = next.sheet !== null;
      for (const item of [...local.expanded]) if (item.startsWith('sheet:')) local.expanded.delete(item);
      const reading = next.sheet === null ? null : sheetReading(next.sheet);
      if (reading !== null) {
        sheetRead = { ...reading, watch: new Stopwatch(), expanded: false };
        if (document.visibilityState !== 'hidden') sheetRead.watch.start(t);
      }
    }

    if (next.sheet !== null) {
      // A sheet that follows another at once inherits the place the focus should go back to.
      if (openSheetKey === null && !restoreFocus) returnFocus = document.activeElement;
      sheetOpenedAt = t;
      local.promptTime = next.sheet.kind === 'reminder_prompt' ? next.sheet.defaultTime : '';
      focusSheet = true;
      restoreFocus = false;
    } else {
      restoreFocus = true;
      if (reducedMotion()) {
        shownSheet = null;
      } else {
        local.sheetLeaving = true;
        sheetLeaveTimer = window.setTimeout(() => {
          sheetLeaveTimer = 0;
          local.sheetLeaving = false;
          shownSheet = null;
          schedule();
        }, SHEET_LEAVE_MS);
      }
    }
    openSheetKey = key;
  };

  const leaveJournal = (): void => {
    for (const report of visits.clear(now())) dispatchSoon(visitIntent(report));
    watcher.sync([]);
  };

  /** Keep the keyboard's place when the house card replaces the panel under it, or goes away. */
  const followHouseCard = (next: AppState, previous: AppState): void => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !shell.below.contains(active)) return;
    if (previous.island.selected === null && next.island.selected !== null && active.dataset.step !== undefined) {
      focusAfterRender = `.house [data-step="${active.dataset.step}"]`;
    } else if (previous.island.selected !== null && next.island.selected === null && active.closest('.house') !== null) {
      focusAfterRender = '.island__head [data-step="1"]';
    }
  };

  const onState = (next: AppState, previous: AppState | null): void => {
    state = next;
    step('toast', () => toastTimes.follow(next.toast));
    step('sheet', () => syncSheet(next));
    const tabChanged = previous === null || previous.tab !== next.tab;
    if (tabChanged) {
      step('tab', () => {
        if (previous?.tab === 'journal') leaveJournal();
        if (next.tab === 'journal') journalScroll ??= 'newest';
        else journalFocus = null;
        local.eraseArmed = false;
      });
    }
    step('popover', () => {
      local.streakOpen = popoverAfterState(local.streakOpen, {
        sheetOpen: next.sheet !== null,
        tabChanged,
        hasStreak: next.header.streak !== null,
      });
    });
    if (previous !== null) step('house card', () => followHouseCard(next, previous));
    step('interlude', () => {
      const was = previous?.interlude ?? null;
      if (was === null && next.interlude !== null) focusSkip = true;
      if (was !== null && next.interlude === null) {
        focusSkip = false;
        skipLeft = true;
      }
    });
    // Whatever a step above did, the interface is drawn again.
    schedule();
  };

  // --- Drawing --------------------------------------------------------------------------------------

  const applyLook = (look: AppState['look']): void => {
    if (appliedLook !== null && appliedLook.highContrast === look.highContrast && appliedLook.largeText === look.largeText
      && appliedLook.reduceMotion === look.reduceMotion && appliedLook.glassCss === look.glassCss) return;
    appliedLook = look;
    const body = document.body;
    body.classList.toggle(BODY_CLASSES.highContrast, look.highContrast);
    body.classList.toggle(BODY_CLASSES.largeText, look.largeText);
    body.classList.toggle(BODY_CLASSES.reduceMotion, look.reduceMotion);
    body.style.setProperty('--glass', look.glassCss);
  };

  const syncDoneTimer = (): void => {
    window.clearTimeout(doneTimer);
    doneTimer = 0;
    const done = state.play.done;
    if (done === null || state.play.result !== null || !isStageTab(state.tab) || state.tab === 'island') return;
    const wait = msUntilNextPuzzleTextChanges(done.nextAtMs, Date.now());
    // A little past the minute, so the redraw lands after the text is due to change.
    if (wait !== null) doneTimer = window.setTimeout(schedule, wait + 250);
  };

  const scrollJournal = (): void => {
    if (journalScroll === null) return;
    const target = journalScroll === 'newest'
      ? shell.journal.querySelector<HTMLElement>('.journal__pages .page:last-child')
      : shell.journal.querySelector<HTMLElement>(`#${journalScroll}`);
    journalScroll = null;
    if (target === null) {
      shell.journal.scrollTop = 0;
      return;
    }
    const gap = target.getBoundingClientRect().top - shell.journal.getBoundingClientRect().top;
    shell.journal.scrollTop += gap - 12;
  };

  /**
   * "Read page N" took the player to the Journal: the keyboard goes with them, to that page's
   * heading, instead of being left on a button that is no longer on screen.
   */
  const focusJournalPage = (): boolean => {
    if (journalFocus === null) return false;
    const heading = shell.journal.querySelector<HTMLElement>(`#${pageLabelId('journal', pageReadId(journalFocus))}`);
    journalFocus = null;
    // A page that is not in the journal (yet) still leaves the keyboard in the Journal, at its top.
    const target = heading ?? shell.journal;
    input.moveFocus(target, { preventScroll: true });
    return document.activeElement === target;
  };

  /** Where the keyboard goes when a sheet has closed: back to what opened it, or to the screen behind it. */
  const focusBehindSheet = (opener: Element | null): void => {
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body && focusableIn(shell.frame).includes(opener)) {
      input.moveFocus(opener, { preventScroll: true });
    } else if (isStageTab(state.tab)) {
      input.moveFocus(shell.stage, { preventScroll: true });
    } else {
      const current = shell.tabs.querySelector<HTMLElement>('.is-current');
      if (current !== null) input.moveFocus(current, { preventScroll: true });
    }
  };

  /** The island after tonight's win: its skip layer holds the keyboard until it gives way to the sheet. */
  const focusInterlude = (): void => {
    if (focusSkip) {
      const skip = shell.layer.querySelector<HTMLElement>('[data-interlude-skip]');
      if (skip !== null) input.moveFocus(skip, { preventScroll: true });
      // Focus cannot land while the interface is still hidden; try again at the next draw.
      if (skip !== null && document.activeElement === skip) focusSkip = false;
    }
    if (skipLeft) {
      skipLeft = false;
      const active = document.activeElement;
      if (state.sheet === null && (active === null || active === document.body || !active.isConnected)) focusBehindSheet(null);
    }
  };

  const moveFocus = (): void => {
    focusInterlude();
    const dialog = shell.layer.querySelector<HTMLElement>('.sheet');
    if (focusSheet && dialog !== null) {
      const button = (sheetFocus === null ? null : dialog.querySelector<HTMLElement>(sheetFocus)) ?? dialog.querySelector<HTMLElement>('[data-autofocus]');
      input.moveFocus(button ?? dialog, { preventScroll: true });
      // Focus cannot land while the interface is still hidden (before the first board); try again then.
      if (dialog.contains(document.activeElement)) {
        focusSheet = false;
        sheetFocus = null;
      }
    }
    const onPage = state.sheet === null && state.tab === 'journal' && focusJournalPage();
    if (restoreFocus) {
      restoreFocus = false;
      const opener = returnFocus;
      returnFocus = null;
      // A sheet that sent the player to a journal page has its focus there already.
      if (!onPage) focusBehindSheet(opener);
    }
    if (focusAfterRender !== null) {
      const target = shell.el.querySelector<HTMLElement>(focusAfterRender);
      if (target !== null) input.moveFocus(target, { preventScroll: true });
      focusAfterRender = null;
    }
  };

  /**
   * A notice that stays covers the foot of the scrolling tab on screen: the tab is told how much
   * (the notice wraps differently with the width and the text size, so it is measured as drawn).
   * The row the notice stands in is measured, not the notice itself, which moves while it appears.
   */
  const syncNoticeRoom = (): void => {
    const view = state.tab === 'journal' ? shell.journal : state.tab === 'more' ? shell.more : null;
    const row = view !== null && noticeStays(state.toast) ? shell.layer.querySelector('.toasts') : null;
    // Moved to the top by an open sheet, the notice covers nothing of the view, which cannot be
    // reached meanwhile either: the view keeps its room, and with it the place it was scrolled to.
    if (row !== null && row.classList.contains(TOAST_TOP)) return;
    const room = view !== null && row !== null ? coveredFoot(view.getBoundingClientRect(), row.getBoundingClientRect()) : 0;
    if (room === noticeRoom) return;
    noticeRoom = room;
    shell.el.style.setProperty(NOTICE_ROOM, `${room}px`);
  };

  /**
   * While a lit board shows its result, the toast rests at the top of the stage (see toastPlace):
   * where that is depends on the header, which wraps with the width and the text size, so it is
   * measured as drawn.
   */
  const syncStageTop = (): void => {
    const row = shell.layer.querySelector('.toasts');
    if (row === null || !row.classList.contains(TOAST_CLEAR)) return;
    const top = topWithin(shell.layer.getBoundingClientRect(), shell.stage.getBoundingClientRect());
    if (top === stageTop) return;
    stageTop = top;
    shell.el.style.setProperty(STAGE_TOP, `${top}px`);
  };

  const setToastSpot = (spot: ToastSpot): void => {
    const before = new Map(toastSpotStyle(toastSpot));
    for (const [property, value] of toastSpotStyle(spot)) {
      if (before.get(property) === value) continue;
      if (value === null) shell.el.style.removeProperty(property);
      else shell.el.style.setProperty(property, value);
    }
    toastSpot = spot;
  };

  /** An element's box as laid out, in the px of the layer the toast is drawn in (see laidOutBox). */
  const inLayer = (element: HTMLElement): Box | null => {
    const parentOf = (node: HTMLElement): HTMLElement | null => (node.offsetParent instanceof HTMLElement ? node.offsetParent : null);
    const box = laidOutBox(element, shell.el, parentOf);
    const layer = laidOutBox(shell.layer, shell.el, parentOf);
    if (box === null || layer === null) return null;
    return { left: box.left - layer.left, right: box.right - layer.left, top: box.top - layer.top, bottom: box.bottom - layer.top };
  };

  /**
   * While a sheet is open: where the toast rests at the top, and whether the sheet's head reaches
   * into that place (sheetToastSpot). Read from the layout, not from the boxes on screen, which
   * an opening sheet's rise still moves. The room the body was given stays while the place is
   * measured: taking it away would shorten the body, and the browser would pull back a body the
   * player had scrolled to its end. The sheet is measured as it is and read as it would be without
   * the room (withoutRoom), so the body moves only when the room itself changes.
   */
  const spotOverSheet = (row: HTMLElement): ToastSpot => {
    const sheet = shell.layer.querySelector<HTMLElement>('.sheet-layer:not(.is-leaving) .sheet');
    const head = sheet?.querySelector<HTMLElement>('.sheet__head') ?? null;
    const close = sheet?.querySelector<HTMLElement>('.sheet__close') ?? null;
    const body = sheet?.querySelector<HTMLElement>('.sheet__body') ?? null;
    const foot = sheet?.querySelector<HTMLElement>('.sheet__foot') ?? null;
    if (head === null || close === null) return {};
    const given = body === null ? 0 : (toastSpot.room ?? 0);
    // Where the row rests unmoved; what it gave the body stays.
    const kept = bodyPartOf(toastSpot);
    setToastSpot(kept);
    const place = inLayer(row);
    const headBox = inLayer(head);
    const closeBox = inLayer(close);
    const bodyBox = body === null ? null : inLayer(body);
    if (place === null || headBox === null || closeBox === null) return {};
    // Each control's place, as the body is scrolled to its top: the same within the sheet, whether it is rising or not.
    const bodyRect = body?.getBoundingClientRect() ?? null;
    const tops = body === null || bodyBox === null || bodyRect === null
      ? []
      : focusableIn(body).map((control) => bodyBox.top + control.getBoundingClientRect().top - bodyRect.top + body.scrollTop);
    const footBox = foot === null ? null : inLayer(foot);
    const raised = body === null || bodyBox === null ? 0 : raisedByRoom(given, body, besideBody(bodyBox, footBox));
    const bare = withoutRoom({ head: headBox, close: closeBox, body: bodyBox, controlTops: tops }, given, raised);
    const width = shell.layer.clientWidth;
    const spot = sheetToastSpot(width, place, bare.head, bare.close, bare.body);
    if (spot.top === undefined || body === null || bare.body === null) return spot;
    // Under the head the toast is as wide as the body, and may fold over more lines.
    setToastSpot({ ...spot, ...kept });
    const height = row.offsetHeight;
    if (!fitsUnderHead(spot.top, height, bare.body)) return besideClose(width, bare.close);
    const room = roomUnderToast(spot.top + height, bare.controlTops);
    // The room makes the sheet taller, up to its full height, and so raises its head: the toast
    // goes up with it, and so does what lies under it, so the room is still enough.
    if (room !== given) setToastSpot({ ...spot, ...(room > 0 ? { room } : {}) });
    const headNow = room === given ? headBox : inLayer(head);
    const bodyNow = room === given ? bodyBox : inLayer(body);
    const top = room === 0 || headNow === null ? spot.top : sheetToastTop(headNow);
    const cover = coverOfBody(top + height, (bodyNow ?? bare.body).top);
    return { ...spot, top, ...(room > 0 ? { room } : {}), cover };
  };

  /** On a play tab: where the toast rests over the caption, or beside the board (playToastSpot). */
  const spotOnPlayTab = (row: HTMLElement): ToastSpot => {
    const controls = shell.below.querySelector<HTMLElement>('.controls');
    if (controls === null) return {};
    // Measured at the width it has by default.
    if (toastSpot.width !== undefined) setToastSpot({});
    const layer = inLayer(shell.layer);
    const header = inLayer(shell.header);
    const stage = inLayer(shell.stage);
    const controlsBox = inLayer(controls);
    if (layer === null || header === null || stage === null || controlsBox === null) return {};
    const hud = shell.hud.offsetHeight > 0 ? inLayer(shell.hud) : null;
    // Only a lit board has a result: nothing more is read while a line is being drawn.
    const resultEl = shell.below.querySelector<HTMLElement>('.caption--result');
    const result = resultEl === null ? null : inLayer(resultEl);
    const layout = { layer, header, stage, hud, controls: controlsBox, result };
    const height = row.offsetHeight;
    const spot = playToastSpot(layout, height);
    if (spot.width === undefined || result === null) return spot;
    // Across the stage it folds over fewer lines: whether it then ends above the result is seen as drawn.
    setToastSpot(spot);
    return playToastSpot(layout, height, row.offsetHeight);
  };

  /** On the Island tab: at the top of the map, clear of the panel and the house card (islandToastSpot). */
  const spotOnIsland = (row: HTMLElement): ToastSpot => {
    const panel = shell.below.querySelector<HTMLElement>('.island');
    if (panel === null) return {};
    // Measured at the width it has by default.
    if (toastSpot.width !== undefined) setToastSpot({});
    const layer = inLayer(shell.layer);
    const header = inLayer(shell.header);
    const stage = inLayer(shell.stage);
    const panelBox = inLayer(panel);
    if (layer === null || header === null || stage === null || panelBox === null) return {};
    // A card on a tall screen lies over the panel and may grow above it.
    const card = panel.querySelector<HTMLElement>('.house');
    const cardBox = card === null ? null : inLayer(card);
    const top = Math.min(panelBox.top, cardBox?.top ?? panelBox.top);
    return islandToastSpot({ layer, header, stage, panel: { ...panelBox, top } }, row.offsetHeight);
  };

  /**
   * The toast's place beyond its class (ToastSpot), measured as drawn whenever a toast is shown:
   * over an open sheet, on the play tabs and on the Island tab. While a sheet leaves, its body
   * keeps the room it was given, so that what it shows does not jump as it fades.
   */
  const syncToastSpot = (): void => {
    const row = shell.layer.querySelector<HTMLElement>('.toasts');
    if (row !== null && state.toast !== null && row.classList.contains(TOAST_TOP)) {
      setToastSpot(spotOverSheet(row));
      return;
    }
    const onPlayTab = state.tab === 'tonight' || state.tab === 'watch';
    const shown = row !== null && state.toast !== null;
    const spot = !shown ? {} : onPlayTab ? spotOnPlayTab(row) : state.tab === 'island' ? spotOnIsland(row) : {};
    const leaving = shell.layer.querySelector('.sheet-layer.is-leaving') !== null;
    setToastSpot(leaving && toastSpot.room !== undefined ? { ...spot, room: toastSpot.room } : spot);
  };

  /** Bring the live region in line with the state just drawn. */
  const announce = (s: AppState): void => {
    const change = liveStep(drawn, s);
    drawn = s;
    if (change === 'keep') return;
    const words = spokenIn(s);
    cancelAnimationFrame(liveFrame);
    liveFrame = 0;
    shell.live.textContent = change === 'say' ? words : '';
    if (change === 'repeat') {
      liveFrame = requestAnimationFrame(() => {
        liveFrame = 0;
        if (!destroyed) shell.live.textContent = words;
      });
    }
  };

  function renderNow(): void {
    frame = 0;
    if (destroyed) return;
    const s = state;
    local.nowMs = Date.now();
    if (isStageTab(s.tab)) local.stageTab = s.tab;
    const panel = local.stageTab === 'island' ? 'island' : 'board';

    applyLook(s.look);
    shell.el.classList.toggle('is-ready', s.ready);
    shell.el.classList.toggle('is-bare', s.bare === true);
    shell.el.classList.toggle('is-debug', s.debug !== null);
    shell.el.dataset.view = s.tab;
    shell.play.dataset.panel = panel;
    shell.play.classList.toggle('is-away', !isStageTab(s.tab));
    shell.journal.hidden = s.tab !== 'journal';
    shell.more.hidden = s.tab !== 'more';
    shell.frame.inert = s.sheet !== null;
    if (stageLabel !== STAGE_LABELS[panel]) {
      stageLabel = STAGE_LABELS[panel];
      shell.stage.setAttribute('aria-label', stageLabel);
    }

    // Under the "Night Watch is closed" message there is no board to reach.
    const covered = s.tab === 'watch' && s.play.locked !== null;
    if (covered !== stageCovered) {
      stageCovered = covered;
      shell.stage.tabIndex = covered ? -1 : 0;
      if (covered) shell.stage.setAttribute('aria-hidden', 'true');
      else shell.stage.removeAttribute('aria-hidden');
    }

    // The lit count pops when it rises, and only then (the counter is drawn anew for each count).
    const lit = s.play.hud?.lit ?? null;
    if (lit !== shownLit) {
      local.litRose = shownLit !== null && lit !== null && lit > shownLit;
      shownLit = lit;
    }

    // Each region on its own: a part that cannot be drawn leaves the others, and the tabs, working.
    step('header', () => render(headerView(s, local, on), shell.header));
    step('hud', () => render(panel === 'board' ? hudView(s, local) : null, shell.hud));
    step('cover', () => render(coverView(s, on), shell.cover));
    step('below', () => render(panel === 'board' ? playBelowView(s, local, on) : islandBelowView(s, on), shell.below));
    if (s.tab === 'journal') step('journal', () => render(journalView(s, local, on), shell.journal));
    if (s.tab === 'more') step('more', () => render(moreView(s, local, on), shell.more));
    step('tabs', () => render(tabsView(s, on), shell.tabs));
    step('layer', () => render(layerView(s, s.sheet ?? shownSheet, local, on), shell.layer));
    // The share text first: it sets the height of the share sheet's body, where the toast may rest.
    step('share text', () => {
      const shareText = shell.layer.querySelector<HTMLTextAreaElement>('[data-share-text]');
      if (shareText !== null) fitInPlace(shareText, shareText.closest<HTMLElement>('.sheet__body'));
    });
    // Then the toast's place, before the room under a notice that stays is measured from it.
    step('toast spot', syncToastSpot);
    step('notice room', syncNoticeRoom);
    step('stage top', syncStageTop);
    if (sheetScroll !== null) {
      const top = sheetScroll;
      // Asked for once: a scroll that fails is not tried again at every draw.
      sheetScroll = null;
      step('sheet scroll', () => {
        const body = shell.layer.querySelector<HTMLElement>('.sheet__body');
        if (body !== null) body.scrollTop = top;
      });
    }
    step('announcer', () => announce(s));
    if (s.tab === 'journal') {
      step('journal reading', () => {
        watcher.sync(shell.journal.querySelectorAll<HTMLElement>('[data-read-id]'));
        scrollJournal();
      });
    }
    step('focus', moveFocus);
    step('done timer', syncDoneTimer);
  }

  // --- Page-level listeners -------------------------------------------------------------------------

  /**
   * While the island after tonight's win is shown, Enter, Space and Escape go on to the done sheet,
   * and Tab stays on the layer that skips (./lib/interlude). A key held down to skip sends its
   * repeats nowhere until it is let go. True when the key was used here.
   */
  const onInterludeKey = (event: KeyboardEvent): boolean => {
    const step = interludeKey(event.key, event.repeat, skipKey, state.interlude !== null && state.sheet === null);
    if (step !== 'swallow') skipKey = null;
    if (step === 'pass') return false;
    event.preventDefault();
    if (step === 'skip') {
      skipKey = event.key;
      dispatch({ type: 'interlude_skip' });
    } else if (step === 'stay') {
      const skip = shell.layer.querySelector<HTMLElement>('[data-interlude-skip]');
      if (skip !== null) input.moveFocus(skip, { preventScroll: true });
    }
    return true;
  };

  const onKeyup = (event: KeyboardEvent): void => {
    if (event.key === skipKey) skipKey = null;
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (onInterludeKey(event)) return;
    if (state.sheet !== null) {
      const dialog = shell.layer.querySelector<HTMLElement>('.sheet');
      if (event.key === 'Escape') {
        event.preventDefault();
        dispatch({ type: 'sheet', action: 'dismiss' });
      } else if (event.key === 'Tab' && dialog !== null && trapTab(dialog, event, input.moveFocus)) {
        event.preventDefault();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (local.streakOpen) {
      local.streakOpen = false;
      focusAfterRender = '[data-streak-chip]';
      schedule();
    } else if (local.eraseArmed) {
      on.eraseCancel(event);
    }
  };

  const onPointerDown = (event: PointerEvent): void => {
    pressedAt = now();
    if (!local.streakOpen) return;
    const target = event.target;
    if (target instanceof Element && target.closest('[data-streak-chip], [data-streak-popover]') !== null) return;
    local.streakOpen = false;
    schedule();
  };

  /** The page went to the background or came back: reading stops while nobody can be reading. */
  const setPageVisible = (visible: boolean): void => {
    const t = now();
    for (const report of visits.setActive(visible, t)) dispatch(visitIntent(report));
    if (visible) {
      sheetRead?.watch.start(t);
      schedule();
    } else {
      sheetRead?.watch.stop(t);
    }
  };
  /**
   * The share sheet's text was fitted to the width it had, and the toast's place, a notice that
   * stays and the stage under a lit board's toast were measured at the width they had: a turned
   * phone or a resized window needs them done again.
   */
  const onResize = (): void => {
    if (state.sheet?.kind === 'share' || state.toast !== null || state.play.result !== null) schedule();
  };
  const onVisibility = (): void => setPageVisible(document.visibilityState !== 'hidden');
  const onPageHide = (): void => setPageVisible(false);
  const onPageShow = (): void => setPageVisible(document.visibilityState !== 'hidden');
  /**
   * The page is hidden or about to go: a time still being typed is sent now, so nothing typed is
   * lost. It has to be heard before src/main.ts tells the app to save and end the session, so that
   * the time is saved and reported with them. `visibilitychange` (a tab or an app put away) goes to
   * the document, and is heard first on the window in the capture phase. A page that is closed,
   * reloaded or sent to another address gets `pagehide` before `visibilitychange`, and Chromium
   * gives `pagehide` to the window's listeners in the order they were added, src/main.ts's first:
   * so the entry is sent at `beforeunload`, which comes before both. `pagehide` remains for a page
   * that goes without `beforeunload` (Safari on iOS has none): it may come after src/main.ts's, and
   * the app then writes the time by itself (setReminderTime in src/app/controller.ts).
   */
  const onLeaving = (event: Event): void => {
    if (timeField !== null && (event.type !== 'visibilitychange' || document.visibilityState === 'hidden')) onTimeField(timeField, { kind: 'hidden' });
  };

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('keyup', onKeyup, true);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('resize', onResize);
  window.addEventListener('visibilitychange', onLeaving, true);
  window.addEventListener('pagehide', onLeaving, true);

  const unsubscribe = store.subscribe((next, previous) => onState(next, previous));
  if (document.visibilityState === 'hidden') visits.setActive(false, now());
  onState(state, null);
  // The first draw is not deferred: the stage must be in place, and sized, before the canvas mounts.
  cancelAnimationFrame(frame);
  renderNow();

  return {
    stage: shell.stage,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unsubscribe();
      input.destroy();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(liveFrame);
      toastTimes.stop();
      window.clearTimeout(doneTimer);
      window.clearTimeout(sheetLeaveTimer);
      window.clearTimeout(timeQuiet);
      watcher.disconnect();
      document.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('keyup', onKeyup, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('visibilitychange', onLeaving, true);
      window.removeEventListener('pagehide', onLeaving, true);
      window.removeEventListener('beforeunload', onLeaving, true);
      for (const name of Object.values(BODY_CLASSES)) document.body.classList.remove(name);
      document.body.style.removeProperty('--glass');
      for (const region of [shell.header, shell.hud, shell.cover, shell.below, shell.journal, shell.more, shell.tabs, shell.layer]) render(null, region);
      shell.el.remove();
    },
  };
};
