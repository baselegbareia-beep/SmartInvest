import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { withoutChallenge } from '../../../src/app/browserPort';
import { dailyNightOf, toastDurationMs } from '../../../src/app/controller';
import { levelRef, mechanicsLabel, progressPct, refusalCaption, seconds, sendsStatistics, streakChipVM } from '../../../src/app/viewModels';
import { count, ordinal, resultSummary } from '../../../src/content/strings';
import { LevelRun } from '../../../src/core/run';
import { bridgeBoard, createWorld, mirrorBoard, mirrorFogBoard, playFirstNight, pondBoard, rowBoard, TONIGHT } from './helpers';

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

  it('knows which analytics sinks leave the device', () => {
    expect(sendsStatistics(['local'])).toBe(false);
    expect(sendsStatistics(['local', 'console'])).toBe(false);
    expect(sendsStatistics(['local', 'posthog'])).toBe(true);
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
    world.answer('primary');
    world.answer('primary');
    world.view.step(2);
    world.press('hint');
    world.view.light();
    world.answer('secondary');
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
