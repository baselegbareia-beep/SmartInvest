/**
 * Harness for the board: the real game view in a phone-sized stage, with hand-written boards and
 * every option on a button. Sound and haptics are stand-ins that only write down what was asked
 * of them. Not part of the game.
 *
 * URL parameters (all optional), for screenshots and tests:
 *   board=<sample>|review|restore   which board to open first (default: first)
 *   hc=1, rm=1, juice=minimal, glass=<name>   the look
 *   ghost=<ms>      give the first board a ghost finger that waits this long (the 'first' sample has one anyway)
 *   celebration=brief|watch|daily   how a win plays out (default: brief)
 *   panel=0         hide the buttons and the log, so the stage fills the page
 *   renderer=canvas use Phaser's 2D canvas renderer instead of WebGL
 *
 * For tests: window.__view (the GameView), window.__run (the LevelRun on show) and window.__harness.
 * The stand-in sound and haptics write down 'sfx.stranded()' and 'haptics.stranded()' like any
 * other call; the 'cut' board is the one to hear them on.
 */
import { LevelRun } from '../../core/run';
import type { Hint } from '../../core/types';
import type { BoardLook, BoardOptions, Celebration, GameView, GameViewEvents } from '../contract';
import { createGameView } from '../index';
import { PALETTE } from '../palette';
import type { SampleName } from './samples';
import { FOGGED_RARE_CELL, RARE_CELL, SAMPLES, checkSamples } from './samples';

checkSamples();

const GLASS: Record<string, number> = {
  amber: PALETTE.amber,
  seaglass: 0x7ed6c4,
  rose: 0xff98a4,
  heather: 0xbaa0ff,
  ember: 0xff8a5c,
  moon: 0xeceff6,
  blue: 0x7dacff,
};

type BoardName = SampleName | 'review' | 'restore';
const BOARD_NAMES: BoardName[] = [...(Object.keys(SAMPLES) as SampleName[]), 'review', 'restore'];

interface Heard {
  at: number;
  name: string;
  payload: unknown;
}

interface Harness {
  /** Every event the view has emitted, oldest first. */
  events: Heard[];
  /** Every call made to the stand-in sound and haptics, oldest first, as 'sfx.step(0.25)'. */
  calls: { at: number; call: string }[];
  samples: typeof SAMPLES;
  board: BoardName;
  look: BoardLook;
  load(name: BoardName, entrance?: BoardOptions['entrance']): void;
  setLook(change: Partial<BoardLook>): void;
  hint(): Hint | null;
  clear(): void;
}

declare global {
  interface Window {
    __view: GameView;
    __run: LevelRun;
    __harness: Harness;
    FORCE_CANVAS?: boolean;
  }
}

const params = new URLSearchParams(location.search);
if (params.get('renderer') === 'canvas') window.FORCE_CANVAS = true;

const stage = document.getElementById('stage') as HTMLDivElement;
const panel = document.getElementById('panel') as HTMLDivElement;
const logBox = document.getElementById('log') as HTMLPreElement;
if (params.get('panel') === '0') {
  panel.classList.add('hidden');
  logBox.classList.add('hidden');
}

const events: Heard[] = [];
const calls: { at: number; call: string }[] = [];
const logLines: string[] = [];

function log(line: string): void {
  logLines.push(line);
  if (logLines.length > 4) logLines.shift();
  logBox.textContent = logLines.join('\n');
}

/** A stand-in service: every method call is written down and nothing else happens. */
function recorder<T extends object>(prefix: string): T {
  return new Proxy({} as T, {
    get:
      (_target, method) =>
      (...args: unknown[]) => {
        const call = `${prefix}.${String(method)}(${args.map((arg) => (typeof arg === 'number' ? Math.round(arg * 100) / 100 : JSON.stringify(arg))).join(', ')})`;
        calls.push({ at: performance.now(), call });
        log(call);
      },
  });
}

const view = createGameView(stage, { sfx: recorder('sfx'), haptics: recorder('haptics') });
window.__view = view;

const EVENT_NAMES: (keyof GameViewEvents)[] = ['ready', 'first_move', 'step', 'undo', 'refused', 'stuck', 'stranded', 'complete', 'celebrated', 'house', 'house_lit'];
for (const name of EVENT_NAMES) {
  view.on(name, (payload) => {
    events.push({ at: performance.now(), name, payload });
    log(`${name} ${payload === undefined ? '' : JSON.stringify(payload)}`);
  });
}

const look: BoardLook = {
  glass: GLASS[params.get('glass') ?? 'amber'] ?? PALETTE.amber,
  highContrast: params.get('hc') === '1',
  reduceMotion: params.get('rm') === '1',
  juice: params.get('juice') === 'minimal' ? 'minimal' : 'full',
};

const CELEBRATIONS: Celebration[] = ['brief', 'watch', 'daily'];

let current: BoardName = 'first';
let celebration: Celebration = CELEBRATIONS.find((mode) => mode === params.get('celebration')) ?? 'brief';
let ghostMs: number | null = params.has('ghost') ? Number(params.get('ghost')) : null;
let spotlightOn = true;
let shown: 'board' | 'island' | 'none' = 'board';
let inputOn = true;

function optionsFor(name: BoardName, entrance: BoardOptions['entrance']): BoardOptions {
  const base = { look: { ...look }, rare: null, ghost: ghostMs === null ? null : { afterIdleMs: ghostMs }, entrance, review: false, spotlight: [], celebration };
  if (name === 'review') {
    // A finished board, shown for looking back.
    return { ...base, run: LevelRun.finished(SAMPLES.big), ghost: null, review: true };
  }
  if (name === 'restore') {
    // A line that was part-drawn when the player left: the first twelve tiles of the fog board.
    const sample = SAMPLES.fog;
    const snapshot = { levelId: sample.id, path: sample.solution.slice(0, 12), undos: 1, hints: 0, attempts: 1, moves: 13, activeMs: 20000 };
    return { ...base, run: new LevelRun(sample, snapshot), entrance: entrance === 'next' ? 'next' : 'restore' };
  }
  const sample = SAMPLES[name];
  const options: BoardOptions = { ...base, run: new LevelRun(sample) };
  if (name === 'first' && ghostMs === null) options.ghost = { afterIdleMs: 0 };
  if (name === 'rare') options.rare = { cell: RARE_CELL, color: GLASS.seaglass };
  if (name === 'fogged') options.rare = { cell: FOGGED_RARE_CELL, color: GLASS.seaglass };
  if (spotlightOn) {
    if (name === 'mirrors') options.spotlight = ['mirror'];
    if (name === 'bridges') options.spotlight = ['bridge'];
    if (name === 'fog') options.spotlight = ['fog'];
  }
  return options;
}

function load(name: BoardName, entrance: BoardOptions['entrance'] = 'next'): void {
  current = name;
  const options = optionsFor(name, entrance);
  window.__run = options.run;
  harness.board = name;
  view.loadBoard(options);
  renderPanel();
}

function setLook(change: Partial<BoardLook>): void {
  Object.assign(look, change);
  view.setLook({ ...look });
  view.setIsland({ lit: 9, total: 28, glass: look.glass, justLit: null, towerLit: false, highContrast: look.highContrast, reduceMotion: look.reduceMotion });
  renderPanel();
}

/** The hint the app would show: the way on if the line can still follow the reference line, else where to step back to. */
function hint(): Hint | null {
  const run = window.__run;
  if (run.complete) return null;
  const path = run.line.path;
  const solution = run.level.solution;
  let same = 0;
  while (same < path.length && path[same] === solution[same]) same++;
  const cells = solution.slice(same, same + 3);
  return same === path.length ? { kind: 'forward', cells } : { kind: 'step_back', keepLength: same, cells };
}

const harness: Harness = {
  events,
  calls,
  samples: SAMPLES,
  board: current,
  look,
  load,
  setLook,
  hint,
  clear() {
    events.length = 0;
    calls.length = 0;
  },
};
window.__harness = harness;

// --- Buttons ---------------------------------------------------------------------------------------

function button(label: string, pressed: boolean | null, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.textContent = label;
  if (pressed !== null) element.setAttribute('aria-pressed', String(pressed));
  // The button keeps the focus after a click, as the game's own buttons do: the arrow keys must steer the line all the same.
  element.addEventListener('click', onClick);
  return element;
}

function row(title: string, buttons: HTMLButtonElement[]): HTMLDivElement {
  const element = document.createElement('div');
  element.className = 'row';
  const label = document.createElement('span');
  label.textContent = title;
  element.append(label, ...buttons);
  return element;
}

function renderPanel(): void {
  panel.replaceChildren(
    row(
      'Board',
      BOARD_NAMES.map((name) => button(name, name === current, () => load(name))),
    ),
    row('Look', [
      button('high contrast', look.highContrast, () => setLook({ highContrast: !look.highContrast })),
      button('reduce motion', look.reduceMotion, () => setLook({ reduceMotion: !look.reduceMotion })),
      button('minimal juice', look.juice === 'minimal', () => setLook({ juice: look.juice === 'minimal' ? 'full' : 'minimal' })),
      ...Object.entries(GLASS).map(([name, color]) => button(name, look.glass === color, () => setLook({ glass: color }))),
    ]),
    row('Do', [
      button('undo', null, () => view.undo('button')),
      button('restart', null, () => view.restart()),
      button('hint', null, () => {
        const next = hint();
        if (next) {
          window.__run.noteHint();
          view.showHint(next);
        }
      }),
      button('ghost', ghostMs !== null, () => {
        ghostMs = ghostMs === null ? 1500 : null;
        load(current, 'first');
      }),
      button('spotlight', spotlightOn, () => {
        spotlightOn = !spotlightOn;
        load(current, 'first');
      }),
      button('reload', null, () => load(current, 'first')),
    ]),
    row(
      'Win',
      CELEBRATIONS.map((mode) =>
        button(mode, celebration === mode, () => {
          celebration = mode;
          load(current, 'first');
        }),
      ),
    ),
    row('View', [
      ...(['board', 'island', 'none'] as const).map((scene) =>
        button(scene, shown === scene, () => {
          shown = scene;
          view.show(scene);
          renderPanel();
        }),
      ),
      button('input', inputOn, () => {
        inputOn = !inputOn;
        view.setInputEnabled(inputOn);
        renderPanel();
      }),
      button('stage', !stage.classList.contains('hidden'), () => {
        stage.classList.toggle('hidden');
        renderPanel();
      }),
    ]),
  );
}

setLook({});
const first = params.get('board') as BoardName | null;
load(first && BOARD_NAMES.includes(first) ? first : 'first', 'first');
