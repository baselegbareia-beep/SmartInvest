import { describe, expect, it } from 'vitest';
import { DEFAULT_TUNABLES } from '../../../src/config/tunables';
import { addPlayTime, recordDaily, recordWatchSolved } from '../../../src/meta/progress';
import { newSave } from '../../../src/meta/save';
import { nightsText, statRows } from '../../../src/meta/stats';
import { reconcileStreak } from '../../../src/meta/streak';
import { DAY, HOUR, MINUTE, seededRandom } from './helpers';

const NOW = Date.UTC(2026, 11, 12, 20, 0);

function played() {
  const save = newSave(NOW - 10 * DAY, seededRandom(3));
  for (let night = 1; night <= 4; night++) {
    const nowMs = NOW - (4 - night) * DAY;
    recordDaily(
      save,
      { night, stars: night === 2 ? 1 : 3, attempts: 1, undos: 0, hints: night === 2 ? 2 : 0, timeMs: 30_000, lanterns: 3, cells: 16, path: [0, 1], nowMs },
      DEFAULT_TUNABLES.streak,
    );
    addPlayTime(save, 20 * MINUTE, nowMs);
  }
  recordWatchSolved(save, { stars: 3, undos: 0, hints: 1, rareGlassId: null, tonight: 4, ownRun: true });
  recordWatchSolved(save, { stars: 2, undos: 1, hints: 0, rareGlassId: null, tonight: 4, ownRun: true });
  addPlayTime(save, 5 * MINUTE + 30_000, NOW);
  return save;
}

describe('statRows', () => {
  it('a new player sees every row, with zeros', () => {
    expect(statRows(newSave(NOW, seededRandom(1)), NOW, true)).toEqual([
      { label: 'Nights lit', value: '0', highlight: false },
      { label: 'Current streak', value: '0 nights', highlight: false },
      { label: 'Best streak', value: '0 nights', highlight: true },
      { label: 'Clean lines', value: '0', highlight: false },
      { label: 'Night Watch islands', value: '0', highlight: false },
      { label: 'Hints used', value: '0', highlight: false },
      { label: 'Nights played', value: '0', highlight: false },
      { label: 'Play time tonight', value: '0 s', highlight: false },
      { label: 'Play time in all', value: '0 s', highlight: false },
    ]);
  });

  it('shows what was played', () => {
    expect(statRows(played(), NOW, true)).toEqual([
      { label: 'Nights lit', value: '4', highlight: false },
      { label: 'Current streak', value: '4 nights', highlight: false },
      { label: 'Best streak', value: '4 nights', highlight: true },
      { label: 'Clean lines', value: '4', highlight: false },
      { label: 'Night Watch islands', value: '2', highlight: false },
      { label: 'Hints used', value: '3', highlight: false },
      { label: 'Nights played', value: '4', highlight: false },
      { label: 'Play time tonight', value: '25 min', highlight: false },
      { label: 'Play time in all', value: '1 h 25 min', highlight: false },
    ]);
  });

  it('leaves the streak rows out when the streak is hidden, and keeps everything else', () => {
    const save = played();
    const rows = statRows(save, NOW, false);
    expect(rows.map((row) => row.label)).toEqual(['Nights lit', 'Clean lines', 'Night Watch islands', 'Hints used', 'Nights played', 'Play time tonight', 'Play time in all']);
    expect(rows.some((row) => row.highlight)).toBe(false);
    expect(rows).toEqual(statRows(save, NOW, true).filter((row) => !row.label.includes('streak')));
  });

  it('always shows play time tonight and in all', () => {
    for (const showStreak of [true, false]) {
      const labels = statRows(played(), NOW, showStreak).map((row) => row.label);
      expect(labels).toContain('Play time tonight');
      expect(labels).toContain('Play time in all');
    }
  });

  it('"tonight" is the UTC day of the time given', () => {
    const save = played();
    const tonight = (nowMs: number) => statRows(save, nowMs, true).find((row) => row.label === 'Play time tonight')!.value;
    expect(tonight(NOW + 3 * HOUR)).toBe('25 min');
    expect(tonight(NOW + 4 * HOUR)).toBe('0 s');
    expect(tonight(NOW - DAY)).toBe('20 min');
  });

  it('a resting streak shows zero nights and the best it reached', () => {
    const save = played();
    save.streak = reconcileStreak(save.streak, 20, DEFAULT_TUNABLES.streak).streak;
    const rows = statRows(save, NOW, true);
    expect(rows[1]).toEqual({ label: 'Current streak', value: '0 nights', highlight: false });
    expect(rows[2]).toEqual({ label: 'Best streak', value: '4 nights', highlight: true });
  });

  it('exactly one row is highlighted: the best streak', () => {
    expect(statRows(played(), NOW, true).filter((row) => row.highlight).map((row) => row.label)).toEqual(['Best streak']);
  });
});

describe('nightsText', () => {
  it.each([
    [0, '0 nights'],
    [1, '1 night'],
    [2, '2 nights'],
    [365, '365 nights'],
  ])('%i reads "%s"', (nights, text) => {
    expect(nightsText(nights)).toBe(text);
  });
});
