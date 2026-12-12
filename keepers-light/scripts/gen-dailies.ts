import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GAME } from '../src/config/game';
import { packLevel } from '../src/core/codec';
import { TIERS } from '../src/core/difficulty';
import { generateLevel } from '../src/core/generator';
import { dailyRecipe, dailySeed } from '../src/core/recipes';
import { mechanicsOf } from '../src/core/rules';

/**
 * Writes src/data/dailies.json: the daily puzzles of nights 1..GAME.pregeneratedNights, one board
 * per line so that a diff shows exactly which nights changed.
 *
 *   npm run gen:dailies              regenerate every night (before launch, or after bumping
 *                                    GAME.generatorVersion)
 *   npm run gen:dailies -- --extend  keep the nights already in the file byte for byte and append
 *                                    the missing ones (the only safe mode after launch)
 */

const FILE = fileURLToPath(new URL('../src/data/dailies.json', import.meta.url));
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

interface Row {
  night: number;
  tier: number;
  difficulty: number;
  cells: number;
  mechanics: string;
  wanted: boolean;
  /** The casual walker wins more often than the recipe allows: kept only because no attempt did better. */
  corridor: boolean;
  ms: number;
}

/** The board lines of an existing file, exactly as they are on disk. */
function existingLines(): string[] {
  if (!existsSync(FILE)) return [];
  const lines = readFileSync(FILE, 'utf8').split('\n');
  const open = lines.findIndex((line) => line.startsWith('"nights"'));
  const close = lines.lastIndexOf(']');
  if (open < 0 || close < open) throw new Error(`${FILE} is not in the one-board-per-line layout; regenerate it without --extend`);
  return lines.slice(open + 1, close).map((line) => line.replace(/,$/, ''));
}

function percentile(sorted: number[], share: number): number {
  return sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
}

function main(): void {
  const extend = process.argv.includes('--extend');
  const kept = extend ? existingLines() : [];
  const started = performance.now();

  const lines = kept.slice(0, GAME.pregeneratedNights);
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
      cells: level.grade.cells,
      mechanics: mechanicsOf(level).join('+') || 'base',
      wanted: recipe.tiers.includes(level.grade.tier),
      corridor: recipe.maxWins !== undefined && level.grade.casualWins > recipe.maxWins,
      ms,
    });
  }

  const text = `{\n"generatorVersion": ${GAME.generatorVersion},\n"epochUtcMs": ${GAME.launchEpochUtcMs},\n"nights": [\n${lines.join(',\n')}\n]\n}\n`;
  writeFileSync(FILE, text);

  console.log(`${FILE}`);
  console.log(`  ${lines.length} nights (${kept.length} kept, ${rows.length} generated), ${text.length} bytes`);
  if (rows.length === 0) return;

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
  console.log(`Done in ${((performance.now() - started) / 1000).toFixed(1)} s`);
}

main();
