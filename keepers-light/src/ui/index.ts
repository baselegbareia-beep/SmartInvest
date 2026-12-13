import { render } from 'lit-html';
import type { AppState, CreateUi, Intent, Sheet, SheetAction, TabId } from '../app/state';
import { answeredTheSame, announcement, askOf, liveStep } from './lib/announce';
import { focusableIn, trapTab, watchHalfVisible } from './lib/dom';
import { stepHouse } from './lib/format';
import { popoverAfterState, popoverAfterTap } from './lib/popover';
import { discoveryReadId, pageReadId, Stopwatch, VisitLog } from './lib/reading';
import type { ReadReport } from './lib/reading';
import { isClockTime, msUntilNextPuzzleTextChanges } from './lib/time';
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

type SimpleIntent = Extract<Intent['type'], 'reminder_calendar' | 'install' | 'share_game' | 'toast_action' | 'toast_dismiss'>;
const SIMPLE_INTENTS: ReadonlySet<string> = new Set<SimpleIntent>(['reminder_calendar', 'install', 'share_game', 'toast_action', 'toast_dismiss']);

const BODY_CLASSES = { highContrast: 'hc', largeText: 'large-text', reduceMotion: 'reduce-motion' } as const;

/** Two sheet objects with the same key are the same sheet, still open. */
function sheetKey(sheet: Sheet | null): string | null {
  if (sheet === null) return null;
  if (sheet.kind === 'daily_done') return `daily_done:${sheet.page?.n ?? 'none'}`;
  if (sheet.kind === 'discovery') return `discovery:${sheet.discovery.id}`;
  return sheet.kind;
}

/** The page a sheet shows, if any: what to report as read when the sheet closes. */
function sheetReading(sheet: Sheet): { id: string; source: 'reward' | 'discovery' } | null {
  if (sheet.kind === 'prologue') return { id: pageReadId(sheet.page.n), source: 'reward' };
  if (sheet.kind === 'daily_done' && sheet.page !== null) return { id: pageReadId(sheet.page.n), source: 'reward' };
  if (sheet.kind === 'discovery') return { id: discoveryReadId(sheet.discovery.id), source: 'discovery' };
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
  const local: LocalState = {
    expanded: new Set(),
    streakOpen: false,
    eraseArmed: false,
    debugOpen: false,
    promptTime: '',
    stageTab: 'tonight',
    sheetLeaving: false,
    nowMs: Date.now(),
  };

  let state = store.getState();
  let destroyed = false;
  let frame = 0;

  let toastId: number | null = null;
  let toastTimer = 0;
  let doneTimer = 0;
  let eraseArmedAt = 0;

  let openSheetKey: string | null = null;
  let shownSheet: Sheet | null = null;
  let sheetOpenedAt = 0;
  let sheetLeaveTimer = 0;
  let sheetRead: { id: string; source: 'reward' | 'discovery'; watch: Stopwatch; expanded: boolean } | null = null;
  let returnFocus: Element | null = null;
  let focusSheet = false;
  let restoreFocus = false;
  /** A selector inside the interface to focus after the next render, when the focused control was replaced. */
  let focusAfterRender: string | null = null;

  /** The journal element to bring into view when the tab is next drawn: an id, or the newest page. */
  let journalScroll: string | 'newest' | null = null;
  /** The page whose heading takes the keyboard focus once the Journal is drawn ("Read page N"). */
  let journalFocus: number | null = null;
  let announced = '';
  /** The board answered with the words already spoken: say them once more on the next redraw. */
  let sayAgain = false;
  let liveFrame = 0;
  let appliedLook: AppState['look'] | null = null;
  let stageLabel = '';
  let stageCovered = false;

  const visits = new VisitLog();
  const cardSource = new Map<string, 'journal' | 'discovery'>();

  const now = (): number => performance.now();
  const reducedMotion = (): boolean =>
    state.look.reduceMotion || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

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

  const repeatIfSame = (heard: string): void => {
    if (destroyed || !answeredTheSame(state, heard)) return;
    sayAgain = true;
    schedule();
  };

  const on: Handlers = {
    tab: (event) => dispatch({ type: 'tab', tab: dataOf(event, 'tab') as TabId }),
    control: (event) => {
      const control = [...state.play.controls, ...(state.play.locked ? [state.play.locked.action] : [])].find(
        (item) => item.id === dataOf(event, 'control'),
      );
      if (!control || control.disabled) return;
      const heard = announced;
      dispatch({ type: 'control', id: control.id });
      if (control.id === 'hint') repeatIfSame(heard);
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
      dispatch(value === undefined ? { type: 'sheet', action } : { type: 'sheet', action, value });
    },
    scrim: () => {
      if (state.sheet !== null && now() - sheetOpenedAt >= SCRIM_GUARD_MS) dispatch({ type: 'sheet', action: 'dismiss' });
    },
    promptTime: (event) => {
      local.promptTime = (event.currentTarget as HTMLInputElement).value;
    },
    selectAll: (event) => (event.currentTarget as HTMLTextAreaElement).select(),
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
      const time = (event.currentTarget as HTMLInputElement).value;
      if (isClockTime(time)) dispatch({ type: 'reminder_time', time });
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
  };

  // --- Reacting to state ----------------------------------------------------------------------------

  const syncToast = (next: AppState): void => {
    const id = next.toast?.id ?? null;
    if (id === toastId) return;
    toastId = id;
    window.clearTimeout(toastTimer);
    toastTimer = 0;
    if (next.toast !== null && next.toast.durationMs > 0) {
      toastTimer = window.setTimeout(() => {
        toastTimer = 0;
        if (!destroyed && state.toast?.id === id) dispatch({ type: 'toast_dismiss' });
      }, next.toast.durationMs);
    }
  };

  const closeSheetReading = (): void => {
    if (sheetRead === null) return;
    const read = sheetRead;
    sheetRead = null;
    dispatchSoon({ type: 'page_read', id: read.id, readMs: Math.round(read.watch.elapsed(now())), expanded: read.expanded, source: read.source });
  };

  const syncSheet = (next: AppState): void => {
    const key = sheetKey(next.sheet);
    if (next.sheet !== null) shownSheet = next.sheet;
    if (key === openSheetKey) return;
    closeSheetReading();
    for (const item of [...local.expanded]) if (item.startsWith('sheet:')) local.expanded.delete(item);
    window.clearTimeout(sheetLeaveTimer);
    sheetLeaveTimer = 0;
    local.sheetLeaving = false;

    if (next.sheet !== null) {
      // A sheet that follows another at once inherits the place the focus should go back to.
      if (openSheetKey === null && !restoreFocus) returnFocus = document.activeElement;
      sheetOpenedAt = now();
      const reading = sheetReading(next.sheet);
      if (reading !== null) {
        sheetRead = { ...reading, watch: new Stopwatch(), expanded: false };
        if (document.visibilityState !== 'hidden') sheetRead.watch.start(sheetOpenedAt);
      }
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
    syncToast(next);
    syncSheet(next);
    const tabChanged = previous === null || previous.tab !== next.tab;
    if (tabChanged) {
      if (previous?.tab === 'journal') leaveJournal();
      if (next.tab === 'journal') journalScroll ??= 'newest';
      else journalFocus = null;
      local.eraseArmed = false;
    }
    local.streakOpen = popoverAfterState(local.streakOpen, {
      sheetOpen: next.sheet !== null,
      tabChanged,
      hasStreak: next.header.streak !== null,
    });
    if (previous !== null) {
      followHouseCard(next, previous);
    }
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
    target.focus({ preventScroll: true });
    return document.activeElement === target;
  };

  /** Where the keyboard goes when a sheet has closed: back to what opened it, or to the screen behind it. */
  const focusBehindSheet = (opener: Element | null): void => {
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body && focusableIn(shell.frame).includes(opener)) {
      opener.focus({ preventScroll: true });
    } else if (isStageTab(state.tab)) {
      shell.stage.focus({ preventScroll: true });
    } else {
      shell.tabs.querySelector<HTMLElement>('.is-current')?.focus({ preventScroll: true });
    }
  };

  const moveFocus = (): void => {
    const dialog = shell.layer.querySelector<HTMLElement>('.sheet');
    if (focusSheet && dialog !== null) {
      (dialog.querySelector<HTMLElement>('[data-autofocus]') ?? dialog).focus({ preventScroll: true });
      // Focus cannot land while the interface is still hidden (before the first board); try again then.
      if (dialog.contains(document.activeElement)) focusSheet = false;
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
      shell.el.querySelector<HTMLElement>(focusAfterRender)?.focus({ preventScroll: true });
      focusAfterRender = null;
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

    render(headerView(s, local, on), shell.header);
    render(panel === 'board' ? hudView(s) : null, shell.hud);
    render(coverView(s, on), shell.cover);
    render(panel === 'board' ? playBelowView(s, local, on) : islandBelowView(s, on), shell.below);
    if (s.tab === 'journal') render(journalView(s, local, on), shell.journal);
    if (s.tab === 'more') render(moreView(s, local, on), shell.more);
    render(tabsView(s, on), shell.tabs);
    render(layerView(s, s.sheet ?? shownSheet, local, on), shell.layer);

    const say = panel === 'board' && isStageTab(s.tab) ? announcement(s.play) : '';
    const step = liveStep(announced, say, sayAgain);
    sayAgain = false;
    if (step !== 'keep') {
      cancelAnimationFrame(liveFrame);
      liveFrame = 0;
      announced = say;
      shell.live.textContent = step === 'say' ? say : '';
      if (step === 'repeat') {
        liveFrame = requestAnimationFrame(() => {
          liveFrame = 0;
          if (!destroyed) shell.live.textContent = announced;
        });
      }
    }

    if (s.tab === 'journal') {
      watcher.sync(shell.journal.querySelectorAll<HTMLElement>('[data-read-id]'));
      scrollJournal();
    }
    moveFocus();
    syncDoneTimer();
  }

  // --- Page-level listeners -------------------------------------------------------------------------

  /**
   * A key that asks the board something is answered by the board and the app, whose listeners run
   * after this one. Once they have, the answer is compared with what was spoken before the key: a
   * held key is left out, or it would repeat the same words many times a second. A step that the
   * board did not take (it marks the keys it takes as handled) was no question at all.
   */
  const listenForAnswer = (event: KeyboardEvent): void => {
    const ask = event.repeat || event.ctrlKey || event.metaKey || event.altKey ? null : askOf(event.key);
    if (ask === null) return;
    const heard = announced;
    window.setTimeout(() => {
      if (ask === 'hint' || event.defaultPrevented) repeatIfSame(heard);
    }, 0);
  };

  const onKeydown = (event: KeyboardEvent): void => {
    if (state.sheet !== null) {
      const dialog = shell.layer.querySelector<HTMLElement>('.sheet');
      if (event.key === 'Escape') {
        event.preventDefault();
        dispatch({ type: 'sheet', action: 'dismiss' });
      } else if (event.key === 'Tab' && dialog !== null && trapTab(dialog, event)) {
        event.preventDefault();
      }
      return;
    }
    listenForAnswer(event);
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
  const onVisibility = (): void => setPageVisible(document.visibilityState !== 'hidden');
  const onPageHide = (): void => setPageVisible(false);
  const onPageShow = (): void => setPageVisible(document.visibilityState !== 'hidden');

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);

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
      cancelAnimationFrame(frame);
      cancelAnimationFrame(liveFrame);
      window.clearTimeout(toastTimer);
      window.clearTimeout(doneTimer);
      window.clearTimeout(sheetLeaveTimer);
      watcher.disconnect();
      document.removeEventListener('keydown', onKeydown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      for (const name of Object.values(BODY_CLASSES)) document.body.classList.remove(name);
      document.body.style.removeProperty('--glass');
      for (const region of [shell.header, shell.hud, shell.cover, shell.below, shell.journal, shell.more, shell.tabs, shell.layer]) render(null, region);
      shell.el.remove();
    },
  };
};
