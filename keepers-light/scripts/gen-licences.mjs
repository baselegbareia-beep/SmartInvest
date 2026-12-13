/**
 * The licence notices that travel with the game: public/licenses.txt.
 *
 *   node scripts/gen-licences.mjs            # write the file
 *   node scripts/gen-licences.mjs --check    # exit code 1 when the file is not what would be written
 *
 * The file names every third-party package whose code or font data is part of any of the three
 * builds, with its version, its licence and the full notice text, all read from node_modules. It
 * also carries the notices of code that those packages include from elsewhere: whole libraries
 * inside a package's bundled file, and pieces named only in a comment of that file (minifying
 * drops the comment, so the notice has to travel here). No notice text is written in this script.
 *
 * The list was taken from the builds themselves (the packages named in the source maps of the
 * web, CrazyGames and preview builds, and in the source maps the pre-built packages ship). When
 * a dependency is added or upgraded, check it the same way and update PACKAGES and INCLUDED.
 * The output depends on node_modules alone: sorted, no dates, so it can be compared in a test
 * (tests/unit/services/licences.test.ts runs --check, and tests the guard on made-up files).
 */
import { realpathSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(ROOT, 'public', 'licenses.txt');

/** name: the folder under node_modules. part: what it is in the game, and in which builds. */
const PACKAGES = [
  { name: 'phaser', part: 'The game engine: canvas, input, tweens. In every build.' },
  { name: 'eventemitter3', part: 'Built into Phaser. In every build.' },
  { name: 'lit-html', part: 'Templates of the interface. In every build.' },
  { name: '@fontsource-variable/fraunces', part: 'The Fraunces font (titles and journal). In every build.' },
  { name: '@fontsource-variable/figtree', part: 'The Figtree font (interface text). In every build.' },
  { name: 'workbox-core', part: 'The service worker (offline cache). In the web build.' },
  { name: 'workbox-precaching', part: 'The service worker (offline cache). In the web build.' },
  { name: 'workbox-routing', part: 'The service worker (offline cache). In the web build.' },
  { name: 'workbox-strategies', part: 'The service worker (offline cache). In the web build.' },
  {
    name: 'posthog-js',
    part: 'Optional anonymous statistics: a separate file, fetched only in a build made with a PostHog key and while statistics are on.',
  },
  { name: '@posthog/browser-common', part: 'Built into posthog-js.' },
  { name: '@posthog/core', part: 'Built into posthog-js.' },
  { name: '@posthog/types', part: 'Built into posthog-js.' },
  { name: 'fflate', part: 'Built into posthog-js (compression).' },
  {
    name: 'gameanalytics',
    part: 'Optional anonymous statistics: a separate file, fetched only in a build made with GameAnalytics keys and while statistics are on.',
  },
];

/**
 * Bundled files that include code from elsewhere, and what accounts for every attribution in
 * them. `firstUnlistedNotice` stops this script at a line it cannot account for, so a library or
 * a notice that arrives with an upgrade is looked at by a person instead of going unnoticed.
 *
 * file: the package's file that the game's bundler takes in.
 * own: the holders the package names in the "@copyright" line of its own file headers. A comment
 *   whose every @copyright line names one of them is the package's own work, whoever its @author
 *   lines credit: it is covered by the package's notice in PACKAGES.
 * notices: code from elsewhere, each with the notice the package ships for it.
 *   marker: a text inside the notice's comment; the whole comment is copied.
 *   file: where that comment is, when the bundled file does not carry it (a licence file that the
 *     package's own bundler leaves out) or carries a copy of it. Default: the bundled file.
 *   version: for a whole library, a pattern for the place where the BUNDLED file states the
 *     library's version. It is printed, and it proves that the library is still in the bundle.
 * credits: comments with an attribution tag that are neither the package's own nor a notice, each
 *   with the reason it needs none. A comment passes only if it is word for word the `text`.
 */
const INCLUDED = [
  {
    inside: 'phaser',
    file: 'dist/phaser.esm.js',
    // Older headers say Photon Storm Ltd., the name Phaser was published under (those headers
    // link to github.com/photonstorm/phaser). Some of Phaser's own headers also credit the author
    // of code a file is based on (base64-arraybuffer, a stable sort, an R-tree, in three files):
    // Phaser states its own copyright over those files and ships no other notice for them, so
    // there is no text this script could copy.
    own: ['Phaser Studio Inc.', 'Photon Storm Ltd.'],
    notices: [
      { title: 'Earcut', marker: 'Copyright (c) 2016, Mapbox' },
      { title: 'Simplify.js', marker: 'Copyright (c) 2017, Vladimir Agafonkin' },
      { title: 'psrdnoise', marker: 'Copyright (c) 2021 Stefan Gustavson and Ian McEwan' },
      {
        // The physics engine. Phaser's bundle holds the whole library and not its licence file.
        title: 'Matter.js',
        marker: 'Copyright (c) Liam Brummitt and contributors',
        file: 'src/physics/matter-js/lib/license.js',
        version: /\bMatter\.version = '(\d+\.\d+\.\d+)';/,
      },
      { title: 'javascript-algorithms (in Matter.js)', marker: 'Copyright (c) Minko Gechev' },
      { title: 'SVG path conversion (in Matter.js)', marker: 'Copyright (c) Gavin Kistner' },
      { title: 'Polygon convexity test (in Matter.js)', marker: 'Copyright (c) Paul Bourke' },
      {
        // Matter.js's helper for concave shapes: one file, headed by an author and a licence, with
        // its version in the line comment that follows. The package ships no fuller text for it.
        title: 'poly-decomp',
        marker: '@author       Stefan Hedman <schteppe@gmail.com>',
        file: 'src/physics/matter-js/poly-decomp/index.js',
        version: /\/\/\s+v(\d+\.\d+\.\d+)\s+module\.exports = \{\s+decomp: polygonDecomp,/,
      },
      // Two files of Phaser itself whose header names another copyright holder.
      { title: 'Phaser.Math.Median', marker: '@copyright    2021 RoboWhale' },
      { title: 'PhysicsEditor parser (in Phaser\'s Matter.js physics)', marker: '@copyright    2018 CodeAndWeb GmbH' },
    ],
    credits: [
      {
        why: "Phaser's heading for its adaptation of Simplify.js. The notice itself is the comment that follows it, listed above.",
        text: '@author       Richard Davey <rich@phaser.io>\n@author       Vladimir Agafonkin\n@see          Based on Simplify.js mourner.github.io/simplify-js',
      },
      {
        why: "A thank-you for a four-line byte-order check inside Phaser's own file (device/OS). No licence is named and there is nothing to copy.",
        text: 'Check Little or Big Endian system.\n@author Matt DesLauriers (@mattdesl)',
      },
      {
        why: "The same author, for a one-line test inside Phaser's own file (device/CanvasFeatures).",
        text: ' Test to see if ImageData uses CanvasPixelArray or Uint8ClampedArray.\n @author Matt DesLauriers (@mattdesl)',
      },
    ],
  },
  {
    inside: 'gameanalytics',
    file: 'dist/GameAnalytics.esm.js',
    own: [],
    notices: [{ title: 'CryptoJS', marker: 'CryptoJS v3.1.2' }],
    credits: [],
  },
  {
    // Minified to one line with every comment removed: nothing to list today. It is named here so
    // that a notice a later version keeps in the file (a "/*! @license" comment) stops the script.
    inside: 'posthog-js',
    file: 'dist/module.slim.no-external.js',
    own: [],
    notices: [],
    credits: [],
  },
];

/** A line that states a copyright in running text: "Copyright (c) ..." or "(c) 2009-2013 by ...". */
const COPYRIGHT_LINE = /copyright \(c\)|\(c\) \d{4}/i;

/** A tag of a header comment that attributes code: who wrote it, whose it is, under which licence. */
const ATTRIBUTION_TAG = /@(license|author|copyright)\b/i;

const RULE = '='.repeat(78);
const THIN_RULE = '-'.repeat(78);

class LicenceError extends Error {}

/** Unix line ends, no trailing blanks, no blank lines at either end. */
function tidy(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

async function readPackage(entry) {
  const folder = join(ROOT, 'node_modules', entry.name);
  let manifest;
  let files;
  try {
    manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'));
    files = await readdir(folder);
  } catch {
    throw new LicenceError(`${entry.name} is not installed (node_modules/${entry.name}).`);
  }
  const licenceFiles = files.filter((file) => /^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i.test(file)).sort(byName);
  if (licenceFiles.length === 0) throw new LicenceError(`${entry.name} has no licence file in node_modules/${entry.name}.`);
  if (typeof manifest.license !== 'string' || manifest.license === '') {
    throw new LicenceError(`${entry.name} names no licence in its package.json.`);
  }
  const texts = await Promise.all(licenceFiles.map((file) => readFile(join(folder, file), 'utf8')));
  // An SPDX expression comes in brackets ("(Apache-2.0 AND MIT)"); they add nothing in a list.
  const licence = manifest.license.replace(/^\((.*)\)$/, '$1');
  return { ...entry, version: String(manifest.version), licence, text: texts.map(tidy).join('\n\n') };
}

const isLineComment = (line) => line.trimStart().startsWith('//');

/** The first and last line (inclusive) of the comment that holds line `at`, or null outside one. */
function commentAround(lines, at) {
  if (isLineComment(lines[at])) {
    let first = at;
    let last = at;
    while (first > 0 && isLineComment(lines[first - 1])) first -= 1;
    while (last < lines.length - 1 && isLineComment(lines[last + 1])) last += 1;
    return { first, last };
  }
  let first = at;
  while (first >= 0 && !lines[first].includes('/*')) {
    // A comment that closed above this line means the line is code, not part of a comment.
    if (first !== at && lines[first].includes('*/')) return null;
    first -= 1;
  }
  if (first < 0) return null;
  let last = at;
  while (last < lines.length && !lines[last].includes('*/')) last += 1;
  return last < lines.length ? { first, last } : null;
}

/** The comment's text without its markers. Code that shares a line with the comment is cut off. */
function commentText(lines, range) {
  const body = lines.slice(range.first, range.last + 1).map((line, index, all) => {
    let text = line;
    if (isLineComment(text)) return text.trimStart().replace(/^\/\/ ?/, '');
    if (index === 0) text = text.slice(text.indexOf('/*') + 2).replace(/^\*+/, '');
    if (index === all.length - 1 && text.includes('*/')) text = text.slice(0, text.indexOf('*/'));
    return text.trimStart().replace(/^\* ?/, '');
  });
  return tidy(body.join('\n'));
}

const toLines = (text) => text.replace(/\r\n?/g, '\n').split('\n');

/** Every line of every comment that holds one of the markers. */
function coveredLines(lines, markers) {
  const covered = new Set();
  lines.forEach((line, index) => {
    if (!markers.some((marker) => line.includes(marker))) return;
    const range = commentAround(lines, index);
    if (range) for (let i = range.first; i <= range.last; i++) covered.add(i);
  });
  return covered;
}

/** The comment states a copyright, and every copyright it states is one of the package's own holders. */
function isOwnComment(text, own) {
  const holders = text
    .split('\n')
    .map((line) => /^@copyright\s+[\d\s,-]*(.*)$/i.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => match[1].trim());
  return holders.length > 0 && holders.every((holder) => own.includes(holder));
}

/**
 * The guard on a bundled file. Returns the first line that attributes code to someone and is
 * not accounted for, as { line (counted from 1), text }, or null when there is none.
 *
 * Two kinds of line are looked at: a copyright stated in running text, and an @license, @author
 * or @copyright tag. Such a line is accounted for when
 *   - it lies in a comment that holds one of `markers` (a listed notice), or
 *   - (a tag only) its comment is the package's own, see `own` in INCLUDED, or
 *   - (a tag only) its comment is word for word one of `credits`.
 * A tag outside any comment is never accounted for.
 */
export function firstUnlistedNotice(source, { markers = [], own = [], credits = [] } = {}) {
  const lines = toLines(source);
  const covered = coveredLines(lines, markers);
  for (let index = 0; index < lines.length; index++) {
    if (covered.has(index)) continue;
    const line = lines[index];
    if (!COPYRIGHT_LINE.test(line)) {
      if (!ATTRIBUTION_TAG.test(line)) continue;
      const range = commentAround(lines, index);
      const text = range ? commentText(lines, range) : null;
      if (text !== null && (isOwnComment(text, own) || credits.includes(text))) continue;
    }
    return { line: index + 1, text: line.trim().slice(0, 120) };
  }
  return null;
}

async function readPackageFile(name, file) {
  try {
    return await readFile(join(ROOT, 'node_modules', name, file), 'utf8');
  } catch {
    throw new LicenceError(`${name}/${file} cannot be read.`);
  }
}

/** One notice of INCLUDED: found in its file, copied, and for a library given its version. */
async function readNotice(group, owner, notice, bundle) {
  const file = notice.file ?? group.file;
  const lines = toLines(notice.file ? await readPackageFile(group.inside, notice.file) : bundle);
  const at = lines.findIndex((line) => line.includes(notice.marker));
  const range = at < 0 ? null : commentAround(lines, at);
  if (!range) throw new LicenceError(`The notice "${notice.marker}" is no longer in a comment of ${group.inside}/${file}.`);

  let title = notice.title;
  if (notice.version) {
    const stated = notice.version.exec(bundle);
    if (!stated) {
      throw new LicenceError(`${group.inside}/${group.file} no longer states the version of ${notice.title} where it did (${notice.version}). Is it still in the bundle?`);
    }
    title = `${notice.title} ${stated[1]}`;
  }
  const where = notice.file ? `named in a comment of its file ${notice.file}` : 'named in a comment of its bundled file';
  return { title, inside: `${owner.name} ${owner.version}`, where, text: commentText(lines, range) };
}

async function readIncluded(group, packages) {
  const owner = packages.find((entry) => entry.name === group.inside);
  if (!owner) throw new LicenceError(`${group.inside} (which includes other code) is not in PACKAGES.`);
  const bundle = await readPackageFile(group.inside, group.file);
  const found = await Promise.all(group.notices.map((notice) => readNotice(group, owner, notice, bundle)));

  const lines = toLines(bundle);
  for (const credit of group.credits) {
    const head = credit.text.split('\n')[0].trim();
    const present = lines.some((line, index) => {
      if (!line.includes(head)) return false;
      const range = commentAround(lines, index);
      return range !== null && commentText(lines, range) === credit.text;
    });
    if (!present) throw new LicenceError(`A comment listed under credits is no longer in ${group.inside}/${group.file}; take it out of INCLUDED:\n  ${head}`);
  }

  const unlisted = firstUnlistedNotice(bundle, {
    markers: group.notices.map((notice) => notice.marker),
    own: group.own,
    credits: group.credits.map((credit) => credit.text),
  });
  if (unlisted) {
    throw new LicenceError(`${group.inside}/${group.file} line ${unlisted.line} attributes code to someone INCLUDED does not account for:\n  ${unlisted.text}`);
  }
  return found;
}

/** Packages that share one notice text are printed under it together. */
function groupByText(packages) {
  const groups = new Map();
  for (const entry of packages) {
    const members = groups.get(entry.text) ?? [];
    members.push(entry);
    groups.set(entry.text, members);
  }
  return [...groups.values()];
}

function render(packages, included) {
  const out = [
    "Keeper's Light: licence notices",
    '',
    'The game includes the third-party software and fonts listed here. Each one is named with',
    'its version, what it is in the game, its licence and its full notice.',
    '',
    'A package "built into" another one arrives inside that package\'s bundled file. The version',
    'printed for it is the one installed beside it when this file was made; its notice is the same.',
    '',
    'Code "inside" a package is code from elsewhere that the package\'s bundled file contains. It',
    'is listed with the notice the package ships for it. Where that is only a few lines naming',
    'an author and a licence, the package ships no fuller text.',
    '',
    'Generated by scripts/gen-licences.mjs from the installed packages. Do not edit by hand.',
    '',
    'Contents',
    '',
    ...packages.map((entry) => `  ${entry.name} ${entry.version} (${entry.licence})`),
    ...included.map((notice) => `  ${notice.title}, inside ${notice.inside}`),
  ];

  for (const members of groupByText(packages)) {
    out.push('', RULE);
    for (const entry of members) out.push(`${entry.name} ${entry.version}`, `  Licence: ${entry.licence}`, `  ${entry.part}`);
    out.push(THIN_RULE, '', members[0].text);
  }
  for (const notice of included) {
    out.push('', RULE, notice.title, `  Code inside ${notice.inside}, ${notice.where}.`, THIN_RULE, '', notice.text);
  }
  return out.join('\n') + '\n';
}

async function build() {
  const packages = (await Promise.all(PACKAGES.map(readPackage))).sort((a, b) => byName(a.name, b.name));
  const included = (await Promise.all(INCLUDED.map((group) => readIncluded(group, packages)))).flat();
  return render(packages, included);
}

async function main() {
  const check = process.argv.includes('--check');
  let text;
  try {
    text = await build();
  } catch (error) {
    if (!(error instanceof LicenceError)) throw error;
    console.error(`gen-licences: ${error.message}`);
    return 1;
  }
  if (!check) {
    await writeFile(OUTPUT, text, 'utf8');
    console.log(`gen-licences: wrote public/licenses.txt (${text.split('\n').length - 1} lines).`);
    return 0;
  }
  const current = await readFile(OUTPUT, 'utf8').catch(() => null);
  if (current === text) {
    console.log('gen-licences: public/licenses.txt is up to date.');
    return 0;
  }
  console.error('gen-licences: public/licenses.txt is missing or stale. Run: node scripts/gen-licences.mjs');
  return 1;
}

// Run as a script. A test that imports this file for `firstUnlistedNotice` writes nothing.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main();
