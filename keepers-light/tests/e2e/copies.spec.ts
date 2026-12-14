import type { BrowserContext, Page } from '@playwright/test';
import { TOASTS } from '../../src/content/strings';
import type { LoggedEvent } from '../../src/contracts/events';
import type { SaveData } from '../../src/contracts/save';
import { expect, test } from './helpers/fixtures';
import {
  allWritten,
  answerSheet,
  countLoads,
  eventNames,
  events,
  eventsNamed,
  finishTonightQuietly,
  gameUrl,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  playFirstNightBoards,
  ready,
  save,
  setVisibility,
  settled,
  snapshot,
  stillDrawn,
  toastShown,
} from './helpers/game';

/**
 * Two copies of the game in one browser (DESIGN.md section 8): they share one save. A copy that
 * another has saved over is stale: it writes nothing more, and reloads when it comes to the front
 * or, while both are on screen, offers to. And a page loaded in the background (section 6, Boot):
 * its session begins when it is first shown, and the time it waited unseen is no part of its load
 * time.
 */

const NIGHT = 3;

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
});

/**
 * A player whose first night is done and whose tonight is still dark: what both copies start
 * from. With `largeText` the player has chosen large text in More.
 */
async function firstNightDone(context: BrowserContext, largeText = false): Promise<void> {
  const page = await context.newPage();
  await openGame(page);
  await passFirstNight(page);
  if (largeText) {
    await openTab(page, 'more');
    await page.locator('[role="switch"][data-key="text_size"]').click();
  }
  await page.waitForFunction((large) => {
    const stored = JSON.parse(localStorage.getItem('kl.save.v1') ?? 'null');
    return stored?.ftue?.done === true && (stored.settings.textSize === 'large') === large;
  }, largeText);
  await page.close();
}

/** Until the stored save holds tonight's result: the copy that lit it has saved it. */
async function tonightStored(page: Page): Promise<void> {
  await page.waitForFunction((night) => String(night) in JSON.parse(localStorage.getItem('kl.save.v1')!).daily.results, NIGHT);
}

async function storedResults(page: Page): Promise<string[]> {
  return page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('kl.save.v1')!).daily.results as object));
}

test('a copy in the background reloads when it comes to the front, and shows the night lit', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await openGame(b);
  await setVisibility(b, 'hidden');
  await allWritten(b);

  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);
  // The copy in front still writes after the result (the Journal's page read): b must load after that.
  await allWritten(a);
  const lit = (await save(a)).daily.results;

  const loads = countLoads(b);
  const reloaded = b.waitForEvent('load');
  await setVisibility(b, 'visible');
  await reloaded;
  await ready(b);
  await settled(b);
  expect(loads.count).toBe(1);
  expect(await snapshot(b)).toMatchObject({ done: true, toast: null });
  expect((await save(b)).daily.results).toEqual(lit);
  expect(await storedResults(b)).toEqual([String(NIGHT)]);
});

test('with both copies on screen the stale one offers a reload and waits for it', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await openGame(b);
  await allWritten(b);
  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);

  await toastShown(b, TOASTS.staleCopy);
  const notice = b.locator('.toast');
  await expect(notice.locator('.toast__action')).toHaveText(TOASTS.staleAction);
  const loads = countLoads(b);
  // The stale copy does not reload by itself: three seconds go by without a page load.
  await b.waitForTimeout(3000);
  expect(loads.count).toBe(0);
  // Nothing it does is kept meanwhile.
  expect(await storedResults(b)).toEqual([String(NIGHT)]);

  const reloaded = b.waitForEvent('load');
  await notice.locator('.toast__action').click();
  await reloaded;
  await ready(b);
  expect(loads.count).toBe(1);
  expect((await snapshot(b)).done).toBe(true);
});

// --- More's reminder time in two copies (DESIGN.md section 8, Two copies) -----------------------------

type Reminder = SaveData['settings']['reminders'];

const storedReminder = (page: Page): Promise<Reminder> => page.evaluate(() => JSON.parse(localStorage.getItem('kl.save.v1')!).settings.reminders);

/** What More's time field shows for this hour and minute. */
const shown = ({ hour, minute }: Pick<Reminder, 'hour' | 'minute'>): string => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** What this copy has reported of the reminder (`settings_change` for it), in order. */
async function reminderChanges(page: Page): Promise<string[]> {
  return (await eventsNamed(page, 'settings_change')).filter((event) => event.props.key === 'reminders').map((event) => event.props.value);
}

/** The reminder time the current copy keeps in these tests. */
const KEPT = { hour: 6, minute: 15 } as const;

/**
 * Two copies on More. `b` opens first and is stale from the moment `a` opens. In `a`, the current
 * copy, the time KEPT is chosen and kept. `own` is the reminder `b` read at its start and still
 * shows. `a` is left open: `closeA` closes it.
 */
async function twoCopiesOnMore(context: BrowserContext): Promise<{ a: Page; b: Page; own: Reminder }> {
  await firstNightDone(context);
  const b = await context.newPage();
  await openGame(b);
  await allWritten(b);
  const own = (await save(b)).settings.reminders;
  // The last save another copy wrote, as b heard it (closeA waits for a's last one).
  await b.evaluate(() => {
    window.addEventListener('storage', (event) => {
      if (event.key === 'kl.save.v1') window.__e2eHeardSave = event.newValue;
    });
  });
  const a = await context.newPage();
  await openGame(a);

  await openTab(a, 'more');
  const inA = a.locator('[data-reminder-time]');
  await inA.fill(shown(KEPT));
  await a.waitForFunction((kept) => {
    const stored = JSON.parse(localStorage.getItem('kl.save.v1')!).settings.reminders;
    return stored.hour === kept.hour && stored.minute === kept.minute;
  }, KEPT);
  await expect(inA).toHaveValue(shown(KEPT));
  expect(await storedReminder(a)).toEqual({ ...own, ...KEPT });
  expect(await reminderChanges(a)).toEqual([shown(KEPT)]);
  return { a, b, own };
}

/**
 * Leaves `b` alone with the player. `a` goes to the background, where it writes its save once
 * more, and is closed: hidden already, it writes nothing as it goes. (Open, it saves its play time
 * every 10 s, and each of those saves brings b's notice back by itself.) Once b has heard that last
 * save, and shows the notice it brings, the notice is put away, so that its coming back can be
 * seen, and b opens More. From here on only what is done in b can bring the notice back.
 */
async function closeA(a: Page, b: Page): Promise<void> {
  await setVisibility(a, 'hidden');
  await allWritten(a);
  const last = await a.evaluate(() => localStorage.getItem('kl.save.v1'));
  await a.close();
  await b.waitForFunction((text) => window.__e2eHeardSave === text, last);
  await toastShown(b, TOASTS.staleCopy);
  await b.locator('.toast__close').click();
  await b.waitForFunction(() => window.__kl!.state().toast === null);
  await openTab(b, 'more');
}

test('a reminder time set in the stale copy is not kept, brings the notice back by itself, and its field goes back to the kept one', async ({ context }) => {
  const { a, b, own } = await twoCopiesOnMore(context);
  await closeA(a, b);
  const inB = b.locator('[data-reminder-time]');
  await expect(inB).toHaveValue(shown(own));

  await inB.fill('05:45');
  // The time itself brings the notice back, within 2 s: nothing else can now (closeA).
  await b.waitForFunction((text) => window.__kl!.state().toast?.text === text, TOASTS.staleCopy, { timeout: 2000 });
  // Nothing was kept or reported, and the field does not say otherwise.
  await expect(inB).toHaveValue(shown(own));
  expect((await save(b)).settings.reminders).toEqual(own);
  expect(await storedReminder(b)).toEqual({ ...own, ...KEPT });
  expect(await reminderChanges(b)).toEqual([]);
});

test('a cleared reminder time field shows the kept time again: nothing changes in the current copy, and the stale one brings no notice', async ({
  context,
}) => {
  const { a, b, own } = await twoCopiesOnMore(context);
  // The current copy: no time was chosen, so the field shows the kept one again, and nothing is kept or reported.
  const inA = a.locator('[data-reminder-time]');
  await inA.fill('');
  await expect(inA).toHaveValue(shown(KEPT));
  expect(await storedReminder(a)).toEqual({ ...own, ...KEPT });
  expect(await reminderChanges(a)).toEqual([shown(KEPT)]);

  // The stale copy: its own kept time again, and no notice, for no time was chosen.
  await closeA(a, b);
  const inB = b.locator('[data-reminder-time]');
  await expect(inB).toHaveValue(shown(own));
  await inB.fill('');
  await expect(inB).toHaveValue(shown(own));
  await settled(b);
  expect(await b.evaluate(() => window.__kl!.state().toast)).toBeNull();
  await expect(b.locator('.kl-layer .toast')).toHaveCount(0);
  expect((await save(b)).settings.reminders).toEqual(own);
  expect(await storedReminder(b)).toEqual({ ...own, ...KEPT });
  expect(await reminderChanges(b)).toEqual([]);
});

test('a page loaded in the background starts its session when it is first shown', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await b.addInitScript(() => {
    if (sessionStorage.getItem('e2e.shown') !== null) return;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    (window as Window & { __e2eLogAtLoad?: number }).__e2eLogAtLoad = (JSON.parse(localStorage.getItem('kl.events.v1') ?? '[]') as unknown[]).length;
  });
  await openGame(b);
  const atLoad = await b.evaluate(() => (window as Window & { __e2eLogAtLoad?: number }).__e2eLogAtLoad!);
  await settled(b);
  expect((await eventNames(b)).slice(atLoad)).toEqual(['load_time']);

  await b.evaluate(() => sessionStorage.setItem('e2e.shown', '1'));
  await setVisibility(b, 'visible');
  await b.waitForFunction((from) => window.__kl!.events().slice(from).some((event) => event.name === 'session_start'), atLoad);
  await settled(b);
  expect((await eventNames(b)).slice(atLoad).filter((name) => name === 'session_start')).toHaveLength(1);
});

test('a page loaded in the background reloads once when shown if another copy lit tonight meanwhile', async ({ context }) => {
  await firstNightDone(context);
  const b = await context.newPage();
  await b.addInitScript(() => {
    if (sessionStorage.getItem('e2e.shown') !== null) return;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
  });
  await openGame(b);
  await allWritten(b);

  const a = await context.newPage();
  await openGame(a);
  await finishTonightQuietly(a);
  await tonightStored(a);
  await a.close();

  const loads = countLoads(b);
  const reloaded = b.waitForEvent('load');
  await b.evaluate(() => sessionStorage.setItem('e2e.shown', '1'));
  await setVisibility(b, 'visible');
  await reloaded;
  await ready(b);
  await settled(b);
  expect(loads.count).toBe(1);
  expect(await snapshot(b)).toMatchObject({ done: true, toast: null, sheet: null });
});

for (const size of [
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  for (const large of [false, true]) {
    test(`a notice that stays leaves Erase progress reachable at ${size.width} x ${size.height}${large ? ', large text' : ''}`, async ({ context }) => {
      await firstNightDone(context, large);
      const b = await context.newPage();
      await b.setViewportSize(size);
      await openGame(b);
      expect((await save(b)).settings.textSize).toBe(large ? 'large' : 'standard');
      await openTab(b, 'more');
      await allWritten(b);
      // A copy opened after B has written its last save is the live one: B is stale once it saves.
      const a = await context.newPage();
      await openGame(a);
      await finishTonightQuietly(a);
      await tonightStored(a);
      await toastShown(b, TOASTS.staleCopy);
      await expect(b.locator('.more')).toHaveClass(/is-under-notice/);

      const erase = b.locator('[data-erase="arm"]');
      await erase.evaluate((button) => {
        const scroller = button.closest('.kl-scroll')!;
        scroller.scrollTop = scroller.scrollHeight;
      });
      // Measured where the button and the notice come to rest: the notice may still be rising.
      await stillDrawn(b, ['[data-erase="arm"]', '.kl-layer .toast']);
      const centre = await erase.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        const hit = document.elementFromPoint(x, y);
        return { x, y, onButton: hit !== null && button.contains(hit) };
      });
      expect(centre.onButton).toBe(true);
      await b.mouse.click(centre.x, centre.y);
      await expect(b.locator('[data-erase="confirm"]')).toBeVisible();
    });
  }
}

// --- The load time of a page that waited in the background (DESIGN.md section 6, Boot) -------------

/** How long the page waits unseen before it is first shown. */
const HIDDEN_MS = 5000;
/**
 * The most `load_time.ms` may say for a page that waited HIDDEN_MS unseen before anything could be
 * drawn. What it should say is at most the time from being shown to the first board, which this
 * machine measures at about 0.35 s (the annotation of each run records it); a page that counts its
 * wait says more than HIDDEN_MS. Half of HIDDEN_MS is far from both.
 */
const SHOWN_TO_READY_BOUND_MS = HIDDEN_MS / 2;
/**
 * How far a first-night `t_ms` may be from the time measured here by the page's own date clock.
 * The two clocks are read in different tasks, and a game may start the hidden stretch at its first
 * script rather than at the page's first moment: both are well under this, and the wait is 5 s.
 */
const CLOCKS_APART_MS = 500;
const FTUE_STEPS = ['ftue_step_1', 'ftue_step_2', 'ftue_step_3', 'ftue_step_4', 'ftue_step_5'] as const;

declare global {
  interface Window {
    /** Put there by `startUnseen`: the page comes to the front; returns the page's two clocks at that moment. */
    __e2eShow?: () => { now: number; date: number };
    /** Put there by `twoCopiesOnMore`: the last save another copy wrote, as this copy heard it. */
    __e2eHeardSave?: string | null;
  }
}

/**
 * The page is in the background from its first moment, as a link opened in a new tab is, until
 * `window.__e2eShow()`: the browser itself is told nothing, only the page's own scripts are.
 */
async function startUnseen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    let state: DocumentVisibilityState = 'hidden';
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => state });
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => state === 'hidden' });
    window.__e2eShow = () => {
      state = 'visible';
      const shown = { now: performance.now(), date: Date.now() };
      document.dispatchEvent(new Event('visibilitychange'));
      return shown;
    };
  });
}

/**
 * Holds back the game engine's file (a file every page load needs before the game's own script can
 * run) until `release()`. Opening the page then cannot wait for its load event.
 */
async function holdEngine(page: Page): Promise<{ release(): void }> {
  let release: () => void = () => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(/\/assets\/phaser-[^/]*\.js$/, async (route) => {
    await held;
    await route.continue().catch(() => undefined);
  });
  return { release };
}

/** The first night's steps, played by dragging (the second step is the first move), with the sheet that ends it answered. */
async function firstNightSteps(page: Page): Promise<Array<LoggedEvent<(typeof FTUE_STEPS)[number]>>> {
  await playFirstNightBoards(page);
  await answerSheet(page, 'primary');
  await page.waitForFunction(() => window.__kl!.state().sheet?.kind !== 'prologue');
  const steps = (await events(page)).filter((event): event is LoggedEvent<(typeof FTUE_STEPS)[number]> =>
    (FTUE_STEPS as readonly string[]).includes(event.name),
  );
  expect(steps.map((step) => step.name)).toEqual([...FTUE_STEPS]);
  return steps;
}

async function loadTime(page: Page): Promise<LoggedEvent<'load_time'>> {
  const all = (await events(page)).filter((event): event is LoggedEvent<'load_time'> => event.name === 'load_time');
  expect(all).toHaveLength(1);
  return all[0]!;
}

// The page's own script notes its visibility from its first moment, so the wait before boot() is known too (DESIGN.md section 6, Boot).
test('a page that waits 5 s unseen before it can draw leaves the wait out of load_time and of the first night\'s t_ms', async ({ page }) => {
  await startUnseen(page);
  const engine = await holdEngine(page);
  // In a background tab nothing is drawn until it is shown. Here the engine's file arrives only
  // then, so the whole hidden stretch comes before the first board is ready, as on a slow line.
  await page.goto(gameUrl(), { waitUntil: 'commit' });
  await page.waitForFunction((ms) => performance.now() >= ms, HIDDEN_MS);
  const shown = await page.evaluate(() => window.__e2eShow!());
  engine.release();
  await ready(page);
  const readyBy = await page.evaluate(() => performance.now());

  const loaded = await loadTime(page);
  test.info().annotations.push({ type: 'measured', description: `load_time ${loaded.props.ms} ms; shown to ready within ${Math.round(readyBy - shown.now)} ms` });
  expect(loaded.props.ms).toBeGreaterThanOrEqual(0);
  expect(loaded.props.ms, 'no more than the time from being shown to the first board').toBeLessThanOrEqual(Math.ceil(readyBy - shown.now));
  expect(loaded.props.ms).toBeLessThan(SHOWN_TO_READY_BOUND_MS);

  // Each step's t_ms is the time since the page was shown when it was taken.
  for (const step of await firstNightSteps(page)) {
    const sinceShown = step.at - shown.date;
    expect(Math.abs(step.props.t_ms - sinceShown), `${step.name}: t_ms ${step.props.t_ms}, shown ${sinceShown} ms before`).toBeLessThanOrEqual(CLOCKS_APART_MS);
  }
});

test('a page in front all along counts the whole wait for its files in load_time and the first night\'s t_ms', async ({ page }) => {
  const engine = await holdEngine(page);
  await page.goto(gameUrl(), { waitUntil: 'commit' });
  await page.waitForFunction((ms) => performance.now() >= ms, HIDDEN_MS);
  engine.release();
  await ready(page);
  // The page's date clock at its first moment.
  const opened = await page.evaluate(() => Date.now() - performance.now());

  const loaded = await loadTime(page);
  test.info().annotations.push({ type: 'measured', description: `load_time ${loaded.props.ms} ms, of which ${HIDDEN_MS} ms waiting for the engine` });
  expect(loaded.props.ms).toBeGreaterThanOrEqual(HIDDEN_MS);
  for (const step of await firstNightSteps(page)) {
    const sinceOpened = step.at - opened;
    expect(Math.abs(step.props.t_ms - sinceOpened), `${step.name}: t_ms ${step.props.t_ms}, opened ${sinceOpened} ms before`).toBeLessThanOrEqual(CLOCKS_APART_MS);
  }
});
