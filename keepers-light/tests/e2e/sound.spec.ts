import type { BrowserContext, BrowserContextOptions, CDPSession, Page } from '@playwright/test';
import { GAME } from '../../src/config/game';
import type { SaveData } from '../../src/contracts/save';
import { DEAD_PROXY } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { SealedContext } from './helpers/fixtures';
import { UNPINNED, drag, gameUrl, openGame, openTab, passFirstNight, pinnedNightWithoutGesture, reload, save, settled } from './helpers/game';
import type { Point } from './helpers/game';

/**
 * Test 22: sound on a touch screen. The game was once silent on every touch screen, and no mouse
 * can see it: a mouse button going down is a user gesture, a touch is one only when the finger
 * lifts. So this browser holds audio back until a gesture, the fingers are real touch events sent
 * through the DevTools protocol, and the page under test is never evaluated before the touches
 * (Playwright's `evaluate`, and everything built on it, counts as a gesture): the tiles are found
 * on a scout page, an init script records from inside the page, Node timers do the waiting, the
 * pinned night is read through DevTools without a gesture, and the record is read with one
 * `evaluate` at the very end.
 */
test.use({ launchOptions: { args: ['--autoplay-policy=document-user-activation-required'], proxy: DEAD_PROXY } });

interface Mark {
  what: string;
  /** Oscillators started so far that make a tone (the ambience's slow swell is not one). */
  tones: number;
  /** The state of each audio context made so far. */
  contexts: string[];
}

interface SoundRecord {
  marks: Mark[];
  /** Every call to `navigator.vibrate`, with whether the page had had a gesture by then. */
  vibrations: Array<{ hadGesture: boolean }>;
}

declare global {
  interface Window {
    __e2eSound?: SoundRecord;
  }
}

/** Records audio and vibration from the first line of the page on; says "e2e: ready" in the console when the first board takes input. */
async function recordSound(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const record: SoundRecord = { marks: [], vibrations: [] };
    window.__e2eSound = record;
    const contexts: AudioContext[] = [];
    let tones = 0;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor(options?: AudioContextOptions) {
        super(options);
        contexts.push(this);
      }
    };
    const realStart = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function start(this: OscillatorNode, when?: number) {
      // The ambience's swell is an oscillator at about a tenth of a hertz; every tone is audible.
      if (this.frequency.value >= 20) tones += 1;
      realStart.call(this, when);
    };
    const realVibrate = Navigator.prototype.vibrate;
    Navigator.prototype.vibrate = function vibrate(this: Navigator, pattern: number | number[]) {
      record.vibrations.push({ hadGesture: navigator.userActivation.hasBeenActive });
      return Reflect.apply(realVibrate, this, [pattern]) as boolean;
    } as Navigator['vibrate'];
    const mark = (what: string): void => {
      record.marks.push({ what, tones, contexts: contexts.map((one) => one.state) });
    };
    // Capture on the window: this runs before the game hears the event, so 'touchend' is the
    // moment just before the lift is handled.
    for (const type of ['touchstart', 'touchend'] as const) {
      window.addEventListener(type, () => {
        mark(type);
        setTimeout(() => mark(`${type} +400ms`), 400);
      }, true);
    }
    const announce = (): void => {
      const kl = window.__kl;
      if (kl === undefined) {
        setTimeout(announce, 20);
        return;
      }
      void kl.ready.then(() => console.info('e2e: ready'));
    };
    announce();
  });
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Where the first board's reference line runs, read on a page of its own in a context of the same phone. */
async function scoutFirstBoard(sealedContext: (options?: BrowserContextOptions) => Promise<SealedContext>): Promise<{ points: Point[]; data: SaveData }> {
  const scout = await sealedContext();
  const page = await scout.context.newPage();
  await openGame(page);
  const points = await page.evaluate(() => {
    const kl = window.__kl!;
    return kl.level()!.solution.map((cell) => kl.cellCenter(cell)!);
  });
  const data = await save(page);
  await scout.context.close();
  return { points, data };
}

/** Whether the page has had a user gesture, asked without giving it one. */
async function hadGesture(cdp: CDPSession): Promise<unknown> {
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'navigator.userActivation.hasBeenActive', returnByValue: true, userGesture: false });
  return result.value;
}

/**
 * Opens the game and waits until the first board takes input, without a gesture: nothing is
 * evaluated in the page with Playwright, and what is asked through the DevTools session is asked
 * with `userGesture: false`. A game opened without a pinned night is stopped here (UNPINNED), as
 * `ready` stops one, and the page is shown to be untouched still.
 */
async function openUntouched(page: Page): Promise<CDPSession> {
  const said = page.waitForEvent('console', { predicate: (message) => message.text() === 'e2e: ready' });
  await page.goto(gameUrl());
  await said;
  const cdp = await page.context().newCDPSession(page);
  if ((await pinnedNightWithoutGesture(cdp)) === null) throw new Error(UNPINNED);
  expect(await hadGesture(cdp), 'a user gesture before the first touch').toBe(false);
  // The first frames of the board, at a leisurely pace: nothing below may race the game's start.
  await pause(500);
  return cdp;
}

/** One finger stroke through `points`, several samples per tile, kept down for a moment at the end. */
async function stroke(cdp: CDPSession, points: readonly Point[]): Promise<void> {
  const touch = (type: 'touchStart' | 'touchMove', at: Point): Promise<unknown> =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x: at.x, y: at.y, id: 1 }] });
  const [first, ...rest] = points;
  if (first === undefined) return;
  await touch('touchStart', first);
  let from = first;
  for (const to of rest) {
    for (let step = 1; step <= 6; step++) {
      await touch('touchMove', { x: from.x + ((to.x - from.x) * step) / 6, y: from.y + ((to.y - from.y) * step) / 6 });
      await pause(12);
    }
    from = to;
  }
  await pause(200);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function readRecord(page: Page): Promise<SoundRecord> {
  return page.evaluate(() => window.__e2eSound!);
}

function marksNamed(record: SoundRecord, what: string): Mark[] {
  return record.marks.filter((mark) => mark.what === what);
}

test('audio starts when the finger first lifts, and a second stroke is heard', async ({ page, context, sealedContext }) => {
  const { points } = await scoutFirstBoard(sealedContext);
  await recordSound(context);
  const cdp = await openUntouched(page);

  await stroke(cdp, points.slice(0, 3));
  await pause(800);
  await stroke(cdp, points.slice(2));
  await pause(1500);

  const record = await readRecord(page);
  const [beforeFirstLift, beforeSecondLift] = marksNamed(record, 'touchend');
  const [afterFirstLift, afterSecondLift] = marksNamed(record, 'touchend +400ms');
  expect(beforeFirstLift, 'the first lift was seen').toBeDefined();
  expect(beforeFirstLift!.tones, 'no tone before the first lift').toBe(0);
  for (const state of beforeFirstLift!.contexts) expect(state, 'an audio context before the first lift').toBe('suspended');
  expect(afterFirstLift!.contexts, 'an audio context runs after the first lift').toContain('running');
  expect(beforeSecondLift!.tones, 'the second stroke is heard while it is drawn').toBeGreaterThan(afterFirstLift!.tones);
  expect(afterSecondLift!.tones).toBeGreaterThanOrEqual(beforeSecondLift!.tones);

  expect(record.vibrations.filter((call) => !call.hadGesture), 'vibrate asked before any gesture').toEqual([]);
  expect(record.vibrations.length, 'the second stroke is felt').toBeGreaterThan(0);
});

test('a first board drawn in one stroke still chimes when the finger lifts', async ({ page, context, sealedContext }) => {
  const { points } = await scoutFirstBoard(sealedContext);
  await recordSound(context);
  const cdp = await openUntouched(page);

  await stroke(cdp, points);
  await pause(1200);

  const record = await readRecord(page);
  const [beforeLift] = marksNamed(record, 'touchend');
  const [afterLift] = marksNamed(record, 'touchend +400ms');
  expect(beforeLift!.tones, 'nothing can be heard before the lift').toBe(0);
  expect(afterLift!.tones, 'the kept chime rings as the finger comes up').toBeGreaterThan(0);
  expect(record.vibrations.filter((call) => !call.hadGesture), 'vibrate asked before any gesture').toEqual([]);
});

test('with haptics off in the save nothing asks to vibrate before a gesture', async ({ page, context, sealedContext }) => {
  const { points, data } = await scoutFirstBoard(sealedContext);
  data.settings.haptics = false;
  // The save is in place before the game's first line runs: the settings are applied at start.
  await context.addInitScript(({ key, text }) => {
    if (sessionStorage.getItem('e2e-seeded') !== null) return;
    localStorage.setItem(key, text);
    sessionStorage.setItem('e2e-seeded', '1');
  }, { key: GAME.storage.save, text: JSON.stringify(data) });
  await recordSound(context);
  const cdp = await openUntouched(page);

  await stroke(cdp, points.slice(0, 3));
  await pause(800);
  await stroke(cdp, points.slice(2));
  await pause(800);

  const record = await readRecord(page);
  expect(record.vibrations.filter((call) => !call.hadGesture), 'vibrate asked before any gesture').toEqual([]);
  expect((await save(page)).settings.haptics).toBe(false);
});

test('with sound off no audio context is made; switching it on in More makes one that runs', async ({ page, context }) => {
  await openGame(page);
  await passFirstNight(page);
  await openTab(page, 'more');
  await page.locator('[role=switch][data-key="sound"]').click();
  await expect.poll(async () => (await save(page)).settings.sound).toBe(false);

  await context.addInitScript(() => {
    const made: AudioContext[] = [];
    (window as Window & { __e2eAudio?: AudioContext[] }).__e2eAudio = made;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor(options?: AudioContextOptions) {
        super(options);
        made.push(this);
      }
    };
  });
  await reload(page);
  const contexts = (): Promise<string[]> =>
    page.evaluate(() => ((window as Window & { __e2eAudio?: AudioContext[] }).__e2eAudio ?? []).map((one) => one.state));

  // Mouse presses are gestures: if sound were on, these steps would start audio.
  const line = await page.evaluate(() => window.__kl!.level()!.solution.slice(0, 4));
  await drag(page, line);
  await settled(page);
  expect(await contexts(), 'no audio context with sound off').toEqual([]);

  await openTab(page, 'more');
  await page.locator('[role=switch][data-key="sound"]').click();
  await expect.poll(contexts, { message: 'switching sound on makes one context, and it runs' }).toEqual(['running']);
});
