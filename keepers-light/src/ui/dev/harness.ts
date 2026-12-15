import type { AppState, AppStore, ControlId, Intent } from '../../app/state';
import { createUi } from '../index';
import { FIXTURES, fixtureHouse, fixtureLicences, fixtureRepairSheet, fixtureShareSheet } from './fixtures';

/**
 * A page for looking at the interface on its own: a mock store, named states (`?state=<name>`),
 * and a log of everything the interface dispatches (`window.__intents`). A small stand-in for the
 * app answers the plainest intents (tabs, closing sheets, switches) so that flows can be tried.
 * Add `&hc=1`, `&large=1`, `&rm=1` or `&glass=%237ed6c4` to any state; `&streak=29` puts that
 * streak in the chip, `&house=1` opens that house's card; `&still=1` turns the stand-in app off,
 * so the state stays exactly as the fixture gives it.
 */

type Listener = (state: AppState, previous: AppState) => void;

interface HarnessStore extends AppStore {
  set(next: AppState): void;
}

function createStore(initial: AppState): HarnessStore {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next) {
      // As in the app: listeners hear of changes only.
      if (next === state) return;
      const previous = state;
      state = next;
      for (const listener of [...listeners]) listener(state, previous);
    },
  };
}

function reduce(state: AppState, intent: Intent): AppState {
  switch (intent.type) {
    case 'tab':
      return { ...state, tab: intent.tab, badges: state.badges.filter((tab) => tab !== intent.tab) };
    case 'sheet':
      return { ...state, sheet: null };
    case 'toast_action':
    case 'toast_dismiss':
      return { ...state, toast: null };
    case 'streak_chip':
      // As the app does: a resting streak answers the tap with the mend-or-start-fresh sheet.
      return state.header.streak?.cold === true && state.header.streak.detail.includes('resting') ? { ...state, sheet: fixtureRepairSheet() } : state;
    case 'control':
      return reduceControl(state, intent.id);
    case 'house':
      return { ...state, island: { ...state.island, selected: intent.house === null ? null : fixtureHouse(intent.house) } };
    case 'setting': {
      const toggles = state.more.toggles.map((toggle) => (toggle.key === intent.key ? { ...toggle, on: intent.on } : toggle));
      const look = {
        ...state.look,
        ...(intent.key === 'contrast' ? { highContrast: intent.on } : {}),
        ...(intent.key === 'text_size' ? { largeText: intent.on } : {}),
        ...(intent.key === 'reduce_motion' ? { reduceMotion: intent.on } : {}),
      };
      return { ...state, look, more: { ...state.more, toggles } };
    }
    case 'equip_glass': {
      const glasses = state.more.glasses.map((glass) => ({ ...glass, equipped: glass.id === intent.id }));
      const worn = glasses.find((glass) => glass.equipped);
      return { ...state, look: { ...state.look, glassCss: worn?.color ?? state.look.glassCss }, more: { ...state.more, glasses } };
    }
    case 'reminder_toggle':
      return state.more.reminder ? { ...state, more: { ...state.more, reminder: { ...state.more.reminder, enabled: intent.on } } } : state;
    case 'reminder_time':
      return state.more.reminder ? { ...state, more: { ...state.more, reminder: { ...state.more.reminder, time: intent.time } } } : state;
    case 'share_game':
      return state.more.canShareGame ? { ...state, sheet: fixtureShareSheet() } : state;
    case 'interlude_skip':
      // As the app does: the island gives way to the first done sheet at once.
      return state.interlude === null ? state : { ...FIXTURES['sheet-daily-first']!(), look: state.look };
    case 'licences':
      return { ...state, more: { ...state.more, licences: state.more.licences.state === 'closed' ? fixtureLicences() : { state: 'closed', text: '' } } };
    default:
      return state;
  }
}

const MIRROR_REFUSAL = 'A mirror turns the line. From here it goes to the left.';

/**
 * An answer of the board that the interface has to speak. Like the app, the stand-in raises the
 * caption's serial every time it gives one, so the same words given twice are two states.
 */
function spoken(state: AppState, text: string, tone: 'calm' | 'notice'): AppState {
  return { ...state, play: { ...state.play, caption: { text, tone, spoken: true, said: state.play.caption.said + 1 } } };
}

/** An ordinary line under the board. Like the app, the stand-in keeps the very same state when nothing changes. */
function unspoken(state: AppState, text: string): AppState {
  const now = state.play.caption;
  if (now.text === text && !now.spoken) return state;
  return { ...state, play: { ...state.play, caption: { text, tone: 'calm', spoken: false, said: now.said } } };
}

function reduceControl(state: AppState, id: ControlId): AppState {
  if (id === 'hint') return spoken(state, 'Follow the glow.', 'calm');
  if (id === 'restart') return unspoken(state, 'One line, over every tile.');
  // As the app does: the lesson gives way to tonight's puzzle, and a friend's island to the player's own watch.
  if (id === 'skip_lesson') return { ...state, header: FIXTURES['tonight']!().header, play: FIXTURES['tonight']!().play };
  if (id === 'leave_challenge') return { ...state, header: FIXTURES['watch']!().header, play: FIXTURES['watch']!().play };
  return state;
}

declare global {
  interface Window {
    __intents: Intent[];
    __store: HarnessStore;
    __stage: HTMLElement;
    __fixtures: string[];
  }
}

const params = new URLSearchParams(location.search);
const name = params.get('state') ?? 'tonight';
const fixture = FIXTURES[name] ?? FIXTURES['tonight']!;
const initial = fixture();
const streak = Number(params.get('streak') ?? '');
const house = Number(params.get('house') ?? '');
const store = createStore({
  ...initial,
  header:
    initial.header.streak !== null && Number.isInteger(streak) && streak > 0
      ? { ...initial.header, streak: { ...initial.header.streak, nights: streak } }
      : initial.header,
  island: Number.isInteger(house) && house > 0 ? { ...initial.island, selected: fixtureHouse(house) } : initial.island,
  look: {
    highContrast: initial.look.highContrast || params.has('hc'),
    largeText: initial.look.largeText || params.has('large'),
    reduceMotion: initial.look.reduceMotion || params.has('rm'),
    glassCss: params.get('glass') ?? initial.look.glassCss,
  },
});

window.__intents = [];
window.__store = store;
window.__fixtures = Object.keys(FIXTURES);

const ui = createUi(document.getElementById('app')!, store, (intent) => {
  window.__intents.push(intent);
  if (!params.has('still')) store.set(reduce(store.getState(), intent));
});
window.__stage = ui.stage;

// Harness only: the board's keys. An arrow key is always refused by a mirror; H asks for a hint.
window.addEventListener('keydown', (event) => {
  const now = store.getState();
  if (params.has('still') || now.sheet !== null || now.interlude !== null || (now.tab !== 'tonight' && now.tab !== 'watch')) return;
  let next = now;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    next = spoken(now, MIRROR_REFUSAL, 'notice');
  } else if (event.key.toLowerCase() === 'h') {
    next = reduceControl(now, 'hint');
  }
  if (next !== now) store.set(next);
});

// Harness only: something board-shaped inside the stage, so the layout can be judged.
const stand = document.createElement('div');
stand.className = 'stand-in';
const drawStandIn = (): void => {
  const island = store.getState().tab === 'island';
  stand.dataset.kind = island ? 'island' : 'board';
  stand.replaceChildren(
    ...Array.from({ length: island ? 28 : 25 }, (_, i) => {
      const tile = document.createElement('i');
      if (island ? i < 5 : [0, 1, 2, 7, 12, 11, 10, 15, 20, 21, 22].includes(i)) tile.className = 'on';
      return tile;
    }),
  );
};
drawStandIn();
store.subscribe((state, previous) => {
  if ((state.tab === 'island') !== (previous.tab === 'island')) drawStandIn();
});
ui.stage.appendChild(stand);
