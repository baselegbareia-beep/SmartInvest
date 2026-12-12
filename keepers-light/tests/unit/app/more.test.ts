import { describe, expect, it } from 'vitest';
import { MS_PER_DAY } from '../../../src/config/game';
import { ISLAND, JOURNAL, MORE, PROLOGUE_SHEET, REMINDER, TOASTS } from '../../../src/content/strings';
import type { SaveData } from '../../../src/contracts/save';
import { nightStartMs } from '../../../src/meta/calendar';
import { createWorld, playFirstNight, TONIGHT, veteran, type World, type WorldOptions } from './helpers';

/** `count` dailies lit on the nights before tonight. */
function withDailies(count: number): (save: SaveData) => void {
  return (save) => {
    veteran(save);
    for (let i = count; i >= 1; i--) {
      const night = TONIGHT - i;
      save.daily.results[String(night)] = {
        night,
        stars: i === 1 ? 2 : 3,
        attempts: i === 1 ? 3 : 1,
        undos: 0,
        hints: 0,
        timeMs: 9000,
        lanterns: 2,
        cells: 6,
        completedAt: nightStartMs(night) + 5000,
      };
    }
    save.chapter.pages = count;
    save.chapter.houses = count;
    save.chapter.read = [0];
    save.streak = { current: count, best: count, lastNight: TONIGHT - 1, freezes: 2, broken: null };
  };
}

/** Light tonight's puzzle and answer "Done for today": the reminder offer follows when it is due. */
function toReminderOffer(options: WorldOptions = {}): World {
  const world = createWorld({ seed: withDailies(2), ...options });
  world.view.light();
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
      body: REMINDER.body,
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

  it('is not made before three dailies are lit', () => {
    const world = createWorld({ seed: withDailies(1) });
    world.view.light();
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
    world.answer('primary', '21:15');
    expect(world.port.downloads).toEqual(['keepers-light-reminder.ics']);
    expect(world.reminders.files).toEqual([{ hour: 21, minute: 15 }]);
    await world.settle();
    expect(world.save.settings.reminders).toEqual({ enabled: true, hour: 21, minute: 15 });
    expect(world.analytics.last('notif_prompt_accepted')).toEqual({ hour: 21, capability: 'calendar' });
    expect(world.state().toast?.text).toBe(TOASTS.calendarSaved);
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
    expect(world.state().more.reminder).toMatchObject({ capability: 'calendar', note: REMINDER.settingsNote('calendar') });
    world.dispatch({ type: 'reminder_calendar' });
    expect(world.port.downloads).toEqual(['keepers-light-reminder.ics']);
    await world.settle();
    expect(world.state().toast?.text).toBe(TOASTS.calendarSaved);
  });

  it('are not offered at all where nothing can be done', () => {
    const world = inMore({ prepare: (fakes) => (fakes.reminders.means = 'none') });
    expect(world.state().more.reminder).toBeNull();
  });
});

describe('wellbeing', () => {
  const surveyDue = (save: SaveData, nowMs: number): void => {
    withDailies(5)(save);
    save.createdAt = nowMs - 40 * MS_PER_DAY;
  };
  const toSurvey = (): World => {
    const world = createWorld({ seed: surveyDue, prepare: (fakes) => (fakes.reminders.means = 'none') });
    world.view.light();
    world.answer('primary');
    return world;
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

  it('after "No" it points to what can be switched off, without arguing', () => {
    const world = toSurvey();
    world.answer('primary', 'no');
    expect(world.analytics.last('wellbeing_survey')).toEqual({ answer: 'no' });
    expect(world.state().toast?.text).toBe(TOASTS.surveyNo);
    expect(TOASTS.surveyNo).toContain('More');
  });

  it('skipping is recorded as shown, with no answer and no toast', () => {
    const world = toSurvey();
    world.answer('dismiss');
    expect(world.analytics.last('wellbeing_survey')).toEqual({ answer: 'skipped' });
    expect(world.save.wellbeing.answers).toEqual([]);
    expect(world.save.wellbeing.lastSurveyAt).toBe(world.clock.now());
    expect(world.state().toast).toBeNull();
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
    const world = createWorld({ seed: veteran });
    world.view.step(0);
    world.dispatch({ type: 'tab', tab: 'journal' });
    world.advance(20_000);
    expect(world.view.run.activeMs).toBe(0);
    expect(world.save.stats.playMs).toBeGreaterThan(0);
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
    world.view.light();
    world.answer('primary');
    world.answer('dismiss');
    expect(world.state().badges).toEqual(['journal', 'island']);
    world.dispatch({ type: 'tab', tab: 'journal' });
    const journal = world.state().journal;
    expect(world.state().badges).toEqual(['island']);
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

  it('the prologue read on the first-night sheet counts as read', () => {
    const world = createWorld();
    playFirstNight(world);
    world.dispatch({ type: 'page_read', id: 'prologue', readMs: 3000, expanded: false, source: 'reward' });
    world.answer('primary');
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

  it('the first night ends without a promise of pages', () => {
    const world = createWorld(lantern);
    playFirstNight(world);
    const sheet = world.sheet('prologue');
    expect(sheet.page).toEqual({ n: 0, label: PROLOGUE_SHEET.plainLabel, short: PROLOGUE_SHEET.plainText, more: '', fresh: false });
    expect(sheet.page.short).not.toMatch(/page|journal/i);
  });

  it('a lit daily lights a house and opens no page', () => {
    const world = createWorld({ seed: veteran, ...lantern });
    world.view.light();
    const sheet = world.sheet('daily_done');
    expect(sheet.page).toBeNull();
    expect(sheet.houseLine).toBe('The first house on Skerry Wick is lit.');
    expect(world.state().badges).toEqual(['island']);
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
  it('shows the houses lit, and lights the newest one only on the first visit after it', () => {
    const world = createWorld({ seed: withDailies(2) });
    world.view.light();
    world.answer('primary');
    world.answer('dismiss');
    world.dispatch({ type: 'tab', tab: 'island' });
    expect(world.view.shown).toBe('island');
    expect(world.analytics.last('map_view')).toEqual({ houses_lit: 3 });
    expect(world.view.island).toEqual({
      lit: 3,
      total: 28,
      glass: 0xffbf5e,
      justLit: 3,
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
    expect(more.howToPlay).toEqual([...MORE.howToPlay, MORE.keyboard]);
    expect(more.privacy).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyReminders, MORE.privacyNothingForSale]);
    expect(more.credits.join(' ')).toMatch(/Phaser 4.*lit-html.*Fraunces and Figtree.*SIL Open Font License/);
    expect(more.credits.join(' ')).toContain('no image files and no audio files');
    expect(more.version).toBe('Version 0.1.0');
    expect(world.state().header.subtitle).toBe('Collection and settings');
  });

  it('explains what statistics contain when a copy really sends them', () => {
    const world = inMore({ prepare: (fakes) => (fakes.analytics.sinkNames = ['local', 'console', 'posthog']) });
    expect(world.state().more.privacy).toEqual([
      MORE.privacyDevice,
      MORE.privacyStatistics,
      MORE.privacySwitch,
      MORE.privacyReminders,
      MORE.privacyNothingForSale,
    ]);
    expect(MORE.privacySwitch).toContain('Global Privacy Control');
  });

  it('adds one rule line per mechanic the player has met', () => {
    const world = inMore({
      seed: (save) => {
        veteran(save);
        save.discoveries.fog = 1;
      },
    });
    expect(world.state().more.howToPlay).toHaveLength(MORE.howToPlay.length + 2);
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

  it('switching statistics off stops them before the change itself is reported', () => {
    const world = inMore();
    world.dispatch({ type: 'setting', key: 'analytics', on: false });
    expect(world.save.settings.analytics).toBe(false);
    expect(world.analytics.enabled).toEqual([true, false]);
    expect(world.analytics.last('settings_change')).toEqual({ key: 'analytics', value: 'off' });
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
  it('starts a brand-new player on a new first night, with default settings and no reminder', async () => {
    const world = createWorld({
      seed: (save) => {
        withDailies(4)(save);
        save.settings.sound = false;
        save.settings.contrast = 'high';
        save.settings.reminders.enabled = true;
        save.cosmetics.owned.push('rose');
        save.cosmetics.equipped = 'rose';
      },
      variants: { juice: 'minimal' },
    });
    const oldPlayer = world.save.playerId;
    world.view.step(0);
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    await world.settle();

    const state = world.state();
    expect(state.bare).toBe(true);
    expect(state.tab).toBe('tonight');
    expect(state.sheet).toBeNull();
    expect(state.badges).toEqual([]);
    expect(world.view.board.run.level.id).toBe('ftue-1');
    expect(world.view.shown).toBe('board');
    expect(world.view.inputEnabled).toBe(true);
    expect(world.save.playerId).not.toBe(oldPlayer);
    expect(world.save.ftue).toMatchObject({ done: false, boardsDone: 0 });
    expect(world.save.daily.results).toEqual({});
    expect(world.save.streak.current).toBe(0);
    expect(world.save.settings).toMatchObject({ sound: true, contrast: 'normal' });
    expect(world.save.settings.reminders.enabled).toBe(false);
    expect(world.save.cosmetics).toEqual({ owned: ['amber'], equipped: 'amber' });
    expect(world.save.ab).toEqual({ juice: 'minimal' });
    expect(world.save.stats.sessions).toBe(1);
    expect(state.look).toMatchObject({ highContrast: false, glassCss: '#ffbf5e' });
    expect(world.sfx.configured[world.sfx.configured.length - 1]).toEqual({ sound: true, ambience: true, muted: false });
    expect(world.reminders.disabled).toBe(1);
    expect(world.reminders.synced[world.reminders.synced.length - 1]).toMatchObject({ enabled: false, lastCompletedNight: null });

    // The first night plays again from its first board, and the new save is what a reload finds.
    world.view.light();
    expect(world.analytics.of('level_start').filter((props) => props.id === 'ftue-1')).toHaveLength(1);
    const again = world.reload();
    expect(again.view.loaded()).toEqual(['ftue-2']);
  });

  it('with the first night switched off, lands on tonight\'s puzzle and says what happened', () => {
    const world = createWorld({ seed: withDailies(2), tunables: { ftue: { enabled: false } } });
    world.dispatch({ type: 'tab', tab: 'more' });
    world.dispatch({ type: 'erase_progress' });
    expect(world.state().tab).toBe('tonight');
    expect(world.state().bare).toBe(false);
    expect(world.view.board.run.level.id).toBe(`daily-${TONIGHT}`);
    expect(world.state().toast?.text).toBe(TOASTS.erased);
    expect(world.state().journal.pages.map((page) => page.n)).toEqual([0]);
  });
});
