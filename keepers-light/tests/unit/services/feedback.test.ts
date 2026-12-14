import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GESTURES, unlockOnGestures } from '../../../src/services/gestures';
import { KEEP_WIN_MS, PATTERNS, createHaptics, winPattern } from '../../../src/services/haptics';
import {
  KEEP_FIRST,
  KEEP_FIRST_MS,
  LANTERN_SCALE,
  REPLAY_GAP_S,
  REPLAY_LEAD_S,
  STEP_DEGREES,
  WIN_GAP_S,
  chordGain,
  chordSemitones,
  createSfx,
  keepEntry,
  lanternSemitones,
  noteHz,
  replayTimes,
  starSemitones,
  stepSemitones,
  winSemitones,
} from '../../../src/services/sfx';
import type { Kind } from '../../../src/services/sfx';
import { codeOf, sourceOf } from '../game/source';

/**
 * Sound and touch feedback against browsers that hold both back until the player has done
 * something, and against the cost of asking too early (a refusal in the console) or of keeping
 * audio open while nothing can be heard (a phone's audio hardware stays awake). Then what each
 * sound plays (DESIGN-HOOK H7 to H16), and the first stroke sung back at the first lift (H6).
 */

// --- A stand-in for the Web Audio API: it writes down what the service asks of it -----------------------

interface ParamCall {
  method: 'set' | 'exp' | 'linear' | 'target';
  value: number;
  time: number;
}

class FakeParam {
  value = 0;
  calls: ParamCall[] = [];
  cancelScheduledValues(): void {}
  setTargetAtTime(value: number, time: number): void {
    this.calls.push({ method: 'target', value, time });
  }
  setValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'set', value, time });
  }
  linearRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'linear', value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number): void {
    this.calls.push({ method: 'exp', value, time });
  }
}

class FakeNode {
  connections: FakeNode[] = [];
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  type = '';
  readonly gain = new FakeParam();
  readonly frequency = new FakeParam();
  readonly Q = new FakeParam();
  readonly delayTime = new FakeParam();
  buffer: unknown = null;
  loop = false;
  constructor(readonly kind: 'gain' | 'delay' | 'filter' | 'oscillator' | 'source' | 'destination') {}
  connect(target: FakeNode): FakeNode {
    this.connections.push(target);
    return target;
  }
  disconnect(): void {}
  start(when = 0): void {
    this.startedAt = when;
  }
  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeAudioContext {
  static made: FakeAudioContext[] = [];
  /** What a new context reports: browsers hand out a suspended one until they allow audio. */
  static initialState: AudioContextState = 'suspended';
  /** Whether resume() settles by itself, or only once allow() is called (a touch held down: no activation yet). */
  static holdResume = false;

  state: AudioContextState = FakeAudioContext.initialState;
  currentTime = 1;
  sampleRate = 100;
  destination = new FakeNode('destination');
  resumes = 0;
  suspends = 0;
  oscillators = 0;
  sources = 0;
  nodes: FakeNode[] = [];
  private held: Array<() => void> = [];

  constructor() {
    FakeAudioContext.made.push(this);
  }

  /** Like the real one: the state changes when the promise settles, not when it is asked. */
  resume(): Promise<void> {
    this.resumes += 1;
    if (FakeAudioContext.holdResume) return new Promise((done) => this.held.push(done));
    return Promise.resolve().then(() => {
      this.state = 'running';
    });
  }

  /** The browser grants activation (the finger lifts): every resume asked so far settles, running. */
  allow(): void {
    this.state = 'running';
    for (const done of this.held.splice(0)) done();
  }

  suspend(): Promise<void> {
    this.suspends += 1;
    return Promise.resolve().then(() => {
      this.state = 'suspended';
    });
  }

  private make(kind: FakeNode['kind']): FakeNode {
    const made = new FakeNode(kind);
    this.nodes.push(made);
    return made;
  }
  createGain(): FakeNode {
    return this.make('gain');
  }
  createDelay(): FakeNode {
    return this.make('delay');
  }
  createBiquadFilter(): FakeNode {
    return this.make('filter');
  }
  createBuffer(_channels: number, length: number): unknown {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource(): FakeNode {
    this.sources += 1;
    return this.make('source');
  }
  createOscillator(): FakeNode {
    this.oscillators += 1;
    return this.make('oscillator');
  }

  /** The gain every sound ends in: the one connected to the speakers. */
  master(): FakeNode {
    return this.nodes.find((n) => n.kind === 'gain' && n.connections.includes(this.destination))!;
  }
}

/** One tone as it would be heard: what was started, when, how loud and through which bus. */
interface Tone {
  type: string;
  freq: number;
  /** Where the pitch glides to by the end, or null. */
  glideTo: number | null;
  start: number;
  /** Seconds from the start to the loudest point. */
  attack: number;
  /** Seconds from the start to the end of the fade (the oscillator stops 30 ms later). */
  length: number;
  peak: number;
  /** 'chime': the bus with the short echo; 'master': dry. */
  bus: 'chime' | 'master' | 'other';
}

function busOf(ctx: FakeAudioContext, amp: FakeNode | undefined): Tone['bus'] {
  const bus = amp?.connections[0];
  if (!bus) return 'other';
  if (bus === ctx.master()) return 'master';
  return bus.connections.some((n) => n.kind === 'delay') ? 'chime' : 'other';
}

function peakOf(param: FakeParam): { peak: number; at: number; end: number } {
  const ramps = param.calls.filter((c) => c.method === 'exp');
  const loudest = ramps.reduce((best, c) => (c.value > best.value ? c : best), ramps[0] ?? { method: 'exp', value: 0, time: 0 });
  return { peak: loudest.value, at: loudest.time, end: ramps[ramps.length - 1]?.time ?? 0 };
}

/** Every audible tone started, in the order asked (the ambience's slow swell is not one). */
function tones(ctx: FakeAudioContext): Tone[] {
  return ctx.nodes
    .filter((n) => n.kind === 'oscillator' && n.startedAt !== null)
    .map((osc) => {
      const amp = osc.connections[0];
      const set = osc.frequency.calls.find((c) => c.method === 'set');
      const glide = osc.frequency.calls.find((c) => c.method === 'exp');
      const start = osc.startedAt ?? 0;
      const level = amp ? peakOf(amp.gain) : { peak: 0, at: start, end: start };
      return {
        type: osc.type,
        freq: set?.value ?? osc.frequency.value,
        glideTo: glide?.value ?? null,
        start,
        attack: level.at - start,
        length: level.end - start,
        peak: level.peak,
        bus: busOf(ctx, amp),
      };
    })
    .filter((t) => t.freq >= 20);
}

/** Every noise burst started: its filter and level. */
function noises(ctx: FakeAudioContext): Array<{ start: number; filter: string; freq: number; q: number; peak: number; length: number }> {
  return ctx.nodes
    .filter((n) => n.kind === 'source' && n.startedAt !== null && n.connections[0]?.kind === 'filter')
    .map((src) => {
      const filter = src.connections[0]!;
      const amp = filter.connections[0]!;
      const level = peakOf(amp.gain);
      return {
        start: src.startedAt ?? 0,
        filter: filter.type,
        freq: filter.frequency.calls[0]?.value ?? 0,
        q: filter.Q.value,
        peak: level.peak,
        length: level.end - (src.startedAt ?? 0),
      };
    })
    .filter((n) => n.length < 2);
}

/** The fundamentals only: a bell's 2x and 3x partials and a pluck's octave are left out. */
function fundamentals(list: Tone[]): Tone[] {
  return list.filter((t) => !list.some((o) => o.start === t.start && o.peak > t.peak && [2, 2.005, 3.01].some((r) => Math.abs(t.freq / o.freq - r) < 0.002)));
}

/** The tones `play` starts. */
function added(ctx: FakeAudioContext, play: () => void): Tone[] {
  const before = tones(ctx).length;
  play();
  return tones(ctx).slice(before);
}

/** Note names as heard, in Hz (equal temperament, A4 = 440). */
const HZ = {
  D4: 293.66, E4: 329.63, G4: 392.0, A4: 440.0, B4: 493.88, D5: 587.33, E5: 659.26, G5: 783.99, A5: 880.0, B5: 987.77, D6: 1174.66,
  E3: 164.81, G3: 196.0, B3: 246.94, 'C#5': 554.37, 'A#4': 466.16, C5: 523.25,
} as const;

const near = (actual: number, expected: number, tolerance = 0.6): boolean => Math.abs(actual - expected) <= tolerance;

interface FakeDocument {
  hidden: boolean;
  addEventListener(name: string, listener: () => void): void;
}

let visibilityListeners: Array<() => void> = [];
let fakeDocument: FakeDocument;

const ON = { sound: true, ambience: false, muted: false };
const OFF = { sound: false, ambience: true, muted: false };
const MUTED = { sound: true, ambience: true, muted: true };

/** Lets the promises of resume() and suspend() settle, and what the service chained on them. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function setUpAudio(): void {
  vi.useFakeTimers();
  FakeAudioContext.made = [];
  FakeAudioContext.initialState = 'suspended';
  FakeAudioContext.holdResume = false;
  visibilityListeners = [];
  fakeDocument = { hidden: false, addEventListener: (_name, listener) => void visibilityListeners.push(listener) };
  vi.stubGlobal('window', { AudioContext: FakeAudioContext, setTimeout: globalThis.setTimeout.bind(globalThis) });
  vi.stubGlobal('document', fakeDocument);
}

function tearDownAudio(): void {
  vi.unstubAllGlobals();
  vi.useRealTimers();
}

/** A service whose audio already runs, and its context, at audio time `at`. */
async function running(at = 1): Promise<{ sfx: ReturnType<typeof createSfx>; ctx: FakeAudioContext }> {
  const sfx = createSfx();
  sfx.configure(ON);
  sfx.unlock();
  await settle();
  const ctx = FakeAudioContext.made[FakeAudioContext.made.length - 1]!;
  ctx.currentTime = at;
  return { sfx, ctx };
}

describe('sound: no audio context while nothing can be heard', () => {
  beforeEach(setUpAudio);
  afterEach(tearDownAudio);

  it('with sound on, the first gesture makes the context and asks the browser to run it', async () => {
    const sfx = createSfx();
    sfx.configure(ON);
    // Settings are applied at start, long before any touch: a context made now would only earn a console warning.
    expect(FakeAudioContext.made).toHaveLength(0);

    sfx.unlock();
    expect(FakeAudioContext.made).toHaveLength(1);
    const ctx = FakeAudioContext.made[0]!;
    expect(ctx.resumes).toBe(1);
    await settle();

    // Every later gesture asks again only while the context is not running.
    sfx.unlock();
    sfx.unlock();
    expect(FakeAudioContext.made).toHaveLength(1);
    expect(ctx.resumes).toBe(1);

    sfx.step(0.5);
    expect(tones(ctx)).toHaveLength(2); // the pluck and its octave
  });

  it('with sound off, gestures make no audio context at all', () => {
    const sfx = createSfx();
    sfx.configure(OFF);
    for (let i = 0; i < 5; i++) sfx.unlock();
    sfx.step(0.5);
    sfx.lantern(1, 1);
    sfx.win(3);
    sfx.ui('toggle');
    expect(FakeAudioContext.made).toHaveLength(0);
  });

  it('muted by the portal counts as nothing to hear', () => {
    const sfx = createSfx();
    sfx.configure(MUTED);
    sfx.unlock();
    expect(FakeAudioContext.made).toHaveLength(0);
  });

  it('switching sound on after a gesture starts audio at once, and the switch answers with its own tick', async () => {
    const sfx = createSfx();
    sfx.configure(OFF);
    sfx.unlock(); // the pointer went down on the switch
    expect(FakeAudioContext.made).toHaveLength(0);

    sfx.configure(ON); // the click arrives: the app applies the setting...
    sfx.ui('toggle'); // ...and plays the tick of the switch
    expect(FakeAudioContext.made).toHaveLength(1);
    const ctx = FakeAudioContext.made[0]!;
    expect(ctx.resumes).toBe(1);
    expect(ctx.oscillators).toBe(0); // audio is still starting

    await settle();
    expect(ctx.oscillators).toBe(1); // the tick, a moment late rather than never
  });

  it('switching sound off lets the context rest after the fade, and not before', async () => {
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.unlock();
    await settle();
    const ctx = FakeAudioContext.made[0]!;
    expect(ctx.state).toBe('running');

    sfx.configure(OFF);
    vi.advanceTimersByTime(399);
    expect(ctx.suspends).toBe(0);
    vi.advanceTimersByTime(1);
    expect(ctx.suspends).toBe(1);
    await settle();
    expect(ctx.state).toBe('suspended');

    // Later gestures do not wake it, and neither does coming back to the page.
    sfx.unlock();
    sfx.unlock();
    for (const listener of visibilityListeners) listener();
    await settle();
    expect(ctx.resumes).toBe(1);
    expect(ctx.state).toBe('suspended');
    expect(FakeAudioContext.made).toHaveLength(1);
  });

  it('sound switched off and on again within the fade never rests', async () => {
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.unlock();
    await settle();
    const ctx = FakeAudioContext.made[0]!;

    sfx.configure(OFF);
    vi.advanceTimersByTime(200);
    sfx.configure(ON);
    vi.advanceTimersByTime(5000);
    expect(ctx.suspends).toBe(0);
    expect(ctx.state).toBe('running');
  });

  it('a resting context runs again as soon as sound is switched back on', async () => {
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.unlock();
    await settle();
    const ctx = FakeAudioContext.made[0]!;
    sfx.configure(OFF);
    vi.advanceTimersByTime(400);
    await settle();
    expect(ctx.state).toBe('suspended');

    sfx.configure(ON);
    expect(ctx.resumes).toBe(2);
    await settle();
    expect(ctx.state).toBe('running');
    expect(FakeAudioContext.made).toHaveLength(1);
  });

  it('the portal unmuting counts like the switch', async () => {
    const sfx = createSfx();
    sfx.configure(MUTED);
    sfx.unlock();
    expect(FakeAudioContext.made).toHaveLength(0);
    sfx.configure({ ...MUTED, muted: false });
    expect(FakeAudioContext.made).toHaveLength(1);
    await settle();
    expect(FakeAudioContext.made[0]!.state).toBe('running');
  });

  it('a hidden page suspends audio and a visible one resumes it, while sound is on', async () => {
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.unlock();
    await settle();
    const ctx = FakeAudioContext.made[0]!;

    fakeDocument.hidden = true;
    for (const listener of visibilityListeners) listener();
    expect(ctx.suspends).toBe(1);

    fakeDocument.hidden = false;
    for (const listener of visibilityListeners) listener();
    expect(ctx.resumes).toBe(2);
  });

  it('a browser without Web Audio is asked once and then left alone', () => {
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout.bind(globalThis) });
    const sfx = createSfx();
    sfx.configure(ON);
    expect(() => {
      sfx.step(0.2);
      sfx.lantern(1, 2);
      sfx.unlock();
      sfx.unlock();
      sfx.lantern(2, 2);
      sfx.win(3);
      sfx.ui('toggle');
      sfx.configure(OFF);
      vi.advanceTimersByTime(1000);
    }).not.toThrow();
    expect(FakeAudioContext.made).toHaveLength(0);
  });

  it('the context starts at full level, so the first note after audio runs is not swallowed by a fade-in', async () => {
    const { ctx } = await running();
    expect(ctx.master().gain.value).toBe(0.9);
  });
});

// --- The notes --------------------------------------------------------------------------------------------

describe('the notes of every voice (pure)', () => {
  const name = (semis: number): string => {
    const found = Object.entries(HZ).find(([, hz]) => near(noteHz(semis), hz));
    return found ? found[0] : `${noteHz(semis).toFixed(1)} Hz`;
  };

  it('a step climbs G4 A4 B4 D5 E5 G5 A5 B5 as the island fills (H7)', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => name(stepSemitones(i / 7)))).toEqual(['G4', 'A4', 'B4', 'D5', 'E5', 'G5', 'A5', 'B5']);
    expect(STEP_DEGREES).toEqual([0, 2, 4, 7, 9, 12, 14, 16]);
    // Rounded to the nearest of the eight, and never out of range.
    expect(name(stepSemitones(0.07))).toBe('G4');
    expect(name(stepSemitones(0.08))).toBe('A4');
    expect([-1, 2, Number.NaN, Infinity].map((p) => name(stepSemitones(p)))).toEqual(['G4', 'B5', 'G4', 'G4']);
  });

  it('the last lantern of a board is always G5, and every lantern of one board sounds a different note (H8)', () => {
    expect(LANTERN_SCALE).toEqual([-5, -3, 0, 2, 4, 7, 9, 12]);
    const board = (total: number): string[] => Array.from({ length: total }, (_, i) => name(lanternSemitones(i + 1, total)));
    expect(board(1)).toEqual(['G5']);
    expect(board(2)).toEqual(['E5', 'G5']);
    expect(board(3)).toEqual(['D5', 'E5', 'G5']);
    expect(board(7)).toEqual(['E4', 'G4', 'A4', 'B4', 'D5', 'E5', 'G5']);
    expect(board(8)).toEqual(['D4', 'E4', 'G4', 'A4', 'B4', 'D5', 'E5', 'G5']);
    for (let total = 1; total <= 8; total++) expect(new Set(board(total)).size, `${total} lanterns`).toBe(total);
    // Out of range: never a note off the scale.
    expect(name(lanternSemitones(1, 12))).toBe('D4');
    expect(name(lanternSemitones(3, 2))).toBe('G5');
    expect(name(lanternSemitones(Number.NaN, 2))).toBe('G5');
  });

  it("the daily's chord rings every lantern once, the onset at most 0.15 together (H15)", () => {
    for (let total = 1; total <= 7; total++) {
      const notes = chordSemitones(total);
      expect(notes.map(name)).toEqual(Array.from({ length: total }, (_, i) => name(lanternSemitones(i + 1, total))));
      const gain = chordGain(notes.length);
      expect(gain).toBeCloseTo(Math.min(0.05, 0.15 / total), 10);
      expect(gain * notes.length, `${total} lanterns`).toBeLessThanOrEqual(0.15 + 1e-12);
    }
    expect(chordSemitones(0)).toEqual([]);
    expect(chordSemitones(-2)).toEqual([]);
    expect(chordSemitones(Number.NaN)).toEqual([]);
    expect(chordSemitones(30)).toHaveLength(8);
  });

  it('the win is G major, or E minor 7, and two and one stars take the same places as today (H15)', () => {
    const names = (stars: number, voicing?: 'major' | 'minor'): string[] => winSemitones(stars, voicing).map((n) => name(n));
    expect(winSemitones(3)).toEqual([0, 4, 7, 12, 16, 19, 24]);
    expect(winSemitones(2)).toEqual([0, 4, 7, 12, 16]);
    expect(winSemitones(1)).toEqual([0, 7, 12]);
    expect(winSemitones(0)).toEqual([0, 7, 12]);
    expect(winSemitones(3, 'minor')).toEqual([-3, 0, 4, 7, 9, 12, 16]);
    expect(names(3, 'minor')).toEqual(['E4', 'G4', 'B4', 'D5', 'E5', 'G5', 'B5']);
    expect(winSemitones(2, 'minor')).toEqual([-3, 0, 4, 7, 9]);
    expect(winSemitones(1, 'minor')).toEqual([-3, 4, 7]);
    expect(names(1, 'minor')).toEqual(['E4', 'B4', 'D5']);
  });

  it('the stars ring D5, E5, G5', () => {
    expect([1, 2, 3].map((i) => name(starSemitones(i)))).toEqual(['D5', 'E5', 'G5']);
    expect([0, 4, Number.NaN].map((i) => name(starSemitones(i)))).toEqual(['D5', 'G5', 'D5']);
  });
});

describe('what each voice plays (through a recording audio context)', () => {
  beforeEach(setUpAudio);
  afterEach(tearDownAudio);

  it('a step is a soft pluck in key: the note at 0.035 for 75 ms, its octave at 0.012, a 3200 Hz click (H7)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.step(3 / 7);
    expect(tones(ctx)).toEqual([
      { type: 'sine', freq: noteHz(7), glideTo: null, start: 2, attack: expect.closeTo(0.003, 6) as number, length: expect.closeTo(0.075, 6) as number, peak: 0.035, bus: 'master' },
      { type: 'sine', freq: noteHz(7) * 2, glideTo: null, start: 2, attack: expect.closeTo(0.003, 6) as number, length: expect.closeTo(0.045, 6) as number, peak: 0.012, bus: 'master' },
    ]);
    expect(near(tones(ctx)[0]!.freq, HZ.D5)).toBe(true);
    expect(noises(ctx)).toEqual([{ start: 2, filter: 'bandpass', freq: 3200, q: 1.5, peak: 0.02, length: expect.closeTo(0.012, 6) as number }]);
  });

  it('steps closer together than 28 ms are one tick; the next one after that is heard', async () => {
    const { sfx, ctx } = await running(2);
    sfx.step(0);
    sfx.step(1 / 7);
    ctx.currentTime = 2.027;
    sfx.step(2 / 7);
    ctx.currentTime = 2.029;
    sfx.step(3 / 7);
    expect(fundamentals(tones(ctx)).map((t) => [t.start, Math.round(t.freq)])).toEqual([
      [2, 392],
      [2.029, 587],
    ]);
  });

  it('a lantern rings a bell on its note through the echo bus; muted, a plain quiet sine with no partials and no echo (H8, H10)', async () => {
    const { sfx, ctx } = await running(3);
    sfx.lantern(1, 2);
    const bell = tones(ctx);
    expect(bell.map((t) => [Math.round(t.freq * 100) / 100, t.peak, t.bus, Math.round(t.length * 100) / 100])).toEqual([
      [Math.round(noteHz(9) * 100) / 100, 0.12, 'chime', 0.9],
      [Math.round(noteHz(9) * 2.005 * 100) / 100, 0.12 * 0.32, 'chime', 0.54],
      [Math.round(noteHz(9) * 3.01 * 100) / 100, 0.12 * 0.12, 'chime', 0.27],
    ]);
    expect(near(bell[0]!.freq, HZ.E5)).toBe(true);

    ctx.currentTime = 4;
    sfx.lantern(2, 2, { muted: true });
    const plain = tones(ctx).filter((t) => t.start === 4);
    expect(plain).toEqual([{ type: 'sine', freq: noteHz(12), glideTo: null, start: 4, attack: expect.closeTo(0.008, 6) as number, length: expect.closeTo(0.5, 6) as number, peak: 0.06, bus: 'master' }]);
  });

  it('undo falls a whole tone from the removed tile\'s step note, swelling in over 45 ms, cut at 70 ms (H7)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.undo(3 / 7); // the removed tile sounded D5
    const [main, octave] = tones(ctx);
    expect(near(main!.freq, HZ.D5)).toBe(true);
    expect(near(main!.glideTo!, HZ.C5)).toBe(true);
    expect(main).toMatchObject({ type: 'sine', peak: 0.03, bus: 'master' });
    expect(main!.attack).toBeCloseTo(0.045, 6);
    expect(main!.length).toBeCloseTo(0.07, 6);
    expect(octave!.freq).toBeCloseTo(main!.freq * 2, 6);
    expect(octave!.peak).toBe(0.008);
    expect(tones(ctx)).toHaveLength(2);
  });

  it('a refused move knocks: a triangle from E4 to B3, a 1100 Hz tap and the low thud (H7)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.bump();
    const [knock, thud] = tones(ctx);
    expect(knock).toMatchObject({ type: 'triangle', peak: 0.06, bus: 'master' });
    expect(near(knock!.freq, HZ.E4) && near(knock!.glideTo!, HZ.B3)).toBe(true);
    expect(knock!.length).toBeCloseTo(0.09, 6);
    expect(thud).toMatchObject({ type: 'sine', freq: 104, glideTo: 82, peak: 0.08 });
    expect(noises(ctx)).toEqual([{ start: 2, filter: 'bandpass', freq: 1100, q: 2, peak: 0.035, length: expect.closeTo(0.03, 6) as number }]);
  });

  it('cut-off tiles sigh: D5 to C#5, then B4 to A#4 120 ms later (H7)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.stranded();
    const [first, second] = tones(ctx);
    expect(near(first!.freq, HZ.D5) && near(first!.glideTo!, HZ['C#5'])).toBe(true);
    expect(first).toMatchObject({ start: 2, peak: 0.04, attack: expect.closeTo(0.02, 6) as number, length: expect.closeTo(0.22, 6) as number });
    expect(near(second!.freq, HZ.B4) && near(second!.glideTo!, HZ['A#4'])).toBe(true);
    expect(second).toMatchObject({ start: 2.12, peak: 0.035, length: expect.closeTo(0.3, 6) as number });
  });

  it('an echo rings the lantern softly with no echo bus (H14)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.echo(3, 3);
    const echo = tones(ctx);
    expect(echo).toHaveLength(3);
    expect(near(echo[0]!.freq, HZ.G5)).toBe(true);
    expect(echo.map((t) => t.bus)).toEqual(['master', 'master', 'master']);
    expect(echo[0]!.peak).toBe(0.05);
  });

  it("the daily's chord rings every lantern together, dry, each at min(0.05, 0.15 / total) (H15)", async () => {
    const { sfx, ctx } = await running(2);
    sfx.chord(5);
    const notes = fundamentals(tones(ctx));
    expect(notes.map((t) => t.freq)).toEqual([2, 4, 7, 9, 12].map(noteHz));
    expect(new Set(notes.map((t) => t.start))).toEqual(new Set([2]));
    expect(notes.every((t) => t.peak === 0.03 && t.bus === 'master')).toBe(true);
    expect(notes.reduce((sum, t) => sum + t.peak, 0)).toBeCloseTo(0.15, 10);
  });

  it('the stars and the house ring their bells; the house 90 ms apart (H15, H16)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.star(2);
    expect(fundamentals(tones(ctx)).map((t) => [Math.round(t.freq), t.peak, t.bus])).toEqual([[659, 0.07, 'chime']]);

    ctx.currentTime = 3;
    sfx.house();
    const house = fundamentals(tones(ctx).filter((t) => t.start >= 3));
    expect(house.map((t) => [Math.round(t.freq), Math.round((t.start - 3) * 1000), t.peak])).toEqual([
      [784, 0, 0.06],
      [988, 90, 0.06],
      [1175, 180, 0.06],
    ]);
  });

  it('the win plays its voicing as bells 85 ms apart over the low root (H14, H15)', async () => {
    const { sfx, ctx } = await running(2);
    sfx.win(3, 'minor');
    const win = tones(ctx);
    const bells = fundamentals(win).filter((t) => t.peak === 0.085);
    expect(bells.map((t) => Math.round(t.freq))).toEqual([330, 392, 494, 587, 659, 784, 988]);
    expect(bells.map((t) => Math.round((t.start - 2) * 1000))).toEqual([0, 85, 170, 255, 340, 425, 510]);
    const pad = win.find((t) => t.peak === 0.06)!;
    expect(near(pad.freq, HZ.E3)).toBe(true);

    ctx.currentTime = 5;
    sfx.win(1);
    const one = fundamentals(tones(ctx).filter((t) => t.start >= 5));
    expect(one.filter((t) => t.peak === 0.085).map((t) => Math.round(t.freq))).toEqual([392, 587, 784]);
    expect(near(one.find((t) => t.peak === 0.06)!.freq, HZ.G3)).toBe(true);
  });

  it('no tone of a touch sound, an echo, a star or the house is as loud as a lantern bell (0.12); the measured peaks are in the offline renders', async () => {
    const { sfx, ctx } = await running(2);
    for (const [label, play] of [
      ['step', () => sfx.step(1)],
      ['undo', () => sfx.undo(1)],
      ['bump', () => sfx.bump()],
      ['stranded', () => sfx.stranded()],
      ['muted lantern', () => sfx.lantern(1, 1, { muted: true })],
      ['echo', () => sfx.echo(1, 1)],
      ['star', () => sfx.star(3)],
      ['house', () => sfx.house()],
      ['chord', () => sfx.chord(1)],
    ] as const) {
      ctx.currentTime += 1;
      const loudest = Math.max(...added(ctx, play).map((t) => t.peak));
      expect(loudest, label).toBeGreaterThan(0);
      expect(loudest, label).toBeLessThan(0.12);
    }
  });
});

// --- The first stroke sings back (H6) -----------------------------------------------------------------------

describe('the queue and the replay, as pure rules', () => {
  it('keeps at most 16, none more than 3000 ms older than the newest', () => {
    let queue: Array<{ at: number }> = [];
    for (let i = 0; i < 20; i++) queue = keepEntry(queue, { at: i * 10 });
    expect(queue.map((e) => e.at)).toEqual(Array.from({ length: 16 }, (_, i) => (i + 4) * 10));
    expect(KEEP_FIRST).toBe(16);

    expect(keepEntry([{ at: 0 }, { at: 500 }], { at: 3000 }).map((e) => e.at)).toEqual([0, 500, 3000]);
    expect(keepEntry([{ at: 0 }, { at: 500 }], { at: 3001 }).map((e) => e.at)).toEqual([500, 3001]);
    expect(KEEP_FIRST_MS).toBe(3000);
  });

  it('schedules the first 30 ms after audio runs, then every 45 ms, a win 120 ms after the one before', () => {
    const kinds: Kind[] = ['chime', 'step', 'step', 'win'];
    expect(replayTimes(kinds, 10).map((t) => Math.round(t * 1000))).toEqual([10_030, 10_075, 10_120, 10_240]);
    expect(replayTimes(['win'], 2)).toEqual([2 + REPLAY_LEAD_S]);
    expect(replayTimes([], 2)).toEqual([]);
    expect([REPLAY_LEAD_S, REPLAY_GAP_S, WIN_GAP_S]).toEqual([0.03, 0.045, 0.12]);
  });
});

describe('the first stroke sings back at the first lift (H6)', () => {
  beforeEach(() => {
    setUpAudio();
    FakeAudioContext.holdResume = true;
  });
  afterEach(tearDownAudio);

  /** The phone's first touch: pointerdown asks, the context is made, and the browser holds it until the lift. */
  function touchDown(): { sfx: ReturnType<typeof createSfx>; ctx: FakeAudioContext } {
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.unlock();
    return { sfx, ctx: FakeAudioContext.made[0]! };
  }

  /** Board 1 drawn in one stroke: the lantern on the first step, seven steps, 150 ms a tile. */
  function drawBoardOne(sfx: ReturnType<typeof createSfx>): void {
    sfx.lantern(1, 1);
    for (let k = 2; k <= 8; k++) {
      vi.advanceTimersByTime(150); // a suspended context's own clock stands still meanwhile
      sfx.step(k / 8);
    }
  }

  async function lift(ctx: FakeAudioContext, at: number): Promise<void> {
    ctx.currentTime = at;
    ctx.allow();
    await settle();
  }

  it('lifted after the win: the steps 45 ms apart, the lantern in its place, the win 120 ms after the last', async () => {
    const { sfx, ctx } = touchDown();
    drawBoardOne(sfx);
    vi.advanceTimersByTime(462);
    sfx.win(3);
    vi.advanceTimersByTime(600); // the finger rests on the last tile
    expect(tones(ctx)).toEqual([]);

    await lift(ctx, 0.4);
    const heard = fundamentals(tones(ctx));
    const ms = (t: Tone): number => Math.round((t.start - 0.4) * 1000);
    // The lantern's bell first (G5), then the seven steps climbing, then the win's seven bells.
    const lantern = heard.filter((t) => t.peak === 0.12);
    expect(lantern.map((t) => [ms(t), Math.round(t.freq)])).toEqual([[30, 784]]);
    const steps = heard.filter((t) => t.peak === 0.035);
    expect(steps.map(ms)).toEqual([75, 120, 165, 210, 255, 300, 345]);
    expect(steps.map((t) => Math.round(t.freq))).toEqual([494, 587, 659, 659, 784, 880, 988]);
    const win = heard.filter((t) => t.peak === 0.085);
    expect(win.map(ms)).toEqual([465, 550, 635, 720, 805, 890, 975]);
    expect(win[0]!.freq).toBe(noteHz(0));
    // Nothing is played twice: one bell, seven plucks, one chord.
    expect(heard.filter((t) => t.peak === 0.06)).toHaveLength(1); // the win's low root
  });

  it('lifted before the win: the run plays, a live echo is dropped, the live win starts 120 ms after the run', async () => {
    const { sfx, ctx } = touchDown();
    drawBoardOne(sfx);
    vi.advanceTimersByTime(200);
    await lift(ctx, 1); // the run: 1.03 to 1.345
    const run = fundamentals(tones(ctx));
    expect(run.map((t) => Math.round((t.start - 1) * 1000))).toEqual([30, 75, 120, 165, 210, 255, 300, 345]);

    // The comet passes the lantern while the run plays: the run has rung it already.
    ctx.currentTime = 1.2;
    expect(added(ctx, () => sfx.echo(1, 1))).toEqual([]);

    // R comes while the run is still playing: the chord waits until 120 ms after the run's last note.
    ctx.currentTime = 1.262;
    sfx.win(3);
    const win = fundamentals(tones(ctx)).filter((t) => t.peak === 0.085);
    expect(win.map((t) => Math.round(t.start * 1000))).toEqual([1465, 1550, 1635, 1720, 1805, 1890, 1975]);

    // Live steps are heard at once, as usual.
    expect(fundamentals(added(ctx, () => sfx.step(0))).map((t) => [Math.round(t.start * 1000), Math.round(t.freq)])).toEqual([[1262, 392]]);
  });

  it('while the run plays, the daily chord, a star and the house wait too; once it is over, everything is at once', async () => {
    const { sfx, ctx } = touchDown();
    sfx.lantern(1, 2);
    sfx.step(0.5);
    sfx.lantern(2, 2);
    await lift(ctx, 2); // the run: 2.03, 2.075, 2.12
    const startsOf = (play: () => void): number[] => fundamentals(added(ctx, play)).map((t) => Math.round(t.start * 1000));
    ctx.currentTime = 2.05;
    expect(startsOf(() => sfx.chord(2))).toEqual([2240, 2240]);
    expect(startsOf(() => sfx.star(1))).toEqual([2240]);
    expect(startsOf(() => sfx.house())).toEqual([2240, 2330, 2420]);
    expect(startsOf(() => sfx.bump())).toEqual([2050, 2050]); // every other sound plays as usual
    // Past the run's last note an echo is heard again; a win still keeps 120 ms after that note.
    ctx.currentTime = 2.13;
    expect(startsOf(() => sfx.echo(2, 2))).toEqual([2130]);
    // Three bells 85 ms apart, and the low root with the first.
    expect(startsOf(() => sfx.win(1))).toEqual([2240, 2325, 2410, 2240]);
    ctx.currentTime = 2.5;
    expect(startsOf(() => sfx.win(1))).toEqual([2500, 2585, 2670, 2500]);
    expect(startsOf(() => sfx.echo(1, 2))).toEqual([2500]);
  });

  it('an echo is never kept for the replay', async () => {
    const { sfx, ctx } = touchDown();
    sfx.echo(1, 1);
    sfx.echo(1, 1);
    await lift(ctx, 1);
    expect(tones(ctx)).toEqual([]);
  });

  it('sound off, then on later: nothing is kept and nothing plays; switched off after the stroke, the kept sounds are let go', async () => {
    const sfx = createSfx();
    sfx.configure(OFF);
    sfx.unlock();
    sfx.lantern(1, 1);
    sfx.step(0.5);
    sfx.win(3);
    sfx.configure(ON);
    const ctx = FakeAudioContext.made[0]!;
    await lift(ctx, 1);
    expect(tones(ctx)).toEqual([]);

    const muted = createSfx();
    muted.configure(MUTED);
    muted.lantern(1, 1);
    muted.configure(ON);
    muted.unlock();
    await lift(FakeAudioContext.made[1]!, 1);
    expect(tones(FakeAudioContext.made[1]!)).toEqual([]);

    const later = createSfx();
    later.configure(ON);
    later.unlock();
    later.lantern(1, 1);
    later.step(0.5);
    later.configure(OFF);
    later.configure(ON);
    const third = FakeAudioContext.made[2]!;
    await lift(third, 1);
    expect(tones(third)).toEqual([]);
  });

  it('20 sounds keep the newest 16', async () => {
    const { sfx, ctx } = touchDown();
    for (let i = 0; i < 20; i++) {
      sfx.step(i / 19);
      vi.advanceTimersByTime(50);
    }
    await lift(ctx, 1);
    const plucks = fundamentals(tones(ctx));
    expect(plucks).toHaveLength(16);
    expect(plucks[0]!.freq).toBe(noteHz(stepSemitones(4 / 19)));
    expect(plucks[15]!.freq).toBe(noteHz(stepSemitones(1)));
  });

  it('a sound more than 3 s older than the newest is dropped; all are dropped when the newest is more than 3 s old at the lift', async () => {
    const { sfx, ctx } = touchDown();
    sfx.lantern(1, 2);
    vi.advanceTimersByTime(1000);
    sfx.step(0.1); // A4
    vi.advanceTimersByTime(2001);
    sfx.lantern(2, 2); // 3001 ms after the first lantern, 2001 ms after the step
    await lift(ctx, 1);
    expect(fundamentals(tones(ctx)).map((t) => [Math.round((t.start - 1) * 1000), Math.round(t.freq)])).toEqual([
      [30, 440],
      [75, 784],
    ]);

    const stale = createSfx();
    stale.configure(ON);
    stale.unlock();
    stale.lantern(1, 1);
    stale.step(0.5);
    vi.advanceTimersByTime(3001);
    await lift(FakeAudioContext.made[1]!, 1);
    expect(tones(FakeAudioContext.made[1]!)).toEqual([]);

    const fresh = createSfx();
    fresh.configure(ON);
    fresh.unlock();
    fresh.ui('toggle');
    vi.advanceTimersByTime(3000);
    await lift(FakeAudioContext.made[2]!, 1);
    expect(tones(FakeAudioContext.made[2]!)).toHaveLength(1);
  });

  it('only the first run replays: a context suspended later keeps one chime for 1200 ms, and no step', async () => {
    const { sfx, ctx } = touchDown();
    sfx.lantern(1, 1);
    await lift(ctx, 1);
    expect(fundamentals(tones(ctx))).toHaveLength(1);
    FakeAudioContext.holdResume = false;

    // The tab is hidden: audio rests. A stroke and a win are asked for meanwhile.
    fakeDocument.hidden = true;
    for (const listener of visibilityListeners) listener();
    await settle();
    expect(ctx.state).toBe('suspended');
    sfx.step(0.2);
    sfx.lantern(1, 2);
    sfx.step(0.4);
    sfx.win(2);
    vi.advanceTimersByTime(1000);
    fakeDocument.hidden = false;
    ctx.currentTime = 9;
    for (const listener of visibilityListeners) listener();
    await settle();
    // Only the last chime, at once, not a phrase.
    const back = fundamentals(tones(ctx).filter((t) => t.start >= 9));
    expect(back.filter((t) => t.peak === 0.085).map((t) => Math.round((t.start - 9) * 1000))).toEqual([0, 85, 170, 255, 340]);
    expect(back.filter((t) => t.peak !== 0.085 && t.peak !== 0.06)).toEqual([]);

    // Hidden again for longer than 1200 ms: the chime is let go.
    fakeDocument.hidden = true;
    for (const listener of visibilityListeners) listener();
    await settle();
    sfx.lantern(2, 2);
    vi.advanceTimersByTime(1201);
    fakeDocument.hidden = false;
    ctx.currentTime = 20;
    for (const listener of visibilityListeners) listener();
    await settle();
    expect(tones(ctx).filter((t) => t.start >= 20)).toEqual([]);
  });

  it('a later gesture after the run does not play the run again', async () => {
    const { sfx, ctx } = touchDown();
    sfx.lantern(1, 1);
    sfx.unlock(); // pointerup and touchend of the same lift ask again
    sfx.unlock();
    await lift(ctx, 1);
    sfx.unlock();
    sfx.unlock();
    await settle();
    expect(fundamentals(tones(ctx))).toHaveLength(1);
  });

  it('a context that runs from the moment it is made sings the stroke back at that first gesture', async () => {
    FakeAudioContext.initialState = 'running';
    const sfx = createSfx();
    sfx.configure(ON);
    sfx.step(0.25);
    sfx.lantern(1, 1);
    sfx.unlock();
    const ctx = FakeAudioContext.made[0]!;
    expect(fundamentals(tones(ctx)).map((t) => Math.round((t.start - 1) * 1000))).toEqual([30, 75]);
  });

  it("a restart's four undos, 35 ms apart or all at once, are all heard (H12)", async () => {
    const { sfx, ctx } = touchDown();
    await lift(ctx, 1);
    [1, 6 / 7, 5 / 7, 4 / 7].forEach((p, i) => {
      ctx.currentTime = 2 + i * 0.035;
      sfx.undo(p);
    });
    ctx.currentTime = 3;
    [1, 6 / 7, 5 / 7, 4 / 7].forEach((p) => sfx.undo(p));
    const undos = fundamentals(tones(ctx));
    expect(undos.map((t) => [Math.round(t.start * 1000), Math.round(t.freq)])).toEqual([
      [2000, 988],
      [2035, 880],
      [2070, 784],
      [2105, 659],
      [3000, 988],
      [3000, 880],
      [3000, 784],
      [3000, 659],
    ]);
  });

  it('before the first lift the restart\'s undos are kept in order', async () => {
    const { sfx, ctx } = touchDown();
    [1, 6 / 7, 5 / 7, 4 / 7].forEach((p) => sfx.undo(p));
    await lift(ctx, 1);
    expect(fundamentals(tones(ctx)).map((t) => [Math.round((t.start - 1) * 1000), Math.round(t.freq)])).toEqual([
      [30, 988],
      [75, 880],
      [120, 784],
      [165, 659],
    ]);
  });

  it('a first stroke that crosses three tiles in one frame keeps all three steps: the replay spaces them itself', async () => {
    const { sfx, ctx } = touchDown();
    [0.25, 0.5, 0.75].forEach((p) => sfx.step(p));
    await lift(ctx, 1);
    expect(fundamentals(tones(ctx)).map((t) => [Math.round((t.start - 1) * 1000), Math.round(t.freq)])).toEqual([
      [30, 494],
      [75, 659],
      [120, 784],
    ]);
  });
});

// --- Touch --------------------------------------------------------------------------------------------------

describe('haptics: nothing is asked of the browser before the first gesture', () => {
  let vibrate: ReturnType<typeof vi.fn>;

  function stubNavigator(hasBeenActive: boolean | undefined): { userActivation?: { hasBeenActive: boolean } } {
    vibrate = vi.fn(() => true);
    const nav: { vibrate: typeof vibrate; userActivation?: { hasBeenActive: boolean } } = { vibrate };
    if (hasBeenActive !== undefined) nav.userActivation = { hasBeenActive };
    vi.stubGlobal('navigator', nav);
    return nav;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('applying "haptics off" at start does not ask to stop a vibration that cannot be running', () => {
    stubNavigator(false);
    const haptics = createHaptics();
    haptics.configure({ enabled: false });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('switching haptics off after a gesture stops a running pattern', () => {
    const nav = stubNavigator(false);
    const haptics = createHaptics();
    haptics.configure({ enabled: true });
    haptics.win(3);
    expect(vibrate).not.toHaveBeenCalled(); // still before the first gesture

    nav.userActivation!.hasBeenActive = true;
    haptics.win(3);
    expect(vibrate).toHaveBeenCalledTimes(1);

    haptics.configure({ enabled: false });
    expect(vibrate).toHaveBeenCalledTimes(2);
    expect(vibrate).toHaveBeenLastCalledWith(0);

    haptics.bump();
    haptics.lantern();
    haptics.unlock();
    expect(vibrate).toHaveBeenCalledTimes(2);
  });

  it('where the browser cannot say whether a gesture happened, the stop is still sent', () => {
    stubNavigator(undefined);
    const haptics = createHaptics();
    haptics.configure({ enabled: false });
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(0);
  });

  it('switching haptics on asks nothing by itself', () => {
    stubNavigator(true);
    const haptics = createHaptics();
    haptics.configure({ enabled: true });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('a browser that throws on vibrate, or has none, is never a problem', () => {
    vi.stubGlobal('navigator', {
      userActivation: { hasBeenActive: true },
      vibrate: () => {
        throw new Error('blocked');
      },
    });
    const haptics = createHaptics();
    expect(() => {
      haptics.configure({ enabled: false });
      haptics.configure({ enabled: true });
      haptics.step();
      haptics.win(3);
      haptics.unlock();
    }).not.toThrow();

    vi.stubGlobal('navigator', {});
    const none = createHaptics();
    expect(() => {
      none.configure({ enabled: false });
      none.configure({ enabled: true });
      none.stranded();
      none.win(1);
      none.unlock();
    }).not.toThrow();
  });

  it('the patterns: a step 12 ms, a lantern 24, a refusal [14,40,14], cut-off tiles [12,60,12], an undo 10 (H11)', () => {
    stubNavigator(true);
    const haptics = createHaptics();
    haptics.step();
    haptics.lantern();
    haptics.bump();
    haptics.stranded();
    haptics.undo();
    expect(vibrate.mock.calls).toEqual([[12], [24], [[14, 40, 14]], [[12, 60, 12]], [10]]);
    expect(PATTERNS).toEqual({ step: 12, lantern: 24, bump: [14, 40, 14], stranded: [12, 60, 12], undo: 10 });
  });

  it('the win follows the chord: 3 stars [18,237,22,233,30], 2 [18,237,30], 1 [18,152,30] (H11)', () => {
    stubNavigator(true);
    const haptics = createHaptics();
    haptics.win(3);
    haptics.win(2);
    haptics.win(1);
    haptics.win(0);
    expect(vibrate.mock.calls).toEqual([[[18, 237, 22, 233, 30]], [[18, 237, 30]], [[18, 152, 30]], [[18, 152, 30]]]);
    // The pulses land on the chord's G's: 0, 255, 510 ms for three stars; 0, 255 for two; 0, 170 for one.
    const onsets = (pattern: number[]): number[] => pattern.reduce<number[]>((at, _, i) => (i % 2 === 0 ? [...at, pattern.slice(0, i).reduce((a, b) => a + b, 0)] : at), []);
    expect([3, 2, 1].map((stars) => onsets(winPattern(stars)))).toEqual([[0, 255, 510], [0, 255], [0, 170]]);
  });

  it('steps closer than 35 ms are one tick; undos are never merged', () => {
    stubNavigator(true);
    const haptics = createHaptics();
    haptics.step();
    vi.advanceTimersByTime(34);
    haptics.step();
    vi.advanceTimersByTime(1);
    haptics.step();
    haptics.undo();
    haptics.undo();
    expect(vibrate.mock.calls).toEqual([[12], [12], [10], [10]]);
  });

  it('a win refused for want of a gesture is played by the first gesture that grants one, once (H6)', () => {
    const nav = stubNavigator(false);
    const haptics = createHaptics();
    haptics.step(); // the first stroke's ticks are not kept
    haptics.win(3);
    expect(vibrate).not.toHaveBeenCalled();

    haptics.unlock(); // the touch going down: no activation yet, still kept
    expect(vibrate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(800);
    nav.userActivation!.hasBeenActive = true; // the finger lifts
    haptics.unlock();
    expect(vibrate.mock.calls).toEqual([[[18, 237, 22, 233, 30]]]);
    haptics.unlock(); // touchend and click of the same lift
    haptics.unlock();
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('a kept win is let go after 3000 ms', () => {
    const nav = stubNavigator(false);
    const haptics = createHaptics();
    haptics.win(2);
    vi.advanceTimersByTime(KEEP_WIN_MS);
    nav.userActivation!.hasBeenActive = true;
    haptics.unlock();
    expect(vibrate.mock.calls).toEqual([[[18, 237, 30]]]);

    const late = createHaptics();
    nav.userActivation!.hasBeenActive = false;
    late.win(2);
    vi.advanceTimersByTime(KEEP_WIN_MS + 1);
    nav.userActivation!.hasBeenActive = true;
    late.unlock();
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('never with haptics off: neither kept while off, nor played once switched off', () => {
    const nav = stubNavigator(false);
    const off = createHaptics();
    off.configure({ enabled: false });
    off.win(3);
    nav.userActivation!.hasBeenActive = true;
    off.configure({ enabled: true });
    off.unlock();
    expect(vibrate).not.toHaveBeenCalled();

    nav.userActivation!.hasBeenActive = false;
    const switched = createHaptics();
    switched.win(3);
    switched.configure({ enabled: false }); // before a gesture: nothing is asked of the browser
    nav.userActivation!.hasBeenActive = true;
    switched.configure({ enabled: true });
    switched.unlock();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('a later win that plays replaces a kept one; a browser that cannot tell plays the win at once', () => {
    const nav = stubNavigator(false);
    const haptics = createHaptics();
    haptics.win(1);
    nav.userActivation!.hasBeenActive = true;
    haptics.win(3);
    haptics.unlock();
    expect(vibrate.mock.calls).toEqual([[[18, 237, 22, 233, 30]]]);

    stubNavigator(undefined);
    const unknown = createHaptics();
    unknown.win(2);
    unknown.unlock();
    expect(vibrate.mock.calls).toEqual([[[18, 237, 30]]]);
  });
});

describe('the page asks both at every gesture (H6)', () => {
  it('listens for the five gestures, before the page handles them, without blocking scrolling', () => {
    const added: Array<[string, unknown]> = [];
    unlockOnGestures({ addEventListener: (name: string, _listener: unknown, options: unknown) => void added.push([name, options]) }, []);
    expect(GESTURES).toEqual(['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']);
    expect(added).toEqual(GESTURES.map((name) => [name, { capture: true, passive: true }]));
  });

  it('asks sound first, then touch, and one that throws does not keep the other from being asked', () => {
    const listeners = new Map<string, () => void>();
    const asked: string[] = [];
    unlockOnGestures({ addEventListener: (name: string, listener: () => void) => void listeners.set(name, listener) } as Pick<EventTarget, 'addEventListener'>, [
      {
        unlock: () => {
          asked.push('sfx');
          throw new Error('refused');
        },
      },
      { unlock: () => void asked.push('haptics') },
    ]);
    listeners.get('pointerup')!();
    listeners.get('keydown')!();
    expect(asked).toEqual(['sfx', 'haptics', 'sfx', 'haptics']);
  });

  it('src/main.ts hands it the window and both services', () => {
    const main = codeOf(sourceOf('src/main.ts'));
    expect(main).toContain('unlockOnGestures(window, [services.sfx, services.haptics]);');
    expect(main).not.toMatch(/addEventListener\(name, unlock/);
  });
});
