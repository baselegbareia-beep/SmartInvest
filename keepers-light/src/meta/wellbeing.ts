import { MS_PER_DAY } from '../config/game';
import type { Tunables } from '../config/tunables';
import type { SaveData } from '../contracts/save';
import { dailiesLit } from './progress';
import { SAVE_CAPS } from './save';

/**
 * The two wellbeing mechanisms: the one-question check-in ("Does Keeper's Light make your day a
 * little better?") and the single quiet note that suggests a break. Both can be turned off from
 * the tunables by setting their interval to 0.
 */

/** An answer to the check-in; a skip is none. */
export type SurveyAnswer = SaveData['wellbeing']['answers'][number]['answer'];

/** The first check-in waits until the player has had the game this long. */
export const SURVEY_MIN_SAVE_AGE_DAYS = 7;

/**
 * Is the check-in due? Only once `surveyMinDailies` dailies are lit, and then either the save is
 * at least a week old and no check-in was ever shown, or `surveyIntervalDays` have passed since
 * the last one was shown (whether it was answered, skipped or left open). `surveyIntervalDays` 0
 * turns it off.
 */
export function surveyDue(save: SaveData, nowMs: number, tuning: Tunables['wellbeing']): boolean {
  if (tuning.surveyIntervalDays <= 0) return false;
  if (dailiesLit(save) < tuning.surveyMinDailies) return false;
  const last = save.wellbeing.lastSurveyAt;
  if (last === null) return nowMs - save.createdAt >= SURVEY_MIN_SAVE_AGE_DAYS * MS_PER_DAY;
  return nowMs - last >= tuning.surveyIntervalDays * MS_PER_DAY;
}

/**
 * The check-in is on screen. Being shown is what counts, as for the reminder offer: from now it is
 * not due for `surveyIntervalDays`, whatever follows (an answer, a skip, a page closed or reloaded
 * with it open, or another copy of the game saving over this one before it is answered). A skip
 * adds nothing to this.
 */
export function recordSurveyShown(save: SaveData, nowMs: number): void {
  save.wellbeing.lastSurveyAt = nowMs;
}

/**
 * The player answered the check-in that recordSurveyShown recorded: the answer is kept with its
 * time (the last SAVE_CAPS.wellbeingAnswers of them), and that time becomes the last check-in's.
 */
export function recordSurvey(save: SaveData, answer: SurveyAnswer, nowMs: number): void {
  save.wellbeing.lastSurveyAt = nowMs;
  const answers = save.wellbeing.answers;
  answers.push({ at: nowMs, answer });
  if (answers.length > SAVE_CAPS.wellbeingAnswers) answers.splice(0, answers.length - SAVE_CAPS.wellbeingAnswers);
}

/**
 * Should the break note appear now? Once per session (`alreadyShown`), after
 * `breakReminderMinutes` of continuous play. 0 turns it off.
 */
export function breakNoteDue(continuousPlayMs: number, alreadyShown: boolean, tuning: Tunables['wellbeing']): boolean {
  if (alreadyShown || tuning.breakReminderMinutes <= 0) return false;
  return continuousPlayMs >= tuning.breakReminderMinutes * 60_000;
}
