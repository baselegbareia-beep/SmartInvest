import type { Sfx } from '../contracts/services';

/**
 * Every sound in the game, synthesised with the Web Audio API. There are no audio files, so there
 * is nothing to download, nothing to license and every pitch can follow the play: each lantern
 * rings one step higher up a pentatonic scale than the one before it.
 *
 * All methods are safe before unlock(), when audio is unavailable, and when sound is off.
 *
 * While nothing can be heard (sound switched off, or muted by the portal) no audio context is
 * made, and one that exists is put to rest: an open context keeps a phone's audio hardware awake
 * even when it plays silence.
 */

/** Semitone offsets of a major pentatonic scale over two and a half octaves. */
const PENTATONIC = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28];
const ROOT_HZ = 392; // G4

const semitones = (n: number): number => Math.pow(2, n / 12);

/** How long a chime that could not play yet is worth playing late. */
const KEEP_MISSED_MS = 1200;

/** After sound is switched off: long enough for the fade, then the audio context rests. */
const REST_AFTER_MS = 400;

const clock = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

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

export function createSfx(): Sfx {
  let graph: Graph | null = null;
  let failed = false;
  let sound = true;
  let ambience = true;
  let muted = false;
  let lastStepAt = 0;
  /** The last chime asked for while the browser still held audio back, and when it was asked. */
  let missed: { at: number; play: (g: Graph) => void } | null = null;
  /** The player has done something since the page loaded: only then may audio be started. */
  let gestured = false;
  let restTimer: ReturnType<typeof setTimeout> | null = null;

  /** Whether anything could be heard at all with the present settings (the ambience needs sound too). */
  const audible = (): boolean => sound && !muted;

  function build(): Graph | null {
    if (graph || failed) return graph;
    try {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        failed = true;
        return null;
      }
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = 0;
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
      return null;
    }
  }

  function applyLevels(): void {
    if (!graph) return;
    const { ctx, master } = graph;
    const on = sound && !muted;
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(on ? 0.9 : 0, ctx.currentTime, 0.03);
    } catch {
      master.gain.value = on ? 0.9 : 0;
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
        const tone = g.ctx.createBiquadFilter();
        tone.type = 'lowpass';
        tone.frequency.value = 520;
        const swell = g.ctx.createGain();
        swell.gain.value = 0.6;
        // A slow swell, about one wave every nine seconds.
        const lfo = g.ctx.createOscillator();
        lfo.frequency.value = 0.11;
        const depth = g.ctx.createGain();
        depth.gain.value = 0.4;
        lfo.connect(depth);
        depth.connect(swell.gain);
        src.connect(tone);
        tone.connect(swell);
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
    if (!sound || muted) return null;
    const g = graph;
    if (!g || g.ctx.state !== 'running') return null;
    return g;
  }

  /**
   * Plays a chime now, or keeps it for a moment when audio is still locked. A touch counts as a
   * gesture only when the finger lifts, so a first board drawn in one stroke is finished before
   * the browser allows any sound: its chime rings as the finger comes up instead of never.
   */
  function chime(play: (g: Graph) => void): void {
    const g = live();
    if (g) play(g);
    else if (sound && !muted && !failed) missed = { at: clock(), play };
  }

  /** Audio has just been allowed to run. */
  function onRunning(): void {
    updateAmbience();
    const late = missed;
    missed = null;
    if (!late || clock() - late.at > KEEP_MISSED_MS) return;
    const g = live();
    if (g) late.play(g);
  }

  function tone(
    g: Graph,
    freq: number,
    duration: number,
    volume: number,
    options: { type?: OscillatorType; delay?: number; glideTo?: number; attack?: number; bus?: AudioNode } = {},
  ): void {
    try {
      const t0 = g.ctx.currentTime + (options.delay ?? 0);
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

  function noiseBurst(
    g: Graph,
    duration: number,
    volume: number,
    options: { type?: BiquadFilterType; from: number; to?: number; q?: number; delay?: number; attack?: number },
  ): void {
    try {
      const t0 = g.ctx.currentTime + (options.delay ?? 0);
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
  function bell(g: Graph, freq: number, volume: number, delay = 0, length = 0.9): void {
    tone(g, freq, length, volume, { delay, bus: g.chimeBus });
    tone(g, freq * 2.005, length * 0.6, volume * 0.32, { delay, bus: g.chimeBus });
    tone(g, freq * 3.01, length * 0.3, volume * 0.12, { delay, bus: g.chimeBus });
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
      if (g.ctx.state === 'running') updateAmbience();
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
      applyLevels();
      // Switching sound on is itself a gesture: audio starts with it, not with the next touch.
      wake();
    },

    step(progress): void {
      const g = live();
      if (!g) return;
      // Fast drags cross several tiles in one frame; keep the ticks from smearing into a buzz.
      const now = g.ctx.currentTime;
      if (now - lastStepAt < 0.028) return;
      lastStepAt = now;
      const p = Math.max(0, Math.min(1, progress));
      tone(g, 196 + 132 * p, 0.085, 0.055, { type: 'triangle' });
    },

    lantern(n): void {
      const index = Math.max(0, Math.min(PENTATONIC.length - 1, n - 1));
      chime((g) => bell(g, ROOT_HZ * semitones(PENTATONIC[index]!), 0.12));
    },

    rareLantern(): void {
      chime((g) => [12, 16, 19, 24].forEach((s, i) => bell(g, ROOT_HZ * semitones(s), 0.085, i * 0.07, 0.7)));
    },

    mirror(): void {
      const g = live();
      if (!g) return;
      tone(g, 1320, 0.16, 0.05, { glideTo: 1980, bus: g.chimeBus });
      tone(g, 2640, 0.09, 0.02, { delay: 0.02, bus: g.chimeBus });
    },

    bridge(): void {
      const g = live();
      if (!g) return;
      noiseBurst(g, 0.07, 0.12, { type: 'lowpass', from: 900, attack: 0.004 });
      tone(g, 142, 0.09, 0.09, { type: 'sine', glideTo: 110 });
    },

    fogLift(): void {
      const g = live();
      if (!g) return;
      noiseBurst(g, 0.7, 0.07, { from: 500, to: 2600, q: 0.7 });
    },

    fogReturn(): void {
      const g = live();
      if (!g) return;
      noiseBurst(g, 0.45, 0.045, { from: 1800, to: 420, q: 0.7 });
    },

    // Silent: nothing in this build calls these four.
    echo(): void {},
    chord(): void {},
    star(): void {},
    house(): void {},

    undo(): void {
      const g = live();
      if (!g) return;
      tone(g, 168, 0.07, 0.04, { type: 'triangle', glideTo: 140 });
    },

    bump(): void {
      const g = live();
      if (!g) return;
      tone(g, 104, 0.17, 0.11, { glideTo: 82 });
      noiseBurst(g, 0.06, 0.03, { type: 'lowpass', from: 500, attack: 0.004 });
    },

    stranded(): void {
      const g = live();
      if (!g) return;
      // Two soft notes falling a third: a sigh, not an alarm. Quieter than a refused move.
      tone(g, 247, 0.2, 0.045, { type: 'sine', glideTo: 233 });
      tone(g, 196, 0.26, 0.04, { type: 'sine', delay: 0.11, glideTo: 185 });
    },

    win(stars): void {
      const notes = stars >= 3 ? [0, 4, 7, 12, 16, 19, 24] : stars === 2 ? [0, 4, 7, 12, 16] : [0, 7, 12];
      chime((g) => {
        notes.forEach((s, i) => bell(g, ROOT_HZ * semitones(s), 0.085, i * 0.085, 1.3));
        // A soft low note underneath, so the ending feels like arriving rather than sparkling.
        tone(g, ROOT_HZ / 2, 1.6, 0.06, { attack: 0.05, bus: g.chimeBus });
      });
    },

    ui(kind): void {
      // The switch that turns sound on answers with its own tick, a moment late if audio is just starting.
      if (kind === 'toggle') {
        chime((g) => tone(g, 520, 0.11, 0.035, { type: 'triangle' }));
        return;
      }
      const g = live();
      if (!g) return;
      switch (kind) {
        case 'tap':
          tone(g, 620, 0.05, 0.025, { type: 'triangle' });
          break;
        case 'open':
          tone(g, 440, 0.09, 0.03, { type: 'triangle' });
          tone(g, 660, 0.12, 0.03, { type: 'triangle', delay: 0.06 });
          break;
        case 'close':
          tone(g, 560, 0.08, 0.025, { type: 'triangle' });
          tone(g, 400, 0.1, 0.025, { type: 'triangle', delay: 0.05 });
          break;
        case 'page':
          noiseBurst(g, 0.22, 0.045, { from: 1400, to: 3200, q: 0.6 });
          break;
        case 'unlock':
          [7, 12, 19].forEach((s, i) => bell(g, ROOT_HZ * semitones(s), 0.07, i * 0.09, 0.8));
          break;
      }
    },
  };
}
