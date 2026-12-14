import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHaptics } from '../../../src/services/haptics';
import { createSfx } from '../../../src/services/sfx';

/**
 * Sound and touch feedback against browsers that hold both back until the player has done
 * something, and against the cost of asking too early (a refusal in the console) or of keeping
 * audio open while nothing can be heard (a phone's audio hardware stays awake).
 */

// --- A stand-in for the Web Audio API: it counts what the service asks of it ---------------------------

interface FakeParam {
  value: number;
  cancelScheduledValues(): void;
  setTargetAtTime(): void;
  setValueAtTime(): void;
  linearRampToValueAtTime(): void;
  exponentialRampToValueAtTime(): void;
}

const param = (): FakeParam => ({
  value: 0,
  cancelScheduledValues: () => undefined,
  setTargetAtTime: () => undefined,
  setValueAtTime: () => undefined,
  linearRampToValueAtTime: () => undefined,
  exponentialRampToValueAtTime: () => undefined,
});

const node = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  connect: () => undefined,
  disconnect: () => undefined,
  start: () => undefined,
  stop: () => undefined,
  ...extra,
});

class FakeAudioContext {
  static made: FakeAudioContext[] = [];
  /** What a new context reports: browsers hand out a suspended one until they allow audio. */
  static initialState: AudioContextState = 'suspended';

  state: AudioContextState = FakeAudioContext.initialState;
  currentTime = 1;
  sampleRate = 100;
  destination = node();
  resumes = 0;
  suspends = 0;
  oscillators = 0;
  sources = 0;

  constructor() {
    FakeAudioContext.made.push(this);
  }

  /** Like the real one: the state changes when the promise settles, not when it is asked. */
  resume(): Promise<void> {
    this.resumes += 1;
    return Promise.resolve().then(() => {
      this.state = 'running';
    });
  }

  suspend(): Promise<void> {
    this.suspends += 1;
    return Promise.resolve().then(() => {
      this.state = 'suspended';
    });
  }

  createGain(): unknown {
    return node({ gain: param() });
  }
  createDelay(): unknown {
    return node({ delayTime: param() });
  }
  createBiquadFilter(): unknown {
    return node({ type: 'lowpass', frequency: param(), Q: param() });
  }
  createBuffer(_channels: number, length: number): unknown {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource(): unknown {
    this.sources += 1;
    return node({ buffer: null, loop: false });
  }
  createOscillator(): unknown {
    this.oscillators += 1;
    return node({ type: 'sine', frequency: param() });
  }
}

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

describe('sound: no audio context while nothing can be heard', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeAudioContext.made = [];
    FakeAudioContext.initialState = 'suspended';
    visibilityListeners = [];
    fakeDocument = { hidden: false, addEventListener: (_name, listener) => void visibilityListeners.push(listener) };
    vi.stubGlobal('window', { AudioContext: FakeAudioContext, setTimeout: globalThis.setTimeout.bind(globalThis) });
    vi.stubGlobal('document', fakeDocument);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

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
    expect(ctx.oscillators).toBe(1);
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

  it('a tick that waited too long for audio is dropped, one that waited briefly is played', async () => {
    const late = createSfx();
    late.configure(ON);
    late.ui('toggle'); // no gesture yet: nothing can play
    const asked = performance.now();
    vi.advanceTimersByTime(5000);
    expect(performance.now() - asked).toBeGreaterThanOrEqual(5000); // the fake clock moves performance.now() too
    late.unlock();
    await settle();
    expect(FakeAudioContext.made[0]!.oscillators).toBe(0);

    const soon = createSfx();
    soon.configure(ON);
    soon.ui('toggle');
    vi.advanceTimersByTime(300);
    soon.unlock();
    await settle();
    expect(FakeAudioContext.made[1]!.oscillators).toBe(1);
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
      sfx.unlock();
      sfx.unlock();
      sfx.lantern(2, 2);
      sfx.ui('toggle');
      sfx.configure(OFF);
      vi.advanceTimersByTime(1000);
    }).not.toThrow();
    expect(FakeAudioContext.made).toHaveLength(0);
  });
});

describe('haptics: nothing is asked of the browser before the first gesture', () => {
  let vibrate: ReturnType<typeof vi.fn>;

  function stubNavigator(hasBeenActive: boolean | undefined): { userActivation?: { hasBeenActive: boolean } } {
    vibrate = vi.fn(() => true);
    const nav: { vibrate: typeof vibrate; userActivation?: { hasBeenActive: boolean } } = { vibrate };
    if (hasBeenActive !== undefined) nav.userActivation = { hasBeenActive };
    vi.stubGlobal('navigator', nav);
    return nav;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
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
    }).not.toThrow();

    vi.stubGlobal('navigator', {});
    const none = createHaptics();
    expect(() => {
      none.configure({ enabled: false });
      none.configure({ enabled: true });
      none.stranded();
    }).not.toThrow();
  });
});
