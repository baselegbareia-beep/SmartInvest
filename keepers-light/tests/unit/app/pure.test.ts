import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allowedBy, withoutChallenge, withoutLaunchSource } from '../../../src/app/browserPort';
import { dailyNightOf, toastDurationMs } from '../../../src/app/controller';
import {
  lessonWords,
  levelRef,
  mechanicsLabel,
  privacyLines,
  progressPct,
  refusalCaption,
  seconds,
  streakChipVM,
  type PrivacyInput,
} from '../../../src/app/viewModels';
import { GAME } from '../../../src/config/game';
import { count, MORE, ordinal, resultSummary } from '../../../src/content/strings';
import { LevelRun } from '../../../src/core/run';
import { bridgeBoard, createWorld, mirrorBoard, mirrorFogBoard, playFirstNight, pondBoard, rowBoard, skipInterlude, TONIGHT } from './helpers';

describe('the address after a challenge link is read', () => {
  it('loses the invitation and keeps everything else', () => {
    expect(withoutChallenge('#watch-abc-1-x-s')).toBe('');
    expect(withoutChallenge('#debug&watch-abc-1-x-s')).toBe('#debug');
    expect(withoutChallenge('#watch-abc-1-x-s&debug')).toBe('#debug');
    expect(withoutChallenge('#debug,watch-abc-1-x-s,e2e')).toBe('#debug,e2e');
    expect(withoutChallenge('#debug')).toBe('#debug');
    expect(withoutChallenge('')).toBe('');
    expect(withoutChallenge('#')).toBe('');
  });
});

describe('a feature the host of the page can withhold (clipboard, the system share sheet)', () => {
  const policy = (known: string[], allowed: string[]) => {
    const asked: string[] = [];
    return {
      asked,
      features: () => known,
      allowsFeature: (feature: string) => {
        asked.push(feature);
        return allowed.includes(feature);
      },
    };
  };

  it('is allowed where the browser has no policy to ask', () => {
    expect(allowedBy(undefined, 'web-share')).toBe(true);
    expect(allowedBy(null, 'clipboard-write')).toBe(true);
  });

  it('follows the policy for a feature the browser knows', () => {
    expect(allowedBy(policy(['web-share', 'clipboard-write'], ['web-share']), 'web-share')).toBe(true);
    expect(allowedBy(policy(['web-share', 'clipboard-write'], ['web-share']), 'clipboard-write')).toBe(false);
  });

  it('is not withheld by a browser that has never heard of it, and that browser is not even asked', () => {
    const unknown = policy(['clipboard-write'], []);
    expect(allowedBy(unknown, 'web-share')).toBe(true);
    expect(unknown.asked).toEqual([]);
  });

  it('asks a policy that cannot list what it knows', () => {
    expect(allowedBy({ allowsFeature: () => false }, 'web-share')).toBe(false);
    expect(allowedBy({ allowsFeature: () => true }, 'web-share')).toBe(true);
  });
});

describe('the address after the visit has been counted', () => {
  it('loses every parameter that says where the visit came from', () => {
    expect(withoutLaunchSource('?source=notification')).toBe('');
    expect(withoutLaunchSource('?utm_source=newsletter')).toBe('');
    expect(withoutLaunchSource('?ref=reddit')).toBe('');
    expect(withoutLaunchSource('?source=share_daily&utm_source=x&ref=y')).toBe('');
    expect(withoutLaunchSource('?source')).toBe('');
  });

  it('keeps everything else, in its order and as it was written', () => {
    expect(withoutLaunchSource('?e2e=1&source=reddit&debug')).toBe('?e2e=1&debug');
    expect(withoutLaunchSource('?a=b%20c&ref=x&z=%E2%9C%93+1')).toBe('?a=b%20c&z=%E2%9C%93+1');
    expect(withoutLaunchSource('?resource=1&sources=2&referrer=3')).toBe('?resource=1&sources=2&referrer=3');
    expect(withoutLaunchSource('?e2e=1')).toBe('?e2e=1');
    expect(withoutLaunchSource('')).toBe('');
    expect(withoutLaunchSource('?')).toBe('');
  });

  it('reads a parameter name the way the browser does', () => {
    // An encoded name is still the name, and a name that cannot be decoded is nobody's source.
    expect(withoutLaunchSource('?%73ource=reddit&keep=1')).toBe('?keep=1');
    expect(withoutLaunchSource('?%E0%A4%A=1&source=x')).toBe('?%E0%A4%A=1');
  });
});

describe('small rules of the controller', () => {
  it('reads the night out of a daily level id and out of nothing else', () => {
    expect(dailyNightOf('daily-12')).toBe(12);
    expect(dailyNightOf('daily-0')).toBe(0);
    expect(dailyNightOf('watch-12')).toBeNull();
    expect(dailyNightOf('daily-12b')).toBeNull();
    expect(dailyNightOf('ftue-1')).toBeNull();
  });

  it('gives a toast time to be read, in proportion to its length, within limits', () => {
    expect(toastDurationMs('')).toBe(3200);
    expect(toastDurationMs('Copied.')).toBe(3200 + 7 * 45);
    expect(toastDurationMs('x'.repeat(1000))).toBe(9000);
  });
});

describe('small words', () => {
  it('counts in words up to the length of a chapter, then in figures', () => {
    expect(ordinal(1)).toBe('first');
    expect(ordinal(28)).toBe('twenty-eighth');
    expect([29, 31, 32, 33, 111, 112, 113, 121].map(ordinal)).toEqual(['29th', '31st', '32nd', '33rd', '111th', '112th', '113th', '121st']);
  });

  it('agrees a noun with its number', () => {
    expect(count(1, 'try', 'tries')).toBe('1 try');
    expect(count(0, 'try', 'tries')).toBe('0 tries');
    expect(count(3, 'try', 'tries')).toBe('3 tries');
  });

  it('sums a result up in one plain line', () => {
    expect(resultSummary({ attempts: 1, undos: 0, hints: 0 })).toBe('First try · clean line');
    expect(resultSummary({ attempts: 3, undos: 2, hints: 0 })).toBe('3 tries · 2 steps back');
    expect(resultSummary({ attempts: 2, undos: 1, hints: 1 })).toBe('2 tries · 1 step back · 1 hint');
    expect(resultSummary({ attempts: 1, undos: 0, hints: 2 })).toBe('First try · 2 hints');
  });
});

describe('view models', () => {
  it('describes a level for the level events', () => {
    expect(levelRef('daily', 'daily-3', pondBoard('daily-3'))).toEqual({
      mode: 'daily',
      id: 'daily-3',
      difficulty: 10,
      tier: 'easy',
      seed: 7,
      cells: 6,
      mechanics: 'base',
    });
    expect(mechanicsLabel(mirrorFogBoard('m'))).toBe('fog+mirror');
    expect(mechanicsLabel(bridgeBoard('b'))).toBe('bridge');
  });

  it("words a lesson island: its line in the header, and the mechanic's teach line as its caption (H19)", () => {
    expect(lessonWords('mirror')).toEqual({
      subtitle: 'A small island first · Mirrors',
      caption: 'A mirror turns your line: leave it by the side it reflects you to.',
    });
    expect(lessonWords('fog')).toEqual({
      subtitle: 'A small island first · Fog',
      caption: 'Fog: you cannot step into it. A lit lantern clears the fog around it.',
    });
    expect(lessonWords('bridge')).toEqual({
      subtitle: 'A small island first · Bridges',
      caption: 'A bridge is crossed straight: on at one end, off at the other.',
    });
  });

  it('rounds time to a tenth of a second and progress to a whole per cent', () => {
    expect(seconds(1249)).toBe(1.2);
    expect(seconds(1250)).toBe(1.3);
    expect(seconds(-5)).toBe(0);
    const run = new LevelRun(rowBoard('r'));
    expect(progressPct(run)).toBe(0);
    run.step(1);
    expect(progressPct(run)).toBe(50);
    run.step(2);
    expect(progressPct(run)).toBe(100);
  });

  it('explains only the refusals that need words', () => {
    expect(refusalCaption('mirror', 2)).toBe('A mirror turns the line. From here it goes down.');
    expect(refusalCaption('mirror', null)).toBe('A mirror turns the line. It cannot go straight on.');
    expect(refusalCaption('bridge_exit', 1)).toBe('A bridge is crossed straight on. From here the line goes to the right.');
    expect(refusalCaption('bridge_exit', null)).toBe('A bridge is crossed straight on, end to end.');
    expect(refusalCaption('bridge_side', null)).toBe('A bridge can only be stepped onto from one of its ends.');
    expect(refusalCaption('fog', null)).toBe('Fog. Light the lantern beside it first.');
    expect(refusalCaption('visited', null)).toBeNull();
    expect(refusalCaption('far', null)).toBeNull();
    expect(refusalCaption('sea', null)).toBeNull();
  });

  it('words the streak chip for a live, a resting, an ended and a first streak', () => {
    expect(streakChipVM({ current: 5, best: 9, lastNight: 3, freezes: 1, broken: null })).toMatchObject({ nights: 5, cold: false });
    expect(streakChipVM({ current: 0, best: 9, lastNight: 3, freezes: 0, broken: { previous: 9, noticedOnNight: 5 } })).toMatchObject({ nights: 0, cold: true });
    const ended = streakChipVM({ current: 0, best: 9, lastNight: 3, freezes: 0, broken: null });
    const none = streakChipVM({ current: 0, best: 0, lastNight: null, freezes: 0, broken: null });
    expect(ended.cold && none.cold).toBe(true);
    expect(ended.detail).not.toBe(none.detail);
  });

});

describe('the privacy note', () => {
  const copy = (over: Partial<PrivacyInput> = {}): PrivacyInput => ({
    remoteSinks: [],
    statisticsOn: true,
    fetchesFile: false,
    capability: 'best_effort',
    portal: false,
    ...over,
  });

  it('a copy built without a statistics service says that nothing is sent, whatever the switch says', () => {
    const lines = [MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyReminders, MORE.privacyNothingForSale];
    expect(privacyLines(copy())).toEqual(lines);
    expect(privacyLines(copy({ statisticsOn: false }))).toEqual(lines);
  });

  it('a copy that sends statistics says what they hold, that nothing about the device goes with them, and how to stop them', () => {
    const lines = privacyLines(copy({ remoteSinks: ['posthog'] }));
    expect(lines).toEqual([
      MORE.privacyDevice,
      `${MORE.privacyStatistics} ${MORE.privacyNoDeviceFacts}`,
      MORE.privacyAddress,
      MORE.privacySwitch,
      MORE.privacyReminders,
      MORE.privacyNothingForSale,
    ]);
    const text = lines.join(' ');
    expect(text).toContain('the kind of link that opened the game');
    expect(text).toContain('a random number that stands for this copy of the game');
    // The game's own fields that are not counts of play are named too.
    expect(text).toContain('how long it took to load, any error it ran into, and whether it is installed and can show reminders here');
    expect(text).toContain('No description of your device or browser is added: no model, no system version, no screen size, no language.');
    expect(text).toContain('Never a name, a contact or a location.');
    expect(text).toContain('internet address');
    expect(text).toContain('Global Privacy Control or Do Not Track');
    // The old sentence said the opposite of what this service is sent.
    expect(text).not.toMatch(/With them go the kind of device|time zone/);
    expect(lines).not.toContain(MORE.privacyNothingSent);
  });

  it('with the switch off the same text stands, and one sentence says they are off now', () => {
    const on = privacyLines(copy({ remoteSinks: ['posthog'] }));
    const off = privacyLines(copy({ remoteSinks: ['posthog'], statisticsOn: false }));
    expect(off).toEqual([...on.slice(0, 4), MORE.privacyOffNow, ...on.slice(4)]);
    expect(MORE.privacyOffNow).toBe('They are switched off now, so nothing is sent.');
  });

  it('a copy whose statistics service adds facts about the device names them', () => {
    for (const remoteSinks of [['gameanalytics'], ['posthog', 'gameanalytics']]) {
      const lines = privacyLines(copy({ remoteSinks }));
      expect(lines[1]).toBe(`${MORE.privacyStatistics} ${MORE.privacyDeviceFacts}`);
      expect(lines[1]).toContain('the browser and system version, the kind and make of the device and the kind of connection');
      expect(lines[1]).toContain('Never a name, a contact or a location.');
      expect(lines.join(' ')).not.toContain('No description of your device or browser is added');
    }
  });

  it('a copy that fetches its settings file says so, with or without statistics', () => {
    expect(privacyLines(copy({ fetchesFile: true }))).toEqual([
      MORE.privacyDevice,
      MORE.privacyNothingSent,
      MORE.privacySettingsFile,
      MORE.privacyReminders,
      MORE.privacyNothingForSale,
    ]);
    expect(privacyLines(copy({ fetchesFile: true, remoteSinks: ['posthog'] }))[4]).toBe(MORE.privacySettingsFile);
    // The file may live on any static host, so the sentence must not say where it comes from.
    expect(MORE.privacySettingsFile).toBe('The game also fetches a small settings file of its own and sends nothing with it.');
  });

  it('inside a portal, a copy without a statistics service says what the game itself does not send, and what it tells the portal', () => {
    for (const statisticsOn of [true, false]) {
      expect(privacyLines(copy({ portal: true, statisticsOn }))).toEqual([
        MORE.privacyDevicePortal,
        MORE.privacyNothingSentByGame,
        MORE.privacyPortal,
        MORE.privacyReminders,
        MORE.privacyNothingForSale,
      ]);
    }
    // "Nothing at all" would not be true beside the portal's own code.
    expect(privacyLines(copy({ portal: true })).join(' ')).not.toMatch(/nothing at all/i);
    expect(MORE.privacyNothingSentByGame).toBe(
      'The game itself sends no statistics from this copy. Whatever the switch above says, every count the game keeps stays in this browser.',
    );
  });

  it('inside a portal, a copy that sends statistics says all it says elsewhere, and then what it tells the portal', () => {
    const outside = privacyLines(copy({ remoteSinks: ['posthog'] }));
    const inside = privacyLines(copy({ remoteSinks: ['posthog'], portal: true }));
    expect(inside).toEqual([MORE.privacyDevicePortal, ...outside.slice(1, 4), MORE.privacyPortal, ...outside.slice(4)]);
    expect(inside).not.toContain(MORE.privacyNothingSentByGame);
    // Switched off, the sentence that says so stays with the statistics, before the portal.
    const off = privacyLines(copy({ remoteSinks: ['posthog'], portal: true, statisticsOn: false }));
    expect(off.slice(3, 6)).toEqual([MORE.privacySwitch, MORE.privacyOffNow, MORE.privacyPortal]);
    // The settings file comes after it, as it comes after the statistics elsewhere.
    expect(privacyLines(copy({ portal: true, fetchesFile: true })).slice(2, 4)).toEqual([MORE.privacyPortal, MORE.privacySettingsFile]);
  });

  it('outside a portal nothing is said of one, with or without statistics', () => {
    for (const remoteSinks of [[], ['posthog'], ['gameanalytics']]) {
      const lines = privacyLines(copy({ remoteSinks }));
      expect(lines).not.toContain(MORE.privacyPortal);
      expect(lines).not.toContain(MORE.privacyNothingSentByGame);
      expect(lines.join(' ')).not.toMatch(/portal/i);
    }
  });

  it('names everything the game hands to the portal', () => {
    // Loading and play, the two moments it calls happy, and what goes with a request for a link:
    // the hooks and parameters of src/services/platform/crazygames.ts, in plain words.
    expect(MORE.privacyPortal).toBe(
      "You are playing inside a games portal. The portal runs code of its own on this page. The game tells it when the game starts loading and when it has loaded, when an island is being played, and when tonight's island is lit or a rare lantern's glass is won. It asks the portal for the links you can send to a friend and tells it what each is for: the kind of share and, for a challenge, the island. What the portal itself collects or keeps is described in its privacy policy.",
    );
  });

  it('inside a portal promises only what the game itself does with progress; elsewhere the sentence stands word for word', () => {
    expect(MORE.privacyDevicePortal).toBe('The game has no accounts. It keeps your progress in this browser and sends it nowhere itself.');
    expect(MORE.privacyDevice).toBe('There are no accounts. Your progress stays on this device and is never sent anywhere.');
    for (const remoteSinks of [[], ['posthog'], ['gameanalytics']]) {
      for (const statisticsOn of [true, false]) {
        const inside = privacyLines(copy({ remoteSinks, statisticsOn, portal: true, fetchesFile: true }));
        expect(inside[0]).toBe(MORE.privacyDevicePortal);
        expect(inside).not.toContain(MORE.privacyDevice);
        expect(inside.join(' ')).not.toMatch(/never sent anywhere/);
        const outside = privacyLines(copy({ remoteSinks, statisticsOn, fetchesFile: true }));
        expect(outside[0]).toBe(MORE.privacyDevice);
        expect(outside).not.toContain(MORE.privacyDevicePortal);
      }
    }
  });

  it('says "island", never "board", for what is counted', () => {
    expect(MORE.privacyStatistics).toContain('which islands were started and finished');
    for (const portal of [true, false]) {
      for (const remoteSinks of [[], ['posthog'], ['gameanalytics']]) {
        expect(privacyLines(copy({ remoteSinks, portal, fetchesFile: true })).join(' ')).not.toMatch(/board/i);
      }
    }
  });

  it('speaks of reminders only where there are some, and of the calendar where that is all there is', () => {
    const none = privacyLines(copy({ capability: 'none' }));
    expect(none).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyNothingForSale]);
    expect(none.join(' ')).not.toMatch(/remind|calendar/i);

    const calendar = privacyLines(copy({ capability: 'calendar' }));
    expect(calendar).toEqual([MORE.privacyDevice, MORE.privacyNothingSent, MORE.privacyCalendar, MORE.privacyNothingForSale]);
    expect(calendar).not.toContain(MORE.privacyReminders);
    expect(privacyLines(copy({ capability: 'exact' }))).toContain(MORE.privacyReminders);
  });
});

describe('wording', () => {
  /** Every string anywhere inside a published state. */
  const texts = (value: unknown, found: string[] = []): string[] => {
    if (typeof value === 'string') found.push(value);
    else if (Array.isArray(value)) for (const item of value) texts(item, found);
    else if (value !== null && typeof value === 'object') for (const item of Object.values(value)) texts(item, found);
    return found;
  };

  it('the strings file holds no exclamation mark and none of the words that push', () => {
    const source = readFileSync(new URL('../../../src/content/strings.ts', import.meta.url), 'utf8');
    const prose = source.replace(/House style:[^*]*\*[^/]*/, '');
    expect(prose).not.toContain('!');
    expect(prose).not.toMatch(/\b(hurry|last chance|don't miss|do not miss|only today|limited|buy|purchase|premium|expires?|running out)\b/i);
  });

  it('nothing a player is shown across a first night, a daily, a Night Watch and every tab shouts', async () => {
    const world = createWorld({ prepare: (fakes) => (fakes.levels.dailies[TONIGHT] = mirrorBoard(`daily-${TONIGHT}`)) });
    playFirstNight(world);
    world.press('first_night_next');
    // The small island for mirrors comes first, then tonight's puzzle.
    world.view.step(1);
    world.press('hint');
    world.view.light();
    expect(world.view.loaded().slice(-2)).toEqual([`daily-${GAME.mechanicDebutNight.mirror}`, `daily-${TONIGHT}`]);
    world.view.step(1);
    world.press('hint');
    world.view.light();
    // Tonight's house on the island, then the sheet.
    expect(world.state().interlude?.text.length).toBeGreaterThan(0);
    skipInterlude(world);
    expect(world.sheet('daily_done').title.length).toBeGreaterThan(0);
    // The share sheet, with copying refused once so that its note is among the words, then allowed.
    world.port.copyAnswer = false;
    world.answer('secondary');
    world.answer('primary');
    await world.settle();
    expect(world.sheet('share').note).not.toBeNull();
    world.port.copyAnswer = true;
    world.answer('primary');
    await world.settle();
    world.answer('primary');
    world.dispatch({ type: 'tab', tab: 'watch' });
    await world.settle();
    world.view.light();
    for (const tab of ['journal', 'island', 'more'] as const) world.dispatch({ type: 'tab', tab });

    const shown = new Set(world.states.flatMap((state) => texts(state)));
    expect(shown.size).toBeGreaterThan(60);
    expect([...shown].filter((text) => text.includes('!'))).toEqual([]);
  });
});
