import type { TabId } from '../../src/app/state';
import { expect, test } from './helpers/fixtures';
import { answerSheet, eventsNamed, noSheet, openGame, openTab, pinNight, playFirstNightBoards } from './helpers/game';

/**
 * A browser call the page refuses (DESIGN.md section 9, "A part that cannot be drawn"): the
 * interface asks `matchMedia` whether the system wants less motion, and a page may have it throw
 * (a privacy extension) or not have it at all. The game goes on as if the answer were no; any
 * step that did throw is reported as an `error` event, never left as an uncaught error alone.
 */

const TABS: readonly TabId[] = ['watch', 'journal', 'island', 'more', 'tonight'];

for (const refusal of ['throws', 'missing'] as const) {
  test(`with matchMedia ${refusal === 'throws' ? 'throwing' : 'missing'}, the first night, its closing sheet and all five tabs answer, and no error goes unreported`, async ({
    page,
    context,
    problems,
  }) => {
    await context.addInitScript((how) => {
      if (how === 'throws') {
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          value: () => {
            throw new DOMException('The operation is insecure.', 'SecurityError');
          },
        });
      } else {
        Reflect.deleteProperty(Window.prototype, 'matchMedia');
        Reflect.deleteProperty(window, 'matchMedia');
      }
    }, refusal);
    await pinNight(context, 3);
    await openGame(page);
    expect(await page.evaluate(() => typeof window.matchMedia)).toBe(refusal === 'throws' ? 'function' : 'undefined');

    await playFirstNightBoards(page);
    await answerSheet(page, 'secondary');
    await noSheet(page);
    await page.waitForFunction(() => window.__kl!.state().bare !== true);
    for (const tab of TABS) {
      await openTab(page, tab);
      await expect(page.locator('.kl')).toHaveAttribute('data-view', tab);
    }

    // Each uncaught error is one the game reported as well.
    const uncaught = problems.seen.filter((line) => line.startsWith('uncaught: ')).map((line) => line.slice('uncaught: '.length));
    const reported = (await eventsNamed(page, 'error')).map((event) => event.props.message);
    expect(uncaught.filter((message) => !reported.some((one) => one.includes(message) || message.includes(one))), 'uncaught errors the game did not report').toEqual([]);
    for (const message of uncaught) problems.allow(new RegExp(`^uncaught: ${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  });
}
