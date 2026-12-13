import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type { Sheet } from '../../src/app/state';
import { REMINDER } from '../../src/content/strings';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import {
  answerSheet,
  eventsNamed,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  reload,
  setDayOffset,
  settled,
  sheet,
  sheetShown,
  solveQuietly,
} from './helpers/game';

/**
 * The reminder offer (DESIGN.md section 7): once, after the third lit night, in the words of what
 * this browser can really do. A browser tab without periodic background sync can only be handed
 * a calendar entry. The sandboxed preview offers no reminder at all.
 */

test.beforeEach(async ({ context }) => {
  await pinNight(context, 1);
});

/** Lights night `night` (the clock is moved there first) and closes its sheet with Done. Returns the sheet that follows, if any. */
async function lightNight(page: Page, night: number): Promise<Sheet['kind'] | null> {
  if (night > 1) await setDayOffset(page, night - 1);
  await page.waitForFunction((wanted) => window.__kl!.level()?.id === `daily-${wanted}`, night);
  await solveQuietly(page);
  await sheetShown(page, 'daily_done');
  await answerSheet(page, 'primary');
  await page.waitForFunction(() => window.__kl!.state().sheet?.kind !== 'daily_done');
  await settled(page);
  return page.evaluate(() => window.__kl!.state().sheet?.kind ?? null);
}

test('the offer comes once, after the third lit night, in calendar words; closed, it never returns', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  expect(await lightNight(page, 1)).toBeNull();
  expect(await lightNight(page, 2)).toBeNull();
  expect(await lightNight(page, 3)).toBe('reminder_prompt');

  await sheetShown(page, 'reminder_prompt');
  const offer = await sheet(page);
  if (offer?.kind !== 'reminder_prompt') throw new Error('not the reminder offer');
  expect(offer.body).toBe(REMINDER.body('calendar'));
  await expect(page.locator('.sheet-layer:not(.is-leaving) .sheet__foot [data-action="primary"]')).toHaveText(REMINDER.accept('calendar'));
  expect((await eventsNamed(page, 'notif_prompt_shown')).map((event) => event.props)).toEqual([{ dailies: 3, capability: 'calendar' }]);

  await answerSheet(page, 'dismiss');
  await page.waitForFunction(() => window.__kl!.state().sheet === null);
  for (const night of [4, 5, 6]) expect(await lightNight(page, night)).toBeNull();
  await reload(page);
  await settled(page);
  expect(await sheet(page)).toBeNull();
  expect(await eventsNamed(page, 'notif_prompt_shown')).toHaveLength(1);

  // A calendar entry is the player's own: More has no switch for it.
  await openTab(page, 'more');
  await expect(page.locator('[role="switch"][data-key="reminder"]')).toHaveCount(0);
  await expect(page.locator('[data-intent="reminder_calendar"]')).toBeVisible();
});

test('accepting the offer hands over a calendar file whose link is marked notification', async ({ page }) => {
  await openGame(page);
  await passFirstNight(page);
  await lightNight(page, 1);
  await lightNight(page, 2);
  expect(await lightNight(page, 3)).toBe('reminder_prompt');
  await sheetShown(page, 'reminder_prompt');

  const download = page.waitForEvent('download');
  await answerSheet(page, 'primary');
  const file = await download;
  expect(file.suggestedFilename()).toBe(REMINDER.calendarFilename);
  const text = await readFile(await file.path(), 'utf8');
  expect(text).toContain('BEGIN:VCALENDAR');
  const link = /https?:\/\/[^\s\\]+/.exec(text.replace(/\r\n[ \t]/g, ''))?.[0];
  expect(link).toBeDefined();
  expect(new URL(link!).searchParams.get('source')).toBe('notification');
});

test('the sandboxed preview build never speaks of reminders', async ({ page }) => {
  await openGame(page, { base: ADDRESS.preview });
  await passFirstNight(page);
  for (const night of [1, 2, 3, 4]) expect(await lightNight(page, night)).toBeNull();
  await openTab(page, 'more');
  await expect(page.locator('[data-reminder-time]')).toHaveCount(0);
  expect(await page.locator('.kl').innerText()).not.toMatch(/remind/i);
});
