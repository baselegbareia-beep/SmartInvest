import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import type { StreakState } from '../../../src/contracts/save';
import { completeDaily, mendStreak, newStreak, reconcileStreak, startFresh, type StreakRules } from '../../../src/meta/streak';

const RULES: StreakRules = DEFAULT_TUNABLES.streak;

function streak(overrides: Partial<StreakState> = {}): StreakState {
  return { current: 0, best: 0, lastNight: null, freezes: 2, broken: null, ...overrides };
}

/** Light the daily on each of `nights` in turn, reconciling at the start of each as the app does. */
function play(start: StreakState, nights: number[], rules: StreakRules = RULES): StreakState {
  let state = start;
  for (const night of nights) {
    state = reconcileStreak(state, night, rules).streak;
    state = completeDaily(state, night, rules).streak;
  }
  return state;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

describe('newStreak', () => {
  it('starts empty with every freeze ready', () => {
    expect(newStreak(RULES)).toEqual({ current: 0, best: 0, lastNight: null, freezes: 2, broken: null });
    expect(newStreak({ ...RULES, maxFreezes: 5 }).freezes).toBe(5);
  });
});

describe('completeDaily', () => {
  it('counts consecutive nights', () => {
    let state = newStreak(RULES);
    for (const night of range(1, 5)) {
      const step = completeDaily(state, night, RULES);
      expect(step.counted).toBe(true);
      expect(step.freezesUsed).toBe(0);
      state = step.streak;
      expect(state).toEqual({ current: night, best: night, lastNight: night, freezes: 2, broken: null });
    }
  });

  it("a player's first daily counts whatever the night number", () => {
    const step = completeDaily(newStreak(RULES), 137, RULES);
    expect(step).toEqual({
      streak: { current: 1, best: 1, lastNight: 137, freezes: 2, broken: null },
      counted: true,
      earnedFreeze: false,
      freezesUsed: 0,
    });
  });

  it('the same night twice counts once', () => {
    const once = completeDaily(streak({ current: 3, best: 3, lastNight: 5 }), 6, RULES);
    const twice = completeDaily(once.streak, 6, RULES);
    expect(twice.counted).toBe(false);
    expect(twice.earnedFreeze).toBe(false);
    expect(twice.freezesUsed).toBe(0);
    expect(twice.streak).toEqual(once.streak);
  });

  it('an earlier night than the last counted one changes nothing', () => {
    const before = streak({ current: 3, best: 3, lastNight: 6 });
    const step = completeDaily(before, 4, RULES);
    expect(step.counted).toBe(false);
    expect(step.streak).toEqual(before);
  });

  it('returns new objects and leaves its input alone', () => {
    const before = streak({ current: 3, best: 3, lastNight: 5, broken: null });
    const frozen = JSON.stringify(before);
    const step = completeDaily(before, 6, RULES);
    expect(step.streak).not.toBe(before);
    expect(JSON.stringify(before)).toBe(frozen);
  });

  it('settles missed nights itself when the app has not reconciled', () => {
    const step = completeDaily(streak({ current: 4, best: 4, lastNight: 4, freezes: 2 }), 6, RULES);
    expect(step.freezesUsed).toBe(1);
    expect(step.counted).toBe(true);
    expect(step.streak).toEqual({ current: 5, best: 5, lastNight: 6, freezes: 1, broken: null });
  });

  describe('freezes earned', () => {
    it('nothing is earned at 7 while both freezes are still there', () => {
      const state = play(newStreak(RULES), range(1, 6));
      const seventh = completeDaily(state, 7, RULES);
      expect(seventh.streak.current).toBe(7);
      expect(seventh.earnedFreeze).toBe(false);
      expect(seventh.streak.freezes).toBe(2);
    });

    it('one comes back at 7 and another at 14, never past the cap', () => {
      let state = streak({ current: 6, best: 6, lastNight: 6, freezes: 0 });
      const earned: Array<[number, boolean, number]> = [];
      for (const night of range(7, 28)) {
        const step = completeDaily(state, night, RULES);
        state = step.streak;
        if (step.earnedFreeze || night % 7 === 0) earned.push([state.current, step.earnedFreeze, state.freezes]);
      }
      expect(earned).toEqual([
        [7, true, 1],
        [14, true, 2],
        [21, false, 2],
        [28, false, 2],
      ]);
    });

    it('a spent freeze is earned back at the next multiple of seven', () => {
      // Nights 1-5 lit, night 6 missed (one freeze), 7 and 8 lit: the streak is 7 on night 8.
      const state = play(newStreak(RULES), [1, 2, 3, 4, 5, 7]);
      expect(state).toMatchObject({ current: 6, freezes: 1 });
      const step = completeDaily(state, 8, RULES);
      expect(step.earnedFreeze).toBe(true);
      expect(step.streak).toMatchObject({ current: 7, freezes: 2 });
    });

    it.each([
      ['freezeEveryNights 0', { ...RULES, freezeEveryNights: 0 }],
      ['maxFreezes 0', { ...RULES, maxFreezes: 0 }],
    ])('none with %s', (_name, rules) => {
      let state: StreakState = { current: 0, best: 0, lastNight: null, freezes: 0, broken: null };
      for (const night of range(1, 21)) {
        const step = completeDaily(state, night, rules);
        expect(step.earnedFreeze).toBe(false);
        state = step.streak;
      }
      expect(state).toMatchObject({ current: 21, freezes: 0 });
    });
  });
});

describe('reconcileStreak', () => {
  const live = streak({ current: 5, best: 9, lastNight: 10, freezes: 2 });

  it.each([
    ['later the same night', 10],
    ['the next night: nothing is missed yet', 11],
    ['an earlier night (the clock moved back)', 7],
  ])('%s: unchanged', (_name, tonight) => {
    expect(reconcileStreak(live, tonight, RULES)).toEqual({ streak: live, freezesUsed: 0, broke: false });
  });

  it('missing one night spends one freeze', () => {
    expect(reconcileStreak(live, 12, RULES)).toEqual({
      streak: { current: 5, best: 9, lastNight: 11, freezes: 1, broken: null },
      freezesUsed: 1,
      broke: false,
    });
  });

  it('missing two nights spends both', () => {
    expect(reconcileStreak(live, 13, RULES)).toEqual({
      streak: { current: 5, best: 9, lastNight: 12, freezes: 0, broken: null },
      freezesUsed: 2,
      broke: false,
    });
  });

  it('missing three nights breaks the streak, spends nothing and keeps it mendable', () => {
    expect(reconcileStreak(live, 14, RULES)).toEqual({
      streak: { current: 0, best: 9, lastNight: 10, freezes: 2, broken: { previous: 5, noticedOnNight: 14 } },
      freezesUsed: 0,
      broke: true,
    });
  });

  it('is settled once: reconciling again the same night or later changes nothing more', () => {
    const first = reconcileStreak(live, 12, RULES).streak;
    expect(reconcileStreak(first, 12, RULES)).toEqual({ streak: first, freezesUsed: 0, broke: false });
    const broken = reconcileStreak(live, 14, RULES).streak;
    expect(reconcileStreak(broken, 14, RULES)).toEqual({ streak: broken, freezesUsed: 0, broke: false });
    expect(reconcileStreak(broken, 40, RULES)).toEqual({ streak: broken, freezesUsed: 0, broke: false });
  });

  it('with no freeze left, one missed night breaks it', () => {
    const result = reconcileStreak(streak({ current: 5, best: 5, lastNight: 10, freezes: 0 }), 12, RULES);
    expect(result.broke).toBe(true);
    expect(result.streak.broken).toEqual({ previous: 5, noticedOnNight: 12 });
  });

  it.each([
    // missed nights, freezes, mendable (repairMaxMissedNights is 7)
    [3, 2, true],
    [9, 2, true],
    [10, 2, false],
    [7, 0, true],
    [8, 0, false],
    [300, 2, false],
  ])('%i missed nights with %i freezes: mendable %s', (missed, freezes, mendable) => {
    const result = reconcileStreak(streak({ current: 12, best: 12, lastNight: 20, freezes }), 20 + missed + 1, RULES);
    expect(result.broke).toBe(true);
    expect(result.streak.current).toBe(0);
    expect(result.streak.best).toBe(12);
    expect(result.streak.freezes).toBe(freezes);
    expect(result.streak.broken).toEqual(mendable ? { previous: 12, noticedOnNight: 20 + missed + 1 } : null);
  });

  it.each([
    ['a streak that never started', streak()],
    ['a streak at zero', streak({ current: 0, best: 4, lastNight: 3 })],
    ['a streak with no last night', streak({ current: 2, best: 2, lastNight: null })],
    ['a streak already waiting to be mended', streak({ best: 6, lastNight: 3, broken: { previous: 6, noticedOnNight: 8 } })],
  ])('%s is left alone however long the absence', (_name, state) => {
    expect(reconcileStreak(state, 500, RULES)).toEqual({ streak: state, freezesUsed: 0, broke: false });
  });

  it('returns a new object and leaves its input alone', () => {
    const before = streak({ best: 6, lastNight: 3, broken: { previous: 6, noticedOnNight: 8 } });
    const result = reconcileStreak(before, 9, RULES);
    expect(result.streak).not.toBe(before);
    expect(result.streak.broken).not.toBe(before.broken);
  });
});

describe('a broken streak', () => {
  // Nights 1-5 lit, then nothing until night 9: nights 6, 7 and 8 are missed, one more than the freezes.
  const beforeBreak = play(newStreak(RULES), range(1, 5));
  const broken = reconcileStreak(beforeBreak, 9, RULES).streak;

  it('is resting: zero nights, the old count remembered, the best untouched', () => {
    expect(broken).toEqual({ current: 0, best: 5, lastNight: 5, freezes: 2, broken: { previous: 5, noticedOnNight: 9 } });
  });

  it('mend, then continue: tonight carries on from the old count', () => {
    const mend = mendStreak(broken, 9);
    expect(mend.mended).toBe(5);
    expect(mend.streak).toEqual({ current: 5, best: 5, lastNight: 8, freezes: 2, broken: null });

    expect(reconcileStreak(mend.streak, 9, RULES)).toEqual({ streak: mend.streak, freezesUsed: 0, broke: false });
    const tonight = completeDaily(mend.streak, 9, RULES);
    expect(tonight.counted).toBe(true);
    expect(tonight.streak).toEqual({ current: 6, best: 6, lastNight: 9, freezes: 2, broken: null });
    expect(completeDaily(tonight.streak, 10, RULES).streak.current).toBe(7);
  });

  it('mending has no time limit: nights later it still restores the count', () => {
    const later = reconcileStreak(broken, 30, RULES).streak;
    expect(later).toEqual(broken);
    const mend = mendStreak(later, 30);
    expect(mend.streak).toEqual({ current: 5, best: 5, lastNight: 29, freezes: 2, broken: null });
    expect(completeDaily(mend.streak, 30, RULES).streak.current).toBe(6);
  });

  it('a mended streak is protected by freezes like any other', () => {
    const mended = mendStreak(broken, 9).streak;
    // Mended on night 9 but tonight's daily was not lit; back on night 10.
    expect(reconcileStreak(mended, 10, RULES)).toEqual({
      streak: { current: 5, best: 5, lastNight: 9, freezes: 1, broken: null },
      freezesUsed: 1,
      broke: false,
    });
  });

  it('start fresh: the old count is let go and the next daily is night one of a new streak', () => {
    const fresh = startFresh(broken);
    expect(fresh).toEqual({ current: 0, best: 5, lastNight: 5, freezes: 2, broken: null });
    expect(fresh).not.toBe(broken);
    expect(mendStreak(fresh, 9)).toEqual({ streak: fresh, mended: null });
    expect(completeDaily(fresh, 9, RULES).streak).toEqual({ current: 1, best: 5, lastNight: 9, freezes: 2, broken: null });
  });

  it('a daily lit while broken starts fresh and ends the offer to mend', () => {
    const step = completeDaily(broken, 9, RULES);
    expect(step.counted).toBe(true);
    expect(step.streak).toEqual({ current: 1, best: 5, lastNight: 9, freezes: 2, broken: null });
    expect(mendStreak(step.streak, 9).mended).toBeNull();
  });

  it('lighting a daily after a long absence, without reconciling first, breaks and restarts in one step', () => {
    const step = completeDaily(beforeBreak, 9, RULES);
    expect(step.freezesUsed).toBe(0);
    expect(step.streak).toEqual({ current: 1, best: 5, lastNight: 9, freezes: 2, broken: null });
  });

  it('mending never lowers the best', () => {
    const mend = mendStreak(streak({ best: 40, lastNight: 3, broken: { previous: 6, noticedOnNight: 8 } }), 12);
    expect(mend.streak.best).toBe(40);
    expect(mend.streak.current).toBe(6);
  });

  it('mendStreak with nothing to mend changes nothing', () => {
    const live = streak({ current: 3, best: 3, lastNight: 7 });
    expect(mendStreak(live, 8)).toEqual({ streak: live, mended: null });
  });
});

describe('a very long absence', () => {
  const before = play(newStreak(RULES), range(1, 10));
  const after = reconcileStreak(before, 200, RULES);

  it('is beyond repair: no offer to mend, the best is kept, freezes are not taken', () => {
    expect(after.broke).toBe(true);
    expect(after.streak).toEqual({ current: 0, best: 10, lastNight: 10, freezes: 2, broken: null });
    expect(mendStreak(after.streak, 200).mended).toBeNull();
  });

  it('the next daily simply starts a new streak', () => {
    expect(completeDaily(after.streak, 200, RULES).streak).toEqual({ current: 1, best: 10, lastNight: 200, freezes: 2, broken: null });
  });
});

describe('a daily finished after its night ended', () => {
  const before = streak({ current: 5, best: 5, lastNight: 5, freezes: 2 });

  it('counts for its own night when it is recorded before the new night is reconciled', () => {
    const late = completeDaily(before, 6, RULES);
    expect(late.counted).toBe(true);
    expect(late.streak).toEqual({ current: 6, best: 6, lastNight: 6, freezes: 2, broken: null });
    expect(reconcileStreak(late.streak, 7, RULES)).toEqual({ streak: late.streak, freezesUsed: 0, broke: false });
    expect(completeDaily(late.streak, 7, RULES).streak.current).toBe(7);
  });

  it('reconciled first, a freeze has already covered that night: the late daily is not counted twice', () => {
    const rolled = reconcileStreak(before, 7, RULES);
    expect(rolled.freezesUsed).toBe(1);
    const late = completeDaily(rolled.streak, 6, RULES);
    expect(late.counted).toBe(false);
    expect(late.streak).toEqual({ current: 5, best: 5, lastNight: 6, freezes: 1, broken: null });
  });

  it('reconciled first with no freeze left, the streak is broken before the late daily arrives', () => {
    const rolled = reconcileStreak({ ...before, freezes: 0 }, 7, RULES);
    expect(rolled.broke).toBe(true);
    expect(completeDaily(rolled.streak, 6, RULES).streak).toMatchObject({ current: 1, best: 5, lastNight: 6, broken: null });
  });
});

describe('long runs', () => {
  it('a hundred nights with every tenth missed never breaks: freezes come back in time', () => {
    const nights = range(1, 100).filter((night) => night % 10 !== 0);
    const state = play(newStreak(RULES), nights);
    expect(state.current).toBe(nights.length);
    expect(state.best).toBe(nights.length);
    expect(state.broken).toBeNull();
  });

  it('best never goes down and freezes stay within 0..max, whatever the pattern of play', () => {
    let seed = 12345;
    const next = () => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    let state = newStreak(RULES);
    let best = 0;
    for (let night = 1; night <= 2000; night++) {
      state = reconcileStreak(state, night, RULES).streak;
      const roll = next();
      if (roll < 0.7) state = completeDaily(state, night, RULES).streak;
      else if (roll < 0.75) state = mendStreak(state, night).streak;
      else if (roll < 0.78) state = startFresh(state);
      expect(state.best).toBeGreaterThanOrEqual(best);
      expect(state.best).toBeGreaterThanOrEqual(state.current);
      expect(state.freezes).toBeGreaterThanOrEqual(0);
      expect(state.freezes).toBeLessThanOrEqual(RULES.maxFreezes);
      if (state.broken) expect(state.current).toBe(0);
      best = state.best;
    }
  });

  it("mode 'none' changes nothing", () => {
    const nights = [1, 2, 3, 5, 6, 10, 11];
    expect(play(newStreak(RULES), nights, { ...RULES, mode: 'none' })).toEqual(play(newStreak(RULES), nights));
  });
});
