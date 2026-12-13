import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dailiesFromText, dailiesToText, rangesExtendedTo, rangesFault, versionOfNight, type DailiesFile, type NightRange } from '../../../src/core/dailiesFile';

const TEXT = readFileSync(new URL('../../../src/data/dailies.json', import.meta.url), 'utf8');

const range = (from: number, to: number, generatorVersion: number): NightRange => ({ from, to, generatorVersion });

describe('the version ranges of the stored nights', () => {
  it('are sound when they cover every night in order and the version never goes down', () => {
    expect(rangesFault([], 0)).toBeNull();
    expect(rangesFault([range(1, 400, 1)], 400)).toBeNull();
    expect(rangesFault([range(1, 400, 1), range(401, 401, 2), range(402, 800, 4)], 800)).toBeNull();
    expect(rangesFault([range(1, 10, 3), range(11, 20, 3)], 20)).toBeNull();
  });

  it('are refused with a reason otherwise', () => {
    expect(rangesFault([], 400)).toBe('the ranges cover 0 nights and the file stores 400');
    expect(rangesFault([range(1, 399, 1)], 400)).toBe('the ranges cover 399 nights and the file stores 400');
    expect(rangesFault([range(1, 401, 1)], 400)).toBe('the ranges cover 401 nights and the file stores 400');
    expect(rangesFault([range(2, 400, 1)], 400)).toBe('the range from night 2 does not follow night 0');
    expect(rangesFault([range(1, 200, 1), range(202, 400, 2)], 400)).toBe('the range from night 202 does not follow night 200');
    expect(rangesFault([range(1, 200, 1), range(200, 400, 2)], 400)).toBe('the range from night 200 does not follow night 200');
    expect(rangesFault([range(1, 200, 2), range(201, 400, 1)], 400)).toBe('the range from night 201 is of an older generator version than the nights before it');
    expect(rangesFault([range(1, 0, 1)], 0)).toBe('a range holds something other than whole numbers from 1');
    expect(rangesFault([range(1, 5, 1), range(6, 5, 1)], 5)).toBe('the range from night 6 ends before it starts');
    for (const odd of [range(1, 400, 0), range(1, 400.5, 1), range(1, 400, 1.5), range(0, 400, 1), { from: 1, to: 400 } as NightRange, { from: '1', to: 400, generatorVersion: 1 } as unknown as NightRange]) {
      expect(rangesFault([odd], 400), JSON.stringify(odd)).toBe('a range holds something other than whole numbers from 1');
    }
  });

  it('tell which generator version made a night', () => {
    const versions = [range(1, 400, 1), range(401, 401, 2), range(402, 800, 4)];
    expect([1, 400, 401, 402, 800].map((night) => versionOfNight(versions, night))).toEqual([1, 1, 2, 4, 4]);
    expect([0, -1, 801, Number.NaN].map((night) => versionOfNight(versions, night))).toEqual([null, null, null, null]);
    expect(versionOfNight([], 1)).toBeNull();
  });

  it('grow by appending: what was recorded stays, new nights go under the version that made them', () => {
    expect(rangesExtendedTo([], 400, 1)).toEqual([range(1, 400, 1)]);
    expect(rangesExtendedTo([range(1, 400, 1)], 800, 1)).toEqual([range(1, 800, 1)]);
    expect(rangesExtendedTo([range(1, 400, 1)], 800, 2)).toEqual([range(1, 400, 1), range(401, 800, 2)]);
    expect(rangesExtendedTo([range(1, 400, 1), range(401, 800, 2)], 900, 2)).toEqual([range(1, 400, 1), range(401, 900, 2)]);
    // Nothing appended: nothing is relabelled, whatever the generator version is now.
    expect(rangesExtendedTo([range(1, 400, 1)], 400, 2)).toEqual([range(1, 400, 1)]);
    expect(rangesExtendedTo([range(1, 400, 1)], 100, 2)).toEqual([range(1, 400, 1)]);
    expect(rangesExtendedTo([], 0, 1)).toEqual([]);

    const recorded = [range(1, 400, 1)];
    const grown = rangesExtendedTo(recorded, 500, 1);
    expect(recorded).toEqual([range(1, 400, 1)]);
    expect(rangesFault(grown, 500)).toBeNull();
  });
});

describe('the text of dailies.json', () => {
  it('is read and written back to the byte', () => {
    const file = dailiesFromText(TEXT);
    expect(dailiesToText(file)).toBe(TEXT);
    const json = JSON.parse(TEXT) as DailiesFile;
    expect(file.epochUtcMs).toBe(json.epochUtcMs);
    expect(file.versions).toEqual(json.versions);
    expect(file.lines).toHaveLength(json.nights.length);
    expect(file.lines.map((line) => JSON.parse(line) as unknown)).toEqual(json.nights);
    expect(Object.keys(json)).toEqual(['epochUtcMs', 'versions', 'nights']);
  });

  it('has one range and one board on a line, with several ranges too', () => {
    const lines = ['{"id":"daily-1"}', '{"id":"daily-2"}', '{"id":"daily-3"}'];
    const text = dailiesToText({ epochUtcMs: 86_400_000, versions: [range(1, 2, 1), range(3, 3, 2)], lines });
    expect(text).toBe(
      ['{', '"epochUtcMs": 86400000,', '"versions": [', '{"from":1,"to":2,"generatorVersion":1},', '{"from":3,"to":3,"generatorVersion":2}', '],', '"nights": [', '{"id":"daily-1"},', '{"id":"daily-2"},', '{"id":"daily-3"}', ']', '}', ''].join('\n'),
    );
    expect(dailiesFromText(text)).toEqual({ epochUtcMs: 86_400_000, versions: [range(1, 2, 1), range(3, 3, 2)], lines });
    expect(JSON.parse(text)).toEqual({ epochUtcMs: 86_400_000, versions: [range(1, 2, 1), range(3, 3, 2)], nights: [{ id: 'daily-1' }, { id: 'daily-2' }, { id: 'daily-3' }] });
  });

  it('is refused in any other shape, so that a file the script did not write is never extended', () => {
    const file = dailiesFromText(TEXT);
    const other: string[] = [
      '',
      '{}',
      TEXT.slice(0, -1),
      `${TEXT}\n`,
      TEXT.replace(/\n/g, '\r\n'),
      JSON.stringify(JSON.parse(TEXT)),
      JSON.stringify(JSON.parse(TEXT), null, 2),
      // The layout before the ranges were recorded.
      `{\n"generatorVersion": 1,\n"epochUtcMs": ${file.epochUtcMs},\n"nights": [\n${file.lines.join(',\n')}\n]\n}\n`,
      TEXT.replace('"versions": [\n', '"versions": [\n\n'),
      TEXT.replace('{"from":1,', '{ "from":1,'),
      TEXT.replace('{"from":1,', '{"from":1,,'),
      TEXT.replace('"nights": [\n', '"nights": [\n\n'),
      TEXT.replace(/,\n\{"id":"daily-2"/, '\n{"id":"daily-2"'),
      TEXT.replace('"epochUtcMs": ', '"epochUtcMs":'),
    ];
    for (const text of other) {
      expect(text).not.toBe(TEXT);
      expect(() => dailiesFromText(text), JSON.stringify(text.slice(0, 60))).toThrow(/not in the one-board-per-line layout/);
    }
  });
});
