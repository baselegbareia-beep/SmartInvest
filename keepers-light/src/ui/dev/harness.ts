import type { AppState, AppStore, Intent } from '../../app/state';
import { createUi } from '../index';
import { FIXTURES, fixtureHouse } from './fixtures';

/**
 * A page for looking at the interface on its own: a mock store, named states (`?state=<name>`),
 * and a log of everything the interface dispatches (`window.__intents`). A small stand-in for the
 * app answers the plainest intents (tabs, closing sheets, switches) so that flows can be tried.
 * Add `&hc=1`, `&large=1`, `&rm=1` or `&glass=%237ed6c4` to any state; `&still=1` turns the
 * stand-in app off, so the state stays exactly as the fixture gives it.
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
    default:
      return state;
  }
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
const store = createStore({
  ...initial,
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
