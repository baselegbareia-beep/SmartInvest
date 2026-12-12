import type { Tunables } from '../config/tunables';
import type { StreakState } from '../contracts/save';

/**
 * The streak: how many nights in a row the daily puzzle was lit, with free freezes that cover
 * missed nights and a free way to mend a streak that outlasted them.
 *
 * Every function is pure and returns new objects; none of them looks at a clock. Nights are the
 * 1-based night numbers of ./calendar.ts.
 *
 * `lastNight` is the last night that was counted OR covered by a freeze, so "the night after
 * lastNight" is always the next one the streak needs.
 *
 * `rules.mode === 'none'` changes nothing here: the streak is still kept, the app just does not
 * show it, so a player moved between experiment arms loses nothing.
 */

export type StreakRules = Tunables['streak'];

function copy(streak: StreakState): StreakState {
  return { ...streak, broken: streak.broken ? { ...streak.broken } : null };
}

/** A new player's streak: nothing counted yet, every freeze ready. */
export function newStreak(rules: StreakRules): StreakState {
  return { current: 0, best: 0, lastNight: null, freezes: Math.max(0, rules.maxFreezes), broken: null };
}

/**
 * Settle the nights missed before `tonight` (tonight itself is not missed yet). Call it when a
 * session starts and when the night changes.
 *
 *  - Nothing to settle (no live streak, or no night missed): unchanged.
 *  - The freezes cover the gap: they are spent, one per missed night (`freezesUsed`).
 *  - They do not: the streak breaks (`broke`). No freeze is spent. If at most
 *    `repairMaxMissedNights` nights were missed beyond the freezes, `broken` remembers the count
 *    so it can be mended (mendStreak); after a longer absence there is nothing to mend.
 *
 * ORDER MATTERS for a daily finished after its night ended: record that daily (completeDaily for
 * its own night) BEFORE reconciling for the new night. Reconciling first would spend a freeze on,
 * or break the streak over, a night the player did light.
 */
export function reconcileStreak(
  streak: StreakState,
  tonight: number,
  rules: StreakRules,
): { streak: StreakState; freezesUsed: number; broke: boolean } {
  const next = copy(streak);
  if (next.current === 0 || next.lastNight === null) return { streak: next, freezesUsed: 0, broke: false };

  const missed = tonight - next.lastNight - 1;
  if (missed <= 0) return { streak: next, freezesUsed: 0, broke: false };

  if (missed <= next.freezes) {
    next.freezes -= missed;
    next.lastNight = tonight - 1;
    return { streak: next, freezesUsed: missed, broke: false };
  }

  const beyondFreezes = missed - next.freezes;
  next.broken = beyondFreezes <= rules.repairMaxMissedNights ? { previous: next.current, noticedOnNight: tonight } : null;
  next.current = 0;
  return { streak: next, freezesUsed: 0, broke: true };
}

/**
 * The daily puzzle of `night` was lit. Missed nights before it are settled first (as in
 * reconcileStreak, and reported the same way through `freezesUsed`).
 *
 *  - `counted: false` when that night was already counted or covered by a freeze: nothing changes.
 *  - Otherwise the streak grows by one, or restarts at 1 when it was broken: lighting a daily
 *    without mending first means starting fresh, and the offer to mend ends here.
 *  - `earnedFreeze`: the streak reached a multiple of `freezeEveryNights` with room for a freeze.
 */
export function completeDaily(
  streak: StreakState,
  night: number,
  rules: StreakRules,
): { streak: StreakState; counted: boolean; earnedFreeze: boolean; freezesUsed: number } {
  const settled = reconcileStreak(streak, night, rules);
  const next = settled.streak;
  if (next.lastNight !== null && night <= next.lastNight) {
    return { streak: next, counted: false, earnedFreeze: false, freezesUsed: settled.freezesUsed };
  }

  if (next.broken) {
    next.broken = null;
    next.current = 1;
  } else {
    next.current += 1;
  }
  next.best = Math.max(next.best, next.current);
  next.lastNight = night;

  const earnedFreeze =
    rules.freezeEveryNights > 0 && next.current % rules.freezeEveryNights === 0 && next.freezes < rules.maxFreezes;
  if (earnedFreeze) next.freezes += 1;

  return { streak: next, counted: true, earnedFreeze, freezesUsed: settled.freezesUsed };
}

/**
 * Mend a broken streak: the old count is back and tonight's puzzle continues it. Free, with no
 * time limit; possible for as long as `broken` is set, which is until the next daily is lit or
 * the player starts fresh. `mended` is the restored count, or null when there was nothing to mend.
 */
export function mendStreak(streak: StreakState, tonight: number): { streak: StreakState; mended: number | null } {
  const next = copy(streak);
  if (!next.broken) return { streak: next, mended: null };
  const restored = next.broken.previous;
  next.current = restored;
  next.best = Math.max(next.best, restored);
  next.lastNight = tonight - 1;
  next.broken = null;
  return { streak: next, mended: restored };
}

/** The player chose not to mend: the old count is let go. The best stays. */
export function startFresh(streak: StreakState): StreakState {
  return { ...streak, broken: null };
}
