import type { Tunables } from '../config/tunables';
import type { SaveData } from '../contracts/save';
import type { ReminderCapability, Reminders } from '../contracts/services';
import { dailiesLit } from './progress';

/**
 * When the game may offer a daily reminder. Reminders are off by default and the offer is made
 * once: after a few lit dailies, and never again, whatever the player answered and however long
 * ago. A player who changes their mind finds reminders in More.
 */

/** The browser's answer about notifications for the game, as Reminders.permission() gives it. */
export type ReminderPermission = ReturnType<Reminders['permission']>;

/**
 * Has the browser blocked notifications for the game? Only a `best_effort` reminder asks the
 * browser for notifications: a `calendar` entry is a file the player adds to their own calendar,
 * `exact` belongs to a native wrapper, and `none` offers nothing. So they are blocked exactly when
 * the capability is `best_effort` and the browser answers 'denied': it shows no dialog then, and
 * only the player can allow them again, in the browser's settings.
 */
export function notificationsBlocked(capability: ReminderCapability, permission: ReminderPermission): boolean {
  return capability === 'best_effort' && permission === 'denied';
}

/**
 * Is a reminder of the game's own on here? All of: the game sends it itself (`exact` or
 * `best_effort`; a `calendar` entry is the player's own, with nothing to switch off in the game),
 * the player switched it on, and the browser allows notifications ('granted'). A reminder that was
 * on stays chosen in the save while the browser does not allow them, and is on again, by itself,
 * once it does. Wherever the game speaks of a reminder as on, this is what it asks.
 */
export function reminderIsOn(save: SaveData, capability: ReminderCapability, permission: ReminderPermission): boolean {
  return (capability === 'exact' || capability === 'best_effort') && save.settings.reminders.enabled && permission === 'granted';
}

/**
 * May the reminder offer be shown now? All of:
 *  - reminders can be offered here at all (`capability` is not 'none');
 *  - the browser has not blocked notifications for the game (notificationsBlocked): such an offer
 *    could only be refused, so it is not made and does not count as made, and it comes after a
 *    later daily once they are allowed again;
 *  - they are not already switched on;
 *  - at least `minDailiesBeforePrompt` dailies are lit;
 *  - the offer has never been on screen (recordReminderPrompt) and the player has never answered
 *    it or set a reminder up themselves (recordReminderDecision). An offer that was closed
 *    without a choice has been made all the same.
 */
export function shouldOfferReminder(
  save: SaveData,
  tuning: Tunables['reminders'],
  capability: ReminderCapability,
  permission: ReminderPermission,
): boolean {
  if (capability === 'none' || notificationsBlocked(capability, permission) || save.settings.reminders.enabled) return false;
  if (dailiesLit(save) < tuning.minDailiesBeforePrompt) return false;
  return save.reminders.promptedAt === null && save.reminders.decision === null;
}

/** The offer is on screen. From this moment it is never shown again. */
export function recordReminderPrompt(save: SaveData, nowMs: number): void {
  save.reminders.promptedAt = nowMs;
}

/**
 * The player answered the offer.
 *  - 'declined': nothing is switched on; `nowMs` is kept as the time the offer was last seen.
 *  - 'accepted': the chosen `time` is kept (a time outside a day is ignored), and what else
 *    happens depends on what a reminder is here (`capability`, from Reminders.capability()):
 *      'exact', 'best_effort': reminders are switched on in the settings.
 *      'calendar': the player saved a daily entry into their own calendar. The game switches
 *        nothing on and has nothing to switch off, so `settings.reminders.enabled` is left as it
 *        is (false, unless another copy of the game on this device really sends reminders).
 *      'none': nothing can be set up, so nothing is switched on.
 *    Record it only once the reminder really is set up (the browser granted it, the calendar
 *    file was saved); if the browser's own permission dialog was refused, record 'declined'.
 * Recording 'accepted' is also right when the player sets a reminder up in More by themselves:
 * after that the offer has nothing left to say.
 */
export function recordReminderDecision(save: SaveData, decision: 'declined', nowMs: number): void;
export function recordReminderDecision(
  save: SaveData,
  decision: 'accepted',
  nowMs: number,
  time: { hour: number; minute: number } | undefined,
  capability: ReminderCapability,
): void;
export function recordReminderDecision(
  save: SaveData,
  decision: 'accepted' | 'declined',
  nowMs: number,
  time?: { hour: number; minute: number },
  capability?: ReminderCapability,
): void {
  save.reminders.decision = decision;
  if (decision === 'declined') {
    save.reminders.promptedAt = nowMs;
    return;
  }
  const reminders = save.settings.reminders;
  if (capability === 'exact' || capability === 'best_effort') reminders.enabled = true;
  if (time && isTimeOfDay(time.hour, 23) && isTimeOfDay(time.minute, 59)) {
    reminders.hour = time.hour;
    reminders.minute = time.minute;
  }
}

function isTimeOfDay(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= max;
}
