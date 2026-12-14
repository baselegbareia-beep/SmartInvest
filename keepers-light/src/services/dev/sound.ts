import type { Sfx } from '../../contracts/services';
import { unlockOnGestures } from '../gestures';
import { createHaptics } from '../haptics';
import { createSfx } from '../sfx';

/**
 * Every voice of src/services/sfx.ts on its own, to listen to (a button each) and to measure:
 * `window.__klSound.render(name)` plays a scene through the real service into an
 * OfflineAudioContext and hands back the samples and every tone it started, so a script can
 * measure peaks and loudness from what the game itself builds, not from a transcription.
 */

type Act = (sfx: Sfx) => void;

interface Scene {
  group: string;
  /** Seconds to render. */
  seconds: number;
  /** Asked before audio first runs: kept, and sung back when it runs (the first stroke). */
  before?: Act[];
  /** Asked once audio runs, at these times in seconds. */
  at: Array<[number, Act]>;
}

/** Long enough after the start for nothing of the start to be heard, on a 128-frame boundary at 48 kHz. */
const LIVE_AT = 0.48;
const RATE = 48_000;

const once = (group: string, act: Act, seconds = 1.6): Scene => ({ group, seconds, at: [[LIVE_AT, act]] });

/** Board 1 with its lantern beside the cottage: the lantern on the first step, then seven steps. */
const boardOneStroke: Act[] = [(sfx) => sfx.lantern(1, 1), ...[2, 3, 4, 5, 6, 7, 8].map((k): Act => (sfx) => sfx.step(k / 8))];

const SCENES: Record<string, Scene> = {
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].map((d) => [`step_${d}`, once('Steps (by progress)', (sfx) => sfx.step(d / 7))])),
  undo_G4: once('Undo, refusal, cut off', (sfx) => sfx.undo(0)),
  undo_D5: once('Undo, refusal, cut off', (sfx) => sfx.undo(3 / 7)),
  undo_B5: once('Undo, refusal, cut off', (sfx) => sfx.undo(1)),
  restart_four: { group: 'Undo, refusal, cut off', seconds: 1.6, at: [1, 6 / 7, 5 / 7, 4 / 7].map((p, i): [number, Act] => [LIVE_AT + i * 0.035, (sfx) => sfx.undo(p)]) },
  bump: once('Undo, refusal, cut off', (sfx) => sfx.bump()),
  stranded: once('Undo, refusal, cut off', (sfx) => sfx.stranded()),
  lantern1: once('Lanterns', (sfx) => sfx.lantern(3, 7)),
  lantern_E4: once('Lanterns', (sfx) => sfx.lantern(1, 7)),
  lantern_E5: once('Lanterns', (sfx) => sfx.lantern(1, 2)),
  lantern_G5: once('Lanterns', (sfx) => sfx.lantern(1, 1)),
  muted_G5: once('Lanterns', (sfx) => sfx.lantern(1, 1, { muted: true })),
  deadend_as_heard: { group: 'Lanterns', seconds: 1.6, at: [[LIVE_AT, (sfx) => sfx.lantern(2, 2, { muted: true })], [LIVE_AT + 0.12, (sfx) => sfx.stranded()]] },
  rare: once('Lanterns', (sfx) => sfx.rareLantern()),
  echo_G5: once('Lanterns', (sfx) => sfx.echo(1, 1)),
  echo_E4: once('Lanterns', (sfx) => sfx.echo(1, 7)),
  mirror: once('Tiles', (sfx) => sfx.mirror()),
  bridge: once('Tiles', (sfx) => sfx.bridge()),
  fogLift: once('Tiles', (sfx) => sfx.fogLift()),
  fogReturn: once('Tiles', (sfx) => sfx.fogReturn()),
  win3: once('The win', (sfx) => sfx.win(3), 2.8),
  win2: once('The win', (sfx) => sfx.win(2), 2.8),
  win1: once('The win', (sfx) => sfx.win(1), 2.8),
  win3_minor: once('The win', (sfx) => sfx.win(3, 'minor'), 2.8),
  win2_minor: once('The win', (sfx) => sfx.win(2, 'minor'), 2.8),
  win1_minor: once('The win', (sfx) => sfx.win(1, 'minor'), 2.8),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((total) => [`chord${total}`, once('The close', (sfx) => sfx.chord(total), 2.4)])),
  star1: once('The close', (sfx) => sfx.star(1)),
  star2: once('The close', (sfx) => sfx.star(2)),
  star3: once('The close', (sfx) => sfx.star(3)),
  stars_staged: { group: 'The close', seconds: 2, at: [1, 2, 3].map((i): [number, Act] => [LIVE_AT + (i - 1) * 0.18, (sfx) => sfx.star(i)]) },
  house: once('The close', (sfx) => sfx.house(), 2),
  daily_close_3: { group: 'The close', seconds: 2.8, at: [[LIVE_AT, (sfx) => sfx.win(3)], [LIVE_AT + 0.3, (sfx) => sfx.chord(3)]] },
  daily_close_7: { group: 'The close', seconds: 2.8, at: [[LIVE_AT, (sfx) => sfx.win(3)], [LIVE_AT + 0.3, (sfx) => sfx.chord(7)]] },
  ui_tap: once('Interface', (sfx) => sfx.ui('tap')),
  ui_open: once('Interface', (sfx) => sfx.ui('open')),
  ui_close: once('Interface', (sfx) => sfx.ui('close')),
  ui_toggle: once('Interface', (sfx) => sfx.ui('toggle')),
  ui_page: once('Interface', (sfx) => sfx.ui('page')),
  ui_unlock: once('Interface', (sfx) => sfx.ui('unlock')),
  // The first lift on a phone. Audio starts running at 0 s.
  replay_after: { group: 'First stroke', seconds: 2.8, before: [...boardOneStroke, (sfx) => sfx.win(3)], at: [] },
  replay_before: {
    group: 'First stroke',
    seconds: 2.8,
    before: boardOneStroke,
    // The comet's echo passes the lantern while the run plays (dropped); R comes before the run ends (the win waits).
    at: [
      [0.256, (sfx) => sfx.echo(1, 1)],
      [0.3, (sfx) => sfx.win(3)],
    ],
  },
};

/** One tone the scene started: when (audio seconds), at what pitch, of what wave. */
interface Started {
  start: number;
  freq: number;
  type: OscillatorType;
}

interface Rendered {
  sampleRate: number;
  /** Mono 16-bit PCM, little endian, base64. */
  pcm: string;
  started: Started[];
}

/** The context's own clock: an offline render can only stop on a render quantum (128 frames). */
const clockOf = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'currentTime')?.get;

/**
 * Renders a scene through the real service: the service's AudioContext is an OfflineAudioContext
 * that says it runs. `shiftFrames` moves every start that far past the render quantum it falls
 * on: Chromium's peak of a bell depends on where in a quantum it starts (up to 1.7 dB), so a
 * measurement takes the worst of several shifts.
 */
async function render(name: string, shiftFrames = 0): Promise<Rendered> {
  const scene = SCENES[name];
  if (!scene) throw new Error(`no scene ${name}`);
  const started: Started[] = [];
  let made: OfflineAudioContext | null = null;
  const length = Math.round(RATE * scene.seconds);

  class Offline extends OfflineAudioContext {
    constructor() {
      super(1, length, RATE);
      made = this;
      // The service plays only into a running context; an offline one runs while it renders.
      Object.defineProperty(this, 'state', { get: () => 'running' });
      const shift = shiftFrames / RATE;
      if (clockOf) Object.defineProperty(this, 'currentTime', { get: () => (clockOf.call(this) as number) + shift });
    }

    override createOscillator(): OscillatorNode {
      const osc = super.createOscillator();
      let freq = osc.frequency.value;
      const set = osc.frequency.setValueAtTime.bind(osc.frequency);
      osc.frequency.setValueAtTime = (value: number, time: number): AudioParam => {
        freq = value;
        return set(value, time);
      };
      const start = osc.start.bind(osc);
      osc.start = (when?: number): void => {
        if (freq >= 20) started.push({ start: when ?? 0, freq, type: osc.type });
        start(when);
      };
      return osc;
    }
  }

  const real = window.AudioContext;
  window.AudioContext = Offline as unknown as typeof AudioContext;
  const sfx = createSfx();
  try {
    sfx.configure({ sound: true, ambience: false, muted: false });
    for (const act of scene.before ?? []) act(sfx);
    sfx.unlock();
  } finally {
    window.AudioContext = real;
  }
  const ctx = made as OfflineAudioContext | null;
  if (!ctx) throw new Error('the service made no audio context');
  for (const [time, act] of scene.at) {
    void ctx.suspend(time).then(() => {
      act(sfx);
      return ctx.resume();
    });
  }
  const buffer = await ctx.startRendering();
  const data = buffer.getChannelData(0);
  const pcm = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round((data[i] ?? 0) * 32767)));
  const bytes = new Uint8Array(pcm.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { sampleRate: RATE, pcm: btoa(text), started };
}

// --- Listening --------------------------------------------------------------------------------------

const sfx = createSfx();
const haptics = createHaptics();
sfx.configure({ sound: true, ambience: false, muted: false });
haptics.configure({ enabled: true });
unlockOnGestures(window, [sfx, haptics]);

const log = document.getElementById('log');
const say = (text: string): void => {
  if (log) log.textContent = text;
};

/** Plays a scene live: on the shared service, or on a fresh one for a first stroke (kept, then let run by this click). */
function play(name: string, scene: Scene): void {
  const target = scene.before ? createSfx() : sfx;
  if (scene.before) {
    target.configure({ sound: true, ambience: false, muted: false });
    for (const act of scene.before) act(target);
    target.unlock();
  }
  const first = scene.before ? 0 : LIVE_AT;
  for (const [time, act] of scene.at) window.setTimeout(() => act(target), (time - first) * 1000);
  say(`Played ${name}`);
}

const voices = document.getElementById('voices');
const groups = new Map<string, HTMLElement>();
for (const [name, scene] of Object.entries(SCENES)) {
  let row = groups.get(scene.group);
  if (!row) {
    const heading = document.createElement('h2');
    heading.textContent = scene.group;
    row = document.createElement('div');
    voices?.append(heading, row);
    groups.set(scene.group, row);
  }
  const button = document.createElement('button');
  button.textContent = name;
  button.addEventListener('click', () => play(name, scene));
  row.append(button);
}

const touch = document.createElement('div');
const touchHeading = document.createElement('h2');
touchHeading.textContent = 'Vibration (where the device has it)';
voices?.append(touchHeading, touch);
for (const [name, act] of [
  ['step', () => haptics.step()],
  ['lantern', () => haptics.lantern()],
  ['bump', () => haptics.bump()],
  ['stranded', () => haptics.stranded()],
  ['undo', () => haptics.undo()],
  ['win 3', () => haptics.win(3)],
  ['win 2', () => haptics.win(2)],
  ['win 1', () => haptics.win(1)],
] as const) {
  const button = document.createElement('button');
  button.textContent = name;
  button.addEventListener('click', () => {
    act();
    say(`Vibrated ${name}`);
  });
  touch.append(button);
}

declare global {
  interface Window {
    __klSound?: { scenes: string[]; render(name: string, shiftFrames?: number): Promise<Rendered> };
  }
}

window.__klSound = { scenes: Object.keys(SCENES), render };
