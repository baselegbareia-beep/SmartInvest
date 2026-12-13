import type { SaveData } from '../contracts/save';
import { formatDuration } from './calendar';
import { dailiesLit, playTimeToday } from './progress';

/** '1 night', '12 nights'. */
export function nightsText(nights: number): string {
  return nights === 1 ? '1 night' : `${nights} nights`;
}

/**
 * The rows of the stats screen, top to bottom. Play time is always among them: the player can
 * see how long they have played today and in all. With `showStreak` false (the no-streak arm) the
 * two streak rows are left out. Only the best streak is highlighted.
 * "Nights played" stops counting at the 400 the save remembers. A night is one UTC day (see
 * calendar.ts), so the days the save counts are nights, and "tonight" is the UTC day of `nowMs`.
 */
export function statRows(
  save: SaveData,
  nowMs: number,
  showStreak: boolean,
): Array<{ label: string; value: string; highlight: boolean }> {
  const row = (label: string, value: string, highlight = false) => ({ label, value, highlight });
  return [
    row('Nights lit', String(dailiesLit(save))),
    ...(showStreak
      ? [row('Current streak', nightsText(save.streak.current)), row('Best streak', nightsText(save.streak.best), true)]
      : []),
    row('Clean lines', String(save.stats.cleanLines)),
    row('Night Watch islands', String(save.watch.solved)),
    row('Hints used', String(save.stats.hints)),
    row('Nights played', String(save.stats.daysPlayed.length)),
    row('Play time tonight', formatDuration(playTimeToday(save, nowMs))),
    row('Play time in all', formatDuration(save.stats.playMs)),
  ];
}
