import { GAME, type Mechanic } from '../config/game';
import type { SaveData } from '../contracts/save';
import { mechanicsOf } from '../core/rules';
import type { Level } from '../core/types';
import { dailyResult, undiscovered } from './progress';

/**
 * Lessons: how a player who joins late meets one mechanic at a time.
 *
 * The daily puzzle is the same for everyone and its mechanics arrive by the calendar, each on a
 * small board of its own (GAME.mechanicDebutNight). A player who was there that night met it
 * there. A player who was not is given that small board first, as a lesson, before a daily
 * puzzle that carries the mechanic: the puzzle stays identical for everyone, the player is paced.
 * A visit holds few lessons (lessonCap); a mechanic past the cap is taught on tonight's board
 * itself, by its line under the board.
 */

/** Lessons before tonight's puzzle in one visit, at most. */
export const MAX_LESSONS_BEFORE_PUZZLE = 2;
/** Lessons in the visit that played the first night, at most: that first session stays short. */
export const MAX_LESSONS_AFTER_FIRST_NIGHT = 1;

/**
 * How many lessons this visit (page load) may start before tonight's puzzle. One after the first
 * night in the same visit: a second small island would hold a newcomer's first done sheet back by
 * minutes on the nights that carry two mechanics they have not met.
 */
export function lessonCap(firstNightThisVisit: boolean): number {
  return firstNightThisVisit ? MAX_LESSONS_AFTER_FIRST_NIGHT : MAX_LESSONS_BEFORE_PUZZLE;
}

/**
 * The mechanics that need a lesson before tonight's puzzle, in the order they were introduced.
 * `tonight` is the daily puzzle of `night`.
 *
 * None when tonight's puzzle is lit or a line of it is in progress (the player is already in
 * it). Otherwise: every mechanic on it that the player has not met and that first appeared on an
 * earlier night. On a mechanic's own first night the daily puzzle is its lesson.
 */
export function lessonsDue(save: SaveData, tonight: Level, night: number): Mechanic[] {
  if (dailyResult(save, night) !== null) return [];
  const line = save.daily.progress;
  if (line !== null && line.levelId === tonight.id && line.path.length > 1) return [];
  return undiscovered(save, mechanicsOf(tonight))
    .filter((mechanic) => GAME.mechanicDebutNight[mechanic] < night)
    .sort((a, b) => GAME.mechanicDebutNight[a] - GAME.mechanicDebutNight[b]);
}

/** The night whose daily puzzle is the lesson for `mechanic`: the small board it first appeared on. */
export function lessonNight(mechanic: Mechanic): number {
  return GAME.mechanicDebutNight[mechanic];
}
