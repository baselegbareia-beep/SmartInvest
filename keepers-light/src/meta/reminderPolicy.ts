import { MS_PER_DAY } from '../config/game';
import type { Tunables } from '../config/tunables';
import type { SaveData } from '../contracts/save';
import type { ReminderCapability } from '../contracts/services';
import { dailiesLit } from './progress';

/**
 * When the game may offer a daily reminder. Reminders are off by default and the offer is rare
 * on purpose: after a few lit dailies, once, and again only long after a "not now".
 */

/**
 * May the reminder offer be shown now? All of:
 *  - reminders can be offered here at all (`capability` is not 'none');
 *  - they are not already switched on;
 *  - at least `minDailiesBeforePrompt` dailies are lit;
 *  - the player never accepted (after an acceptance the offer never returns, even if they later
 *    switch reminders off: they know where the switch is);
 *  - the player was never asked, or `promptCooldownDays` have passed since they were last asked
 *    and declined. An offer that was closed without a choice rests for the same time.
 */
export function shouldOfferReminder(
  save: SaveData,
  nowMs: number,
  tuning: Tunables['reminders'],
  capability: ReminderCapability,
): boolean {
  if (capability === 'none' || save.settings.reminders.enabled) return false;
  if (dailiesLit(save) < tuning.minDailiesBeforePrompt) return false;
  const { promptedAt, decision } = save.reminders;
  if (decision === 'accepted') return false;
  return promptedAt === null || nowMs - promptedAt >= tuning.promptCooldownDays * MS_PER_DAY;
}

/** The offer is on screen. */
export function recordReminderPrompt(save: SaveData, nowMs: number): void {
  save.reminders.promptedAt = nowMs;
}

/**
 * The player answered the offer.
 *  - 'declined': the cooldown starts at `nowMs`.
 *  - 'accepted': reminders are switched on in the settings, at `time` when one is given (a time
 *    outside a day is ignored). Record it only once the reminder really is set up; if the
 *    browser's own permission dialog was refused, record 'declined' instead.
 * Recording 'accepted' is also right when the player switches reminders on in Settings by
 * themselves: after that the offer has nothing left to say.
 */
export function recordReminderDecision(
  save: SaveData,
  decision: 'accepted' | 'declined',
  nowMs: number,
  time?: { hour: number; minute: number },
): void {
  save.reminders.decision = decision;
  if (decision === 'declined') {
    save.reminders.promptedAt = nowMs;
    return;
  }
  const reminders = save.settings.reminders;
  reminders.enabled = true;
  if (time && isTimeOfDay(time.hour, 23) && isTimeOfDay(time.minute, 59)) {
    reminders.hour = time.hour;
    reminders.minute = time.minute;
  }
}

function isTimeOfDay(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= max;
}
