import type { PackedLevel } from './codec';

/**
 * The layout of src/data/dailies.json, the stored daily puzzles.
 *
 * A night that has been published never changes, whatever happens to the generator afterwards. So
 * the file records which generator version (GAME.generatorVersion at the time) made which nights,
 * as a list of ranges that covers every stored night. Nights of the current version can be made
 * again and compared with the file; nights of an older version cannot, and are kept as they are.
 *
 * The text has one range and one board on a line, so that a diff shows exactly which changed:
 *
 *   {
 *   "epochUtcMs": 1796601600000,
 *   "versions": [
 *   {"from":1,"to":400,"generatorVersion":1}
 *   ],
 *   "nights": [
 *   {"id":"daily-1", ...},
 *   ...
 *   ]
 *   }
 *
 * This module is the bookkeeping only (pure, text in and text out). scripts/gen-dailies.ts writes
 * and checks the file; levelSource.ts serves its nights.
 */

/** A run of stored nights made by one generator version. Nights are 1-based; both ends are included. */
export interface NightRange {
  from: number;
  to: number;
  generatorVersion: number;
}

/** The file as JSON. */
export interface DailiesFile {
  /** The UTC midnight that starts night 1 (GAME.launchEpochUtcMs when the file was written). */
  epochUtcMs: number;
  /** In night order, without gaps or overlaps, covering every stored night. */
  versions: NightRange[];
  /** Night 1 first. */
  nights: PackedLevel[];
}

/** The file as text: the same header, and the board lines exactly as they are written, without the commas between them. */
export interface DailiesText {
  epochUtcMs: number;
  versions: NightRange[];
  lines: string[];
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1;

/**
 * What is wrong with the ranges of a file that stores `count` nights, or null when nothing is:
 * they cover nights 1..count in order, and the version never goes down from one range to the next
 * (nights are only ever appended, by the same generator or a later one).
 */
export function rangesFault(versions: readonly NightRange[], count: number): string | null {
  let covered = 0;
  let newest = 1;
  for (const range of versions) {
    if (!isCount(range.from) || !isCount(range.to) || !isCount(range.generatorVersion)) return 'a range holds something other than whole numbers from 1';
    if (range.from !== covered + 1) return `the range from night ${range.from} does not follow night ${covered}`;
    if (range.to < range.from) return `the range from night ${range.from} ends before it starts`;
    if (range.generatorVersion < newest) return `the range from night ${range.from} is of an older generator version than the nights before it`;
    covered = range.to;
    newest = range.generatorVersion;
  }
  return covered === count ? null : `the ranges cover ${covered} nights and the file stores ${count}`;
}

/** The generator version that made a stored night, or null for a night no range covers. */
export function versionOfNight(versions: readonly NightRange[], night: number): number | null {
  for (const range of versions) {
    if (night >= range.from && night <= range.to) return range.generatorVersion;
  }
  return null;
}

/**
 * The ranges of a file once it has grown to `count` nights, the added ones made by
 * `generatorVersion`. What was recorded stays as it is; the last range grows when it is of the same
 * version, and a new range starts otherwise.
 */
export function rangesExtendedTo(versions: readonly NightRange[], count: number, generatorVersion: number): NightRange[] {
  const ranges = versions.map((range) => ({ ...range }));
  const last = ranges[ranges.length - 1];
  const covered = last ? last.to : 0;
  if (count <= covered) return ranges;
  if (last && last.generatorVersion === generatorVersion) last.to = count;
  else ranges.push({ from: covered + 1, to: count, generatorVersion });
  return ranges;
}

/** The text of the file. */
export function dailiesToText(file: DailiesText): string {
  const ranges = file.versions.map((range) => JSON.stringify({ from: range.from, to: range.to, generatorVersion: range.generatorVersion }));
  return `{\n"epochUtcMs": ${file.epochUtcMs},\n"versions": [\n${ranges.join(',\n')}\n],\n"nights": [\n${file.lines.join(',\n')}\n]\n}\n`;
}

/**
 * Reads the text of the file. Throws when it is not in the layout dailiesToText writes, to the
 * byte: a file in any other shape was not written by the script and is not safe to extend.
 */
export function dailiesFromText(text: string): DailiesText {
  const fail = (what: string): never => {
    throw new Error(`dailies.json is not in the one-board-per-line layout: ${what}`);
  };
  const rows = text.split('\n');
  const epoch = /^"epochUtcMs": (\d+),$/.exec(rows[1] ?? '');
  if (rows[0] !== '{' || !epoch || rows[2] !== '"versions": [') return fail('the header');
  const rangesEnd = rows.indexOf('],', 3);
  if (rangesEnd < 0 || rows[rangesEnd + 1] !== '"nights": [') return fail('the list of versions');
  const nightsEnd = rows.indexOf(']', rangesEnd + 2);
  if (nightsEnd < 0) return fail('the list of nights');

  const unlisted = (from: number, to: number): string[] => rows.slice(from, to).map((row, i) => (from + i < to - 1 ? row.replace(/,$/, '') : row));
  let versions: NightRange[] = [];
  try {
    versions = unlisted(3, rangesEnd).map((row) => JSON.parse(row) as NightRange);
  } catch {
    return fail('a version range is not JSON');
  }
  const file: DailiesText = { epochUtcMs: Number(epoch[1]), versions, lines: unlisted(rangesEnd + 2, nightsEnd) };
  if (dailiesToText(file) !== text) return fail('it differs from what the script would write');
  return file;
}
