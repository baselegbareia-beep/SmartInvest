import { describe, expect, it } from 'vitest';
import { GAME, MS_PER_DAY } from '../../../src/config/game';
import { DAILY_DONE, FIRST_NIGHT_END, ISLAND, JOURNAL, MORE, REMINDER, TOASTS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { nightStartMs } from '../../../src/meta/calendar';
import { createWorld, lightTonight, memoryStore, playFirstNight, skipInterlude, TONIGHT, veteran, withDailies, type Fakes, type World, type WorldOptions } from './helpers';

/** Light tonight's puzzle and answer "Done for today": the reminder offer follows when it is due. */
function toReminderOffer(options: WorldOptions = {}): World {
  const world = createWorld({ seed: withDailies(2), ...options });
  lightTonight(world);
  world.answer('primary');
  return world;
}

describe('the reminder offer', () => {
  it('comes after the third lit daily, explains itself first, and is honest about what the browser can do', () => {
    const world = toReminderOffer();
    const sheet = world.sheet('reminder_prompt');
    expect(sheet).toEqual({
      kind: 'reminder_prompt',
      title: REMINDER.title,
      body: REMINDER.body('best_effort'),
      capability: 'best_effort',
      defaultTime: '20:00',
      note: REMINDER.note('best_effort'),
      acceptLabel: 'Remind me',
      declineLabel: 'Not now',
    });
    expect(sheet.body).toContain('once a day');
    expect(sheet.note).toContain('may arrive late, or not at all');
    expect(world.analytics.last('notif_prompt_shown')).toEqual({ dailies: 3, capability: 'best_effort' });
    expect(world.save.reminders.promptedAt).toBe(world.clock.now());
    expect(world.reminders.enabledWith).toEqual([]);
  });

  it('counts as made the moment it is shown: a page closed without an answer never brings it back', () => {
    const world = toReminderOffer();
    world.sheet('reminder_prompt');
    // Written at once, not with the next timed save: the page may be gone a moment later.
    const stored = JSON.parse(world.store.get(GAME.storage.save) ?? '{}') as SaveData;
    expect(stored.reminders).toMatchObject({ promptedAt: world.clock.now(), decision: null });

    // The page dies with the sheet open, without so much as a pagehide. The next night's lit puzzle is followed by nothing.
    world.clock.jump(MS_PER_DAY);
    const next = world.twin();
    expect(next.state().sheet).toBeNull();
    lightTonight(next);
    next.answer('primary');
    expect(next.state().sheet).toBeNull();
    expect(next.analytics.count('notif_prompt_shown')).toBe(0);
  });

  it('is not made before three dailies are lit', () => {
    const world = createWorld({ seed: withDailies(1) });
    lightTonight(world);
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.count('notif_prompt_shown')).toBe(0);
  });

  it('accepting asks the browser inside the tap and, when allowed, switches the reminder on at the chosen time', async () => {
    const world = toReminderOffer();
    world.answer('primary', '07:30');
    // Asked synchronously: a permission dialog needs the tap.
    expect(world.reminders.enabledWith).toEqual([{ hour: 7, minute: 30 }]);
    expect(world.state().sheet).toBeNull();
    await world.settle();
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 30 });
    expect(world.save.reminders.decision).toBe('accepted');
    expect(world.analytics.last('notif_prompt_accepted')).toEqual({ hour: 7, capability: 'best_effort' });
    expect(world.analytics.last('settings_change')).toEqual({ key: 'reminders', value: 'on' });
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toEqual({ enabled: true, hour: 7, minute: 30, lastCompletedNight: TONIGHT });
    expect(world.state().toast?.text).toBe('A reminder is set for 07:30. The browser decides the exact moment.');
    expect(world.state().more.reminder).toMatchObject({ enabled: true, time: '07:30', capability: 'best_effort' });
    expect(world.analytics.count('notif_prompt_declined')).toBe(0);
  });

  it('a refusal by the browser is told plainly and recorded as declined', async () => {
    for (const [answer, text] of [
      ['denied', TOASTS.reminderDenied],
      ['unsupported', TOASTS.reminderUnsupported],
    ] as const) {
      const world = toReminderOffer({ prepare: (fakes) => (fakes.reminders.answer = answer) });
      world.answer('primary', '08:00');
      await world.settle();
      expect(world.save.settings.reminders.enabled).toBe(false);
      expect(world.save.reminders.decision).toBe('declined');
      expect(world.analytics.count('notif_prompt_accepted')).toBe(0);
      expect(world.analytics.last('notif_prompt_declined')).toEqual({ dailies: 3 });
      expect(world.state().toast?.text).toBe(text);
      expect(world.state().more.reminder).toMatchObject({ enabled: false });
    }
  });

  it('is the one follow-up of its session: a night lit later in the same session brings no second question', () => {
    // Five dailies lit and a save a month old: the monthly question is due as well, and has never been asked.
    const world = toReminderOffer({
      seed: (save, nowMs) => {
        withDailies(4)(save);
        save.createdAt = nowMs - 40 * MS_PER_DAY;
      },
    });
    world.sheet('reminder_prompt');
    world.answer('secondary');

    // The page stays open over midnight, and the next night is lit in the same session.
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    lightTonight(world);
    world.sheet('daily_done');
    expect(world.analytics.last('daily_complete')).toMatchObject({ day: TONIGHT + 1 });
    world.answer('primary');
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.of('wellbeing_survey')).toEqual([]);
    expect(world.save.wellbeing.lastSurveyAt).toBeNull();
  });

  it('"Not now" and closing the sheet are both a no, and the offer rests', () => {
    for (const action of ['secondary', 'dismiss'] as const) {
      const world = toReminderOffer();
      world.answer(action);
      expect(world.state().sheet).toBeNull();
      expect(world.save.reminders.decision).toBe('declined');
      expect(world.analytics.last('notif_prompt_declined')).toEqual({ dailies: 3 });
      expect(world.reminders.enabledWith).toEqual([]);
      expect(world.state().toast).toBeNull();
    }
  });

  it('where the browser cannot remind, a calendar entry is offered and handed over as a file', async () => {
    const world = toReminderOffer({ prepare: (fakes) => (fakes.reminders.means = 'calendar') });
    const sheet = world.sheet('reminder_prompt');
    expect(sheet.acceptLabel).toBe('Add to my calendar');
    expect(sheet.note).toContain('cannot send reminders');
    // The offer promises only what a calendar entry is: it knows nothing of the game and has no switch in it.
    expect(sheet.body).toBe(REMINDER.body('calendar'));
    expect(sheet.body).toContain('your own calendar');
    expect(sheet.body).toContain("cannot know whether tonight's puzzle is already lit");
    expect(sheet.body).toContain('until you remove it in your calendar');
    expect(`${sheet.body} ${sheet.note}`).not.toMatch(/never after|switch it off/);

    world.answer('primary', '21:15');
    expect(world.port.downloads).toEqual(['keepers-light-reminder.ics']);
    expect(world.reminders.files).toEqual([{ hour: 21, minute: 15 }]);
    await world.settle();
    // The answer and the time are kept; nothing is switched on in the game, so no setting changed.
    expect(world.save.settings.reminders).toEqual({ enabled: false, hour: 21, minute: 15 });
    expect(world.save.reminders.decision).toBe('accepted');
    expect(world.analytics.last('notif_prompt_accepted')).toEqual({ hour: 21, capability: 'calendar' });
    expect(world.analytics.count('settings_change')).toBe(0);
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toMatchObject({ enabled: false, hour: 21, minute: 15 });
    expect(world.state().toast?.text).toBe('The calendar entry is ready. Open the file to add it to your calendar.');
    expect(world.state().more.reminder).toEqual({ capability: 'calendar', enabled: false, time: '21:15', note: REMINDER.settingsNote('calendar') });
  });

  it('a calendar file that cannot be saved is said so and nothing is switched on', async () => {
    const world = toReminderOffer({
      prepare: (fakes) => {
        fakes.reminders.means = 'calendar';
        fakes.port.downloadAnswer = false;
      },
    });
    world.answer('primary', '21:15');
    await world.settle();
    expect(world.save.settings.reminders.enabled).toBe(false);
    expect(world.state().toast?.text).toBe(TOASTS.calendarFailed);
    expect(world.analytics.count('notif_prompt_accepted')).toBe(0);
  });
});

describe('reminders in More', () => {
  const inMore = (options: WorldOptions = {}): World => {
    const world = createWorld({ seed: veteran, ...options });
    world.dispatch({ type: 'tab', tab: 'more' });
    return world;
  };

  it('are off by default, with an honest note', () => {
    const world = inMore();
    expect(world.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNote('best_effort') });
    expect(world.view.shown).toBe('none');
  });

  it('can be switched on, moved and switched off on demand', async () => {
    const world = inMore();
    world.dispatch({ type: 'reminder_toggle', on: true });
    expect(world.reminders.enabledWith).toEqual([{ hour: 20, minute: 0 }]);
    await world.settle();
    expect(world.state().more.reminder).toMatchObject({ enabled: true });
    expect(world.analytics.of('settings_change')).toEqual([{ key: 'reminders', value: 'on' }]);
    // Switched on by the player: not an answer to the offer.
    expect(world.analytics.count('notif_prompt_accepted')).toBe(0);

    world.dispatch({ type: 'reminder_time', time: '06:45' });
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 6, minute: 45 });
    expect(world.analytics.last('settings_change')).toEqual({ key: 'reminders', value: '06:45' });
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toMatchObject({ enabled: true, hour: 6, minute: 45 });
    world.dispatch({ type: 'reminder_time', time: 'soon' });
    world.dispatch({ type: 'reminder_time', time: '06:45' });
    expect(world.analytics.count('settings_change')).toBe(2);

    world.dispatch({ type: 'reminder_toggle', on: false });
    expect(world.save.settings.reminders.enabled).toBe(false);
    expect(world.reminders.disabled).toBe(1);
    expect(world.analytics.last('settings_change')).toEqual({ key: 'reminders', value: 'off' });
    expect(world.state().more.reminder).toMatchObject({ enabled: false, time: '06:45' });
  });

  it('a time that arrives after the page was hidden is written at once, as the last save has already been made', () => {
    const world = inMore();
    world.app.pageHidden();
    const stored = (): unknown => JSON.parse(world.store.get(GAME.storage.save)!).settings.reminders;
    expect(stored()).toEqual({ enabled: false, hour: 20, minute: 0 });

    // The interface sends a time still being typed as the page goes; a browser may deliver that
    // after src/main.ts's own listener has hidden the page.
    world.dispatch({ type: 'reminder_time', time: '05:45' });
    expect(stored()).toEqual({ enabled: false, hour: 5, minute: 45 });
    expect(world.analytics.last('settings_change')).toEqual({ key: 'reminders', value: '05:45' });
  });

  it('a switch the browser refuses stays off', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.reminders.answer = 'denied') });
    world.dispatch({ type: 'reminder_toggle', on: true });
    await world.settle();
    expect(world.state().more.reminder).toMatchObject({ enabled: false });
    expect(world.state().toast?.text).toBe(TOASTS.reminderDenied);
    expect(world.analytics.count('settings_change')).toBe(0);
    expect(world.analytics.count('notif_prompt_declined')).toBe(0);
  });

  it('is shown as off when the browser has withdrawn its permission', () => {
    const world = inMore({
      seed: (save) => {
        veteran(save);
        save.settings.reminders.enabled = true;
      },
      prepare: (fakes) => (fakes.reminders.allowed = 'denied'),
    });
    expect(world.state().more.reminder).toMatchObject({ enabled: false });
  });

  it('the calendar entry can be added from More', async () => {
    const world = inMore({ prepare: (fakes) => (fakes.reminders.means = 'calendar') });
    const reminder = world.state().more.reminder;
    expect(reminder).toMatchObject({ capability: 'calendar', enabled: false, note: REMINDER.settingsNote('calendar') });
    expect(reminder?.note).toContain("cannot know whether tonight's puzzle is already lit");
    expect(reminder?.note).not.toMatch(/never after/);
    world.dispatch({ type: 'reminder_calendar' });
    expect(world.port.downloads).toEqual(['keepers-light-reminder.ics']);
    await world.settle();
    expect(world.state().toast?.text).toBe(TOASTS.calendarReady);
    expect(world.save.settings.reminders.enabled).toBe(false);
    expect(world.save.reminders.decision).toBe('accepted');
    expect(world.analytics.count('settings_change')).toBe(0);
    expect(world.analytics.count('notif_prompt_accepted')).toBe(0);
  });

  it('a reminder switched on by another copy on this device is left alone where only a calendar entry is possible', async () => {
    const world = inMore({
      seed: (save) => {
        veteran(save);
        save.settings.reminders.enabled = true;
      },
      // The browser still allows notifications, and can no longer deliver one on time.
      prepare: (fakes) => {
        fakes.reminders.means = 'calendar';
        fakes.reminders.allowed = 'granted';
      },
    });
    // Nothing of this copy's is on, so nothing is shown as on.
    expect(world.state().more.reminder).toMatchObject({ capability: 'calendar', enabled: false });
    world.dispatch({ type: 'reminder_calendar' });
    await world.settle();
    expect(world.save.settings.reminders.enabled).toBe(true);
    expect(world.analytics.count('settings_change')).toBe(0);
  });

  it('are not offered at all where nothing can be done', () => {
    const world = inMore({ prepare: (fakes) => (fakes.reminders.means = 'none') });
    expect(world.state().more.reminder).toBeNull();
  });
});

/**
 * Where the browser can wake the game's worker (best_effort) but has blocked notifications for
 * the game. Asked to switch a reminder on, it answers 'denied' at once, without a dialog, as
 * src/services/reminders.ts does.
 */
function blocked(fakes: Fakes): void {
  fakes.reminders.means = 'best_effort';
  fakes.reminders.allowed = 'denied';
  fakes.reminders.answer = 'denied';
}

// release-check2-1: the offer promised a browser dialog that never came, "Remind me" could only be
// refused, and the one offer was spent; More's note said nothing about the block.
describe('reminders while the browser blocks notifications', () => {
  /** The player allows notifications for the game in the browser's settings. */
  const allow = (world: World): void => {
    world.reminders.allowed = 'default';
    world.reminders.answer = 'enabled';
  };
  const untouched = { promptedAt: null, decision: null, lastNotifiedNight: null };

  it('the offer is not shown and does not count as made; once they are allowed, it comes after the next daily', async () => {
    const world = toReminderOffer({ prepare: blocked });
    expect(world.state().sheet).toBeNull();
    expect(world.save.reminders).toEqual(untouched);
    expect(world.analytics.count('notif_prompt_shown')).toBe(0);
    expect(world.reminders.enabledWith).toEqual([]);

    // The next night, in the same session: nothing was shown, so the one follow-up is still to come.
    allow(world);
    world.clock.jump(MS_PER_DAY);
    world.advance(60_000);
    lightTonight(world);
    world.sheet('daily_done');
    world.answer('primary');
    expect(world.sheet('reminder_prompt')).toEqual({
      kind: 'reminder_prompt',
      title: REMINDER.title,
      body: REMINDER.body('best_effort'),
      capability: 'best_effort',
      defaultTime: '20:00',
      note: REMINDER.note('best_effort'),
      acceptLabel: REMINDER.accept('best_effort'),
      declineLabel: REMINDER.decline,
    });
    expect(world.save.reminders).toEqual({ promptedAt: world.clock.now(), decision: null, lastNotifiedNight: null });
    expect(world.analytics.of('notif_prompt_shown')).toEqual([{ dailies: 4, capability: 'best_effort' }]);

    world.answer('primary', '07:30');
    await world.settle();
    expect(world.save.reminders.decision).toBe('accepted');
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 30 });
  });

  it('with the monthly question due, the question comes instead, and the offer waits for a later visit', () => {
    const world = toReminderOffer({
      seed: (save, nowMs) => {
        withDailies(4)(save);
        save.createdAt = nowMs - 40 * MS_PER_DAY;
      },
      prepare: blocked,
    });
    world.sheet('survey');
    world.answer('primary', 'yes');
    expect(world.save.reminders).toEqual(untouched);
    expect(world.analytics.count('notif_prompt_shown')).toBe(0);

    // Allowed in the browser's settings; the next night, in a new visit.
    world.clock.jump(MS_PER_DAY);
    const next = world.reload({ prepare: (fakes) => (fakes.reminders.allowed = 'default') });
    lightTonight(next);
    next.answer('primary');
    expect(next.sheet('reminder_prompt').note).toBe(REMINDER.note('best_effort'));
    expect(next.save.reminders.promptedAt).toBe(next.clock.now());
    expect(next.analytics.of('notif_prompt_shown')).toEqual([{ dailies: 6, capability: 'best_effort' }]);
  });

  it("More keeps the switch, says that the browser's settings block them, and says otherwise what it always says", () => {
    const world = createWorld({ seed: veteran, prepare: blocked });
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNoteBlocked });

    // Allowed in the browser's settings: the note changes when the page comes back to the front.
    allow(world);
    world.app.pageHidden();
    world.app.pageVisible();
    expect(world.state().more.reminder?.note).toBe(REMINDER.settingsNote('best_effort'));

    for (const means of ['best_effort', 'calendar', 'exact'] as const) {
      for (const allowed of ['granted', 'denied', 'default', 'unsupported'] as const) {
        if (means === 'best_effort' && allowed === 'denied') continue;
        const other = createWorld({
          seed: veteran,
          prepare: (fakes) => {
            fakes.reminders.means = means;
            fakes.reminders.allowed = allowed;
          },
        });
        expect(other.state().more.reminder?.note, `${means}, ${allowed}`).toBe(REMINDER.settingsNote(means));
      }
    }
  });

  it('the switch, turned on while they are blocked, says the browser did not allow notifications and records nothing', async () => {
    const world = createWorld({ seed: withDailies(2), prepare: blocked });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'reminder_toggle', on: true });
    await world.settle();
    expect(world.state().toast?.text).toBe(TOASTS.reminderDenied);
    expect(world.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNoteBlocked });
    expect(world.save.reminders).toEqual(untouched);
    expect(world.save.settings.reminders).toEqual({ enabled: false, hour: 20, minute: 0 });
    expect(world.analytics.count('settings_change')).toBe(0);
    expect(world.analytics.count('notif_prompt_declined')).toBe(0);

    // Nothing was spent: once they are allowed, the offer comes after tonight's daily.
    allow(world);
    world.dispatch({ type: 'tab', tab: 'tonight' });
    lightTonight(world);
    world.answer('primary');
    expect(world.sheet('reminder_prompt').capability).toBe('best_effort');
  });

  // FIX-REMIND2 B: the note told a player whose reminder was on that the switch could turn one on
  // once notifications were allowed; their reminder comes back by itself.
  it('a reminder that was on stays chosen while they are blocked, and is on again, with no tap, once they are allowed', async () => {
    // Switched on through the offer, at a time of the player's own: the browser allowed notifications.
    const world = toReminderOffer();
    world.answer('primary', '07:30');
    await world.settle();
    expect(world.reminders.allowed).toBe('granted');
    world.dispatch({ type: 'tab', tab: 'more' });
    const on = { capability: 'best_effort', enabled: true, time: '07:30', note: REMINDER.settingsNote('best_effort') };
    expect(world.state().more.reminder).toEqual(on);

    // Blocked in the browser's settings: shown off, and the note says no reminder can be sent until they are allowed.
    world.reminders.allowed = 'denied';
    world.reminders.change();
    expect(world.state().more.reminder).toEqual({ ...on, enabled: false, note: REMINDER.settingsNoteBlocked });
    expect(REMINDER.settingsNoteBlocked).toBe(
      "Notifications are blocked for this game in your browser's settings, so no reminder can be sent until they are allowed there.",
    );
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 30 });

    // Allowed again. Nothing was tapped: the switch shows on by itself, at the time the player chose.
    world.reminders.allowed = 'granted';
    world.reminders.change();
    expect(world.state().more.reminder).toEqual(on);
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 7, minute: 30 });
    expect(world.save.reminders.decision).toBe('accepted');
    expect(world.reminders.enabledWith).toEqual([{ hour: 7, minute: 30 }]);
  });
});

// FIX-REMIND2 C: More showed the permission as it was when it was last composed (a tab change, the
// page coming back to the front, a setting changed); nothing listened for the browser's own change.
describe("More follows the browser's permissions while it is on screen", () => {
  it("notifications allowed in the browser's settings: the note changes at once, with no tab change and no return to the front", () => {
    const world = createWorld({ seed: veteran, prepare: blocked });
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.state().more.reminder?.note).toBe(REMINDER.settingsNoteBlocked);
    const published = world.states.length;

    world.reminders.allowed = 'default';
    world.reminders.change();
    const general = { capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNote('best_effort') };
    expect(world.state().tab).toBe('more');
    expect(world.state().more.reminder).toEqual(general);
    // The interface was told: one new state, with the general note.
    expect(world.states).toHaveLength(published + 1);
    expect(world.states[published]?.more.reminder).toEqual(general);
  });

  it('a reminder that is on registers its wake-up again as soon as notifications are allowed', () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.settings.reminders = { enabled: true, hour: 6, minute: 15 };
      },
      prepare: blocked,
    });
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.state().more.reminder).toMatchObject({ enabled: false, note: REMINDER.settingsNoteBlocked });
    const synced = world.reminders.synced.length;

    world.reminders.allowed = 'granted';
    world.reminders.change();
    expect(world.state().more.reminder).toEqual({ capability: 'best_effort', enabled: true, time: '06:15', note: REMINDER.settingsNote('best_effort') });
    expect(world.reminders.synced.slice(synced)).toEqual([{ enabled: true, hour: 6, minute: 15, lastCompletedNight: null }]);
  });

  it('the game installed while More is open: the switch takes the place of the calendar entry at once', () => {
    const world = createWorld({ seed: veteran, prepare: (fakes) => (fakes.reminders.means = 'calendar') });
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.state().more.reminder).toMatchObject({ capability: 'calendar', note: REMINDER.settingsNote('calendar') });

    world.reminders.means = 'best_effort';
    world.reminders.change();
    expect(world.state().more.reminder).toEqual({ capability: 'best_effort', enabled: false, time: '20:00', note: REMINDER.settingsNote('best_effort') });
  });

  it('listens from the start and stops when the game is torn down: after destroy() a change publishes nothing', () => {
    const world = createWorld({ seed: veteran, prepare: blocked });
    world.dispatch({ type: 'tab', tab: 'more' });
    expect(world.reminders.listening()).toBe(1);

    world.app.destroy();
    expect(world.reminders.listening()).toBe(0);
    const published = world.states.length;
    const synced = world.reminders.synced.length;
    world.reminders.allowed = 'default';
    world.reminders.change();
    expect(world.states).toHaveLength(published);
    expect(world.reminders.synced).toHaveLength(synced);
    expect(world.state().more.reminder?.note).toBe(REMINDER.settingsNoteBlocked);
  });
});

describe('wellbeing', () => {
  const surveyDue = (save: SaveData, nowMs: number): void => {
    withDailies(5)(save);
    save.createdAt = nowMs - 40 * MS_PER_DAY;
  };
  const toSurvey = (): World => {
    const world = createWorld({ seed: surveyDue, prepare: (fakes) => (fakes.reminders.means = 'none') });
    lightTonight(world);
    world.answer('primary');
    return world;
  };
  /**
   * The monthly question after tonight's daily, answered "No", where a reminder was switched on
   * (`enabled`) or declined, reminders are `means` here and the browser answers `permission`.
   */
  const answerNo = (
    means: 'best_effort' | 'calendar' | 'exact',
    enabled: boolean,
    permission: 'granted' | 'denied' | 'default' | 'unsupported',
  ): { world: World; toast: string | undefined } => {
    const world = createWorld({
      seed: (save, nowMs) => {
        surveyDue(save, nowMs);
        save.settings.reminders.enabled = enabled;
        save.reminders = { promptedAt: nowMs - MS_PER_DAY, decision: enabled ? 'accepted' : 'declined', lastNotifiedNight: null };
      },
      prepare: (fakes) => {
        fakes.reminders.means = means;
        fakes.reminders.allowed = permission;
      },
    });
    lightTonight(world);
    world.answer('primary');
    world.sheet('survey');
    world.answer('primary', 'no');
    return { world, toast: world.state().toast?.text };
  };

  it('asks one question, records the answer and thanks for it', () => {
    const world = toSurvey();
    expect(world.sheet('survey')).toEqual({
      kind: 'survey',
      question: "Does Keeper's Light make your day a little better?",
      yes: 'Yes',
      unsure: 'Not sure',
      no: 'No',
      skip: 'Skip',
    });
    world.answer('primary', 'yes');
    expect(world.state().sheet).toBeNull();
    expect(world.analytics.last('wellbeing_survey')).toEqual({ answer: 'yes' });
    expect(world.save.wellbeing.answers).toEqual([{ at: world.clock.now(), answer: 'yes' }]);
    expect(world.state().toast?.text).toBe(TOASTS.surveyThanks);
  });

  it('after "No" it thanks without arguing, and points at the reminder switch only where one is on', () => {
    // No reminders can be offered here: no sentence mentions them.
    const world = toSurvey();
    world.answer('primary', 'no');
    expect(world.analytics.last('wellbeing_survey')).toEqual({ answer: 'no' });
    expect(world.state().toast?.text).toBe('Thank you for saying so. A night away never costs you anything.');

    expect(answerNo('best_effort', true, 'granted').toast).toBe(
      'Thank you for saying so. Reminders can be switched off in More, and a night away never costs you anything.',
    );
    // Reminders declined, or a calendar entry that More has no switch for: nothing to point at.
    expect(answerNo('best_effort', false, 'granted').toast).toBe(TOASTS.surveyNo(false));
    expect(answerNo('calendar', true, 'granted').toast).toBe(TOASTS.surveyNo(false));
    expect(TOASTS.surveyNo(false)).not.toMatch(/reminder/i);
  });

  it('after "No", points at the reminder switch only while More shows it on: not while the browser blocks notifications', () => {
    // A reminder the player switched on, and then blocked notifications for in the browser's settings.
    const blocked = answerNo('best_effort', true, 'denied');
    expect(blocked.toast).toBe(TOASTS.surveyNo(false));
    expect(blocked.world.save.settings.reminders.enabled).toBe(true);
    blocked.world.dispatch({ type: 'tab', tab: 'more' });
    expect(blocked.world.state().more.reminder).toMatchObject({ enabled: false, note: REMINDER.settingsNoteBlocked });

    // Allowed: the same reminder is on, in More and in the thanks.
    const allowed = answerNo('best_effort', true, 'granted');
    expect(allowed.toast).toBe(TOASTS.surveyNo(true));
    allowed.world.dispatch({ type: 'tab', tab: 'more' });
    expect(allowed.world.state().more.reminder).toMatchObject({ enabled: true, note: REMINDER.settingsNote('best_effort') });

    // Everywhere else as well, the thanks points at the switch exactly when More shows it on.
    for (const means of ['best_effort', 'calendar', 'exact'] as const) {
      for (const permission of ['granted', 'denied', 'default', 'unsupported'] as const) {
        const { world, toast } = answerNo(means, true, permission);
        world.dispatch({ type: 'tab', tab: 'more' });
        const on = world.state().more.reminder?.enabled === true;
        expect(on, `${means}, ${permission}`).toBe(means !== 'calendar' && permission === 'granted');
        expect(toast, `${means}, ${permission}`).toBe(TOASTS.surveyNo(on));
      }
    }
  });

  it('skipping is recorded as shown, with no answer and no toast', () => {
    const world = toSurvey();
    world.answer('dismiss');
    expect(world.analytics.last('wellbeing_survey')).toEqual({ answer: 'skipped' });
    expect(world.save.wellbeing.answers).toEqual([]);
    expect(world.save.wellbeing.lastSurveyAt).toBe(world.clock.now());
    expect(world.state().toast).toBeNull();
  });

  it('a skip adds nothing to what showing it recorded; an answer adds itself, with its own time', () => {
    const skipped = toSurvey();
    const shownAt = skipped.clock.now();
    skipped.advance(5000);
    skipped.answer('dismiss');
    expect(skipped.analytics.of('wellbeing_survey')).toEqual([{ answer: 'skipped' }]);
    expect(skipped.save.wellbeing).toEqual({ lastSurveyAt: shownAt, answers: [] });

    const answered = toSurvey();
    answered.advance(5000);
    answered.answer('primary', 'no');
    expect(answered.analytics.of('wellbeing_survey')).toEqual([{ answer: 'no' }]);
    expect(answered.save.wellbeing).toEqual({ lastSurveyAt: answered.clock.now(), answers: [{ at: answered.clock.now(), answer: 'no' }] });
  });

  // fixcheck-stale-3: the time was stored only with the answer or the skip, so a question that was
  // open when the page was reloaded or closed came again after the next daily.
  it('is recorded as asked the moment it is shown, so a page reloaded with it open does not ask it again within the month', () => {
    const noReminders = (fakes: Fakes): void => {
      fakes.reminders.means = 'none';
    };
    const world = toSurvey();
    world.sheet('survey');
    const shownAt = world.clock.now();
    // Written at once, not at the next scheduled write.
    expect(JSON.parse(world.store.get(GAME.storage.save)!).wellbeing).toEqual({ lastSurveyAt: shownAt, answers: [] });
    expect(world.analytics.count('wellbeing_survey')).toBe(0);

    // The next night, the page reloaded: tonight's daily brings no question.
    world.clock.jump(MS_PER_DAY);
    const next = world.reload({ prepare: noReminders });
    expect(next.state().sheet).toBeNull();
    lightTonight(next);
    next.answer('primary');
    expect(next.state().sheet).toBeNull();
    expect(next.analytics.count('wellbeing_survey')).toBe(0);
    expect(next.save.wellbeing.lastSurveyAt).toBe(shownAt);

    // A month after it was shown, it is asked again.
    next.clock.jump(29 * MS_PER_DAY);
    const later = next.reload({ prepare: noReminders, tunables: { streak: { mode: 'none' } } });
    lightTonight(later);
    later.answer('primary');
    later.sheet('survey');
  });

  it('counts play time only while the player is doing something, and the run only while it can be played', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.advance(30_000);
    expect(world.view.run.activeMs).toBe(30_000);
    // A minute after the last touch the clock rests.
    world.advance(120_000);
    expect(world.view.run.activeMs).toBe(60_000);
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(60_000);
    world.advance(600_000);
    world.app.pageVisible();
    world.advance(10_000);
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(70_000);
    expect(world.view.run.activeMs).toBe(70_000);
  });

  it('does not run the board\'s clock under a sheet or on another tab', () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.streak = { current: 0, best: 5, lastNight: TONIGHT - 5, freezes: 2, broken: { previous: 5, noticedOnNight: TONIGHT } };
      },
    });
    world.view.step(0);
    world.advance(10_000);
    expect(world.view.run.activeMs).toBe(10_000);

    // A sheet over the board: the player is reading, the board cannot be played.
    world.dispatch({ type: 'streak_chip' });
    world.sheet('streak_repair');
    world.advance(20_000);
    expect(world.view.run.activeMs).toBe(10_000);
    world.answer('dismiss');
    world.advance(5_000);
    expect(world.view.run.activeMs).toBe(15_000);

    world.dispatch({ type: 'tab', tab: 'journal' });
    world.advance(20_000);
    expect(world.view.run.activeMs).toBe(15_000);
    // All of it was time spent in the game.
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(55_000);
  });

  it('a tick that was held back is not play: a frozen page adds nothing to either clock', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.advance(1_000);
    world.timers.freeze(30_000);
    world.advance(0);
    expect(world.view.run.activeMs).toBe(1_000);
    world.advance(1_000);
    expect(world.view.run.activeMs).toBe(2_000);
    world.app.pageHidden();
    expect(world.save.stats.playMs).toBe(2_000);
  });

  it('suggests a rest once, quietly, after half an hour of play in one session', () => {
    const world = createWorld({ seed: veteran });
    for (let minute = 0; minute < 29; minute++) {
      world.view.emit('refused', { reason: 'far', cell: 5, must: null });
      world.advance(60_000);
    }
    expect(world.state().toast).toBeNull();
    world.view.emit('refused', { reason: 'far', cell: 5, must: null });
    world.advance(60_000);
    expect(world.state().toast?.text).toBe('You have been playing for 30 minutes. The islands will keep, if you would like a rest.');
    world.dispatch({ type: 'toast_dismiss' });
    for (let minute = 0; minute < 40; minute++) {
      world.view.emit('refused', { reason: 'far', cell: 5, must: null });
      world.advance(60_000);
    }
    expect(world.state().toast).toBeNull();
    expect(world.state().more.stats.length).toBeGreaterThan(0);
  });
});

describe('the journal', () => {
  it('lists the prologue and the pages earned, marks unread ones, and looks ahead', () => {
    const world = createWorld({ seed: withDailies(2) });
    lightTonight(world);
    world.answer('primary');
    world.answer('dismiss');
    // The island has no dot: the player saw tonight's house light before the sheet.
    expect(world.state().badges).toEqual(['journal']);
    world.dispatch({ type: 'tab', tab: 'journal' });
    const journal = world.state().journal;
    expect(world.state().badges).toEqual([]);
    expect(world.state().header.subtitle).toBe("The keeper's journal");
    expect(journal.chapter).toBe('The Last Lantern');
    expect(journal.season).toMatchObject({ lit: 3, total: 28, label: '3 of 28 houses lit' });
    expect(journal.pages.map((page) => [page.n, page.label, page.fresh])).toEqual([
      [0, 'Prologue', false],
      [1, 'Page 1', true],
      [2, 'Page 2', true],
      [3, 'Page 3', true],
    ]);
    expect(journal.teaser).toBe(JOURNAL.teaserTomorrow);
    expect(journal.completeNote).toBeNull();
    expect(journal.emptyNote).toBeNull();
    expect(world.view.shown).toBe('none');
  });

  it('a page that was read is reported with its reading time and is no longer new', () => {
    const world = createWorld({ seed: withDailies(2) });
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.dispatch({ type: 'page_read', id: 'page-2', readMs: 6400, expanded: true, source: 'journal' });
    expect(world.analytics.last('journal_page_view')).toEqual({ id: 'page-2', read_time_s: 6.4, source: 'journal', expanded: true });
    expect(world.save.chapter.read).toEqual([0, 2]);
    expect(world.state().journal.pages.map((page) => page.fresh)).toEqual([false, true, false]);

    world.dispatch({ type: 'page_read', id: 'discovery-mirror', readMs: 1000, expanded: false, source: 'discovery' });
    expect(world.analytics.last('journal_page_view')).toMatchObject({ id: 'discovery-mirror', source: 'discovery' });
    expect(world.save.chapter.read).toEqual([0, 2]);
  });

  it('the prologue waits in the journal after the first night, new, and reading it there counts', () => {
    const world = createWorld();
    playFirstNight(world);
    world.press('first_night_later');
    expect(world.state().badges).toEqual(['journal']);
    world.dispatch({ type: 'tab', tab: 'journal' });
    expect(world.state().journal.pages).toMatchObject([{ n: 0, label: 'Prologue', fresh: true }]);
    world.dispatch({ type: 'page_read', id: 'prologue', readMs: 3000, expanded: false, source: 'journal' });
    expect(world.analytics.of('journal_page_view')).toEqual([{ id: 'prologue', read_time_s: 3, source: 'journal', expanded: false }]);
    expect(world.save.chapter.read).toEqual([0]);
    expect(world.state().journal.pages).toMatchObject([{ n: 0, fresh: false }]);
  });

  it('is still shut during the first night', () => {
    const world = createWorld();
    expect(world.state().journal.pages).toEqual([]);
    expect(world.state().journal.emptyNote).toBe(JOURNAL.emptyBeforeFirstNight);
    expect(world.state().journal.teaser).toBeNull();
  });

  it('says so when the chapter is complete', () => {
    const world = createWorld({
      seed: (save) => {
        veteran(save);
        save.chapter.pages = 28;
        save.chapter.houses = 28;
      },
    });
    const journal = world.state().journal;
    expect(journal.pages).toHaveLength(29);
    expect(journal.completeNote).toContain('Chapter One is complete');
    expect(journal.teaser).toBeNull();
    expect(world.state().island.caption).toBe(ISLAND.captionAll);
  });
});

describe('the lantern-only arm', () => {
  const lantern: WorldOptions = { tunables: { daily: { reward: 'lantern' } } };

  it('the first night ends without a promise of pages, and the journal has none to show', () => {
    const world = createWorld(lantern);
    playFirstNight(world);
    expect(world.state().sheet).toBeNull();
    expect(world.state().play.caption?.text).toBe(FIRST_NIGHT_END.plain);
    expect(FIRST_NIGHT_END.plain).not.toMatch(/page|journal/i);
    world.press('first_night_later');
    expect(world.state().badges).toEqual([]);
    expect(world.state().journal.pages).toEqual([]);
    expect(world.state().journal.emptyNote).toBe(JOURNAL.emptyNoStory);
  });

  it('reports no page as read, since it shows none, and still reports a discovery note', () => {
    const world = createWorld({ seed: withDailies(2), ...lantern });
    world.dispatch({ type: 'page_read', id: 'prologue', readMs: 3000, expanded: false, source: 'reward' });
    world.dispatch({ type: 'page_read', id: 'page-2', readMs: 6400, expanded: true, source: 'journal' });
    expect(world.analytics.of('journal_page_view')).toEqual([]);
    expect(world.save.chapter.read).toEqual([0]);

    world.dispatch({ type: 'page_read', id: 'discovery-mirror', readMs: 1000, expanded: false, source: 'discovery' });
    expect(world.analytics.of('journal_page_view')).toEqual([{ id: 'discovery-mirror', read_time_s: 1, source: 'discovery', expanded: false }]);
  });

  it('a lit daily lights a house and opens no page', () => {
    const world = createWorld({ seed: veteran, ...lantern });
    world.view.light();
    // The house line is said over the island; the sheet after it does not say it again.
    expect(world.state().play.caption?.text).toBe('The first house on Skerry Wick is lit.');
    skipInterlude(world);
    const sheet = world.sheet('daily_done');
    expect(sheet.page).toBeNull();
    expect(sheet.houseLine).toBeNull();
    expect(world.state().badges).toEqual([]);
    world.answer('primary');
    const journal = world.state().journal;
    expect(journal.pages).toEqual([]);
    expect(journal.emptyNote).toBe(JOURNAL.emptyNoStory);
    expect(journal.teaser).toBeNull();
    world.dispatch({ type: 'tab', tab: 'island' });
    world.dispatch({ type: 'house', house: 1 });
    expect(world.state().island.selected).toMatchObject({ house: 1, page: null });
  });
});

describe('the island', () => {
  it('shows the houses lit; the house the player saw light after the puzzle is not lit again on the visit', () => {
    const world = createWorld({ seed: withDailies(2) });
    lightTonight(world);
    world.answer('primary');
    world.answer('dismiss');
    // The island after the puzzle was no visit to the tab.
    expect(world.analytics.count('map_view')).toBe(0);
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.shown).toBe('island');
    expect(world.analytics.last('map_view')).toEqual({ houses_lit: 3 });
    expect(world.view.island).toEqual({
      lit: 3,
      total: 28,
      glass: 0xffbf5e,
      justLit: null,
      towerLit: false,
      selected: null,
      highContrast: false,
      reduceMotion: false,
    });
    expect(world.state().island).toMatchObject({ name: 'Skerry Wick', caption: '3 houses lit. Tap a lit house to see its night.', selected: null });
    expect(world.state().island.season).toMatchObject({ lit: 3, total: 28 });
    expect(world.state().badges).toEqual(['journal']);

    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.island.justLit).toBeNull();
    expect(world.analytics.count('map_view')).toBe(2);
  });

  it('a house lit with no island after the puzzle (a late night) lights on the first visit after it, and only then', () => {
    const world = createWorld({ seed: veteran, nowMs: nightStartMs(TONIGHT + 1) - 10_100 });
    world.view.play([0, 3]);
    world.advance(20_000);
    world.view.play([4, 5, 2]);
    world.view.celebrate();
    expect(world.state().interlude).toBeNull();
    expect(world.sheet('daily_done').houseLine).toBe(DAILY_DONE.house(1));
    expect(world.state().badges).toContain('island');
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.island).toMatchObject({ lit: 1, justLit: 1 });
    expect(world.state().badges).not.toContain('island');

    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.island.justLit).toBeNull();
  });

  it('a lit house tells its night, a dark one waits, and a tap on the sea closes the card', () => {
    const world = createWorld({ seed: withDailies(2) });
    world.dispatch({ type: 'tab', tab: 'island' });
    world.view.emit('house', { house: 2 });
    expect(world.state().island.selected).toEqual({
      house: 2,
      title: 'The second house',
      detail: `Lit on night ${TONIGHT - 1}. Two stars, in 3 tries.`,
      page: 2,
    });
    expect(world.view.island.selected).toBe(2);
    expect(world.view.island.justLit).toBeNull();

    world.dispatch({ type: 'house', house: 9 });
    expect(world.state().island.selected).toEqual({ house: 9, title: 'The ninth house', detail: ISLAND.houseDark, page: null });
    expect(ISLAND.houseDark).not.toMatch(/\d/);

    world.view.emit('house', { house: null });
    expect(world.state().island.selected).toBeNull();
    expect(world.view.island.selected).toBeNull();
    world.dispatch({ type: 'house', house: 99 });
    expect(world.state().island.selected).toBeNull();
  });

  it('with nothing lit yet, says what lights a house', () => {
    const world = createWorld({ seed: veteran });
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.state().island.caption).toBe(ISLAND.captionNone);
    expect(world.view.island).toMatchObject({ lit: 0, justLit: null, towerLit: false });
  });
});

describe('More', () => {
  const inMore = (options: WorldOptions = {}): World => {
    const world = createWorld({ seed: veteran, ...options });
    world.dispatch({ type: 'tab', tab: 'more' });
    return world;
  };

  it('lists the lamp glass, the note that none of it is for sale, statistics, help, privacy and credits', () => {
    const world = inMore();
    const more = world.state().more;
    expect(more.glasses).toHaveLength(8);
    expect(more.glasses[0]).toEqual({ id: 'amber', name: 'Amber', color: '#ffbf5e', owned: true, equipped: true, hint: 'The glass the Board issues.' });
    expect(more.glasses[1]).toMatchObject({ id: 'seaglass', owned: false, equipped: false });
    expect(more.collectionNote).toContain('none of it can be bought');
    expect(more.stats.length).toBeGreaterThan(3);
    expect(more.toggles.map((toggle) => [toggle.key, toggle.label, toggle.on])).toEqual([
      ['sound', 'Sound', true],
      ['ambience', 'Sea ambience', true],
      ['haptics', 'Haptics', true],
      ['contrast', 'High contrast', false],
      ['text_size', 'Large text', false],
      ['reduce_motion', 'Reduce motion', false],
      ['analytics', 'Anonymous statistics', true],
    ]);
    expect(more.toggles.every((toggle) => toggle.help.length > 10)).toBe(true);
    expect(more.canInstall).toBe(false);
    expect(more.progressIsSaved).toBe(true);
    expect(more.howToPlay).toEqual([...MORE.howToPlay, MORE.howToPlayStreak(2), MORE.keyboard]);
    expect(more.privacy).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyReminders, MORE.privacyNothingForSale]);
    expect(more.credits.join(' ')).toMatch(/Phaser 4.*lit-html.*Fraunces and Figtree.*SIL Open Font License/);
    expect(more.credits.join(' ')).toContain('no image files and no audio files');
    expect(more.version).toBe('Version 0.1.0');
    expect(world.state().header.subtitle).toBe('Collection and settings');
  });

  it('explains what statistics contain in a copy that can send them, whatever the switch says right now', () => {
    const world = inMore({ prepare: (fakes) => (fakes.analytics.remote = ['posthog']) });
    const whileOn = [
      MORE.privacyDevice,
      `${MORE.privacyStatistics} ${MORE.privacyNoDeviceFacts}`,
      MORE.privacyAddress,
      MORE.privacySwitch,
      MORE.privacyReminders,
      MORE.privacyNothingForSale,
    ];
    expect(world.state().more.privacy).toEqual(whileOn);

    // Switched off, the copy still is one that can send: the text stays and says they are off now.
    world.dispatch({ type: 'setting', key: 'analytics', on: false });
    world.analytics.sinkNames = ['local'];
    expect(world.state().more.privacy).toEqual([...whileOn.slice(0, 4), MORE.privacyOffNow, ...whileOn.slice(4)]);
    world.dispatch({ type: 'setting', key: 'analytics', on: true });
    expect(world.state().more.privacy).toEqual(whileOn);
  });

  it('says the settings file is fetched in a copy that fetches one, and never mentions reminders where there are none', () => {
    const world = inMore({ fetchesFile: true, prepare: (fakes) => (fakes.reminders.means = 'none') });
    expect(world.state().more.privacy).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacySettingsFile, MORE.privacyNothingForSale]);
    expect(world.state().more.privacy.join(' ')).not.toMatch(/reminder/i);
  });

  it('inside a portal, says that the portal runs code of its own and what the game tells it', () => {
    const quiet = inMore({ platformId: 'crazygames' });
    expect(quiet.state().more.privacy).toEqual([
      MORE.privacyDevicePortal,
      MORE.privacyNothingSentByGame,
      MORE.privacyPortal,
      MORE.privacyReminders,
      MORE.privacyNothingForSale,
    ]);
    const sending = inMore({ platformId: 'crazygames', prepare: (fakes) => (fakes.analytics.remote = ['posthog']) });
    expect(sending.state().more.privacy.slice(3, 5)).toEqual([MORE.privacySwitch, MORE.privacyPortal]);

    // The web copy and the sandboxed preview are no portal.
    for (const platformId of ['web', 'artifact'] as const) {
      const privacy = inMore({ platformId }).state().more.privacy;
      expect(privacy).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyReminders, MORE.privacyNothingForSale]);
    }
  });

  it('adds one rule line per mechanic the player has met', () => {
    const world = inMore({
      seed: (save) => {
        veteran(save);
        save.discoveries.fog = 1;
      },
    });
    expect(world.state().more.howToPlay).toHaveLength(MORE.howToPlay.length + 3);
  });

  it('says what is free, what a hint costs in stars, and how the streak keeps, in the decided words', () => {
    const lines = inMore().state().more.howToPlay;
    expect(lines.slice(2, 4)).toEqual([
      'Undo, restart and hints are always free and never run out. Three stars for a clean line: no step back and no hint. Two for at most three steps back and no hint; a restart counts as one step back. One for any lit island.',
      'Miss a night and the streak holds by itself, up to two nights: each one uses a streak freeze. After a longer break, one Night Watch island lit before the next daily puzzle mends the streak.',
    ]);
    expect(MORE.howToPlayStreak(1)).toBe(
      'Miss a night and the streak holds by itself, for one night: it uses a streak freeze. After a longer break, one Night Watch island lit before the next daily puzzle mends the streak.',
    );
    expect(MORE.howToPlayStreak(3)).toContain('up to three nights: each one uses a streak freeze');
  });

  /**
   * Release-check RC-3: a restart counts as one undo (src/core/run.ts restart), so a clean line
   * drawn after one Restart has two stars and "1 step back". How to play says so, beside the
   * stars it costs.
   */
  it('says that a restart counts as a step back, which is how the stars of a board are counted', () => {
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.press('restart');
    lightTonight(world);
    const sheet = world.sheet('daily_done');
    expect(sheet.stars).toBe(2);
    expect(sheet.summary).toBe('2 tries · 1 step back');

    const howToPlay = inMore().state().more.howToPlay.join(' ');
    expect(howToPlay).toContain('Three stars for a clean line: no step back and no hint.');
    expect(howToPlay).toContain('a restart counts as one step back.');
  });

  /** Release-check RC-1: a long break is mended before the next daily is lit, not whenever the player likes. */
  it('says until when a longer break can be mended, whatever the number of freezes', () => {
    for (const freezes of [1, 2, 3, 10]) {
      const words = MORE.howToPlayStreak(freezes);
      expect(words.endsWith('After a longer break, one Night Watch island lit before the next daily puzzle mends the streak.')).toBe(true);
      expect(words).not.toMatch(/whenever/i);
    }
  });

  it('in the arm without a streak, How to play says nothing about one', () => {
    const world = inMore({ tunables: { streak: { mode: 'none' } } });
    const lines = world.state().more.howToPlay;
    expect(lines).toEqual([...MORE.howToPlay, MORE.keyboard]);
    expect(lines.join(' ')).not.toMatch(/streak/i);
  });

  it('says when progress cannot be kept', () => {
    const world = createWorld({ seed: veteran, store: { persistent: false, get: () => null, set: () => false, remove: () => undefined } });
    expect(world.state().more.progressIsSaved).toBe(false);
  });

  it('each switch changes the save, the service or the look, and is reported once', () => {
    const world = inMore();
    world.dispatch({ type: 'setting', key: 'sound', on: false });
    expect(world.save.settings.sound).toBe(false);
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: false, ambience: true, muted: false });
    expect(world.analytics.last('settings_change')).toEqual({ key: 'sound', value: 'off' });

    world.dispatch({ type: 'setting', key: 'ambience', on: false });
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: false, ambience: false, muted: false });
    world.dispatch({ type: 'setting', key: 'haptics', on: false });
    expect(world.haptics.configured[world.haptics.configured.length - 1]).toBe(false);

    world.dispatch({ type: 'setting', key: 'contrast', on: true });
    expect(world.save.settings.contrast).toBe('high');
    expect(world.state().look.highContrast).toBe(true);
    expect(world.view.calls[world.view.calls.length - 1]).toBe(`look:${0xffbf5e}:true:false`);
    expect(world.analytics.last('settings_change')).toEqual({ key: 'contrast', value: 'high' });

    world.dispatch({ type: 'setting', key: 'text_size', on: true });
    expect(world.state().look.largeText).toBe(true);
    expect(world.analytics.last('settings_change')).toEqual({ key: 'text_size', value: 'large' });

    expect(world.analytics.count('settings_change')).toBe(5);
    expect(world.state().more.toggles.map((toggle) => toggle.on)).toEqual([false, false, false, true, true, false, true]);
    // Setting a switch to what it already is changes nothing.
    world.dispatch({ type: 'setting', key: 'sound', on: false });
    expect(world.analytics.count('settings_change')).toBe(5);
  });

  it('the statistics switch is applied before the change itself is reported, in both directions', () => {
    const world = inMore();
    const from = world.analytics.log.length;
    world.dispatch({ type: 'setting', key: 'analytics', on: false });
    expect(world.save.settings.analytics).toBe(false);
    // Off first: the event that says so stays on the device.
    expect(world.analytics.log.slice(from)).toEqual(['setEnabled:false', 'settings_change analytics=off']);

    // On first as well: the first thing a re-enabled service hears is that the player switched it on.
    world.dispatch({ type: 'setting', key: 'analytics', on: true });
    expect(world.save.settings.analytics).toBe(true);
    expect(world.analytics.log.slice(from + 2)).toEqual(['setEnabled:true', 'settings_change analytics=on']);
    expect(world.analytics.enabled).toEqual([true, false, true]);
  });

  it('"Reduce motion" shows what the device asks for until the player chooses', () => {
    const world = inMore({ prepare: (fakes) => (fakes.port.reducedMotion = true) });
    expect(world.save.settings.reduceMotion).toBeNull();
    expect(world.state().look.reduceMotion).toBe(true);
    expect(world.state().more.toggles[5]).toMatchObject({ key: 'reduce_motion', on: true });
    expect(world.view.board.look.reduceMotion).toBe(true);

    world.dispatch({ type: 'setting', key: 'reduce_motion', on: false });
    expect(world.save.settings.reduceMotion).toBe(false);
    expect(world.state().look.reduceMotion).toBe(false);
    expect(world.analytics.last('settings_change')).toEqual({ key: 'reduce_motion', value: 'off' });
    expect(world.view.calls[world.view.calls.length - 1]).toBe(`look:${0xffbf5e}:false:false`);
  });

  it('a glass the player owns can be worn; one they do not own cannot', () => {
    const world = inMore({
      seed: (save) => {
        veteran(save);
        save.cosmetics.owned.push('rose');
      },
    });
    world.dispatch({ type: 'equip_glass', id: 'moon' });
    expect(world.save.cosmetics.equipped).toBe('amber');
    expect(world.analytics.count('settings_change')).toBe(0);

    world.dispatch({ type: 'equip_glass', id: 'rose' });
    expect(world.save.cosmetics.equipped).toBe('rose');
    expect(world.analytics.last('settings_change')).toEqual({ key: 'glass', value: 'rose' });
    expect(world.state().look.glassCss).toBe('#ff98a4');
    expect(world.view.calls[world.view.calls.length - 1]).toBe(`look:${0xff98a4}:false:false`);
    expect(world.state().more.glasses.find((glass) => glass.id === 'rose')).toMatchObject({ equipped: true });
    world.dispatch({ type: 'tab', tab: 'tonight' });
    expect(world.view.board.look.glass).toBe(0xff98a4);
  });

  it('the juice arm reaches the board', () => {
    const world = createWorld({ seed: veteran, tunables: { juice: 'minimal' } });
    expect(world.view.board.look.juice).toBe('minimal');
  });

  it('installing is offered only when the browser can, and thanked when done', async () => {
    const world = inMore();
    world.platform.offerInstall();
    expect(world.state().more.canInstall).toBe(true);
    world.platform.installable = false;
    world.dispatch({ type: 'install' });
    await world.settle();
    expect(world.state().toast?.text).toBe("Installed. Keeper's Light is on your home screen.");
    expect(world.state().more.canInstall).toBe(false);
  });

  it('the portal\'s mute is passed to the sound', () => {
    const world = inMore();
    world.platform.mute(true);
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: true, ambience: true, muted: true });
    world.dispatch({ type: 'setting', key: 'ambience', on: false });
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: true, ambience: false, muted: true });
  });

  it('a new version is announced by a toast that stays until it is answered', async () => {
    const world = inMore();
    const update = world.platform.offerUpdate();
    expect(world.state().toast).toMatchObject({ text: TOASTS.updateReady, action: { label: 'Reload' }, durationMs: 0 });
    // A passing toast goes first, and the notice is back when it has gone.
    world.dispatch({ type: 'share_game' });
    world.answer('primary');
    await world.settle();
    expect(world.state().toast?.text).toBe(TOASTS.copied);
    world.dispatch({ type: 'toast_dismiss' });
    expect(world.state().toast?.text).toBe(TOASTS.updateReady);
    world.dispatch({ type: 'tab', tab: 'tonight' });
    world.view.step(0);
    world.dispatch({ type: 'toast_action' });
    expect(update.applied).toBe(1);
    expect(world.state().toast).toBeNull();
    // The line drawn so far is written before the page reloads into the new version.
    expect(world.store.get('kl.save.v1')).toContain('"path":[1,0]');
  });
});

describe('erasing progress', () => {
  /** A player with progress who has changed every setting from its default and switched statistics off. */
  const particular = (save: SaveData, nowMs: number): void => {
    withDailies(4)(save);
    save.settings = {
      ...save.settings,
      sound: false,
      ambience: false,
      haptics: false,
      contrast: 'high',
      textSize: 'large',
      reduceMotion: true,
      analytics: false,
      reminders: { enabled: true, hour: 7, minute: 30 },
    };
    save.reminders = { promptedAt: nowMs - MS_PER_DAY, decision: 'accepted', lastNotifiedNight: TONIGHT - 1 };
    save.cosmetics.owned.push('rose');
    save.cosmetics.equipped = 'rose';
  };

  it('starts a brand-new player on a new first night, keeps what the player said about themselves, and reloads', () => {
    const world = createWorld({ seed: particular, variants: { juice: 'minimal' }, launch: { source: 'reddit' } });
    const oldPlayer = world.save.playerId;
    const settings = JSON.parse(JSON.stringify(world.save.settings)) as SaveData['settings'];
    const offer = { ...world.save.reminders };
    world.view.step(0);
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });

    // Everything done in the game is new.
    expect(world.save.playerId).not.toBe(oldPlayer);
    expect(world.save.ftue).toEqual({ done: false, boardsDone: 0, skipped: false, strandedTold: false });
    expect(world.save.daily.results).toEqual({});
    expect(world.save.daily.progress).toBeNull();
    expect(world.save.streak.current).toBe(0);
    expect(world.save.cosmetics).toEqual({ owned: ['amber'], equipped: 'amber' });
    expect(world.save.ab).toEqual({ juice: 'minimal' });

    // Everything the player told the game about themselves is as it was: no setting moved.
    expect(world.save.settings).toEqual(settings);
    expect(world.save.reminders).toEqual(offer);
    expect(world.save.firstSource).toBe('reddit');
    expect(world.state().more.toggles.map((toggle) => [toggle.key, toggle.on])).toEqual([
      ['sound', false],
      ['ambience', false],
      ['haptics', false],
      ['contrast', true],
      ['text_size', true],
      ['reduce_motion', true],
      ['analytics', false],
    ]);
    expect(world.state().look).toMatchObject({ highContrast: true, largeText: true, reduceMotion: true, glassCss: '#ffbf5e' });
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: false, ambience: false, muted: false });
    expect(world.haptics.configured[world.haptics.configured.length - 1]).toBe(false);
    // Statistics that were off are never switched on, not even for a moment.
    expect(world.analytics.enabled).not.toContain(true);
    // The reminder stays on, and now knows that no night is lit.
    expect(world.reminders.disabled).toBe(0);
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toEqual({ enabled: true, hour: 7, minute: 30, lastCompletedNight: null });

    // The event log is emptied, the new save is written, and only then does the page reload.
    expect(world.analytics.forgotten).toBe(1);
    expect(world.app.testApi().events()).toEqual([]);
    expect(JSON.parse(world.store.get(GAME.storage.save) ?? '{}')).toMatchObject({ playerId: world.save.playerId, ab: { juice: 'minimal' } });
    expect(world.port.reloads).toBe(1);

    // Where the browser will not reload, a correct first night is on screen all the same.
    const state = world.state();
    expect(state.bare).toBe(true);
    expect(state.tab).toBe('tonight');
    expect(state.sheet).toBeNull();
    expect(state.badges).toEqual([]);
    expect(world.view.board.run.level.id).toBe('ftue-1');
    expect(world.view.shown).toBe('board');
    expect(world.view.inputEnabled).toBe(true);
  });

  it('the page that follows belongs to the new player: first session, first night, an event log of its own', () => {
    const world = createWorld({ seed: particular, launch: { source: 'reddit' } });
    const oldPlayer = world.save.playerId;
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    const before = world.analytics.events.length;

    // The page closes as it reloads: nothing of that is reported for anyone.
    const next = world.reload();
    expect(world.analytics.events.length).toBe(before);
    expect(world.app.testApi().events()).toEqual([]);

    expect(next.save.playerId).not.toBe(oldPlayer);
    expect(next.state().bare).toBe(true);
    expect(next.view.loaded()).toEqual(['ftue-1']);
    expect(next.analytics.names()).toEqual(['load_time', 'session_start', 'ftue_step_1']);
    expect(next.analytics.last('session_start')).toMatchObject({ session_n: 1, days_since_install: 0, first_source: 'reddit' });
    expect(next.save.settings).toMatchObject({ sound: false, contrast: 'high', textSize: 'large', analytics: false });
    expect(next.analytics.enabled).toEqual([false]);
  });

  it('where the browser will not reload, the game goes on as the new player and reports again after a moment', () => {
    const world = createWorld({ seed: withDailies(4) });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.analytics.sessions).toEqual([1]);
    world.advance(2500);
    lightTonight(world);
    expect(world.analytics.of('level_start').map((props) => props.id)).toEqual(['ftue-1']);
    expect(world.app.testApi().events().map((event) => [event.name, event.session])).toEqual([
      ['level_start', 1],
      ['ftue_step_2', 1],
      ['level_complete', 1],
      ['ftue_step_3', 1],
    ]);
    world.app.pageHidden();
    expect(world.analytics.last('session_end')).toMatchObject({ levels_completed: 1, levels_started: 1 });
    const again = world.reload();
    expect(again.view.loaded()).toEqual(['ftue-2']);
  });

  it('where nothing is kept between page loads there is no reload to undo the settings: the page goes on as the new player', () => {
    const store = memoryStore(false);
    const world = createWorld({ seed: particular, store });
    const oldPlayer = world.save.playerId;
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });

    expect(world.port.reloads).toBe(0);
    expect(world.save.playerId).not.toBe(oldPlayer);
    expect(world.save.settings).toMatchObject({ sound: false, contrast: 'high', textSize: 'large', reduceMotion: true, analytics: false });
    expect(world.analytics.enabled).not.toContain(true);
    expect(world.analytics.forgotten).toBe(1);
    // No page load will count the new player's first session, so it is counted here, and reported from at once.
    expect(world.save.stats.sessions).toBe(1);
    expect(world.analytics.sessions).toEqual([1]);
    expect(world.app.testApi().events().map((event) => [event.name, event.session])).toEqual([['ftue_step_1', 1]]);
    expect(world.state().bare).toBe(true);
    expect(world.view.board.run.level.id).toBe('ftue-1');
  });

  it('is the player\'s wish even in a copy that another copy has saved over', () => {
    const first = createWorld({ seed: withDailies(4) });
    const second = first.twin();
    second.view.step(0);
    second.app.pageHidden();
    first.app.storageChanged(GAME.storage.save);
    expect(first.saves.isStale()).toBe(true);

    first.dispatch({ type: 'tab', tab: 'more' });
    first.dispatch({ type: 'erase_progress' });
    expect(first.saves.isStale()).toBe(false);
    expect(first.state().toast).toBeNull();
    expect(JSON.parse(first.store.get(GAME.storage.save) ?? '{}')).toMatchObject({ playerId: first.save.playerId, daily: { results: {} } });
    expect(first.port.reloads).toBe(1);
  });

  it('with the first night switched off, the page that follows lands on tonight\'s puzzle and says what happened, once', () => {
    const world = createWorld({ seed: withDailies(2), tunables: { ftue: { enabled: false } } });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.state().tab).toBe('tonight');
    expect(world.state().bare).toBe(false);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().journal.pages.map((page) => page.n)).toEqual([0]);
    // This page is on its way out: the words are left to the one that follows it.
    expect(world.port.reloads).toBe(1);
    expect(world.state().toast).toBeNull();

    const next = world.reload();
    expect(next.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    // Shown only where no first night follows, so it does not promise one.
    expect(next.state().toast).toMatchObject({ text: 'Progress erased. The game starts over from here.', action: null });
    expect(next.state().toast?.durationMs).toBeGreaterThan(0);

    // Once: the page after that has nothing to say, whether or not the words were put away.
    const later = next.reload();
    expect(later.state().toast).toBeNull();
  });

  it('where no page load follows, the page that erased says so itself', () => {
    const world = createWorld({ seed: withDailies(2), tunables: { ftue: { enabled: false } }, store: memoryStore(false) });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.port.reloads).toBe(0);
    expect(world.state().toast).toMatchObject({ text: TOASTS.erased, action: null });
  });

  it('a new first night is its own confirmation: no word during it, none after it', () => {
    const world = createWorld({ seed: withDailies(2) });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });

    const next = world.reload();
    expect(next.state().bare).toBe(true);
    expect(next.state().toast).toBeNull();
    playFirstNight(next);
    next.press('first_night_later');
    expect(next.state().bare).toBe(false);
    expect(next.state().tab).toBe('island');
    expect(next.state().toast).toBeNull();
    expect(next.reload().state().toast).toBeNull();
  });

  it('an ordinary page load says nothing of the kind', () => {
    const world = createWorld({ seed: withDailies(2), tunables: { ftue: { enabled: false } } });
    expect(world.state().toast).toBeNull();
    expect(world.reload().state().toast).toBeNull();
  });

  it('what a statistics service kept in the browser goes too, also what the closing page wrote after the erase', () => {
    const store = memoryStore();
    const sdkEntries = (): string[] => Array.from(store.values.keys()).filter((key) => key.startsWith('GA::made-up-key::'));
    const world = createWorld({ seed: withDailies(2), store });
    store.values.set('GA::made-up-key::session_num', '7');
    store.values.set('GA::made-up-key::ga_event_store', '[{"category":"design"}]');
    store.values.set('another.app', 'not ours');
    // Another game served from the same origin, with GameAnalytics under its own key.
    store.values.set('GA::another-game::session_num', '3');
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(sdkEntries()).toEqual([]);

    // The service's code in the page that is closing writes once more, as the old player.
    store.values.set('GA::made-up-key::session_num', '7');
    const next = world.reload();
    expect(sdkEntries()).toEqual([]);
    // Nothing but those entries was removed.
    expect(store.values.get('another.app')).toBe('not ours');
    expect(store.values.get('GA::another-game::session_num')).toBe('3');
    expect(JSON.parse(store.get(GAME.storage.save) ?? '{}')).toMatchObject({ playerId: next.save.playerId });
    expect(store.get(GAME.storage.remoteConfig)).toBe(world.store.get(GAME.storage.remoteConfig));

    // What is stored for the new player from here on stays, on this page load and on the next.
    store.values.set('GA::made-up-key::session_num', '1');
    next.reload();
    expect(store.values.get('GA::made-up-key::session_num')).toBe('1');
  });
});
