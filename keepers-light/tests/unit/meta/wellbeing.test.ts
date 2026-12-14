import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import type { SaveData } from '../../../src/contracts/save';
import type { ReminderCapability } from '../../../src/contracts/services';
import { recordDaily } from '../../../src/meta/progress';
import {
  notificationsBlocked,
  recordReminderDecision,
  recordReminderPrompt,
  reminderIsOn,
  shouldOfferReminder,
  type ReminderPermission,
} from '../../../src/meta/reminderPolicy';
import { newSave, parseSave } from '../../../src/meta/save';
import { breakNoteDue, recordSurvey, recordSurveyShown, surveyDue, SURVEY_MIN_SAVE_AGE_DAYS } from '../../../src/meta/wellbeing';
import { DAY, MINUTE, seededRandom } from './helpers';

const CREATED = Date.UTC(2026, 11, 7, 9, 0);
const WELLBEING = DEFAULT_TUNABLES.wellbeing;
const REMINDERS = DEFAULT_TUNABLES.reminders;

/** A save created at CREATED with `dailies` daily puzzles lit, one a night. */
function player(dailies: number): SaveData {
  const save = newSave(CREATED, seededRandom(17));
  for (let night = 1; night <= dailies; night++) {
    recordDaily(
      save,
      { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1000, lanterns: 2, cells: 9, path: [0], nowMs: CREATED + (night - 1) * DAY },
      DEFAULT_TUNABLES.streak,
    );
  }
  return save;
}

describe('surveyDue', () => {
  it('the defaults are the ones this table assumes', () => {
    expect(WELLBEING).toEqual({ breakReminderMinutes: 30, surveyIntervalDays: 30, surveyMinDailies: 5 });
    expect(SURVEY_MIN_SAVE_AGE_DAYS).toBe(7);
  });

  it.each([
    // dailies lit, days since install, days since the last survey (null: never shown), due
    [0, 30, null, false],
    [4, 30, null, false],
    [5, 6, null, false],
    [5, 6.99, null, false],
    [5, 7, null, true],
    [5, 8, null, true],
    [20, 100, null, true],
    [20, 100, 0, false],
    [20, 100, 1, false],
    [20, 100, 29.99, false],
    [20, 100, 30, true],
    [20, 100, 45, true],
    [4, 100, 45, false],
  ])('%i dailies, day %d, last survey %s days ago: due %s', (dailies, age, sinceLast, due) => {
    const save = player(dailies);
    const now = CREATED + age * DAY;
    if (sinceLast !== null) save.wellbeing.lastSurveyAt = now - sinceLast * DAY;
    expect(surveyDue(save, now, WELLBEING)).toBe(due);
  });

  it('an interval of 0 turns it off', () => {
    const off = { ...WELLBEING, surveyIntervalDays: 0 };
    const save = player(20);
    expect(surveyDue(save, CREATED + 100 * DAY, off)).toBe(false);
    save.wellbeing.lastSurveyAt = CREATED;
    expect(surveyDue(save, CREATED + 100 * DAY, off)).toBe(false);
  });

  it('follows the tuned interval and minimum', () => {
    const tuning = { ...WELLBEING, surveyIntervalDays: 10, surveyMinDailies: 2 };
    const save = player(2);
    expect(surveyDue(save, CREATED + 7 * DAY, tuning)).toBe(true);
    recordSurvey(save, 'yes', CREATED + 7 * DAY);
    expect(surveyDue(save, CREATED + 16 * DAY, tuning)).toBe(false);
    expect(surveyDue(save, CREATED + 17 * DAY, tuning)).toBe(true);
  });

  it('a clock that moved back does not bring it up', () => {
    const save = player(20);
    save.wellbeing.lastSurveyAt = CREATED + 50 * DAY;
    expect(surveyDue(save, CREATED + 40 * DAY, WELLBEING)).toBe(false);
  });
});

// fixcheck-stale-3: the time was stored only with an answer or a skip, so a question left open
// at a reload, or answered in a copy that another copy had saved over, was asked again.
describe('recordSurveyShown', () => {
  it('being on screen is what counts: the time is stored, no answer is, and the question rests for the month', () => {
    const save = player(5);
    expect(surveyDue(save, CREATED + 8 * DAY, WELLBEING)).toBe(true);
    recordSurveyShown(save, CREATED + 8 * DAY);
    expect(save.wellbeing).toEqual({ lastSurveyAt: CREATED + 8 * DAY, answers: [] });
    expect(surveyDue(save, CREATED + 37 * DAY, WELLBEING)).toBe(false);
    expect(surveyDue(save, CREATED + 38 * DAY, WELLBEING)).toBe(true);
  });

  it('keeps the answers already given', () => {
    const save = player(5);
    recordSurvey(save, 'yes', CREATED + 8 * DAY);
    recordSurveyShown(save, CREATED + 38 * DAY);
    expect(save.wellbeing).toEqual({ lastSurveyAt: CREATED + 38 * DAY, answers: [{ at: CREATED + 8 * DAY, answer: 'yes' }] });
  });
});

describe('recordSurvey', () => {
  it.each(['yes', 'unsure', 'no'] as const)('"%s" stores the time and the answer', (answer) => {
    const save = player(5);
    recordSurvey(save, answer, CREATED + 8 * DAY);
    expect(save.wellbeing).toEqual({ lastSurveyAt: CREATED + 8 * DAY, answers: [{ at: CREATED + 8 * DAY, answer }] });
    expect(surveyDue(save, CREATED + 9 * DAY, WELLBEING)).toBe(false);
  });

  it('an answer given a while after the question was shown is kept with its own time', () => {
    const save = player(5);
    recordSurveyShown(save, CREATED + 8 * DAY);
    recordSurvey(save, 'unsure', CREATED + 8 * DAY + 5 * MINUTE);
    expect(save.wellbeing).toEqual({ lastSurveyAt: CREATED + 8 * DAY + 5 * MINUTE, answers: [{ at: CREATED + 8 * DAY + 5 * MINUTE, answer: 'unsure' }] });
  });

  it('comes back once a month, and keeps the last 24 answers', () => {
    const save = player(5);
    let shown = 0;
    for (let day = 0; day < 30 * 30; day++) {
      const now = CREATED + day * DAY;
      if (!surveyDue(save, now, WELLBEING)) continue;
      recordSurvey(save, shown % 2 === 0 ? 'yes' : 'unsure', now);
      shown++;
    }
    expect(shown).toBe(30);
    expect(save.wellbeing.answers).toHaveLength(24);
    expect(save.wellbeing.answers[23]!.at).toBe(save.wellbeing.lastSurveyAt);
    expect(parseSave(JSON.stringify(save), CREATED, seededRandom(1)).repairs).toEqual([]);
  });
});

describe('breakNoteDue', () => {
  it.each([
    [0, false, false],
    [29 * MINUTE + 59_999, false, false],
    [30 * MINUTE, false, true],
    [90 * MINUTE, false, true],
    [30 * MINUTE, true, false],
    [90 * MINUTE, true, false],
  ])('%i ms of play, already shown %s: due %s', (playMs, alreadyShown, due) => {
    expect(breakNoteDue(playMs, alreadyShown, WELLBEING)).toBe(due);
  });

  it('0 minutes turns it off', () => {
    expect(breakNoteDue(10 * 60 * MINUTE, false, { ...WELLBEING, breakReminderMinutes: 0 })).toBe(false);
  });

  it('follows the tuned length', () => {
    const tuning = { ...WELLBEING, breakReminderMinutes: 5 };
    expect(breakNoteDue(5 * MINUTE - 1, false, tuning)).toBe(false);
    expect(breakNoteDue(5 * MINUTE, false, tuning)).toBe(true);
  });
});

describe('shouldOfferReminder', () => {
  const NOW = CREATED + 20 * DAY;

  it('the only tunable is the number of dailies before the one offer', () => {
    expect(REMINDERS).toEqual({ minDailiesBeforePrompt: 3 });
  });

  type Decision = 'accepted' | 'declined' | null;
  it.each<[string, number, ReminderCapability, boolean, number | null, Decision, boolean]>([
    // name, dailies lit, capability, reminders on, days since the offer was shown (null: never), decision, offer
    ['never asked, three dailies', 3, 'best_effort', false, null, null, true],
    ['never asked, many dailies', 12, 'calendar', false, null, null, true],
    ['never asked, exact reminders', 3, 'exact', false, null, null, true],
    ['too few dailies', 2, 'best_effort', false, null, null, false],
    ['no dailies', 0, 'best_effort', false, null, null, false],
    ['nothing can be offered here', 12, 'none', false, null, null, false],
    ['already switched on', 12, 'best_effort', true, null, null, false],
    ['declined a moment ago', 12, 'best_effort', false, 0, 'declined', false],
    ['declined yesterday', 12, 'best_effort', false, 1, 'declined', false],
    ['declined 13.9 days ago', 12, 'best_effort', false, 13.9, 'declined', false],
    ['declined 14 days ago', 12, 'best_effort', false, 14, 'declined', false],
    ['declined 15 days ago', 12, 'best_effort', false, 15, 'declined', false],
    ['declined long ago', 12, 'calendar', false, 90, 'declined', false],
    ['declined ten years ago', 12, 'exact', false, 3650, 'declined', false],
    ['declined long ago, and nothing can be offered', 12, 'none', false, 90, 'declined', false],
    ['declined, the time of the offer lost', 12, 'best_effort', false, null, 'declined', false],
    ['accepted, then switched off', 12, 'best_effort', false, 90, 'accepted', false],
    ['accepted and on', 12, 'best_effort', true, 90, 'accepted', false],
    ['accepted a calendar entry (nothing is switched on)', 12, 'calendar', false, 90, 'accepted', false],
    ['set up in More without ever being asked', 12, 'best_effort', false, null, 'accepted', false],
    ['closed without a choice a moment ago', 12, 'best_effort', false, 0, null, false],
    ['closed without a choice yesterday', 12, 'best_effort', false, 1, null, false],
    ['closed without a choice 14 days ago', 12, 'best_effort', false, 14, null, false],
    ['closed without a choice 15 days ago', 12, 'calendar', false, 15, null, false],
    ['closed without a choice a year ago', 12, 'calendar', false, 365, null, false],
  ])('%s', (_name, dailies, capability, enabled, sinceShown, decision, offer) => {
    const save = player(dailies);
    save.settings.reminders.enabled = enabled;
    save.reminders.promptedAt = sinceShown === null ? null : NOW - sinceShown * DAY;
    save.reminders.decision = decision;
    expect(shouldOfferReminder(save, REMINDERS, capability, 'default')).toBe(offer);
  });

  it('follows the tuned minimum', () => {
    const tuning = { minDailiesBeforePrompt: 1 };
    expect(shouldOfferReminder(player(0), tuning, 'calendar', 'default')).toBe(false);
    expect(shouldOfferReminder(player(1), tuning, 'calendar', 'default')).toBe(true);
    expect(shouldOfferReminder(player(1), { minDailiesBeforePrompt: 2 }, 'calendar', 'default')).toBe(false);
  });

  it('an offer recorded in the future (the clock has moved back since) counts all the same', () => {
    const save = player(5);
    save.reminders.promptedAt = NOW + 400 * DAY;
    expect(shouldOfferReminder(save, REMINDERS, 'best_effort', 'default')).toBe(false);
  });
});

describe('the reminder offer, start to finish', () => {
  const NOW = CREATED + 3 * DAY;

  it('is not shown before the third daily, then once', () => {
    expect(shouldOfferReminder(player(2), REMINDERS, 'best_effort', 'default')).toBe(false);
    const save = player(3);
    expect(shouldOfferReminder(save, REMINDERS, 'best_effort', 'default')).toBe(true);
    recordReminderPrompt(save, NOW);
    expect(save.reminders).toEqual({ promptedAt: NOW, decision: null, lastNotifiedNight: null });
    expect(shouldOfferReminder(save, REMINDERS, 'best_effort', 'default')).toBe(false);
  });

  // app-5, platform-5, plan-5: the offer came back after lit dailies 17, 31 and 45.
  it.each(['declined', 'closed without a choice', 'accepted', 'accepted, then switched off'] as const)(
    'a player who lights the daily every night for a year sees the offer once (%s)',
    (answer) => {
      const save = newSave(CREATED, seededRandom(17));
      const shownOnNights: number[] = [];
      for (let night = 1; night <= 365; night++) {
        const now = CREATED + (night - 1) * DAY;
        recordDaily(save, { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1000, lanterns: 2, cells: 9, path: [0], nowMs: now }, DEFAULT_TUNABLES.streak);
        if (!shouldOfferReminder(save, REMINDERS, 'best_effort', 'default')) continue;
        shownOnNights.push(night);
        recordReminderPrompt(save, now);
        if (answer === 'declined') recordReminderDecision(save, 'declined', now + MINUTE);
        if (answer.startsWith('accepted')) recordReminderDecision(save, 'accepted', now + MINUTE, { hour: 7, minute: 0 }, 'best_effort');
        if (answer === 'accepted, then switched off') save.settings.reminders.enabled = false;
      }
      expect(shownOnNights).toEqual([3]);
    },
  );

  it('declined: nothing is switched on, the time of the answer is kept, and the offer never returns', () => {
    const save = player(3);
    recordReminderPrompt(save, NOW);
    recordReminderDecision(save, 'declined', NOW + 5 * MINUTE);
    expect(save.reminders).toEqual({ promptedAt: NOW + 5 * MINUTE, decision: 'declined', lastNotifiedNight: null });
    expect(save.settings.reminders).toEqual({ enabled: false, hour: 20, minute: 0 });
    expect(shouldOfferReminder(save, REMINDERS, 'best_effort', 'default')).toBe(false);
    expect(shouldOfferReminder(save, REMINDERS, 'calendar', 'default')).toBe(false);
  });

  it.each(['exact', 'best_effort'] as const)('accepted with a time where reminders are "%s": they are on at that time', (capability) => {
    const save = player(3);
    recordReminderPrompt(save, NOW);
    recordReminderDecision(save, 'accepted', NOW + MINUTE, { hour: 7, minute: 45 }, capability);
    expect(save.reminders).toEqual({ promptedAt: NOW, decision: 'accepted', lastNotifiedNight: null });
    expect(save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 45 });

    save.settings.reminders.enabled = false;
    expect(shouldOfferReminder(save, REMINDERS, capability, 'default')).toBe(false);
  });

  // plan-6, platform-7: a calendar entry was recorded as reminders "on", with no switch to turn it off.
  it('accepted where a reminder is a calendar entry: the decision and the time are kept, nothing is switched on', () => {
    const save = player(3);
    recordReminderPrompt(save, NOW);
    recordReminderDecision(save, 'accepted', NOW + MINUTE, { hour: 7, minute: 45 }, 'calendar');
    expect(save.reminders).toEqual({ promptedAt: NOW, decision: 'accepted', lastNotifiedNight: null });
    expect(save.settings.reminders).toEqual({ enabled: false, hour: 7, minute: 45 });
    expect(shouldOfferReminder(save, REMINDERS, 'calendar', 'default')).toBe(false);
    expect(parseSave(JSON.stringify(save), NOW, seededRandom(1)).repairs).toEqual([]);
  });

  it('a calendar entry saved from a browser tab does not switch off the reminders another copy sends', () => {
    const save = player(3);
    recordReminderDecision(save, 'accepted', NOW, { hour: 20, minute: 0 }, 'best_effort');
    recordReminderDecision(save, 'accepted', NOW + DAY, { hour: 6, minute: 15 }, 'calendar');
    expect(save.settings.reminders).toEqual({ enabled: true, hour: 6, minute: 15 });
  });

  it('accepted where nothing can be set up switches nothing on', () => {
    const save = player(3);
    recordReminderDecision(save, 'accepted', NOW, { hour: 7, minute: 45 }, 'none');
    expect(save.settings.reminders.enabled).toBe(false);
  });

  it.each([
    ['best_effort', true],
    ['calendar', false],
  ] as const)('accepted without a time keeps the default 20:00 (%s)', (capability, enabled) => {
    const save = player(3);
    recordReminderDecision(save, 'accepted', NOW, undefined, capability);
    expect(save.settings.reminders).toEqual({ enabled, hour: 20, minute: 0 });
  });

  it('set up in More without ever being asked: the offer has nothing left to say', () => {
    for (const capability of ['exact', 'best_effort', 'calendar'] as const) {
      const save = player(3);
      recordReminderDecision(save, 'accepted', NOW, { hour: 21, minute: 0 }, capability);
      expect(save.reminders).toEqual({ promptedAt: null, decision: 'accepted', lastNotifiedNight: null });
      expect(shouldOfferReminder(save, REMINDERS, capability, 'default')).toBe(false);
    }
  });

  it.each([
    { hour: 24, minute: 0 },
    { hour: 7, minute: 60 },
    { hour: -1, minute: 30 },
    { hour: 7.5, minute: 30 },
    { hour: Number.NaN, minute: 0 },
  ])('a time outside a day (%o) is ignored', (time) => {
    for (const capability of ['best_effort', 'calendar'] as const) {
      const save = player(3);
      recordReminderDecision(save, 'accepted', NOW, time, capability);
      expect(save.settings.reminders).toEqual({ enabled: capability === 'best_effort', hour: 20, minute: 0 });
      expect(parseSave(JSON.stringify(save), NOW, seededRandom(1)).repairs).toEqual([]);
    }
  });
});

// release-check2-1: with notifications blocked, the offer promised a browser dialog that never came,
// and the one offer was spent on a reminder that could not work.
describe('while the browser blocks notifications', () => {
  const CAPABILITIES: readonly ReminderCapability[] = ['exact', 'best_effort', 'calendar', 'none'];
  const PERMISSIONS: readonly ReminderPermission[] = ['granted', 'denied', 'default', 'unsupported'];

  it('they count as blocked only where the browser would be asked (best_effort) and has answered denied', () => {
    expect(notificationsBlocked('best_effort', 'denied')).toBe(true);
    for (const capability of CAPABILITIES) {
      for (const permission of PERMISSIONS) {
        if (capability === 'best_effort' && permission === 'denied') continue;
        expect(notificationsBlocked(capability, permission), `${capability}, ${permission}`).toBe(false);
      }
    }
  });

  it('no offer is due while they are blocked, and it is due as before everywhere else', () => {
    const due = player(3);
    expect(shouldOfferReminder(due, REMINDERS, 'best_effort', 'denied')).toBe(false);
    for (const permission of ['granted', 'default', 'unsupported'] as const) {
      expect(shouldOfferReminder(due, REMINDERS, 'best_effort', permission), permission).toBe(true);
    }
    // A calendar entry asks the browser for nothing, and a native wrapper has its own permission.
    for (const capability of ['calendar', 'exact'] as const) {
      for (const permission of PERMISSIONS) expect(shouldOfferReminder(due, REMINDERS, capability, permission), `${capability}, ${permission}`).toBe(true);
    }
    for (const permission of PERMISSIONS) expect(shouldOfferReminder(due, REMINDERS, 'none', permission), permission).toBe(false);
    // Still once: an offer that was made is not made again, whatever the browser says now.
    recordReminderPrompt(due, CREATED + 3 * DAY);
    for (const permission of PERMISSIONS) expect(shouldOfferReminder(due, REMINDERS, 'best_effort', permission), permission).toBe(false);
  });

  it('the offer waits, unmade, and comes after the first daily lit once they are allowed', () => {
    const save = newSave(CREATED, seededRandom(17));
    const shownOnNights: number[] = [];
    for (let night = 1; night <= 30; night++) {
      const now = CREATED + (night - 1) * DAY;
      recordDaily(save, { night, stars: 3, attempts: 1, undos: 0, hints: 0, timeMs: 1000, lanterns: 2, cells: 9, path: [0], nowMs: now }, DEFAULT_TUNABLES.streak);
      // Blocked until night 10; the player allows notifications in the browser's settings on night 11.
      const permission: ReminderPermission = night <= 10 ? 'denied' : 'default';
      if (!shouldOfferReminder(save, REMINDERS, 'best_effort', permission)) {
        expect(save.reminders, `night ${night}`).toEqual({ promptedAt: night > 11 ? CREATED + 10 * DAY : null, decision: null, lastNotifiedNight: null });
        continue;
      }
      shownOnNights.push(night);
      recordReminderPrompt(save, now);
    }
    expect(shownOnNights).toEqual([11]);
  });
});

// FIX-REMIND2 A: the thanks after a "No" to the monthly question pointed at a switch that More
// showed off, because it ignored the browser's permission. Both now ask the same question.
describe("whether a reminder of the game's own is on", () => {
  const CAPABILITIES: readonly ReminderCapability[] = ['exact', 'best_effort', 'calendar', 'none'];
  const PERMISSIONS: readonly ReminderPermission[] = ['granted', 'denied', 'default', 'unsupported'];

  it('only where the game sends it itself, the player switched it on, and the browser allows notifications', () => {
    const on: string[] = [];
    for (const enabled of [true, false]) {
      const save = player(3);
      save.settings.reminders.enabled = enabled;
      for (const capability of CAPABILITIES) {
        for (const permission of PERMISSIONS) {
          if (reminderIsOn(save, capability, permission)) on.push(`${String(enabled)} ${capability} ${permission}`);
        }
      }
    }
    expect(on).toEqual(['true exact granted', 'true best_effort granted']);
  });
});
