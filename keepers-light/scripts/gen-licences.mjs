/**
 * The licence notices that travel with the game: public/licenses.txt.
 *
 *   node scripts/gen-licences.mjs            # write the file
 *   node scripts/gen-licences.mjs --check    # exit code 1 when the file is not what would be written
 *
 * The file names every third-party package whose code or font data is part of any of the three
 * builds, with its version, its licence and the full notice text, all read from node_modules. It
 * also carries the notices of code that those packages include from elsewhere and name only in a
 * comment of their bundled file (minifying drops the comment, so the notice has to travel here).
 *
 * The list was taken from the builds themselves (the packages named in the source maps of the
 * web, CrazyGames and preview builds, and in the source maps the pre-built packages ship). When
 * a dependency is added or upgraded, check it the same way and update PACKAGES and INCLUDED.
 * The output depends on node_modules alone: sorted, no dates, so it can be compared in a test
 * (tests/unit/services/licences.test.ts runs --check).
 */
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
 * Bundled files that include code from elsewhere. Every line of such a file that looks like a
 * copyright notice must be the package's own or belong to one of the notices listed, so a
 * notice that appears with an upgrade stops this script instead of going unnoticed.
 * marker: a text inside the notice's comment; the whole comment is copied.
 */
const INCLUDED = [
  {
    inside: 'phaser',
    file: 'dist/phaser.esm.js',
    notices: [
      { title: 'Earcut', marker: 'Copyright (c) 2016, Mapbox' },
      { title: 'Simplify.js', marker: 'Copyright (c) 2017, Vladimir Agafonkin' },
      { title: 'psrdnoise', marker: 'Copyright (c) 2021 Stefan Gustavson and Ian McEwan' },
      { title: 'javascript-algorithms (in Matter.js)', marker: 'Copyright (c) Minko Gechev' },
      { title: 'SVG path conversion (in Matter.js)', marker: 'Copyright (c) Gavin Kistner' },
      { title: 'Polygon convexity test (in Matter.js)', marker: 'Copyright (c) Paul Bourke' },
    ],
  },
  {
    inside: 'gameanalytics',
    file: 'dist/GameAnalytics.esm.js',
    notices: [{ title: 'CryptoJS', marker: 'CryptoJS v3.1.2' }],
  },
];

/** A line that states a copyright in running text: "Copyright (c) ..." or "(c) 2009-2013 by ...". */
const COPYRIGHT_LINE = /copyright \(c\)|\(c\) \d{4}/i;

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

async function readIncluded(group, packages) {
  const owner = packages.find((entry) => entry.name === group.inside);
  if (!owner) throw new LicenceError(`${group.inside} (which includes other code) is not in PACKAGES.`);
  const path = join(ROOT, 'node_modules', group.inside, group.file);
  let lines;
  try {
    lines = (await readFile(path, 'utf8')).replace(/\r\n?/g, '\n').split('\n');
  } catch {
    throw new LicenceError(`${group.inside}/${group.file} cannot be read.`);
  }

  const covered = new Set();
  const found = group.notices.map((notice) => {
    const at = lines.findIndex((line) => line.includes(notice.marker));
    const range = at < 0 ? null : commentAround(lines, at);
    if (!range) throw new LicenceError(`The notice "${notice.marker}" is no longer in a comment of ${group.inside}/${group.file}.`);
    // The same notice may head several parts of the file: every copy counts as covered.
    lines.forEach((line, index) => {
      if (!line.includes(notice.marker)) return;
      const copy = commentAround(lines, index);
      if (copy) for (let i = copy.first; i <= copy.last; i++) covered.add(i);
    });
    return { title: notice.title, inside: `${owner.name} ${owner.version}`, text: commentText(lines, range) };
  });

  const unknown = lines.findIndex((line, index) => COPYRIGHT_LINE.test(line) && !covered.has(index));
  if (unknown >= 0) {
    throw new LicenceError(
      `${group.inside}/${group.file} line ${unknown + 1} states a copyright that INCLUDED does not list:\n  ${lines[unknown].trim().slice(0, 120)}`,
    );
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
    out.push('', RULE, notice.title, `  Code inside ${notice.inside}, named in a comment of its bundled file.`, THIN_RULE, '', notice.text);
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

process.exitCode = await main();
