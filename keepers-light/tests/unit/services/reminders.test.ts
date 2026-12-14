import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import type { Platform, PlatformCapabilities, ReminderState } from '../../../src/contracts/services';
import {
  REMINDER_BODY,
  REMINDER_MIN_INTERVAL_MS,
  REMINDER_TAG,
  REMINDER_TITLE,
  localDayNumber,
  nightNumber,
  parseSentRecord,
  parseWorkerState,
  shouldNotify,
} from '../../../src/services/reminderState';
import type { NotifyInput } from '../../../src/services/reminderState';
import { buildCalendarFile, createReminders, foldIcsLine, reminderCapability, reminderLink } from '../../../src/services/reminders';

const utf8 = (text: string): number => new TextEncoder().encode(text).length;

/** Undoes line folding, as a calendar program does before it reads a line. */
const unfold = (ics: string): string[] => ics.replace(/\r\n /g, '').split('\r\n');

describe('the reminder wording', () => {
  it('is neutral: the title is the game and the body says only that the puzzle is there', () => {
    expect(REMINDER_TITLE).toBe("Keeper's Light");
    expect(REMINDER_BODY).toBe("Tonight's puzzle is ready.");
    expect(`${REMINDER_TITLE} ${REMINDER_BODY}`).not.toMatch(/streak|!|hurry|last chance|miss|lose|don't/i);
  });

  it('asks the browser for one wake-up tag at most every 12 hours', () => {
    expect(REMINDER_TAG).toBe('kl-daily');
    expect(REMINDER_MIN_INTERVAL_MS).toBe(12 * 60 * 60 * 1000);
  });
});

describe('buildCalendarFile', () => {
  const sixInTheEvening = new Date(2026, 11, 12, 18, 0, 30).getTime();
  const url = 'https://example.org/keepers-light/?source=notification';

  it('holds one event repeating daily at the chosen local time, ten minutes long', () => {
    const ics = buildCalendarFile(19, 30, url, sixInTheEvening);
    const lines = unfold(ics);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines.filter((line) => line === 'END:VEVENT')).toHaveLength(1);
    expect(lines).toContain('RRULE:FREQ=DAILY');
    expect(lines).toContain('DURATION:PT10M');
    expect(lines).toContain("SUMMARY:Keeper's Light");
    expect(lines).toContain(`DESCRIPTION:Tonight's puzzle is ready.\\n${url}`);
    expect(lines).toContain(`URL:${url}`);
    expect(lines).toContain('UID:daily-reminder@keepers-light');
    expect(lines.at(-2)).toBe('END:VCALENDAR');
    expect(lines.at(-1)).toBe('');
  });

  it('uses a floating local time: no zone, no Z', () => {
    const lines = unfold(buildCalendarFile(19, 30, url, sixInTheEvening));
    expect(lines).toContain('DTSTART:20261212T193000');
    expect(lines.some((line) => line.startsWith('DTSTART;TZID') || /^DTSTART:.*Z$/.test(line))).toBe(false);
    expect(lines.some((line) => line.startsWith('BEGIN:VTIMEZONE'))).toBe(false);
  });

  it('starts tomorrow when the time has already passed today, across a month and a year', () => {
    expect(unfold(buildCalendarFile(7, 5, url, sixInTheEvening))).toContain('DTSTART:20261213T070500');
    expect(unfold(buildCalendarFile(18, 0, url, sixInTheEvening))).toContain('DTSTART:20261212T180000');
    const newYearsEve = new Date(2026, 11, 31, 23, 0).getTime();
    expect(unfold(buildCalendarFile(9, 0, url, newYearsEve))).toContain('DTSTART:20270101T090000');
  });

  it('stamps the file in UTC and keeps the UID stable', () => {
    const stamp = new Date(sixInTheEvening).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const first = unfold(buildCalendarFile(19, 30, url, sixInTheEvening));
    const later = unfold(buildCalendarFile(8, 0, url, sixInTheEvening + 5 * MS_PER_DAY));
    expect(first).toContain(`DTSTAMP:${stamp}`);
    const uid = (lines: string[]): string | undefined => lines.find((line) => line.startsWith('UID:'));
    expect(uid(first)).toBe(uid(later));
  });

  it('carries an alert at the start of the event with the same neutral text', () => {
    const lines = unfold(buildCalendarFile(19, 30, url, sixInTheEvening));
    const alarm = lines.slice(lines.indexOf('BEGIN:VALARM'), lines.indexOf('END:VALARM') + 1);
    expect(alarm).toEqual(['BEGIN:VALARM', 'ACTION:DISPLAY', "DESCRIPTION:Tonight's puzzle is ready.", 'TRIGGER:PT0M', 'END:VALARM']);
  });

  it('ends every line with CRLF and never has a bare line feed', () => {
    const ics = buildCalendarFile(19, 30, url, sixInTheEvening);
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
  });

  it('folds lines at 75 octets', () => {
    const long = `https://example.org/${'a-very-long-path/'.repeat(12)}?source=notification`;
    const ics = buildCalendarFile(19, 30, long, sixInTheEvening);
    const physical = ics.split('\r\n');
    for (const line of physical) expect(utf8(line)).toBeLessThanOrEqual(75);
    expect(physical.some((line) => line.startsWith(' '))).toBe(true);
    expect(unfold(ics)).toContain(`URL:${long}`);
  });

  it('leaves the link out where the game has no address', () => {
    const lines = unfold(buildCalendarFile(19, 30, '', sixInTheEvening));
    expect(lines).toContain("DESCRIPTION:Tonight's puzzle is ready.");
    expect(lines.some((line) => line.startsWith('URL:'))).toBe(false);
  });

  it('escapes commas and semicolons of a link inside the description', () => {
    const lines = unfold(buildCalendarFile(19, 30, 'https://example.org/a,b;c', sixInTheEvening));
    expect(lines).toContain("DESCRIPTION:Tonight's puzzle is ready.\\nhttps://example.org/a\\,b\\;c");
  });
});

describe('foldIcsLine', () => {
  it('leaves a line of 75 octets whole and folds one of 76', () => {
    expect(foldIcsLine('x'.repeat(75))).toBe('x'.repeat(75));
    expect(foldIcsLine('x'.repeat(76))).toBe(`${'x'.repeat(75)}\r\n x`);
  });

  it('counts octets, not characters, and never splits a character', () => {
    const line = `SUMMARY:${'é'.repeat(60)}${'🏮'.repeat(10)}`;
    const folded = foldIcsLine(line);
    for (const piece of folded.split('\r\n')) expect(utf8(piece)).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(folded).not.toContain('�');
  });
});

describe('reminderLink', () => {
  it('marks the link as coming from the reminder and drops any fragment', () => {
    expect(reminderLink('https://example.org/kl/')).toBe('https://example.org/kl/?source=notification');
    expect(reminderLink('https://example.org/kl/index.html?x=1#watch-AB12')).toBe('https://example.org/kl/index.html?x=1&source=notification');
  });

  it('returns what it was given when that is not an address', () => {
    expect(reminderLink('')).toBe('');
  });
});

describe('reminderCapability', () => {
  const matrix: Array<[boolean, boolean, boolean, boolean, string]> = [
    // notifications, serviceWorker, periodicSync, fileDownload -> capability
    [true, true, true, true, 'best_effort'],
    [true, true, true, false, 'best_effort'],
    [true, true, false, true, 'calendar'],
    [true, true, false, false, 'none'],
    [true, false, true, true, 'calendar'],
    [true, false, true, false, 'none'],
    [true, false, false, true, 'calendar'],
    [true, false, false, false, 'none'],
    [false, true, true, true, 'calendar'],
    [false, true, true, false, 'none'],
    [false, true, false, true, 'calendar'],
    [false, true, false, false, 'none'],
    [false, false, true, true, 'calendar'],
    [false, false, true, false, 'none'],
    [false, false, false, true, 'calendar'],
    [false, false, false, false, 'none'],
  ];

  it.each(matrix)('notifications %s, worker %s, periodic sync %s, download %s -> %s', (notifications, serviceWorker, periodicSync, fileDownload, expected) => {
    expect(reminderCapability({ notifications, serviceWorker, periodicSync, fileDownload })).toBe(expected);
  });

  it('never claims an exact time on the web', () => {
    for (const [notifications, serviceWorker, periodicSync, fileDownload] of matrix) {
      expect(reminderCapability({ notifications, serviceWorker, periodicSync, fileDownload })).not.toBe('exact');
    }
  });
});

describe('nightNumber', () => {
  it('counts whole UTC days from the launch Monday', () => {
    expect(new Date(GAME.launchEpochUtcMs).getUTCDay()).toBe(1);
    expect(nightNumber(GAME.launchEpochUtcMs)).toBe(1);
    expect(nightNumber(GAME.launchEpochUtcMs + MS_PER_DAY - 1)).toBe(1);
    expect(nightNumber(GAME.launchEpochUtcMs + MS_PER_DAY)).toBe(2);
    expect(nightNumber(GAME.launchEpochUtcMs + 399 * MS_PER_DAY + 5)).toBe(400);
    expect(nightNumber(GAME.launchEpochUtcMs - 1)).toBe(0);
  });

  it('numbers a local calendar day', () => {
    expect(localDayNumber(new Date(2026, 11, 7))).toBe(20261207);
    expect(localDayNumber(new Date(2027, 0, 1, 23, 59))).toBe(20270101);
  });
});

describe('shouldNotify', () => {
  const on: ReminderState = { enabled: true, hour: 19, minute: 30, lastCompletedNight: null };
  const base: NotifyInput = { state: on, localHour: 19, localMinute: 30, tonight: 12, localDay: 20261218, sent: { night: null, localDay: null } };

  const table: Array<[string, Partial<NotifyInput>, boolean]> = [
    ['exactly at the chosen time', {}, true],
    ['later the same evening', { localHour: 23, localMinute: 59 }, true],
    ['one minute early', { localMinute: 29 }, false],
    ['an hour early with a later minute', { localHour: 18, localMinute: 45 }, false],
    ['early in the morning', { localHour: 6, localMinute: 0 }, false],
    ['nothing was ever stored', { state: null }, false],
    ['reminders are off', { state: { ...on, enabled: false } }, false],
    ['a midnight reminder, any time of day', { state: { ...on, hour: 0, minute: 0 }, localHour: 0, localMinute: 0 }, true],
    ["tonight's puzzle is lit", { state: { ...on, lastCompletedNight: 12 } }, false],
    ["last night's puzzle is lit, tonight's is not", { state: { ...on, lastCompletedNight: 11 } }, true],
    ['the save is ahead of the worker clock', { state: { ...on, lastCompletedNight: 13 } }, false],
    ['already reminded for this night', { sent: { night: 12, localDay: 20261217 } }, false],
    ['reminded last night, on an earlier local day', { sent: { night: 11, localDay: 20261217 } }, true],
    ['a new night began but a reminder was shown earlier this local day', { sent: { night: 11, localDay: 20261218 } }, false],
    ['a record from a later night (clock moved back)', { sent: { night: 14, localDay: 20261220 } }, false],
    ['off, though everything else is due', { state: { ...on, enabled: false, lastCompletedNight: 3 }, localHour: 22 }, false],
  ];

  it.each(table)('%s -> %s', (_name, change, expected) => {
    expect(shouldNotify({ ...base, ...change })).toBe(expected);
  });

  it('gives one reminder a night across a week of wake-ups every few hours', () => {
    let sent = { night: null as number | null, localDay: null as number | null };
    let shown = 0;
    for (let hourOfWeek = 0; hourOfWeek < 7 * 24; hourOfWeek += 3) {
      const day = Math.floor(hourOfWeek / 24);
      const input: NotifyInput = { state: on, localHour: hourOfWeek % 24, localMinute: 0, tonight: 12 + day, localDay: 20261218 + day, sent };
      if (shouldNotify(input)) {
        shown++;
        sent = { night: input.tonight, localDay: input.localDay };
      }
    }
    expect(shown).toBe(7);
  });

  it('stays at one a local day far from Greenwich, where the night changes right after the chosen time', () => {
    // UTC+10, reminder at 08:00 local: the UTC night changes at 10:00 local.
    const morning: ReminderState = { enabled: true, hour: 8, minute: 0, lastCompletedNight: null };
    const atNine: NotifyInput = { state: morning, localHour: 9, localMinute: 0, tonight: 12, localDay: 20261218, sent: { night: 11, localDay: 20261217 } };
    expect(shouldNotify(atNine)).toBe(true);
    const atEleven: NotifyInput = { ...atNine, localHour: 11, tonight: 13, sent: { night: 12, localDay: 20261218 } };
    expect(shouldNotify(atEleven)).toBe(false);
    const nextMorning: NotifyInput = { ...atEleven, localHour: 9, localDay: 20261219 };
    expect(shouldNotify(nextMorning)).toBe(true);
  });
});

describe('what the worker reads back', () => {
  it('accepts the state the page writes', () => {
    expect(parseWorkerState({ enabled: true, hour: 19, minute: 30, lastCompletedNight: 4, dayOffset: 2 })).toEqual({
      enabled: true,
      hour: 19,
      minute: 30,
      lastCompletedNight: 4,
      dayOffset: 2,
    });
    expect(parseWorkerState({ enabled: false, hour: 0, minute: 0 })).toEqual({ enabled: false, hour: 0, minute: 0, lastCompletedNight: null, dayOffset: 0 });
  });

  it('rejects anything else', () => {
    for (const raw of [null, undefined, 'on', 7, [], {}, { enabled: 'yes', hour: 1, minute: 1 }, { enabled: true, hour: 24, minute: 0 }, { enabled: true, hour: 7, minute: 60 }, { enabled: true, hour: 7.5, minute: 0 }, { enabled: true, hour: -1, minute: 0 }]) {
      expect(parseWorkerState(raw), JSON.stringify(raw)).toBeNull();
    }
  });

  it('reads the sent record leniently', () => {
    expect(parseSentRecord({ night: 12, localDay: 20261218 })).toEqual({ night: 12, localDay: 20261218 });
    expect(parseSentRecord(null)).toEqual({ night: null, localDay: null });
    expect(parseSentRecord({ night: '12', localDay: 1.5 })).toEqual({ night: null, localDay: null });
  });
});

// --- The service, against a browser made of fakes -----------------------------------------------

function fakePlatform(capabilities: Partial<PlatformCapabilities>): Platform {
  return {
    id: 'web',
    capabilities: { serviceWorker: false, notifications: false, fileDownload: false, externalLinks: true, webShare: false, ...capabilities },
    // A reminder's link is not a share link: it must never be built from this.
    shareUrl: () => ({ url: 'https://example.org/kl/?source=share_game', portal: false }),
  } as unknown as Platform;
}

interface FakeBrowser {
  log: string[];
  cache: Map<string, string>;
  notification: { permission: NotificationPermission; requestPermission(): Promise<NotificationPermission> };
  setPeriodicPermission(state: PermissionState): void;
  /** The player allows or blocks notifications in the browser's settings: the browser fires `change` on their record. */
  setNotificationPermission(permission: NotificationPermission): void;
}

/** A PermissionStatus whose `state` is read from `state()` and whose `change` listeners `fire()` calls. */
function fakeStatus(state: () => PermissionState): { status: PermissionStatus; fire(): void } {
  const listeners: Array<() => void> = [];
  const status = {
    get state(): PermissionState {
      return state();
    },
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'change') listeners.push(listener);
    },
  } as unknown as PermissionStatus;
  return {
    status,
    fire() {
      for (const listener of listeners) listener();
    },
  };
}

function installFakeBrowser(options: {
  periodic: PermissionState | 'unknown';
  notification: NotificationPermission;
  answer?: NotificationPermission;
  registerFails?: boolean;
  ready?: boolean;
  /** 'refused': the registry will not answer for notifications here, as in a sandboxed frame. */
  notificationsQuery?: 'refused';
}): FakeBrowser {
  const log: string[] = [];
  const cache = new Map<string, string>();
  let permissionState: PermissionState = options.periodic === 'unknown' ? 'prompt' : options.periodic;
  const periodicStatus = fakeStatus(() => permissionState);
  const notificationsStatus = fakeStatus(() => (notification.permission === 'default' ? 'prompt' : notification.permission));
  const registration = {
    scope: 'https://example.org/kl/',
    periodicSync: {
      register: (tag: string, init: { minInterval: number }) => {
        log.push(`register ${tag} ${init.minInterval}`);
        return options.registerFails ? Promise.reject(new DOMException('not allowed', 'NotAllowedError')) : Promise.resolve();
      },
      unregister: (tag: string) => {
        log.push(`unregister ${tag}`);
        return Promise.resolve();
      },
    },
  };
  const notification = {
    permission: options.notification,
    requestPermission: () => {
      log.push('requestPermission');
      notification.permission = options.answer ?? 'granted';
      return Promise.resolve(notification.permission);
    },
  };
  vi.stubGlobal('window', { PeriodicSyncManager: function PeriodicSyncManager() {} });
  vi.stubGlobal('navigator', {
    permissions: {
      query: (descriptor: { name: string }) => {
        log.push(`query ${descriptor.name}`);
        if (descriptor.name === 'notifications') {
          return options.notificationsQuery === 'refused'
            ? Promise.reject(new DOMException('not allowed in this frame', 'NotAllowedError'))
            : Promise.resolve(notificationsStatus.status);
        }
        return options.periodic === 'unknown' ? Promise.reject(new TypeError('unknown permission')) : Promise.resolve(periodicStatus.status);
      },
    },
    serviceWorker: { ready: options.ready === false ? new Promise(() => undefined) : Promise.resolve(registration) },
  });
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('caches', {
    open: (name: string) =>
      Promise.resolve({
        put: async (key: string, response: Response) => {
          cache.set(`${name} ${key}`, await response.text());
          log.push('write');
        },
        delete: (key: string) => {
          log.push('clear');
          return Promise.resolve(cache.delete(`${name} ${key}`));
        },
      }),
  });
  return {
    log,
    cache,
    notification,
    setPeriodicPermission(state) {
      permissionState = state;
      periodicStatus.fire();
    },
    setNotificationPermission(permission) {
      notification.permission = permission;
      notificationsStatus.fire();
    },
  };
}

const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const everything: Partial<PlatformCapabilities> = { serviceWorker: true, notifications: true, fileDownload: true };
const STATE_KEY = 'kl-reminders-v1 https://example.org/kl/__kl/reminder-state';

describe('createReminders', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('offers nothing where there are no notifications and no downloads', async () => {
    const reminders = createReminders({ platform: fakePlatform({}) });
    expect(reminders.capability()).toBe('none');
    expect(reminders.permission()).toBe('unsupported');
    await expect(reminders.enable(19, 0)).resolves.toBe('unsupported');
    expect(reminders.calendarFile(19, 0)).toBeNull();
    expect(() => reminders.sync({ enabled: true, hour: 19, minute: 0, lastCompletedNight: null })).not.toThrow();
    await expect(reminders.disable()).resolves.toBeUndefined();
  });

  it('offers a calendar file where only downloads work, and asks the browser for nothing', async () => {
    const reminders = createReminders({ platform: fakePlatform({ fileDownload: true }), address: () => 'https://example.org/kl/' });
    expect(reminders.capability()).toBe('calendar');
    await expect(reminders.enable(19, 30)).resolves.toBe('enabled');
    const file = reminders.calendarFile(19, 30);
    expect(file?.type).toBe('text/calendar;charset=utf-8');
    const lines = unfold((await file?.text()) ?? '');
    expect(lines).toContain('RRULE:FREQ=DAILY');
    expect(lines.some((line) => /^DTSTART:\d{8}T193000$/.test(line))).toBe(true);
    expect(lines).toContain('URL:https://example.org/kl/?source=notification');
  });

  it('links a calendar entry to the public address, marked as a reminder and never as a share', async () => {
    vi.stubEnv('VITE_PUBLIC_URL', 'https://play.example/kl/');
    try {
      const reminders = createReminders({ platform: fakePlatform({ fileDownload: true }) });
      const text = (await reminders.calendarFile(8, 0)?.text()) ?? '';
      expect(unfold(text)).toContain('URL:https://play.example/kl/?source=notification');
      expect(text).not.toContain('share_');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('reports calendar until the browser has confirmed periodic sync, then best effort', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    expect(reminders.capability()).toBe('calendar');
    await settle();
    expect(reminders.capability()).toBe('best_effort');
    expect(reminders.permission()).toBe('default');
    expect(reminders.calendarFile(19, 0)).toBeNull();
    expect(browser.log).toEqual(['query periodic-background-sync', 'query notifications']);
  });

  it('enables: asks for permission, registers the daily wake-up and stores the state for the worker', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default' });
    const clock = { now: () => 0, setDayOffset: () => undefined, dayOffset: () => 3 };
    const reminders = createReminders({ platform: fakePlatform(everything), clock });
    reminders.sync({ enabled: false, hour: 8, minute: 0, lastCompletedNight: 41 });
    await expect(reminders.enable(19, 30)).resolves.toBe('enabled');
    await settle();
    // The write of the earlier sync() overlaps the permission dialog; only the rest is ordered.
    expect(browser.log.filter((entry) => entry !== 'write')).toEqual([
      'query periodic-background-sync',
      'query notifications',
      'requestPermission',
      `register kl-daily ${12 * 60 * 60 * 1000}`,
    ]);
    expect(browser.log.filter((entry) => entry === 'write')).toHaveLength(2);
    expect(JSON.parse(browser.cache.get(STATE_KEY) ?? '')).toEqual({ enabled: true, hour: 19, minute: 30, lastCompletedNight: 41, dayOffset: 3 });
    expect(reminders.permission()).toBe('granted');
  });

  it('does not ask again when permission was already granted', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'granted' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await expect(reminders.enable(7, 0)).resolves.toBe('enabled');
    expect(browser.log).not.toContain('requestPermission');
  });

  it('reports a refusal and registers nothing', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default', answer: 'denied' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await expect(reminders.enable(19, 30)).resolves.toBe('denied');
    await settle();
    expect(browser.log).toEqual(['query periodic-background-sync', 'query notifications', 'requestPermission']);
    expect(browser.cache.size).toBe(0);
    expect(reminders.permission()).toBe('denied');
  });

  it('never asks for notification permission where periodic sync is not granted: the calendar entry is offered instead', async () => {
    for (const periodic of ['denied', 'prompt'] as const) {
      const browser = installFakeBrowser({ periodic, notification: 'default' });
      const reminders = createReminders({ platform: fakePlatform(everything) });
      await settle();
      expect(reminders.capability()).toBe('calendar');
      await expect(reminders.enable(19, 30)).resolves.toBe('enabled');
      expect(browser.log).not.toContain('requestPermission');
      expect(reminders.calendarFile(19, 30)).not.toBeNull();
      vi.unstubAllGlobals();
    }
  });

  it('follows the permission when the game is installed mid-visit', async () => {
    const browser = installFakeBrowser({ periodic: 'denied', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    expect(reminders.capability()).toBe('calendar');
    browser.setPeriodicPermission('granted');
    expect(reminders.capability()).toBe('best_effort');
    browser.setPeriodicPermission('denied');
    expect(reminders.capability()).toBe('calendar');
  });

  it('says so when the browser refuses the wake-up after all, and falls back to the calendar entry', async () => {
    const browser = installFakeBrowser({ periodic: 'unknown', notification: 'granted', registerFails: true });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    expect(reminders.capability()).toBe('best_effort');
    await expect(reminders.enable(19, 30)).resolves.toBe('unsupported');
    expect(reminders.capability()).toBe('calendar');
    expect(browser.cache.size).toBe(0);
  });

  it('gives up on a worker that never becomes ready', async () => {
    vi.useFakeTimers();
    installFakeBrowser({ periodic: 'granted', notification: 'granted', ready: false });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    const result = reminders.enable(19, 30);
    await vi.advanceTimersByTimeAsync(5000);
    await expect(result).resolves.toBe('unsupported');
  });

  it('sync writes the newest state once, and renews the wake-up once a visit while reminders are on', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'granted' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    browser.log.length = 0;
    reminders.sync({ enabled: true, hour: 19, minute: 0, lastCompletedNight: 1 });
    reminders.sync({ enabled: true, hour: 19, minute: 0, lastCompletedNight: 2 });
    reminders.sync({ enabled: true, hour: 20, minute: 15, lastCompletedNight: 3 });
    await settle();
    expect(browser.log.filter((entry) => entry === 'write')).toHaveLength(1);
    expect(JSON.parse(browser.cache.get(STATE_KEY) ?? '')).toEqual({ enabled: true, hour: 20, minute: 15, lastCompletedNight: 3, dayOffset: 0 });
    expect(browser.log.filter((entry) => entry.startsWith('register'))).toHaveLength(1);
  });

  it('sync does not register anything while reminders are off or permission is missing', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    reminders.sync({ enabled: true, hour: 19, minute: 0, lastCompletedNight: null });
    browser.notification.permission = 'granted';
    reminders.sync({ enabled: false, hour: 19, minute: 0, lastCompletedNight: null });
    await settle();
    expect(browser.log.some((entry) => entry.startsWith('register'))).toBe(false);
    expect(browser.log).not.toContain('requestPermission');
  });

  it('disable clears the state and unregisters, and a write queued before it cannot come back', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'granted' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await reminders.enable(19, 30);
    await settle();
    expect(browser.cache.has(STATE_KEY)).toBe(true);
    browser.log.length = 0;

    reminders.sync({ enabled: true, hour: 21, minute: 0, lastCompletedNight: 5 });
    await reminders.disable();
    await settle();
    expect(browser.cache.has(STATE_KEY)).toBe(false);
    expect(browser.log.at(-2)).toBe('clear');
    expect(browser.log.at(-1)).toBe('unregister kl-daily');
  });

  // FIX-REMIND2 C: More showed the permission as it was when it was last composed; nothing heard the
  // browser's own change.
  it("tells its listeners when the browser's notification permission changes, and permission() has the new answer by then", async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'denied' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    const heard: string[] = [];
    reminders.onChange(() => heard.push(reminders.permission()));
    browser.setNotificationPermission('default');
    browser.setNotificationPermission('granted');
    expect(heard).toEqual(['default', 'granted']);
  });

  it('tells them when Periodic Background Sync is granted or taken away, once capability() has followed', async () => {
    const browser = installFakeBrowser({ periodic: 'denied', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    const heard: string[] = [];
    reminders.onChange(() => heard.push(reminders.capability()));
    browser.setPeriodicPermission('granted');
    browser.setPeriodicPermission('denied');
    expect(heard).toEqual(['best_effort', 'calendar']);
  });

  it('the function returned stops the calls of its own subscription only', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    const listener = vi.fn();
    const other = vi.fn();
    const stop = reminders.onChange(listener);
    // The same function given twice is told twice, and each subscription stops on its own.
    const stopSecond = reminders.onChange(listener);
    reminders.onChange(other);
    browser.setNotificationPermission('granted');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    stop();
    browser.setNotificationPermission('denied');
    expect(listener).toHaveBeenCalledTimes(3);
    stopSecond();
    browser.setNotificationPermission('granted');
    browser.setPeriodicPermission('denied');
    expect(listener).toHaveBeenCalledTimes(3);
    expect(other).toHaveBeenCalledTimes(4);
  });

  it('a registry that will not answer for notifications (a sandboxed frame) is harmless, and the wake-up is still heard', async () => {
    const browser = installFakeBrowser({ periodic: 'denied', notification: 'denied', notificationsQuery: 'refused' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    const listener = vi.fn();
    const stop = reminders.onChange(listener);
    browser.setNotificationPermission('granted');
    expect(listener).not.toHaveBeenCalled();
    // Asked again, the browser's answer is the new one all the same.
    expect(reminders.permission()).toBe('granted');
    browser.setPeriodicPermission('granted');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(() => stop()).not.toThrow();
  });

  it('without a Permissions API, or with one that refuses or throws, nothing is called and nothing throws', async () => {
    const registries = [
      undefined,
      { query: () => Promise.reject(new TypeError('unknown permission')) },
      {
        query: (): never => {
          throw new TypeError('Illegal invocation');
        },
      },
    ];
    for (const permissions of registries) {
      installFakeBrowser({ periodic: 'granted', notification: 'default' });
      vi.stubGlobal('navigator', { ...(permissions ? { permissions } : {}), serviceWorker: { ready: new Promise(() => undefined) } });
      const reminders = createReminders({ platform: fakePlatform(everything) });
      await settle();
      const listener = vi.fn();
      const stop = reminders.onChange(listener);
      expect(listener).not.toHaveBeenCalled();
      expect(() => stop()).not.toThrow();
      vi.unstubAllGlobals();
    }
  });

  // capability() says 'calendar' while the browser is asked about the wake-up. A visit that began
  // with a reminder on synced while it was asked, so its once-a-visit renewal never ran.
  it("tells its listeners when the browser's first answer grants the wake-up, and only then", async () => {
    for (const periodic of ['granted', 'unknown', 'denied', 'prompt'] as const) {
      installFakeBrowser({ periodic, notification: 'granted' });
      const reminders = createReminders({ platform: fakePlatform(everything) });
      const heard: string[] = [];
      reminders.onChange(() => heard.push(reminders.capability()));
      expect(reminders.capability(), periodic).toBe('calendar');
      await settle();
      // A registry that does not know the name leaves registering to decide (askPeriodicSync).
      expect(heard, periodic).toEqual(periodic === 'granted' || periodic === 'unknown' ? ['best_effort'] : []);
      vi.unstubAllGlobals();
    }
  });

  it('a visit that begins with a reminder on renews its wake-up once the first answer has come', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'granted' });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    const state = { enabled: true, hour: 19, minute: 0, lastCompletedNight: 4 };
    // As the app does: one sync() as it starts, and one on every change it hears of.
    reminders.onChange(() => reminders.sync(state));
    reminders.sync(state);
    await settle();
    expect(browser.log.filter((entry) => entry.startsWith('register'))).toEqual([`register kl-daily ${12 * 60 * 60 * 1000}`]);
  });

  it('where there are no notifications, their record is never asked for', async () => {
    const browser = installFakeBrowser({ periodic: 'granted', notification: 'default' });
    const reminders = createReminders({ platform: fakePlatform({ serviceWorker: true, fileDownload: true }) });
    await settle();
    expect(browser.log).not.toContain('query notifications');
    const listener = vi.fn();
    const stop = reminders.onChange(listener);
    browser.setNotificationPermission('granted');
    expect(listener).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });

  it('never throws where the cache refuses', async () => {
    installFakeBrowser({ periodic: 'granted', notification: 'granted' });
    vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('denied', 'SecurityError')) });
    const reminders = createReminders({ platform: fakePlatform(everything) });
    await settle();
    expect(() => reminders.sync({ enabled: true, hour: 19, minute: 0, lastCompletedNight: null })).not.toThrow();
    await expect(reminders.disable()).resolves.toBeUndefined();
    await settle();
  });
});
