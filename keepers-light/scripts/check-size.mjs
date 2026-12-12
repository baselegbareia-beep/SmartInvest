/**
 * The size budget of a build:
 *
 *   npm run size                       # checks dist/
 *   node scripts/check-size.mjs dist-crazygames
 *
 * Prints raw and gzip sizes of every built file, grouped, and fails (exit code 1) when the
 * game's own JavaScript exceeds 300 kB gzip or the whole build exceeds 1.5 MB gzip. Phaser is
 * counted apart: it is one chunk that changes only when the engine is upgraded.
 */
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const APP_JS_LIMIT = 300 * 1000;
const TOTAL_LIMIT = 1500 * 1000;

const GROUPS = ['phaser', 'app', 'css', 'fonts', 'other'];

/** Which group a built file belongs to. `path` is relative to the build folder, with '/' separators. */
function groupOf(path) {
  const name = path.split('/').pop() ?? path;
  const extension = extname(name).toLowerCase();
  if (extension === '.js' || extension === '.mjs') {
    if (name.startsWith('phaser')) return 'phaser';
    // The analytics SDKs: third-party, fetched only when keys are set and statistics are on.
    if (name.startsWith('sdk-')) return 'other';
    return 'app';
  }
  if (extension === '.css') return 'css';
  if (['.woff2', '.woff', '.ttf', '.otf'].includes(extension)) return 'fonts';
  return 'other';
}

async function listFiles(folder) {
  const entries = await readdir(folder, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => (entry.isDirectory() ? listFiles(join(folder, entry.name)) : [join(folder, entry.name)])),
  );
  return nested.flat().sort();
}

const kB = (bytes) => `${(bytes / 1000).toFixed(1).padStart(8)} kB`;

async function main() {
  const folder = resolve(process.argv[2] ?? 'dist');
  let paths;
  try {
    paths = await listFiles(folder);
  } catch {
    console.error(`check-size: ${folder} does not exist. Build first (npm run build).`);
    return 1;
  }

  const files = await Promise.all(
    paths.map(async (path) => {
      const content = await readFile(path);
      const name = relative(folder, path).split('\\').join('/');
      return { name, group: groupOf(name), raw: content.length, gzip: gzipSync(content, { level: 9 }).length };
    }),
  );

  const width = Math.max(12, ...files.map((file) => file.name.length));
  const totals = { raw: 0, gzip: 0 };
  const byGroup = {};
  console.log(`${'file'.padEnd(width)}  ${'raw'.padStart(11)}  ${'gzip'.padStart(11)}`);
  for (const group of GROUPS) {
    const members = files.filter((file) => file.group === group);
    const sum = { raw: 0, gzip: 0 };
    for (const file of members) {
      sum.raw += file.raw;
      sum.gzip += file.gzip;
    }
    byGroup[group] = sum;
    totals.raw += sum.raw;
    totals.gzip += sum.gzip;
    console.log(`\n${`${group} (${members.length})`.padEnd(width)}  ${kB(sum.raw)}  ${kB(sum.gzip)}`);
    for (const file of members) console.log(`  ${file.name.padEnd(width - 2)}  ${kB(file.raw)}  ${kB(file.gzip)}`);
  }
  console.log(`\n${'total'.padEnd(width)}  ${kB(totals.raw)}  ${kB(totals.gzip)}`);

  const checks = [
    { label: "the game's own JavaScript", gzip: byGroup.app.gzip, limit: APP_JS_LIMIT },
    { label: 'the whole build', gzip: totals.gzip, limit: TOTAL_LIMIT },
  ];
  let failed = false;
  console.log('');
  for (const check of checks) {
    const over = check.gzip > check.limit;
    failed ||= over;
    console.log(`${over ? 'OVER BUDGET' : 'ok'}: ${check.label} is ${kB(check.gzip).trim()} gzip (limit ${kB(check.limit).trim()})`);
  }
  return failed ? 1 : 0;
}

process.exitCode = await main();
