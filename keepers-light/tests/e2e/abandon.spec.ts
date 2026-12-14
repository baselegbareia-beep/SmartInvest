import type { BrowserContext, Page } from '@playwright/test';
import type { GenReply, GenRequest } from '../../src/core/genWorker';
import { encodeWatchCode } from '../../src/core/watchCode';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  boardShown,
  dragSolution,
  eventsNamed,
  finishTonightQuietly,
  gameUrl,
  noSheet,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  pressControl,
  ready,
  rewriteSave,
  sheetShown,
  solveQuietly,
} from './helpers/game';

/**
 * When a board that gives way is reported (DESIGN.md section 7, `level_abandon`): a Night Watch
 * board that is skipped, and a friend's island left with "Back to your own watch", are reported
 * once, and only when the board that takes their place has arrived. Until then the old board can
 * still come back (the next one may not be made), so nothing is said about it yet.
 *
 * From the 18th board on, the boards are made by the generator worker. Its answers for one board
 * can be held back here, which keeps the next board on its way for as long as a test looks. The
 * game takes a board back from a worker that has not answered in 4 s (src/core/levelSource.ts),
 * so a hold is kept well under that, and the test says so when the machine was too slow for it.
 */

const NIGHT = 3;
/** The worker's own limit: past it the game makes the board itself and the hold no longer holds. */
const WORKER_LIMIT_MS = 4000;

/** A friend's island from the hand-checked pack: it is on the table at once, without the worker. */
const CODE_A = encodeWatchCode({ seedBase: 1_234_567, index: 3, mechanics: [], curve: 'saw' });

interface WorkerHold {
  /** Hold back the worker's answers for the board with this index (a WatchKey's `index`). */
  hold(index: number): void;
  /** Hand over what was held, in order, and hold nothing from now on. */
  release(): void;
  /** Answers held back so far. */
  held(): number;
  /** performance.now() when the board with this index was first asked of the worker; null if it was not. */
  askedAt(index: number): number | null;
}

declare global {
  interface Window {
    __e2eWorkerHold?: WorkerHold;
  }
}

/** Puts WorkerHold in every page of the context, in front of the game's worker. */
async function holdableWorker(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const RealWorker = window.Worker;
    const asked = new Map<number, { index: number; at: number }>();
    const queue: Array<() => void> = [];
    let holding: number | null = null;
    window.__e2eWorkerHold = {
      hold: (index) => {
        holding = index;
      },
      release: () => {
        holding = null;
        for (const deliver of queue.splice(0)) deliver();
      },
      held: () => queue.length,
      askedAt: (index) => {
        for (const one of asked.values()) if (one.index === index) return one.at;
        return null;
      },
    };
    class HoldableWorker extends RealWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        let handler: ((this: Worker, event: MessageEvent) => unknown) | null = null;
        // The game listens through `onmessage`; it is kept here and called from a listener that can wait.
        Object.defineProperty(this, 'onmessage', {
          configurable: true,
          get: () => handler,
          set: (next: typeof handler) => {
            handler = next;
          },
        });
        this.addEventListener('message', (event: MessageEvent<GenReply>) => {
          const deliver = (): void => void handler?.call(this as Worker, event);
          if (holding !== null && asked.get(event.data.ticket)?.index === holding) queue.push(deliver);
          else deliver();
        });
      }

      override postMessage(message: unknown, options?: Transferable[] | StructuredSerializeOptions): void {
        const request = message as Partial<GenRequest>;
        if (typeof request.ticket === 'number' && request.key) asked.set(request.ticket, { index: request.key.index, at: performance.now() });
        super.postMessage(message, options as StructuredSerializeOptions);
      }
    }
    window.Worker = HoldableWorker;
  });
}

/** Milliseconds since the worker was first asked for the board with this index. */
async function sinceAsked(page: Page, index: number): Promise<number> {
  const at = await page.evaluate((wanted) => window.__e2eWorkerHold!.askedAt(wanted), index);
  if (at === null) throw new Error(`the worker was never asked for the board with index ${index}`);
  return (await page.evaluate(() => performance.now())) - at;
}

/** A player past the first night and tonight, whose own Night Watch is at its 18th board, the first one the worker makes. */
async function pastThePack(page: Page): Promise<void> {
  await openGame(page);
  await passFirstNight(page);
  await finishTonightQuietly(page);
  await rewriteSave(page, (data) => {
    data.watch.level = 17;
    data.watch.progress = null;
  });
}

test.beforeEach(async ({ context }) => {
  await pinNight(context, NIGHT);
  await holdableWorker(context);
});

test('Skip on a Night Watch board reports it skipped once, and only when the next board is on the table', async ({ page }) => {
  await pastThePack(page);
  // The 19th board (index 18) is asked for as soon as the 18th arrives; its answer waits here.
  await page.evaluate(() => window.__e2eWorkerHold!.hold(18));
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  const skipped = await page.evaluate(() => window.__kl!.level()!.id);
  await pressControl(page, 'skip_watch');
  expect(await sinceAsked(page, 18), 'ms the 19th board was held: under the 4 s after which the game makes it itself').toBeLessThan(WORKER_LIMIT_MS - 500);

  // The next board is on its way: nothing is on the table, and nothing has been reported.
  await page.waitForFunction(() => window.__kl!.level() === null);
  expect(await eventsNamed(page, 'level_abandon'), 'level_abandon while the next board is on its way').toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__e2eWorkerHold!.held()), { message: "the worker's answer for the 19th board, held" }).toBe(1);
  expect(await eventsNamed(page, 'level_abandon'), 'level_abandon while the next board is on its way').toEqual([]);

  await page.evaluate(() => window.__e2eWorkerHold!.release());
  await page.waitForFunction((before) => (window.__kl!.level()?.id ?? before) !== before, skipped);
  const reported = await eventsNamed(page, 'level_abandon');
  expect(reported.map((event) => event.props)).toEqual([expect.objectContaining({ mode: 'watch', id: 'watch-18', reason: 'skipped' })]);
});

test("Back to your own watch reports the friend's island left once, and only when the player's own board is on the table", async ({ page }) => {
  await pastThePack(page);
  // From this page load on, the worker's answer for the player's own 18th board (index 17) waits here.
  await page.evaluate(() => sessionStorage.setItem('e2e-hold', '17'));
  await page.addInitScript(() => {
    const index = sessionStorage.getItem('e2e-hold');
    if (index !== null) window.__e2eWorkerHold!.hold(Number(index));
  });
  await page.goto(gameUrl({ query: { source: 'share_watch' }, hash: `watch-${CODE_A}` }));
  await ready(page);
  await sheetShown(page, 'challenge_intro');
  await answerSheet(page, 'primary');
  await noSheet(page);
  await boardShown(page, /^watch-/);
  const island = await page.evaluate(() => window.__kl!.level()!.id);
  // A tile drawn: the island is begun, so leaving it is reported.
  await dragSolution(page, 1);
  await pressControl(page, 'leave_challenge');
  expect(await sinceAsked(page, 17), "ms the player's own board was held: under the 4 s after which the game makes it itself").toBeLessThan(WORKER_LIMIT_MS - 500);

  // The player's own board is on its way: the island is off the table, still kept, and not reported.
  await page.waitForFunction(() => window.__kl!.level() === null);
  expect(await page.evaluate(() => window.__e2eWorkerHold!.held()), "the worker's answer for the player's own board, held").toBe(1);
  expect(await eventsNamed(page, 'level_abandon'), 'level_abandon while the own board is on its way').toEqual([]);
  expect(await page.evaluate(() => window.__kl!.save().watch.challenge?.code ?? null), 'the island, still kept').toBe(CODE_A);

  await page.evaluate(() => window.__e2eWorkerHold!.release());
  await page.waitForFunction((before) => (window.__kl!.level()?.id ?? before) !== before, island);
  expect(await page.evaluate(() => window.__kl!.state().play.controls.map((control) => control.id))).not.toContain('leave_challenge');
  await page.waitForFunction(() => window.__kl!.save().watch.challenge === null);
  const reported = await eventsNamed(page, 'level_abandon');
  expect(reported.map((event) => event.props)).toEqual([expect.objectContaining({ mode: 'challenge', id: `challenge-${CODE_A}`, reason: 'left' })]);
});

test("a skip overtaken by a friend's island: the skipped board is reported once, and the own watch goes on after it", async ({ page }) => {
  await pastThePack(page);
  await page.evaluate(() => window.__e2eWorkerHold!.hold(18));
  await openTab(page, 'watch');
  await boardShown(page, /^watch-/);
  const skipped = await page.evaluate(() => window.__kl!.level()!.id);
  await pressControl(page, 'skip_watch');
  expect(await sinceAsked(page, 18), 'ms the 19th board was held: under the 4 s after which the game makes it itself').toBeLessThan(WORKER_LIMIT_MS - 500);

  // The 19th board is still on its way when a friend's link is followed: the island takes its turn.
  await page.waitForFunction(() => window.__kl!.level() === null && window.__e2eWorkerHold!.held() === 1);
  await page.evaluate((code) => {
    location.hash = `watch-${code}`;
  }, CODE_A);
  await sheetShown(page, 'challenge_intro');
  await page.evaluate(() => window.__e2eWorkerHold!.release());
  await answerSheet(page, 'primary');
  await noSheet(page);
  await page.waitForFunction(() => window.__kl!.state().play.controls.some((control) => control.id === 'leave_challenge'));
  const island = await page.evaluate(() => window.__kl!.level()!.id);

  await pressControl(page, 'leave_challenge');
  await page.waitForFunction((before) => {
    const kl = window.__kl!;
    return kl.level() !== null && kl.level()!.id !== before && kl.state().sheet === null;
  }, island);
  expect(await page.evaluate(() => window.__kl!.level()!.id), "the player's own board").not.toBe(skipped);
  expect(await page.evaluate(() => window.__kl!.save().watch.level), 'own boards passed').toBe(18);
  const reported = await eventsNamed(page, 'level_abandon');
  expect(reported.map((event) => event.props)).toEqual([expect.objectContaining({ mode: 'watch', id: 'watch-18', reason: 'skipped' })]);
  // Lit, it is the 19th.
  await solveQuietly(page);
  await expect
    .poll(async () => (await eventsNamed(page, 'level_complete')).filter((event) => event.props.mode === 'watch').map((event) => event.props.id))
    .toEqual(['watch-19']);
});
