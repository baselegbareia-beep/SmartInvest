/**
 * A stand-in for the parts of Phaser that the board scene, its layer and its far light use, so
 * that they run in plain Node, where there is no canvas and no WebGL. Game objects keep what they
 * are told; textures are names with frames; 2D canvases draw nothing. The scene's clock and its
 * tweens move only when a test moves them, by the rules of Phaser's own that the board relies on:
 *
 * - a tween reads its start values when it starts, after its delay (a `from` given is its start);
 * - a list of values runs from its first to its last, through the others only when the config
 *   names an `interpolation`;
 * - it runs `duration` ms, then comes back as long again with `yoyo`, `repeat` more times
 *   (for ever with -1), and calls onUpdate on every step it moves and onComplete once it is over;
 * - `stop()` ends it without onComplete; `pause()` holds it until `resume()` (`paused` in its
 *   config holds it from the start);
 * - a tween or a timer made while the others are being stepped is first stepped on the next step;
 * - a timer of the scene's clock fires once its delay has run out, unless removed first.
 *
 * Eases are not modelled: every value moves in a straight line and ends exactly on its target.
 * The module is the default export of 'phaser' for a test that mocks it:
 * `vi.mock('phaser', async () => ({ default: (await import('./phaserStandIn')).Phaser }))`.
 */

/** The size every frame has here, pixels: frames are names, and nothing reads their pictures. */
const FRAME_PX = 64;

/** What a renderer is: the scene's renderer says WebGL. */
const CANVAS = 1;
const WEBGL = 2;

/** Anything that can sit in a container. */
type Child = StandInImage | StandInContainer | StandInEmitter;

export class StandInImage {
  alpha = 1;
  visible = true;
  scaleX = 1;
  scaleY = 1;
  rotation = 0;
  depth = 0;
  blendMode = 0;
  originX = 0.5;
  originY = 0.5;
  readonly width = FRAME_PX;
  readonly height = FRAME_PX;
  destroyed = false;

  constructor(
    readonly scene: unknown,
    public x: number,
    public y: number,
    public texture: string,
    public frame?: string,
  ) {}

  /** As Phaser's: the mean of the two scales; setting it sets both. */
  get scale(): number {
    return (this.scaleX + this.scaleY) / 2;
  }

  set scale(value: number) {
    this.scaleX = value;
    this.scaleY = value;
  }

  setAlpha(alpha = 1): this {
    this.alpha = alpha;
    return this;
  }

  setVisible(visible: boolean): this {
    this.visible = visible;
    return this;
  }

  setScale(x = 1, y: number = x): this {
    this.scaleX = x;
    this.scaleY = y;
    return this;
  }

  setPosition(x = 0, y: number = x): this {
    this.x = x;
    this.y = y;
    return this;
  }

  setRotation(rotation = 0): this {
    this.rotation = rotation;
    return this;
  }

  setDepth(depth: number): this {
    this.depth = depth;
    return this;
  }

  setBlendMode(mode: number): this {
    this.blendMode = mode;
    return this;
  }

  setOrigin(x = 0.5, y: number = x): this {
    this.originX = x;
    this.originY = y;
    return this;
  }

  setDisplaySize(): this {
    return this;
  }

  setFrame(frame: string): this {
    this.frame = frame;
    return this;
  }

  setTexture(texture: string, frame?: string): this {
    this.texture = texture;
    this.frame = frame;
    return this;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

export class StandInContainer {
  readonly list: Child[] = [];
  alpha = 1;
  visible = true;
  scaleX = 1;
  scaleY = 1;
  depth = 0;
  destroyed = false;

  constructor(
    readonly scene: unknown,
    public x = 0,
    public y = 0,
  ) {}

  get scale(): number {
    return (this.scaleX + this.scaleY) / 2;
  }

  set scale(value: number) {
    this.scaleX = value;
    this.scaleY = value;
  }

  add(child: Child | Child[]): this {
    this.list.push(...(Array.isArray(child) ? child : [child]));
    return this;
  }

  addAt(child: Child, index: number): this {
    this.list.splice(index, 0, child);
    return this;
  }

  setAlpha(alpha = 1): this {
    this.alpha = alpha;
    return this;
  }

  setVisible(visible: boolean): this {
    this.visible = visible;
    return this;
  }

  setScale(x = 1, y: number = x): this {
    this.scaleX = x;
    this.scaleY = y;
    return this;
  }

  setPosition(x = 0, y: number = x): this {
    this.x = x;
    this.y = y;
    return this;
  }

  setDepth(depth: number): this {
    this.depth = depth;
    return this;
  }

  destroy(): void {
    this.destroyed = true;
    for (const child of this.list) child.destroy();
  }
}

/** A particle emitter: its config as it was given, and how many particles it has sent and still has. */
export class StandInEmitter {
  /** Each emitParticleAt: where, and how many. */
  readonly emitted: { x: number; y: number; count: number }[] = [];
  alive = 0;
  depth = 0;
  destroyed = false;

  constructor(
    readonly scene: StandInScene,
    public x: number,
    public y: number,
    readonly texture: string,
    readonly config: Record<string, unknown>,
  ) {
    scene.emitters.push(this);
  }

  emitParticleAt(x: number, y: number, count: number): void {
    this.emitted.push({ x, y, count });
    this.alive += count;
  }

  getAliveParticleCount(): number {
    return this.alive;
  }

  killAll(): this {
    this.alive = 0;
    return this;
  }

  setDepth(depth: number): this {
    this.depth = depth;
    return this;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

/** Keys of a tween's config that are not values to tween. */
const NOT_VALUES = new Set(['targets', 'delay', 'duration', 'ease', 'easeParams', 'interpolation', 'yoyo', 'repeat', 'paused', 'onUpdate', 'onComplete']);

/** One value of one target, as a tween moves it. */
interface Track {
  target: Record<string, unknown>;
  key: string;
  /** Null until the track starts: then the given `from`, or the value the target has at that moment. */
  from: number | null;
  given: number | null;
  to: number;
  /** The values walked between the start and `to`, when the config names an interpolation. */
  through: number[];
  delay: number;
  duration: number;
  done: boolean;
}

type Callback = (...args: unknown[]) => void;

export class StandInTween {
  /** Milliseconds stepped so far, delay included. */
  elapsed = 0;
  stopped = false;
  paused: boolean;
  completed = false;
  private readonly tracks: Track[] = [];
  private readonly yoyo: boolean;
  private readonly repeat: number;
  /** The counter's value (addCounter); unused by a tween of targets. */
  private value: number;

  constructor(
    readonly config: Record<string, unknown>,
    private readonly counter: { from: number; to: number } | null,
  ) {
    this.paused = config.paused === true;
    this.yoyo = config.yoyo === true;
    this.repeat = typeof config.repeat === 'number' ? config.repeat : 0;
    this.value = counter ? counter.from : 0;
    const delay = typeof config.delay === 'number' ? config.delay : 0;
    const duration = typeof config.duration === 'number' ? config.duration : 1000;
    if (counter) {
      this.tracks.push({ target: {}, key: 'value', from: counter.from, given: counter.from, to: counter.to, through: [], delay, duration, done: false });
      return;
    }
    const targets = Array.isArray(config.targets) ? (config.targets as Record<string, unknown>[]) : [config.targets as Record<string, unknown>];
    const walks = typeof config.interpolation === 'string';
    for (const [key, spec] of Object.entries(config)) {
      if (NOT_VALUES.has(key)) continue;
      for (const target of targets) this.tracks.push({ target, key, ...trackSpec(key, spec, delay, duration, walks), from: null, done: false });
    }
  }

  /** The targets, as Phaser's tween keeps them: always a list. */
  get targets(): unknown[] {
    const targets = this.config.targets;
    return Array.isArray(targets) ? targets : [targets];
  }

  /** True while it still has steps to take. */
  get live(): boolean {
    return !this.stopped && !this.completed;
  }

  /** A counter's value now. */
  getValue(): number {
    return this.value;
  }

  stop(): this {
    this.stopped = true;
    return this;
  }

  pause(): this {
    this.paused = true;
    return this;
  }

  resume(): this {
    this.paused = false;
    return this;
  }

  remove(): this {
    return this.stop();
  }

  /** Moves the tween on by `ms`: its values, then onUpdate, then onComplete if it is over. */
  step(ms: number): void {
    if (!this.live || this.paused) return;
    this.elapsed += ms;
    let moved = false;
    for (const track of this.tracks) {
      if (track.done) continue;
      const local = this.elapsed - track.delay;
      if (local < 0) continue;
      if (track.from === null) track.from = track.given ?? Number(track.target[track.key]);
      const value = this.valueAt(track, local);
      if (this.counter) this.value = value;
      else track.target[track.key] = value;
      moved = true;
    }
    if (moved) this.call('onUpdate', [this, this.targets[0]]);
    if (this.tracks.every((track) => track.done) && this.repeat !== -1) {
      this.completed = true;
      this.call('onComplete', [this, this.targets]);
    }
  }

  /** The track's value `local` ms after it started; marks it done when its last lap is over. */
  private valueAt(track: Track, local: number): number {
    const from = track.from ?? 0;
    const lap = track.duration * (this.yoyo ? 2 : 1);
    const total = this.repeat === -1 ? Infinity : lap * (this.repeat + 1);
    if (local >= total || lap === 0) {
      track.done = this.repeat !== -1;
      return this.yoyo ? from : track.to;
    }
    const into = local % lap;
    const share = into <= track.duration ? into / Math.max(1, track.duration) : 1 - (into - track.duration) / Math.max(1, track.duration);
    return along([from, ...track.through, track.to], share);
  }

  private call(name: 'onUpdate' | 'onComplete', args: unknown[]): void {
    const callback = this.config[name];
    if (typeof callback === 'function') (callback as Callback)(...args);
  }
}

/** The value `share` (0..1) of the way along a line through `points`, evenly spaced. */
function along(points: number[], share: number): number {
  const at = Math.min(1, Math.max(0, share)) * (points.length - 1);
  const i = Math.min(points.length - 2, Math.floor(at));
  return points[i] + (points[i + 1] - points[i]) * (at - i);
}

/**
 * A value spec of a tween config: a number (the value to reach), a list (its first value to its
 * last, through the others when `walks`), `{ from, to }` or `{ value, duration?, delay? }`.
 */
function trackSpec(key: string, spec: unknown, delay: number, duration: number, walks: boolean): Pick<Track, 'given' | 'to' | 'through' | 'delay' | 'duration'> {
  if (typeof spec === 'number') return { given: null, to: spec, through: [], delay, duration };
  if (Array.isArray(spec) && spec.length >= 2 && spec.every((value) => typeof value === 'number')) {
    const values = spec as number[];
    return { given: values[0], to: values[values.length - 1], through: walks ? values.slice(1, -1) : [], delay, duration };
  }
  if (spec && typeof spec === 'object') {
    const value = spec as { from?: unknown; to?: unknown; value?: unknown; duration?: unknown; delay?: unknown };
    const own = {
      delay: typeof value.delay === 'number' ? value.delay : delay,
      duration: typeof value.duration === 'number' ? value.duration : duration,
    };
    if (typeof value.to === 'number') return { given: typeof value.from === 'number' ? value.from : null, to: value.to, through: [], ...own };
    if (typeof value.value === 'number') return { given: null, to: value.value, through: [], ...own };
  }
  throw new Error(`The stand-in cannot tween ${key}: ${JSON.stringify(spec)}`);
}

export class StandInTweens {
  /** Every tween made, oldest first, finished and stopped ones included. */
  readonly made: StandInTween[] = [];

  add(config: Record<string, unknown>): StandInTween {
    const tween = new StandInTween(config, null);
    this.made.push(tween);
    return tween;
  }

  addCounter(config: Record<string, unknown>): StandInTween {
    const tween = new StandInTween(config, { from: Number(config.from ?? 0), to: Number(config.to ?? 1) });
    this.made.push(tween);
    return tween;
  }

  /** The tweens still running (paused ones included), oldest first. */
  live(): StandInTween[] {
    return this.made.filter((tween) => tween.live);
  }

  /** The tweens still running on `target`. */
  on(target: unknown): StandInTween[] {
    return this.live().filter((tween) => tween.targets.includes(target));
  }

  /** One step of the tween manager: every tween made before it moves on by `ms`. */
  advance(ms: number): void {
    for (const tween of this.made.slice()) tween.step(ms);
  }
}

export class StandInTimer {
  removed = false;
  fired = false;

  constructor(
    readonly due: number,
    readonly callback: () => void,
  ) {}

  remove(): void {
    this.removed = true;
  }
}

/** The scene's clock: `now` moves on only with advance(), and timers fire as it passes them. */
export class StandInClock {
  now = 0;
  readonly timers: StandInTimer[] = [];

  delayedCall(delay: number, callback: () => void): StandInTimer {
    const timer = new StandInTimer(this.now + Math.max(0, delay), callback);
    this.timers.push(timer);
    return timer;
  }

  /** One step of the clock: `now` moves on by `ms`; timers made before it fire if they are due, in order. */
  advance(ms: number): void {
    this.now += ms;
    const due = this.timers.filter((timer) => !timer.removed && !timer.fired && timer.due <= this.now).sort((a, b) => a.due - b.due);
    for (const timer of due) {
      if (timer.removed) continue;
      timer.fired = true;
      timer.callback();
    }
  }
}

/** A texture: a name, its frames and the canvas source the renderer would upload. */
export class StandInTexture {
  readonly frames = new Map<string, { x: number; y: number; w: number; h: number }>();
  uploads = 0;
  readonly source = [{ update: (): void => void (this.uploads += 1) }];

  constructor(readonly key: string) {}

  add(name: string, _source: number, x: number, y: number, w: number, h: number): void {
    this.frames.set(name, { x, y, w, h });
  }
}

export class StandInTextures {
  readonly live = new Map<string, StandInTexture>();

  exists(key: string): boolean {
    return this.live.has(key);
  }

  get(key: string): StandInTexture | undefined {
    return this.live.get(key);
  }

  create(key: string): StandInTexture | null {
    if (this.live.has(key)) return null;
    const texture = new StandInTexture(key);
    this.live.set(key, texture);
    return texture;
  }

  remove(key: string): void {
    this.live.delete(key);
  }
}

/**
 * Phaser.Scene: what a scene finds on itself (its clock, tweens, textures, the factory and the
 * renderer), made here instead of by Phaser's scene systems.
 */
export class StandInScene {
  readonly time = new StandInClock();
  readonly tweens = new StandInTweens();
  readonly textures = new StandInTextures();
  /** What was added to the scene, in order. */
  readonly displayList: Child[] = [];
  readonly emitters: StandInEmitter[] = [];
  readonly renderer = { type: WEBGL };
  readonly add = {
    existing: <T extends Child>(child: T): T => {
      this.displayList.push(child);
      return child;
    },
  };

  /** Where Phaser keeps the scene's key: a scene's own `key` would hide BoardScene.key(). */
  readonly sys: { settings: { key: string } };

  constructor(key: string) {
    this.sys = { settings: { key } };
  }

  /** Every image on the scene, in containers too, in the order they are drawn. */
  images(): StandInImage[] {
    const found: StandInImage[] = [];
    const visit = (child: Child): void => {
      if (child instanceof StandInImage) found.push(child);
      else if (child instanceof StandInContainer) child.list.forEach(visit);
    };
    this.displayList.forEach(visit);
    return found.filter((image) => !image.destroyed);
  }
}

export const Phaser = {
  Scene: StandInScene,
  GameObjects: {
    Image: StandInImage,
    Container: StandInContainer,
    Particles: { ParticleEmitter: StandInEmitter },
  },
  BlendModes: { NORMAL: 0, ADD: 1 },
  CANVAS,
  WEBGL,
};

/**
 * The page a scene needs around it: 2D canvases that answer anything and draw nothing (painters
 * only draw), for document.createElement.
 */
export function canvasDocument(): { createElement: () => { width: number; height: number; getContext: () => unknown } } {
  const anything: unknown = new Proxy(function () {}, { get: () => anything, apply: () => anything, set: () => true });
  return { createElement: () => ({ width: 0, height: 0, getContext: () => anything }) };
}
