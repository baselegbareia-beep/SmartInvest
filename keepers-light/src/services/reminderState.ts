import { GAME, MS_PER_DAY } from '../config/game';
import type { ReminderState } from '../contracts/services';

/**
 * The daily reminder as the service worker sees it. The page and the worker share this file: the
 * page writes the player's choice into the Cache API (readable by the worker with no page open),
 * and the worker decides with `shouldNotify`, a pure function, whether tonight's one notification
 * is due. One a day at most, never once tonight's puzzle is lit, and never about a streak.
 */

export const REMINDER_TAG = 'kl-daily';
/** The browser may wake the worker no more often than this. */
export const REMINDER_MIN_INTERVAL_MS = 12 * 60 * 60 * 1000;
export const REMINDER_TITLE = GAME.title;
export const REMINDER_BODY = "Tonight's puzzle is ready.";

const CACHE_NAME = 'kl-reminders-v1';
const STATE_PATH = '__kl/reminder-state';
const SENT_PATH = '__kl/reminder-sent';

/** What the page hands to the worker. */
export interface WorkerReminderState extends ReminderState {
  /** The debug clock's day offset, so the worker counts nights the way the page does. */
  dayOffset: number;
}

/** What the worker remembers about the last notification it showed. */
export interface SentRecord {
  night: number | null;
  /** Local calendar day as y * 10000 + m * 100 + d, for example 20261207. */
  localDay: number | null;
}

/** Night 1 starts at GAME.launchEpochUtcMs; a new night every 24 hours of UTC. */
export function nightNumber(nowMs: number): number {
  return Math.floor((nowMs - GAME.launchEpochUtcMs) / MS_PER_DAY) + 1;
}

export function localDayNumber(date: Date): number {
  return date.getFullYear() * 10_000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export interface NotifyInput {
  /** The player's choice and progress, or null when nothing was ever stored. */
  state: ReminderState | null;
  localHour: number;
  localMinute: number;
  /** Tonight's night number. */
  tonight: number;
  /** The player's local calendar day (see localDayNumber). */
  localDay: number;
  sent: SentRecord;
}

/**
 * True when tonight's reminder is due now: reminders are on, the local time has reached the
 * chosen time, nothing was shown for this night or on this local day, and tonight's puzzle is not
 * lit yet. Nights are UTC days and the reminder time is local, so both "once per night" and "once
 * per local day" are checked: far from Greenwich a night can change shortly after the chosen time.
 */
export function shouldNotify(input: NotifyInput): boolean {
  const { state, sent } = input;
  if (!state || !state.enabled) return false;
  if (input.localHour * 60 + input.localMinute < state.hour * 60 + state.minute) return false;
  if (sent.night !== null && sent.night >= input.tonight) return false;
  if (sent.localDay !== null && sent.localDay === input.localDay) return false;
  if (state.lastCompletedNight !== null && state.lastCompletedNight >= input.tonight) return false;
  return true;
}

function isTime(hour: unknown, minute: unknown): boolean {
  return Number.isInteger(hour) && Number.isInteger(minute) && (hour as number) >= 0 && (hour as number) <= 23 && (minute as number) >= 0 && (minute as number) <= 59;
}

function nullableInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** A stored state, or null when it is missing or not what this build wrote. */
export function parseWorkerState(raw: unknown): WorkerReminderState | null {
  if (raw === null || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.enabled !== 'boolean' || !isTime(value.hour, value.minute)) return null;
  return {
    enabled: value.enabled,
    hour: value.hour as number,
    minute: value.minute as number,
    lastCompletedNight: nullableInteger(value.lastCompletedNight),
    dayOffset: nullableInteger(value.dayOffset) ?? 0,
  };
}

export function parseSentRecord(raw: unknown): SentRecord {
  if (raw === null || typeof raw !== 'object') return { night: null, localDay: null };
  const value = raw as Record<string, unknown>;
  return { night: nullableInteger(value.night), localDay: nullableInteger(value.localDay) };
}

// --- Storage shared by the page and the worker ------------------------------------------------
// Entries are keyed under the worker's scope, so two copies of the game on one origin stay apart.
// Every function may reject where the Cache API is missing or refused; callers catch.

async function readJson(scope: string, path: string): Promise<unknown> {
  const cache = await caches.open(CACHE_NAME);
  const response = await cache.match(new URL(path, scope).href);
  return response ? ((await response.json()) as unknown) : null;
}

async function writeJson(scope: string, path: string, value: unknown): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(new URL(path, scope).href, new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } }));
}

export async function readWorkerState(scope: string): Promise<WorkerReminderState | null> {
  return parseWorkerState(await readJson(scope, STATE_PATH));
}

export function writeWorkerState(scope: string, state: WorkerReminderState): Promise<void> {
  return writeJson(scope, STATE_PATH, state);
}

/** Forgets the player's choice: the worker then stays silent. */
export async function clearWorkerState(scope: string): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  await cache.delete(new URL(STATE_PATH, scope).href);
}

export async function readSentRecord(scope: string): Promise<SentRecord> {
  return parseSentRecord(await readJson(scope, SENT_PATH));
}

export function writeSentRecord(scope: string, record: SentRecord): Promise<void> {
  return writeJson(scope, SENT_PATH, record);
}
