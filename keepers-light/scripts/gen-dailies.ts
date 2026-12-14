import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GAME } from '../src/config/game';
import { packLevel, unpackLevel, type PackedLevel } from '../src/core/codec';
import { dailiesFromText, dailiesToText, rangesExtendedTo, rangesFault, versionOfNight, type DailiesText, type NightRange } from '../src/core/dailiesFile';
import { TIERS } from '../src/core/difficulty';
import { generateLevel } from '../src/core/generator';
import { dailyRecipe, dailySeed } from '../src/core/recipes';
import { isSolution, mechanicsOf } from '../src/core/rules';
import { solve } from '../src/core/solver';

/**
 * Writes and checks src/data/dailies.json: the daily puzzles of nights 1..GAME.pregeneratedNights,
 * and the record of which generator version made which of them (see src/core/dailiesFile.ts).
 *
 *   npm run gen:dailies              make every night again with the generator as it is now. Right
 *                                    only before the first public release: it rewrites every night.
 *   npm run gen:dailies -- --extend  keep every night in the file byte for byte, under the generator
 *                                    version recorded for it, and append the missing nights up to
 *                                    GAME.pregeneratedNights, recorded under the current version.
 *                                    The only way to write the file once nights are published.
 *   npm run gen:dailies -- --check   write nothing. Fails unless the file is in its layout, every
 *                                    night is a sound board, and every night recorded under the
 *                                    current generator version is what the generator makes now.
 *                                    Prints the hash of every range, for the pins in
 *                                    tests/unit/core/data.test.ts.
 */

const FILE = fileURLToPath(new URL('../src/data/dailies.json', import.meta.url));
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const USAGE = 'usage: npm run gen:dailies [-- --extend | -- --check]';

type Mode = 'all' | 'extend' | 'check';

interface Row {
  night: number;
  tier: number;
  difficulty: number;
  /** The wins of the three simulated players (src/core/difficulty.ts): casual of 200, careful and thumb of 100. */
  casual: number;
  careful: number;
  thumb: number;
  cells: number;
  mechanics: string;
  wanted: boolean;
  /** The casual walker wins more often than the recipe allows: kept only because no attempt did better. */
  corridor: boolean;
  /** The careful or the corners-first player wins more often than the recipe allows: kept only because no attempt did better. */
  flat: boolean;
  ms: number;
}

/** Stops the script. Nothing has been written when this is called. */
function stop(message: string): never {
  console.error(message);
  process.exit(1);
}

/** One mode at most, and nothing else: a mistyped --extend must not fall through to making every night again. */
function modeOf(args: readonly string[]): Mode {
  if (args.length === 0) return 'all';
  if (args.length === 1 && args[0] === '--extend') return 'extend';
  if (args.length === 1 && args[0] === '--check') return 'check';
  return stop(`gen-dailies: cannot do "${args.join(' ')}"\n${USAGE}`);
}

/** The file on disk, or null when there is none. A file in another layout stops the script. */
function readExisting(): DailiesText | null {
  if (!existsSync(FILE)) return null;
  try {
    return dailiesFromText(readFileSync(FILE, 'utf8'));
  } catch (error) {
    return stop(`${FILE}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The line of a night as the generator makes it now. */
function freshLine(night: number): string {
  return JSON.stringify(packLevel(generateLevel(dailyRecipe(night), dailySeed(night), `daily-${night}`)));
}

/** The hash that pins a range: SHA-256 of its board lines as they are in the file, joined by line feeds. */
function rangeHash(lines: readonly string[], range: NightRange): string {
  return createHash('sha256')
    .update(lines.slice(range.from - 1, range.to).join('\n'))
    .digest('hex');
}

/** What is wrong with a stored night as a board, whatever made it; null when it is sound. */
function boardFault(line: string, night: number): string | null {
  try {
    const level = unpackLevel(JSON.parse(line) as PackedLevel);
    if (level.id !== `daily-${night}`) return `is named ${level.id}`;
    if (JSON.stringify(packLevel(level)) !== line) return 'is not in the canonical packed form';
    if (!isSolution(level, level.solution)) return 'has a stored solution that is not a solution';
    const proof = solve({ ...level, solution: [level.start] }, { maxSolutions: 1 });
    if (proof.first === null || !isSolution(level, proof.first)) return 'cannot be solved by the solver';
    return null;
  } catch (error) {
    return `does not unpack (${error instanceof Error ? error.message : String(error)})`;
  }
}

/** What stops a file from being extended, or checked further: its header against the game's constants. */
function headerFaults(file: DailiesText): string[] {
  const faults: string[] = [];
  if (file.epochUtcMs !== GAME.launchEpochUtcMs) faults.push(`the file starts night 1 at ${file.epochUtcMs} and GAME.launchEpochUtcMs is ${GAME.launchEpochUtcMs}`);
  const ranges = rangesFault(file.versions, file.lines.length);
  if (ranges) faults.push(ranges);
  for (const range of file.versions) {
    if (range.generatorVersion > GAME.generatorVersion) faults.push(`nights ${range.from} to ${range.to} are recorded under generator version ${range.generatorVersion}, newer than GAME.generatorVersion ${GAME.generatorVersion}`);
  }
  return faults;
}

function describeRanges(file: DailiesText): void {
  console.log('  made by generator version:');
  for (const range of file.versions) {
    const current = range.generatorVersion === GAME.generatorVersion ? ' (current)' : '';
    console.log(`    nights ${range.from} to ${range.to}: version ${range.generatorVersion}${current}, sha256 ${rangeHash(file.lines, range)}`);
  }
}

function check(): void {
  const file = readExisting() ?? stop(`${FILE} does not exist`);
  const faults = headerFaults(file);
  if (file.lines.length !== GAME.pregeneratedNights) faults.push(`the file stores ${file.lines.length} nights and GAME.pregeneratedNights is ${GAME.pregeneratedNights}`);
  let compared = 0;
  file.lines.forEach((line, i) => {
    const night = i + 1;
    const fault = boardFault(line, night);
    if (fault) {
      faults.push(`night ${night} ${fault}`);
    } else if (versionOfNight(file.versions, night) === GAME.generatorVersion) {
      compared++;
      if (freshLine(night) !== line) faults.push(`night ${night} is recorded under the current generator version and is not what the generator makes now`);
    }
  });

  console.log(`${FILE}`);
  describeRanges(file);
  if (faults.length > 0) stop(`  NOT verified:\n${faults.map((fault) => `    ${fault}`).join('\n')}`);
  console.log(`  ${file.lines.length} nights verified: every one a sound board, solved independently; ${compared} of the current generator version equal fresh generation, ${file.lines.length - compared} of older versions kept as stored.`);
}

function percentile(sorted: number[], share: number): number {
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
}

function report(rows: Row[]): void {
  console.log('\nTier by weekday (generated nights):');
  console.log(`       ${TIERS.map((t) => t.padStart(7)).join('')}   avg difficulty  avg tiles`);
  for (let dow = 0; dow < 7; dow++) {
    const day = rows.filter((row) => (row.night - 1) % 7 === dow);
    if (day.length === 0) continue;
    const counts = TIERS.map((_, t) => String(day.filter((row) => row.tier === t).length).padStart(7)).join('');
    const difficulty = day.reduce((sum, row) => sum + row.difficulty, 0) / day.length;
    const cells = day.reduce((sum, row) => sum + row.cells, 0) / day.length;
    console.log(`  ${WEEKDAYS[dow]}  ${counts}   ${difficulty.toFixed(1).padStart(14)}  ${cells.toFixed(1).padStart(9)}`);
  }
  const wanted = rows.filter((row) => row.wanted).length;
  console.log(`  in a wanted tier: ${wanted} of ${rows.length} (${((100 * wanted) / rows.length).toFixed(1)}%)`);
  const corridors = rows.filter((row) => row.corridor).map((row) => row.night);
  console.log(`  corridors kept as a last resort: ${corridors.length}${corridors.length > 0 ? ` (nights ${corridors.join(', ')})` : ''}`);
  const flat = rows.filter((row) => row.flat).map((row) => row.night);
  console.log(`  boards over a careful or corners-first cap kept as a last resort: ${flat.length}${flat.length > 0 ? ` (nights ${flat.join(', ')})` : ''}`);

  console.log('\nThe three players by weekday (generated nights): median wins, and the nights the corners-first player wins 95 of 100 or more:');
  console.log('       casual/200  careful/100  thumb/100  thumb 95+');
  for (let dow = 0; dow < 7; dow++) {
    const day = rows.filter((row) => (row.night - 1) % 7 === dow);
    if (day.length === 0) continue;
    const median = (wins: (row: Row) => number): string => String(percentile(day.map(wins).sort((a, b) => a - b), 0.5));
    const habitual = day.filter((row) => row.thumb >= 95).length;
    console.log(`  ${WEEKDAYS[dow]}  ${median((row) => row.casual).padStart(10)}  ${median((row) => row.careful).padStart(11)}  ${median((row) => row.thumb).padStart(9)}  ${String(habitual).padStart(9)}`);
  }

  console.log('\nMechanics, first six weeks:');
  for (let week = 0; week < 6; week++) {
    const days = rows.filter((row) => Math.floor((row.night - 1) / 7) === week);
    if (days.length === 0) continue;
    console.log(`  nights ${String(week * 7 + 1).padStart(2)}-${String(week * 7 + 7).padStart(2)}  ${days.map((row) => row.mechanics).join(' | ')}`);
  }

  const times = rows.map((row) => row.ms).sort((a, b) => a - b);
  console.log(
    `\nGeneration: median ${percentile(times, 0.5).toFixed(1)} ms, 95th percentile ${percentile(times, 0.95).toFixed(1)} ms, slowest ${times[times.length - 1]!.toFixed(1)} ms`,
  );
}

/** The file to start from: what is on disk when extending, nothing otherwise. Refuses a file that cannot be extended safely. */
function startingPoint(mode: Mode): DailiesText {
  const existing = mode === 'extend' ? readExisting() : null;
  if (!existing) return { epochUtcMs: GAME.launchEpochUtcMs, versions: [], lines: [] };
  const faults = headerFaults(existing);
  if (existing.lines.length > GAME.pregeneratedNights) faults.push(`the file stores ${existing.lines.length} nights, more than GAME.pregeneratedNights (${GAME.pregeneratedNights}); --extend only ever appends`);
  if (faults.length > 0) stop(`${FILE} cannot be extended:\n${faults.map((fault) => `  ${fault}`).join('\n')}`);
  return existing;
}

function write(mode: Mode): void {
  const started = performance.now();
  const kept = startingPoint(mode);
  const lines = kept.lines.slice();
  const rows: Row[] = [];
  for (let night = lines.length + 1; night <= GAME.pregeneratedNights; night++) {
    const recipe = dailyRecipe(night);
    const before = performance.now();
    const level = generateLevel(recipe, dailySeed(night), `daily-${night}`);
    const ms = performance.now() - before;
    lines.push(JSON.stringify(packLevel(level)));
    rows.push({
      night,
      tier: TIERS.indexOf(level.grade.tier),
      difficulty: level.grade.difficulty,
      casual: level.grade.casualWins,
      careful: level.grade.carefulWins,
      thumb: level.grade.thumbWins,
      cells: level.grade.cells,
      mechanics: mechanicsOf(level).join('+') || 'base',
      wanted: recipe.tiers.includes(level.grade.tier),
      corridor: recipe.maxWins !== undefined && level.grade.casualWins > recipe.maxWins,
      flat: (recipe.maxCareful !== undefined && level.grade.carefulWins > recipe.maxCareful) || (recipe.maxThumb !== undefined && level.grade.thumbWins > recipe.maxThumb),
      ms,
    });
  }

  const file: DailiesText = { epochUtcMs: kept.epochUtcMs, versions: rangesExtendedTo(kept.versions, lines.length, GAME.generatorVersion), lines };
  const text = dailiesToText(file);
  writeFileSync(FILE, text);

  console.log(`${FILE}`);
  console.log(`  ${lines.length} nights (${kept.lines.length} kept, ${rows.length} generated), ${text.length} bytes`);
  describeRanges(file);
  if (mode === 'all') console.log('  Every night was made again. Once nights are published, only --extend may write this file.');
  if (rows.length === 0) return;
  report(rows);
  console.log(`Done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

function main(): void {
  const mode = modeOf(process.argv.slice(2));
  if (mode === 'check') check();
  else write(mode);
}

main();
