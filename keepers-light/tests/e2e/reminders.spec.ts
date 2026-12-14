import { readFile } from 'node:fs/promises';
import type { BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import type { Sheet } from '../../src/app/state';
import { GAME } from '../../src/config/game';
import { REMINDER, TOASTS } from '../../src/content/strings';
import { ADDRESS } from './helpers/addresses';
import { expect, test } from './helpers/fixtures';
import type { SealedContext } from './helpers/fixtures';
import {
  answerSheet,
  eventsNamed,
  openGame,
  openTab,
  passFirstNight,
  pinNight,
  reload,
  save,
  setDayOffset,
  settled,
  sheet,
  sheetShown,
  solveQuietly,
  toastShown,
} from './helpers/game';

/**
 * The reminder offer (DESIGN.md section 8): once, after the third lit night, in the words of what
 * this browser can really do. A browser tab without periodic background sync can only be handed
 * a calendar entry. Where the browser could wake the game's worker but blocks notifications, the
 * offer waits, unmade, until they are no longer blocked, and More follows the browser's permission
 * while it is on screen: a reminder the player chose is on only while notifications are allowed.
 * The sandboxed preview offers no reminder at all.
 *
 * The browser's answer has three values: 'denied' (blocked: the browser shows no dialog), 'default'
 * (Ask: no longer blocked, not allowed either) and 'granted' (allowed).
 */

declare global {
  interface Window {
    /** Put there by `blockNotifications`: what Notification.permission says. The test changes it as the player would in the browser's settings. */
    __e2eNotificationPermission?: NotificationPermission;
    /** Put there by `blockNotifications`: calls of Notification.requestPermission, which a browser dialog needs. */
    __e2ePermissionRequests?: number;
    /**
     * Put there by `blockNotifications`: the browser's record of the notification permission, as
     * `navigator.permissions.query` hands it to the game. Its `state` follows the flag above; the
     * test fires `change` on it, as the browser does when the player changes the site's setting.
     */
    __e2eNotificationStatus?: EventTarget;
  }
}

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

/**
 * The browser of an installed Chromium app whose notifications are blocked for the game: Periodic
 * Background Sync is granted, so the browser can wake the game's worker (reminders are
 * `best_effort`; a tab is refused it), and Notification.permission is 'denied'. This suite's
 * Chromium (the headless shell) already answers 'denied' to a page that has asked nothing, and its
 * new headless mode 'default', so the answer is set here rather than left to the browser. The
 * permission registry's record for notifications reads the same answer, and fires `change` only
 * when the test says so (window.__e2eNotificationStatus).
 */
async function blockNotifications(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const granted = { state: 'granted', addEventListener: () => undefined } as unknown as PermissionStatus;
    const notifications = new EventTarget();
    Object.defineProperties(notifications, {
      name: { value: 'notifications' },
      state: { get: () => (window.__e2eNotificationPermission === 'default' ? 'prompt' : window.__e2eNotificationPermission) },
      onchange: { value: null, writable: true },
    });
    window.__e2eNotificationStatus = notifications;
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (descriptor) => {
      const name = descriptor.name as string;
      if (name === 'periodic-background-sync') return Promise.resolve(granted);
      if (name === 'notifications') return Promise.resolve(notifications as PermissionStatus);
      return query(descriptor);
    };
    // Not in the DOM typings: Chromium's PeriodicSyncManager.
    const manager = (window as unknown as { PeriodicSyncManager?: { prototype: { register(): Promise<void>; unregister(): Promise<void> } } })
      .PeriodicSyncManager;
    if (manager) {
      manager.prototype.register = () => Promise.resolve();
      manager.prototype.unregister = () => Promise.resolve();
    }
    window.__e2eNotificationPermission = 'denied';
    window.__e2ePermissionRequests = 0;
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => window.__e2eNotificationPermission });
    Notification.requestPermission = () => {
      window.__e2ePermissionRequests = (window.__e2ePermissionRequests ?? 0) + 1;
      return Promise.resolve(window.__e2eNotificationPermission ?? 'denied');
    };
  });
}

test('while the browser blocks notifications the offer waits unmade, More says why, and it comes once they are no longer blocked', async ({ page, context }) => {
  await blockNotifications(context);
  await openGame(page);
  await passFirstNight(page);
  expect(await page.evaluate(() => [window.__kl!.state().more.reminder?.capability, Notification.permission])).toEqual(['best_effort', 'denied']);

  for (const night of [1, 2, 3]) expect(await lightNight(page, night)).toBeNull();
  expect((await save(page)).reminders).toEqual({ promptedAt: null, decision: null, lastNotifiedNight: null });
  expect(await eventsNamed(page, 'notif_prompt_shown')).toEqual([]);

  // More keeps the switch and says why it cannot be on.
  await openTab(page, 'more');
  const reminders = page.locator('section[aria-labelledby="kl-more-reminders"]');
  const toggle = reminders.locator('[role="switch"][data-key="reminder"]');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(reminders.locator('.card__note')).toHaveText(REMINDER.settingsNoteBlocked);

  // Switched on all the same: no dialog, the refusal is told, and nothing is recorded.
  await toggle.click();
  await toastShown(page, TOASTS.reminderDenied);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => window.__e2ePermissionRequests)).toBe(0);
  const after = await save(page);
  expect(after.reminders).toEqual({ promptedAt: null, decision: null, lastNotifiedNight: null });
  expect(after.settings.reminders.enabled).toBe(false);

  // The player lifts the block in the browser's settings: the game's notifications are back at
  // Ask ('default'), no longer blocked.
  await page.evaluate(() => {
    window.__e2eNotificationPermission = 'default';
  });
  await openTab(page, 'tonight');
  expect(await lightNight(page, 4)).toBe('reminder_prompt');
  await sheetShown(page, 'reminder_prompt');
  const offer = await sheet(page);
  if (offer?.kind !== 'reminder_prompt') throw new Error('not the reminder offer');
  expect([offer.capability, offer.body, offer.note]).toEqual(['best_effort', REMINDER.body('best_effort'), REMINDER.note('best_effort')]);
  await expect(page.locator('.sheet-layer:not(.is-leaving)[data-sheet="reminder_prompt"]')).toContainText(REMINDER.note('best_effort'));
  expect((await eventsNamed(page, 'notif_prompt_shown')).map((event) => event.props)).toEqual([{ dailies: 4, capability: 'best_effort' }]);
  expect((await save(page)).reminders.promptedAt).not.toBeNull();
});

/** The reminder the player switched on, as the save keeps it. */
const CHOSEN = { enabled: true, hour: 7, minute: 30 } as const;

/**
 * A player who has passed the first night and switched the reminder on (CHOSEN): the first night is
 * played in a further context on night 1, the night every test here plays, and its save, with the
 * reminder on, is put in place in `context` before the game's first line runs (the settings are
 * read at start). Once per context: only where no save is stored yet, so a page that loads again,
 * and a second tab, start from what the game wrote. The script runs in every page and frame of the
 * context, and does nothing where the game's storage cannot be reached: a new tab's about:blank
 * refuses storage outright, and another address holds another store.
 */
async function seedChosenReminder(context: BrowserContext, sealedContext: (options?: BrowserContextOptions) => Promise<SealedContext>): Promise<void> {
  const scout = await sealedContext();
  await pinNight(scout.context, 1);
  const page = await scout.context.newPage();
  await openGame(page);
  await passFirstNight(page);
  const data = await save(page);
  await scout.context.close();
  data.settings.reminders = { ...CHOSEN };
  await context.addInitScript(
    ({ origin, key, text }) => {
      if (location.origin !== origin) return;
      if (localStorage.getItem(key) !== null) return;
      localStorage.setItem(key, text);
    },
    { origin: new URL(ADDRESS.web).origin, key: GAME.storage.save, text: JSON.stringify(data) },
  );
}

/** The player changes the game's notification setting in the browser's site settings: the browser's record of it says so. */
async function changePermission(page: Page, permission: NotificationPermission): Promise<void> {
  await page.evaluate((next) => {
    window.__e2eNotificationPermission = next;
    window.__e2eNotificationStatus!.dispatchEvent(new Event('change'));
  }, permission);
}

test('More follows the browser while it is on screen: a chosen reminder shows off while notifications are blocked or at Ask, and on once they are allowed', async ({
  page,
  context,
  sealedContext,
}) => {
  await blockNotifications(context);
  await seedChosenReminder(context, sealedContext);
  await openGame(page);
  expect((await save(page)).settings.reminders, 'the reminder the player chose, as the game read it at start').toEqual(CHOSEN);
  await openTab(page, 'more');
  const reminders = page.locator('section[aria-labelledby="kl-more-reminders"]');
  const toggle = reminders.locator('[role="switch"][data-key="reminder"]');
  const note = reminders.locator('.card__note');

  // Blocked from the start: the switch shows off and More says why.
  await expect(note).toHaveText(REMINDER.settingsNoteBlocked);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  // With the game still in front and no tab change, the player lifts the block: Ask ('default').
  // No longer blocked, so the note changes in place; not allowed either, so the switch stays off.
  await changePermission(page, 'default');
  await expect(note).toHaveText(REMINDER.settingsNote('best_effort'));
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  // Allowed ('granted'): the reminder the player chose is on again, by itself, in place.
  await changePermission(page, 'granted');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(note).toHaveText(REMINDER.settingsNote('best_effort'));

  // Blocked again: off again, and the note says so again, in place.
  await changePermission(page, 'denied');
  await expect(note).toHaveText(REMINDER.settingsNoteBlocked);
  await expect(toggle).toHaveAttribute('aria-checked', 'false');

  // The reminder stayed chosen all along, and no browser dialog was asked for.
  expect((await save(page)).settings.reminders).toEqual(CHOSEN);
  expect(await page.evaluate(() => window.__e2ePermissionRequests)).toBe(0);
  // More stayed on screen all along, and the page was never hidden (that ends a session).
  expect(await page.evaluate(() => [window.__kl!.state().tab, document.visibilityState])).toEqual(['more', 'visible']);
  expect(await eventsNamed(page, 'session_end')).toEqual([]);
});

test('the chosen reminder is seeded once per context: a second tab, and the blank page it opens on, keep what the game wrote', async ({
  page,
  context,
  sealedContext,
  problems,
}) => {
  await seedChosenReminder(context, sealedContext);
  await openGame(page);
  expect((await save(page)).settings.reminders).toEqual(CHOSEN);
  // The player chooses another time: the game writes it.
  await openTab(page, 'more');
  await page.locator('[data-reminder-time]').fill('06:15');
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)!).settings.reminders.hour === 6, GAME.storage.save);

  // A second tab opens on about:blank, which refuses storage, before it goes to the game.
  const second = await context.newPage();
  await openGame(second);
  expect((await save(second)).settings.reminders, 'what the first tab wrote, as the second read it at start').toEqual({ ...CHOSEN, hour: 6, minute: 15 });
  expect(problems.unexpected(), 'console errors and uncaught errors in either tab').toEqual([]);
});

test('the sandboxed preview build never speaks of reminders', async ({ page }) => {
  await openGame(page, { base: ADDRESS.preview });
  await passFirstNight(page);
  for (const night of [1, 2, 3, 4]) expect(await lightNight(page, night)).toBeNull();
  await openTab(page, 'more');
  await expect(page.locator('[data-reminder-time]')).toHaveCount(0);
  expect(await page.locator('.kl').innerText()).not.toMatch(/remind/i);
});
