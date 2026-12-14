import type { Clock, Platform, ReminderCapability, ReminderState, Reminders } from '../contracts/services';
import { publicAddress } from './platform/shared';
import { REMINDER_BODY, REMINDER_MIN_INTERVAL_MS, REMINDER_TAG, REMINDER_TITLE, clearWorkerState, writeWorkerState } from './reminderState';
import type { WorkerReminderState } from './reminderState';

/**
 * Daily reminders, honest about what a website can do. Without a server a page cannot schedule a
 * notification for an exact minute, so:
 *
 *   best_effort  where Periodic Background Sync is really granted (in practice an installed PWA on
 *                Chromium): the browser wakes the service worker now and then and the worker
 *                shows tonight's reminder if its time has come;
 *   calendar     elsewhere, if a file can be downloaded: a daily calendar entry the player adds;
 *   none         where neither works: the app hides the feature.
 *
 * Off by default. Nothing is asked of the browser until the player taps to switch reminders on.
 */

// --- The calendar file ----------------------------------------------------------------------

const two = (n: number): string => String(n).padStart(2, '0');

/** RFC 5545 TEXT: backslash, semicolon and comma are escaped, a line break becomes \n. */
function icsText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function utf8Length(character: string): number {
  const code = character.codePointAt(0) ?? 0;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  return code < 0x10000 ? 3 : 4;
}

/**
 * Folds one content line so that no physical line exceeds 75 octets of UTF-8 (RFC 5545, 3.1).
 * Continuation lines start with one space, which counts toward their 75; a character is never
 * split.
 */
export function foldIcsLine(line: string): string {
  const pieces: string[] = [];
  let piece = '';
  let octets = 0;
  for (const character of line) {
    const size = utf8Length(character);
    if (octets + size > 75) {
      pieces.push(piece);
      piece = ' ';
      octets = 1;
    }
    piece += character;
    octets += size;
  }
  pieces.push(piece);
  return pieces.join('\r\n');
}

/**
 * A calendar file with one entry that repeats every day at `hour:minute` LOCAL time (a floating
 * time: no time zone, so it stays at that hour wherever the player is), ten minutes long, with an
 * alert at its start. The first occurrence is the next one at or after `nowMs`. The UID is
 * stable, so adding the file again replaces the entry instead of doubling it.
 * `url` may be '' where the game has no address worth linking.
 */
export function buildCalendarFile(hour: number, minute: number, url: string, nowMs: number): string {
  const now = new Date(nowMs);
  const passedToday = now.getHours() * 60 + now.getMinutes() > hour * 60 + minute;
  const first = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (passedToday ? 1 : 0));
  const startDay = `${first.getFullYear()}${two(first.getMonth() + 1)}${two(first.getDate())}`;
  const stamp =
    `${now.getUTCFullYear()}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}` +
    `T${two(now.getUTCHours())}${two(now.getUTCMinutes())}${two(now.getUTCSeconds())}Z`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    "PRODID:-//Keeper's Light//Daily reminder//EN",
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:daily-reminder@keepers-light',
    `DTSTAMP:${stamp}`,
    `DTSTART:${startDay}T${two(hour)}${two(minute)}00`,
    'DURATION:PT10M',
    'RRULE:FREQ=DAILY',
    `SUMMARY:${icsText(REMINDER_TITLE)}`,
    `DESCRIPTION:${icsText(url === '' ? REMINDER_BODY : `${REMINDER_BODY}\n${url}`)}`,
    ...(url === '' ? [] : [`URL:${url}`]),
    'TRANSP:TRANSPARENT',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(REMINDER_BODY)}`,
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/** The game's link as a reminder carries it: opening it counts as coming from the reminder. */
export function reminderLink(url: string): string {
  try {
    const link = new URL(url);
    link.hash = '';
    link.searchParams.set('source', 'notification');
    return link.href;
  } catch {
    return url;
  }
}

// --- Capability -----------------------------------------------------------------------------

export interface ReminderMeans {
  notifications: boolean;
  serviceWorker: boolean;
  fileDownload: boolean;
  /** Periodic Background Sync exists AND the browser has not refused it to this site. */
  periodicSync: boolean;
}

/** `exact` is never reported on the web; a native wrapper will provide it. */
export function reminderCapability(means: ReminderMeans): ReminderCapability {
  if (means.notifications && means.serviceWorker && means.periodicSync) return 'best_effort';
  if (means.fileDownload) return 'calendar';
  return 'none';
}

// --- The service ----------------------------------------------------------------------------

interface PeriodicSyncManager {
  register(tag: string, options: { minInterval: number }): Promise<void>;
  unregister(tag: string): Promise<void>;
}
type RegistrationWithSync = ServiceWorkerRegistration & { periodicSync?: PeriodicSyncManager };

/** How long enable() waits for the service worker before it calls reminders unsupported here. */
const WORKER_WAIT_MS = 4000;

type PeriodicSync =
  /** Not asked yet: reported as unavailable until the browser has answered. */
  | 'asking'
  | 'available'
  | 'refused';

export interface RemindersDeps {
  platform: Platform;
  /** The game's clock; its debug day offset is passed on to the worker. */
  clock?: Clock;
  /**
   * The address a calendar entry opens. Default: the game's public address. It is not a share
   * link: a visit through it is marked as coming from the reminder, not from a share.
   */
  address?: () => string;
}

export function createReminders(deps: RemindersDeps): Reminders {
  const { platform } = deps;
  const { capabilities } = platform;
  const mayNotify = capabilities.notifications && capabilities.serviceWorker;

  let periodic: PeriodicSync = 'refused';
  /** From the last sync(), so enable() can tell the worker whether tonight is already lit. */
  let lastCompletedNight: number | null = null;

  /** onChange's subscriptions: one entry per call, so the same function given twice is told twice. */
  const listeners = new Set<() => void>();
  /**
   * Every permission record the service listens to, held for the life of the service: a record
   * that nothing holds may be collected, and its `change` events go with it.
   */
  const watched: PermissionStatus[] = [];

  function changed(): void {
    for (const listener of Array.from(listeners)) listener();
  }

  /**
   * Chromium grants Periodic Background Sync to installed apps only, and there is no prompt for
   * it: anything but 'granted' means the worker will not be woken. Asking the permission registry
   * first means the game never requests notification permission for a reminder that could not
   * fire. Where the registry does not know the name, registering decides.
   */
  async function askPeriodicSync(): Promise<void> {
    try {
      const status = await navigator.permissions.query({ name: 'periodic-background-sync' as PermissionName });
      watched.push(status);
      const read = (): void => {
        periodic = status.state === 'granted' ? 'available' : 'refused';
      };
      read();
      // Installing the game mid-visit grants it; uninstalling takes it away.
      status.addEventListener('change', () => {
        read();
        changed();
      });
    } catch {
      periodic = 'available';
    }
  }

  /**
   * The player can allow or block notifications for the game in the browser's settings while the
   * page stays open (and the browser's own dialog changes them too); the browser reports it on this
   * record. Where there is no Permissions API, or it refuses here (a sandboxed frame, a portal's
   * iframe), nothing is heard and the page learns of a change only when it asks permission() again.
   */
  async function watchNotifications(): Promise<void> {
    try {
      const status = await navigator.permissions.query({ name: 'notifications' });
      watched.push(status);
      status.addEventListener('change', changed);
    } catch {
      /* nothing to listen to here */
    }
  }

  let asked: Promise<void> = Promise.resolve();
  try {
    if (mayNotify && typeof window !== 'undefined' && 'PeriodicSyncManager' in window) {
      periodic = 'asking';
      asked = askPeriodicSync();
    }
  } catch {
    periodic = 'refused';
  }
  // The first answer can change what capability() says: 'calendar' while the browser is asked,
  // 'best_effort' once it grants the wake-up. Tell the listeners then, so that a reminder that is
  // on renews its wake-up in this visit (sync() renews it only once capability() is 'best_effort').
  // Outside askPeriodicSync, so a listener that throws cannot reject `asked`, which enable() awaits.
  void asked.then(() => {
    if (periodic === 'available') changed();
  });
  if (capabilities.notifications) void watchNotifications();

  function capability(): ReminderCapability {
    return reminderCapability({
      notifications: capabilities.notifications,
      serviceWorker: capabilities.serviceWorker,
      fileDownload: capabilities.fileDownload,
      periodicSync: periodic === 'available',
    });
  }

  function permission(): 'granted' | 'denied' | 'default' | 'unsupported' {
    if (!capabilities.notifications) return 'unsupported';
    try {
      return Notification.permission;
    } catch {
      return 'unsupported';
    }
  }

  /** The active registration, or null if no worker takes control in time. */
  async function registration(): Promise<RegistrationWithSync | null> {
    if (!capabilities.serviceWorker) return null;
    try {
      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), WORKER_WAIT_MS));
      return await Promise.race([navigator.serviceWorker.ready, timeout]);
    } catch {
      return null;
    }
  }

  // Everything that touches the worker's storage runs in order, so a late write can never undo a
  // later disable(). Writes are coalesced: one queued write carries whatever state is newest.
  let chain: Promise<void> = Promise.resolve();
  let pending: WorkerReminderState | null = null;
  let writeQueued = false;

  function inOrder(task: () => Promise<void>): Promise<void> {
    chain = chain.then(task).catch(() => {
      /* the Cache API is missing or refused: there is no worker to inform */
    });
    return chain;
  }

  function store(state: ReminderState): void {
    lastCompletedNight = state.lastCompletedNight;
    if (!capabilities.serviceWorker) return;
    pending = { ...state, dayOffset: deps.clock?.dayOffset() ?? 0 };
    if (writeQueued) return;
    writeQueued = true;
    void inOrder(async () => {
      writeQueued = false;
      const next = pending;
      pending = null;
      const worker = next ? await registration() : null;
      if (worker && next) await writeWorkerState(worker.scope, next);
    });
  }

  /** The wake-up is known to be registered in this visit. */
  let registered = false;

  async function registerSync(): Promise<boolean> {
    try {
      const worker = await registration();
      if (!worker?.periodicSync) return false;
      await worker.periodicSync.register(REMINDER_TAG, { minInterval: REMINDER_MIN_INTERVAL_MS });
      registered = true;
      return true;
    } catch {
      return false;
    }
  }

  return {
    capability,
    permission,

    onChange(listener): () => void {
      const subscription = (): void => listener();
      listeners.add(subscription);
      return () => {
        listeners.delete(subscription);
      };
    },

    async enable(hour, minute): Promise<'enabled' | 'denied' | 'unsupported'> {
      await asked;
      const means = capability();
      if (means === 'none') return 'unsupported';
      if (means !== 'best_effort') return 'enabled';

      try {
        let answer = Notification.permission;
        if (answer === 'default') answer = await Notification.requestPermission();
        if (answer !== 'granted') return 'denied';
      } catch {
        return 'unsupported';
      }
      if (!(await registerSync())) {
        // The browser will not wake the worker for this site after all. Say so, and from now on
        // report what remains possible (the calendar entry, where files can be saved).
        periodic = 'refused';
        return 'unsupported';
      }
      store({ enabled: true, hour, minute, lastCompletedNight });
      return 'enabled';
    },

    disable(): Promise<void> {
      pending = null;
      registered = false;
      return inOrder(async () => {
        const worker = await registration();
        if (!worker) return;
        await clearWorkerState(worker.scope);
        // Last, because it rejects where nothing was registered.
        await worker.periodicSync?.unregister(REMINDER_TAG);
      });
    },

    calendarFile(hour, minute): Blob | null {
      if (capability() !== 'calendar') return null;
      try {
        const text = buildCalendarFile(hour, minute, reminderLink((deps.address ?? publicAddress)()), Date.now());
        return new Blob([text], { type: 'text/calendar;charset=utf-8' });
      } catch {
        return null;
      }
    },

    sync(state): void {
      store(state);
      // A browser may drop the registration (site data cleared, app reinstalled): renew it once
      // a visit while reminders are on and permission stands. Registering again is harmless.
      if (state.enabled && !registered && capability() === 'best_effort' && permission() === 'granted') {
        registered = true;
        void registerSync().then((ok) => {
          registered = ok;
        });
      }
    },
  };
}
