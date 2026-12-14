import type { Sfx, WinVoicing } from '../contracts/services';

/**
 * Every sound in the game, synthesised with the Web Audio API. There are no audio files, so there
 * is nothing to download, nothing to license and every pitch can follow the play: the steps climb
 * G major pentatonic as the island fills, and each board's lanterns climb to G5.
 *
 * All methods are safe before unlock(), when audio is unavailable, and when sound is off.
 *
 * While nothing can be heard (sound switched off, or muted by the portal) no audio context is
 * made, and one that exists is put to rest: an open context keeps a phone's audio hardware awake
 * even when it plays silence.
 *
 * The first stroke sings back. A touch counts as a gesture only when the finger lifts, so on a
 * phone the whole first stroke is drawn before the browser lets any sound play. Until audio has
 * run once in this page, every sound asked for is kept (at most 16, none more than 3 s older than
 * the newest), and when audio first runs they are played back as one phrase: 45 ms apart, a win
 * 120 ms after the sound before it. While that phrase plays it owns the sound: a lantern's echo is
 * dropped (the phrase rang that lantern) and the win, the daily's chord, a star and the house wait
 * until 120 ms after its last note. Only the first run replays; a context suspended later (a tab
 * that comes back) keeps one chime for a moment, as before, and never a phrase.
 */

const ROOT_HZ = 392; // G4

const semitones = (n: number): number => Math.pow(2, n / 12);

/** The frequency `n` semitones above G4. */
export const noteHz = (n: number): number => ROOT_HZ * semitones(n);

/** A step's note by the share of the island covered: G4 A4 B4 D5 E5 G5 A5 B5. */
export const STEP_DEGREES: readonly number[] = [0, 2, 4, 7, 9, 12, 14, 16];

/** The lanterns' notes, counted back from the last lantern of a board: D4 E4 G4 A4 B4 D5 E5 G5. */
export const LANTERN_SCALE: readonly number[] = [-5, -3, 0, 2, 4, 7, 9, 12];

/** The win's chords: G major, and E minor 7 for every other Night Watch win. */
export const WIN_VOICINGS: Readonly<Record<WinVoicing, readonly number[]>> = {
  major: [0, 4, 7, 12, 16, 19, 24],
  minor: [-3, 0, 4, 7, 9, 12, 16],
};

/** A result's stars appearing, one bell each: D5, E5, G5. */
const STAR_NOTES: readonly number[] = [7, 9, 12];
/** Tonight's house lit on the island: G5, B5, D6. */
const HOUSE_NOTES: readonly number[] = [12, 16, 19];
/** A new lamp glass: D5, G5, D6. */
const GLASS_NOTES: readonly number[] = [7, 12, 19];

/** The daily's chord rings every lantern at this gain at most, and all of them together at CHORD_SUM at most. */
const CHORD_GAIN = 0.05;
const CHORD_SUM = 0.15;

/** The level of everything before the master gain. */
const MASTER_GAIN = 0.9;

/** Two steps closer together than this, in seconds, are one tick: a fast drag must not buzz. */
const STEP_GAP_S = 0.028;

/** The first stroke's kept sounds: how many, and how much older than the newest one any may be (ms). */
export const KEEP_FIRST = 16;
export const KEEP_FIRST_MS = 3000;
/** The replay: its first sound this long after audio runs, then one sound every REPLAY_GAP_S, a win WIN_GAP_S after the one before (s). */
export const REPLAY_LEAD_S = 0.03;
export const REPLAY_GAP_S = 0.045;
export const WIN_GAP_S = 0.12;

/** After the first run: how long a chime that could not play yet is worth playing late (ms). */
const KEEP_MISSED_MS = 1200;

/** After sound is switched off: long enough for the fade, then the audio context rests. */
const REST_AFTER_MS = 400;

const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** The semitones above G4 of a step's note; `progress` 0..1 is the island covered after the step. */
export function stepSemitones(progress: number): number {
  const share = Number.isFinite(progress) ? clamp(progress, 0, 1) : 0;
  return STEP_DEGREES[Math.round(share * (STEP_DEGREES.length - 1))] ?? 0;
}

/**
 * The semitones above G4 of lantern `n` (1-based, in lighting order) of `total`. The last one is
 * always G5, and up to eight lanterns of one board all sound different notes.
 */
export function lanternSemitones(n: number, total: number): number {
  const last = LANTERN_SCALE.length - 1;
  const index = last - (total - n);
  return LANTERN_SCALE[Number.isFinite(index) ? clamp(Math.round(index), 0, last) : last] ?? 0;
}

/** The notes of the daily's chord: every lantern of a board of `total`, each once. */
export function chordSemitones(total: number): number[] {
  const count = Number.isFinite(total) ? clamp(Math.round(total), 0, LANTERN_SCALE.length) : 0;
  return Array.from({ length: count }, (_, i) => lanternSemitones(i + 1, count));
}

/** Each note of the daily's chord: together they ring at CHORD_SUM at most, under the win's peak. */
export function chordGain(notes: number): number {
  return notes > 0 ? Math.min(CHORD_GAIN, CHORD_SUM / notes) : 0;
}

/** The win's notes: all seven for three stars, the first five for two, the first, third and fourth for one. */
export function winSemitones(stars: number, voicing: WinVoicing = 'major'): number[] {
  const chord = WIN_VOICINGS[voicing] ?? WIN_VOICINGS.major;
  if (stars >= 3) return [...chord];
  if (stars === 2) return chord.slice(0, 5);
  return [chord[0] ?? 0, chord[2] ?? 0, chord[3] ?? 0];
}

/** A star's note (D5, E5, G5 for stars 1, 2, 3). */
export function starSemitones(i: number): number {
  const index = Number.isFinite(i) ? clamp(Math.round(i), 1, STAR_NOTES.length) - 1 : 0;
  return STAR_NOTES[index] ?? 0;
}

/** Where a kept sound stands in the first stroke's replay: a step, a win, or any other chime. */
export type Kind = 'step' | 'chime' | 'win';

/** The queue after keeping one more sound: none more than KEEP_FIRST_MS older than it, then the newest KEEP_FIRST. */
export function keepEntry<T extends { at: number }>(pending: readonly T[], entry: T): T[] {
  const kept = pending.filter((one) => entry.at - one.at <= KEEP_FIRST_MS);
  kept.push(entry);
  return kept.length > KEEP_FIRST ? kept.slice(kept.length - KEEP_FIRST) : kept;
}

/** When each kept sound starts in the replay, in seconds of the audio clock, audio having started running at `now`. */
export function replayTimes(kinds: readonly Kind[], now: number): number[] {
  let at = now + REPLAY_LEAD_S;
  return kinds.map((kind, i) => {
    if (i > 0) at += kind === 'win' ? WIN_GAP_S : REPLAY_GAP_S;
    return at;
  });
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  /** Dry + a short feedback delay, so bells have a little room around them. */
  chimeBus: GainNode;
  noise: AudioBuffer;
  ambienceGain: GainNode;
  ambienceSource: AudioBufferSourceNode | null;
  ambienceLfo: OscillatorNode | null;
}

/** One sound, started at `when` (seconds of the audio clock). */
type Voice = (g: Graph, when: number) => void;

interface Entry {
  /** When it was asked for, in ms of performance.now(). */
  at: number;
  kind: Kind;
  play: Voice;
}

/**
 * How a sound behaves while audio cannot play it. Before audio first runs every sound but the
 * echo is kept for the replay, as `kind`. After that:
 * - keep: the sound may still play up to KEEP_MISSED_MS late when audio comes back (one slot);
 * - waits: while the replay plays, it starts WIN_GAP_S after the replay's last note instead of now.
 */
interface Manner {
  kind: Kind;
  keep: boolean;
  waits: boolean;
}

const STEP: Manner = { kind: 'step', keep: false, waits: false };
const PLAIN: Manner = { kind: 'chime', keep: false, waits: false };
const CHIME: Manner = { kind: 'chime', keep: true, waits: false };
const CLOSE: Manner = { kind: 'chime', keep: true, waits: true };
const WIN: Manner = { kind: 'win', keep: true, waits: true };

interface ToneOptions {
  type?: OscillatorType;
  /** Seconds after the voice's start. */
  delay?: number;
  glideTo?: number;
  attack?: number;
  bus?: AudioNode;
}

function tone(g: Graph, at: number, freq: number, duration: number, volume: number, options: ToneOptions = {}): void {
  try {
    const t0 = at + (options.delay ?? 0);
    const osc = g.ctx.createOscillator();
    const amp = g.ctx.createGain();
    osc.type = options.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (options.glideTo) osc.frequency.exponentialRampToValueAtTime(options.glideTo, t0 + duration);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(volume, t0 + (options.attack ?? 0.008));
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(amp);
    amp.connect(options.bus ?? g.master);
    osc.start(t0);
    osc.stop(t0 + duration + 0.03);
  } catch {
    /* a dropped blip is fine */
  }
}

interface NoiseOptions {
  type?: BiquadFilterType;
  from: number;
  to?: number;
  q?: number;
  delay?: number;
  attack?: number;
}

function noiseBurst(g: Graph, at: number, duration: number, volume: number, options: NoiseOptions): void {
  try {
    const t0 = at + (options.delay ?? 0);
    const src = g.ctx.createBufferSource();
    src.buffer = g.noise;
    src.loop = true;
    const filter = g.ctx.createBiquadFilter();
    filter.type = options.type ?? 'bandpass';
    filter.Q.value = options.q ?? 0.9;
    filter.frequency.setValueAtTime(options.from, t0);
    if (options.to) filter.frequency.exponentialRampToValueAtTime(options.to, t0 + duration);
    const amp = g.ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(volume, t0 + (options.attack ?? duration * 0.35));
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    src.connect(filter);
    filter.connect(amp);
    amp.connect(g.master);
    src.start(t0, Math.random() * 1.5);
    src.stop(t0 + duration + 0.05);
  } catch {
    /* optional */
  }
}

/** A small bell: a fundamental, a slightly sharp octave and a quiet fifth above that. */
function bell(g: Graph, at: number, freq: number, volume: number, options: { delay?: number; length?: number; bus?: AudioNode } = {}): void {
  const length = options.length ?? 0.9;
  const bus = options.bus ?? g.chimeBus;
  const delay = options.delay ?? 0;
  tone(g, at, freq, length, volume, { delay, bus });
  tone(g, at, freq * 2.005, length * 0.6, volume * 0.32, { delay, bus });
  tone(g, at, freq * 3.01, length * 0.3, volume * 0.12, { delay, bus });
}

// --- The voices: each one starts at `when` -------------------------------------------------------

/** A step: a soft pluck with a click on top, so a phone's small speaker plays it too. */
function pluck(g: Graph, when: number, freq: number): void {
  tone(g, when, freq, 0.075, 0.035, { attack: 0.003 });
  tone(g, when, freq * 2, 0.045, 0.012, { attack: 0.003 });
  noiseBurst(g, when, 0.012, 0.02, { type: 'bandpass', from: 3200, q: 1.5, attack: 0.001 });
}

/** Undo: the removed tile's step note falling a whole tone, swelling in rather than struck. */
function rewind(g: Graph, when: number, freq: number): void {
  const to = freq * semitones(-2);
  tone(g, when, freq, 0.07, 0.03, { attack: 0.045, glideTo: to });
  tone(g, when, freq * 2, 0.06, 0.008, { attack: 0.04, glideTo: to * 2 });
}

/** A refused move: a soft knock, high enough for a phone, with a low thud under it for headphones. */
function knock(g: Graph, when: number): void {
  tone(g, when, noteHz(-3), 0.09, 0.06, { type: 'triangle', glideTo: noteHz(-8), attack: 0.003 });
  noiseBurst(g, when, 0.03, 0.035, { type: 'bandpass', from: 1100, q: 2, attack: 0.002 });
  tone(g, when, 104, 0.17, 0.08, { glideTo: 82 });
}

/** Tiles cut off: two soft notes, each sinking a semitone. A sigh, not an alarm. */
function sigh(g: Graph, when: number): void {
  tone(g, when, noteHz(7), 0.22, 0.04, { glideTo: noteHz(6), attack: 0.02 });
  tone(g, when, noteHz(4), 0.3, 0.035, { delay: 0.12, glideTo: noteHz(3), attack: 0.02 });
}

/** The win: the chord's bells one after another over a low root. */
function resolve(g: Graph, when: number, notes: readonly number[]): void {
  notes.forEach((n, i) => bell(g, when, noteHz(n), 0.085, { delay: i * 0.085, length: 1.3 }));
  // A soft low note underneath, so the ending feels like arriving rather than sparkling.
  tone(g, when, noteHz(notes[0] ?? 0) / 2, 1.6, 0.06, { attack: 0.05, bus: g.chimeBus });
}

export function createSfx(): Sfx {
  let graph: Graph | null = null;
  let failed = false;
  let sound = true;
  let ambience = true;
  let muted = false;
  /** The audio clock's time of the last step heard live, in seconds. */
  let lastStepAt = -Infinity;
  /** The AudioContext has been running once in this page: the first stroke has been sung back. */
  let everRan = false;
  /** Sounds asked for before audio first ran, oldest first. */
  let pending: Entry[] = [];
  /** The start of the replay's last sound, in seconds of the audio clock. */
  let replayUntil = -Infinity;
  /** After the first run: the last chime asked for while audio was held back, and when it was asked. */
  let missed: { at: number; play: Voice } | null = null;
  /** The player has done something since the page loaded: only then may audio be started. */
  let gestured = false;
  let restTimer: ReturnType<typeof setTimeout> | null = null;

  /** Whether anything could be heard at all with the present settings (the ambience needs sound too). */
  const audible = (): boolean => sound && !muted;

  /** Nothing is kept while nothing could ever be heard: switching sound on later releases no burst. */
  function forget(): void {
    pending = [];
    missed = null;
  }

  function build(): Graph | null {
    if (graph || failed) return graph;
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        failed = true;
        forget();
        return null;
      }
      const ctx = new Ctor();
      const master = ctx.createGain();
      // Built only while something can be heard, and nothing plays yet, so there is no click to
      // fade over: at full level from the start, the replay's first note (30 ms after audio runs)
      // is not swallowed by a fade-in.
      master.gain.value = MASTER_GAIN;
      master.connect(ctx.destination);

      const chimeBus = ctx.createGain();
      chimeBus.connect(master);
      const delay = ctx.createDelay(1);
      delay.delayTime.value = 0.23;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.26;
      const wet = ctx.createGain();
      wet.gain.value = 0.2;
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 2400;
      chimeBus.connect(delay);
      delay.connect(damp);
      damp.connect(feedback);
      feedback.connect(delay);
      damp.connect(wet);
      wet.connect(master);

      const seconds = 2;
      const noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
      const data = noise.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        // Brown-ish noise: smoother than white, closer to wind and water.
        const white = Math.random() * 2 - 1;
        last = (last + 0.04 * white) / 1.04;
        data[i] = last * 3.2;
      }

      const ambienceGain = ctx.createGain();
      ambienceGain.gain.value = 0;
      ambienceGain.connect(master);

      graph = { ctx, master, chimeBus, noise, ambienceGain, ambienceSource: null, ambienceLfo: null };
      applyLevels();
      return graph;
    } catch {
      failed = true;
      forget();
      return null;
    }
  }

  function applyLevels(): void {
    if (!graph) return;
    const { ctx, master } = graph;
    const on = audible();
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(on ? MASTER_GAIN : 0, ctx.currentTime, 0.03);
    } catch {
      master.gain.value = on ? MASTER_GAIN : 0;
    }
    updateAmbience();
  }

  function updateAmbience(): void {
    if (!graph) return;
    const g = graph;
    const want = sound && ambience && !muted && g.ctx.state === 'running';
    try {
      if (want && !g.ambienceSource) {
        const src = g.ctx.createBufferSource();
        src.buffer = g.noise;
        src.loop = true;
        const filter = g.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 520;
        const swell = g.ctx.createGain();
        swell.gain.value = 0.6;
        // A slow swell, about one wave every nine seconds.
        const lfo = g.ctx.createOscillator();
        lfo.frequency.value = 0.11;
        const depth = g.ctx.createGain();
        depth.gain.value = 0.4;
        lfo.connect(depth);
        depth.connect(swell.gain);
        src.connect(filter);
        filter.connect(swell);
        swell.connect(g.ambienceGain);
        src.start();
        lfo.start();
        g.ambienceSource = src;
        g.ambienceLfo = lfo;
        g.ambienceGain.gain.setTargetAtTime(0.05, g.ctx.currentTime, 1.5);
      } else if (!want && g.ambienceSource) {
        const src = g.ambienceSource;
        const lfo = g.ambienceLfo;
        g.ambienceSource = null;
        g.ambienceLfo = null;
        g.ambienceGain.gain.setTargetAtTime(0, g.ctx.currentTime, 0.2);
        window.setTimeout(() => {
          try {
            src.stop();
            lfo?.stop();
          } catch {
            /* already stopped */
          }
        }, 900);
      }
    } catch {
      /* ambience is optional */
    }
  }

  /** The audio graph, or null when sound should not play right now. */
  function live(): Graph | null {
    if (!audible()) return null;
    const g = graph;
    if (!g || g.ctx.state !== 'running') return null;
    return g;
  }

  /** A sound audio cannot play now: kept for the first stroke's replay, or in the one slot after it. */
  function hold(manner: Manner, play: Voice): void {
    if (!audible() || failed) return;
    if (!everRan) pending = keepEntry(pending, { at: clock(), kind: manner.kind, play });
    else if (manner.keep) missed = { at: clock(), play };
  }

  /** Plays a sound now, or at the end of the first stroke's replay if it waits for that, or holds it. */
  function voice(manner: Manner, play: Voice): void {
    const g = live();
    if (!g) {
      hold(manner, play);
      return;
    }
    const now = g.ctx.currentTime;
    play(g, manner.waits ? Math.max(now, replayUntil + WIN_GAP_S) : now);
  }

  /** The first run: the kept sounds as one phrase, if the newest of them is still fresh. */
  function singBack(): void {
    const entries = pending;
    pending = [];
    const g = live();
    const newest = entries[entries.length - 1];
    if (!g || !newest || clock() - newest.at > KEEP_FIRST_MS) return;
    const times = replayTimes(
      entries.map((entry) => entry.kind),
      g.ctx.currentTime,
    );
    entries.forEach((entry, i) => entry.play(g, times[i] ?? g.ctx.currentTime));
    replayUntil = times[times.length - 1] ?? replayUntil;
  }

  /** Audio runs (just allowed, or found running): the first time, the first stroke sings back. */
  function onRunning(): void {
    const g = graph;
    if (!g || g.ctx.state !== 'running') return;
    updateAmbience();
    if (!everRan) {
      everRan = true;
      singBack();
      return;
    }
    const late = missed;
    missed = null;
    const target = live();
    if (!late || !target || clock() - late.at > KEEP_MISSED_MS) return;
    late.play(target, target.ctx.currentTime);
  }

  /**
   * Brings audio in line with the settings: running when something can be heard and the player
   * has made a gesture, at rest when nothing can.
   */
  function wake(): void {
    if (restTimer !== null) {
      clearTimeout(restTimer);
      restTimer = null;
    }
    if (!audible()) {
      if (!graph) return;
      restTimer = setTimeout(() => {
        restTimer = null;
        if (audible() || !graph) return;
        try {
          if (graph.ctx.state === 'running') void graph.ctx.suspend().catch(() => undefined);
        } catch {
          /* ignore */
        }
      }, REST_AFTER_MS);
      return;
    }
    if (!gestured) return;
    const g = build();
    if (!g) return;
    try {
      // Asked on every gesture, because browsers differ on which one counts (a touch only when
      // the finger lifts) and may take audio away again: iOS reports 'interrupted' after a call.
      // A context that runs from the moment it is made (a browser that counted the gesture at
      // once) is running for the first time here, and sings the first stroke back as well.
      if (g.ctx.state === 'running') onRunning();
      else if (g.ctx.state !== 'closed' && !document.hidden) void g.ctx.resume().then(onRunning, () => undefined);
    } catch {
      /* ignore */
    }
  }

  function onVisibility(): void {
    if (!graph) return;
    try {
      if (document.hidden) void graph.ctx.suspend().catch(() => undefined);
      else if (audible()) void graph.ctx.resume().then(onRunning, () => undefined);
    } catch {
      /* ignore */
    }
  }
  // No document in plain Node (unit tests) or in a worker: there is nothing to suspend there.
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);

  return {
    unlock(): void {
      gestured = true;
      wake();
    },

    configure(options): void {
      sound = options.sound;
      ambience = options.ambience;
      muted = options.muted;
      if (!audible()) forget();
      applyLevels();
      // Switching sound on is itself a gesture: audio starts with it, not with the next touch.
      wake();
    },

    step(progress): void {
      const freq = noteHz(stepSemitones(progress));
      const g = live();
      if (!g) {
        hold(STEP, (target, when) => pluck(target, when, freq));
        return;
      }
      // Fast drags cross several tiles in one frame; keep the ticks from smearing into a buzz.
      // The replay spaces its steps itself, so only steps heard live count here.
      const now = g.ctx.currentTime;
      if (now - lastStepAt < STEP_GAP_S) return;
      lastStepAt = now;
      pluck(g, now, freq);
    },

    lantern(n, total, options): void {
      const freq = noteHz(lanternSemitones(n, total));
      // Lit into a dead end: a plain, quiet tone with no bell and no room, so it does not sound like success.
      if (options?.muted) voice(CHIME, (g, when) => tone(g, when, freq, 0.5, 0.06));
      else voice(CHIME, (g, when) => bell(g, when, freq, 0.12));
    },

    rareLantern(): void {
      voice(CHIME, (g, when) => [12, 16, 19, 24].forEach((n, i) => bell(g, when, noteHz(n), 0.085, { delay: i * 0.07, length: 0.7 })));
    },

    mirror(): void {
      voice(PLAIN, (g, when) => {
        tone(g, when, 1320, 0.16, 0.05, { glideTo: 1980, bus: g.chimeBus });
        tone(g, when, 2640, 0.09, 0.02, { delay: 0.02, bus: g.chimeBus });
      });
    },

    bridge(): void {
      voice(PLAIN, (g, when) => {
        noiseBurst(g, when, 0.07, 0.12, { type: 'lowpass', from: 900, attack: 0.004 });
        tone(g, when, 142, 0.09, 0.09, { glideTo: 110 });
      });
    },

    fogLift(): void {
      voice(PLAIN, (g, when) => noiseBurst(g, when, 0.7, 0.07, { from: 500, to: 2600, q: 0.7 }));
    },

    fogReturn(): void {
      voice(PLAIN, (g, when) => noiseBurst(g, when, 0.45, 0.045, { from: 1800, to: 420, q: 0.7 }));
    },

    echo(n, total): void {
      const g = live();
      // Never kept: an echo heard late would ring after the win it leads to. And while the first
      // stroke is sung back, that phrase has rung this lantern already.
      if (!g || g.ctx.currentTime < replayUntil) return;
      bell(g, g.ctx.currentTime, noteHz(lanternSemitones(n, total)), 0.05, { length: 0.7, bus: g.master });
    },

    chord(total): void {
      const notes = chordSemitones(total);
      if (notes.length === 0) return;
      const gain = chordGain(notes.length);
      voice(CLOSE, (g, when) => notes.forEach((n) => bell(g, when, noteHz(n), gain, { length: 1.2, bus: g.master })));
    },

    star(i): void {
      const freq = noteHz(starSemitones(i));
      voice(CLOSE, (g, when) => bell(g, when, freq, 0.07, { length: 0.7 }));
    },

    house(): void {
      voice(CLOSE, (g, when) => HOUSE_NOTES.forEach((n, i) => bell(g, when, noteHz(n), 0.06, { delay: i * 0.09 })));
    },

    undo(progress): void {
      // No de-duplication: a restart plays up to four of these 35 ms apart, and each one is a tile.
      const freq = noteHz(stepSemitones(progress));
      voice(PLAIN, (g, when) => rewind(g, when, freq));
    },

    bump(): void {
      voice(PLAIN, knock);
    },

    stranded(): void {
      voice(PLAIN, sigh);
    },

    win(stars, voicing = 'major'): void {
      const notes = winSemitones(stars, voicing);
      voice(WIN, (g, when) => resolve(g, when, notes));
    },

    ui(kind): void {
      switch (kind) {
        // The switch that turns sound on answers with its own tick, a moment late if audio is just starting.
        case 'toggle':
          voice(CHIME, (g, when) => tone(g, when, 520, 0.11, 0.035, { type: 'triangle' }));
          break;
        case 'tap':
          voice(PLAIN, (g, when) => tone(g, when, 620, 0.05, 0.025, { type: 'triangle' }));
          break;
        case 'open':
          voice(PLAIN, (g, when) => {
            tone(g, when, 440, 0.09, 0.03, { type: 'triangle' });
            tone(g, when, 660, 0.12, 0.03, { type: 'triangle', delay: 0.06 });
          });
          break;
        case 'close':
          voice(PLAIN, (g, when) => {
            tone(g, when, 560, 0.08, 0.025, { type: 'triangle' });
            tone(g, when, 400, 0.1, 0.025, { type: 'triangle', delay: 0.05 });
          });
          break;
        case 'page':
          voice(PLAIN, (g, when) => noiseBurst(g, when, 0.22, 0.045, { from: 1400, to: 3200, q: 0.6 }));
          break;
        case 'unlock':
          voice(PLAIN, (g, when) => GLASS_NOTES.forEach((n, i) => bell(g, when, noteHz(n), 0.07, { delay: i * 0.09, length: 0.8 })));
          break;
      }
    },
  };
}
