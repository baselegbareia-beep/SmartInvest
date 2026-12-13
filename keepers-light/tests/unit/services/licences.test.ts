import { execFileSync, spawn } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/** A run of the generator reads some megabytes of node_modules: about a second, more on a busy machine. */
const SCRIPT_TIMEOUT_MS = 60_000;

/**
 * public/licenses.txt is generated from node_modules by scripts/gen-licences.mjs. `--check` makes
 * the file again and compares: it fails here as soon as a package is upgraded (or brings a new
 * notice) without the file being written again, so a stale notice cannot ship.
 */
describe('the licence notices that travel with the game', () => {
  const notices = (): string => readFileSync('public/licenses.txt', 'utf8');

  /** The entry under a heading: from its title line to the next rule. */
  const entry = (title: string): string => {
    const text = notices();
    const rule = `\n${'='.repeat(78)}\n`;
    const start = text.indexOf(`${rule}${title}\n`);
    if (start < 0) return '';
    const end = text.indexOf(rule, start + rule.length);
    return text.slice(start + rule.length, end < 0 ? text.length : end);
  };

  it('are what the generator would write today', { timeout: SCRIPT_TIMEOUT_MS }, () => {
    const output = execFileSync(process.execPath, ['scripts/gen-licences.mjs', '--check'], { encoding: 'utf8' });
    expect(output).toContain('up to date');
  });

  it('name every package the builds contain, with its version', () => {
    const text = notices();
    const bundled = [
      'phaser',
      'eventemitter3',
      'lit-html',
      '@fontsource-variable/fraunces',
      '@fontsource-variable/figtree',
      'workbox-core',
      'workbox-precaching',
      'workbox-routing',
      'workbox-strategies',
      'posthog-js',
      '@posthog/core',
      '@posthog/browser-common',
      '@posthog/types',
      'fflate',
      'gameanalytics',
    ];
    for (const name of bundled) {
      const { version } = JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')) as { version: string };
      expect(text, name).toContain(`\n${name} ${version}\n`);
    }
  });

  it('cover every runtime dependency the project declares', () => {
    const text = notices();
    const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as { dependencies: Record<string, string> };
    for (const name of Object.keys(dependencies)) expect(text, name).toContain(`\n${name} `);
  });

  it('carry the full texts, not just names', () => {
    const text = notices();
    for (const phrase of [
      'SIL OPEN FONT LICENSE Version 1.1',
      'Copyright 2020 The Fraunces Project Authors',
      'Copyright 2022 The Figtree Project Authors',
      'Permission is hereby granted, free of charge',
      'Redistribution and use in source and binary forms',
      'Apache License',
      'Copyright (c) 2016, Mapbox',
      'CryptoJS v3.1.2',
    ]) {
      expect(text, phrase).toContain(phrase);
    }
  });

  /**
   * Review findings fixcheck-engine-3 and verify-fixcheck-engine-1
   * (results/review-fixcheck-engine.md): Phaser's bundled file holds two whole libraries that are
   * not packages in node_modules, and the file named neither. The versions are read here from
   * the libraries' own source files, which Phaser ships beside its bundle.
   */
  it('name the physics engine inside Phaser, Matter.js, with its version, holder and full notice', () => {
    const source = readFileSync('node_modules/phaser/src/physics/matter-js/lib/core/Matter.js', 'utf8');
    const version = /Matter\.version = '([\d.]+)';/.exec(source)?.[1];
    expect(version).toBeDefined();

    const matter = entry(`Matter.js ${version}`);
    expect(matter).toContain('Code inside phaser ');
    expect(matter).toContain('The MIT License (MIT)');
    expect(matter).toContain('Copyright (c) Liam Brummitt and contributors.');
    expect(matter).toContain('Permission is hereby granted, free of charge');
    expect(matter).toContain('THE SOFTWARE IS PROVIDED "AS IS"');
    expect(notices()).toContain(`\n  Matter.js ${version}, inside phaser `);
  });

  it('name poly-decomp inside Phaser, with its version, author and licence', () => {
    const source = readFileSync('node_modules/phaser/src/physics/matter-js/poly-decomp/index.js', 'utf8');
    const version = /^\/\/\s+v(\d+\.\d+\.\d+)\s*$/m.exec(source)?.[1];
    expect(version).toBeDefined();

    const decomp = entry(`poly-decomp ${version}`);
    expect(decomp).toContain('Code inside phaser ');
    expect(decomp).toContain('Stefan Hedman <schteppe@gmail.com>');
    expect(decomp).toContain('MIT License');
    expect(notices()).toContain(`\n  poly-decomp ${version}, inside phaser `);
    // The header is all the package ships for it, and the file says so.
    expect(notices()).toContain('the package ships no fuller text');
  });

  it('name the two files of Phaser whose header states another copyright holder', () => {
    expect(entry('Phaser.Math.Median')).toContain('2021 RoboWhale');
    expect(entry("PhysicsEditor parser (in Phaser's Matter.js physics)")).toContain('2018 CodeAndWeb GmbH');
  });

  it('have no dates or machine paths that would change from one run to the next', () => {
    const text = notices();
    expect(text).not.toMatch(/Generated (on|at) /);
    expect(text).not.toContain(process.cwd());
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r');
  });

  /**
   * Review finding platform-10 (results/review-platform.md): the file must open offline like the
   * rest of the game. The service worker precaches by file ending, so the ending has to stay in
   * the pattern. A text check: the proof that the built worker really lists the file is a build.
   */
  it('are in the offline cache: the precache pattern of the build keeps the txt ending', () => {
    const config = readFileSync('vite.config.ts', 'utf8');
    const endings = /globPatterns:\s*\[\s*'\*\*\/\*\.\{([a-z0-9,]+)\}'\s*\]/.exec(config)?.[1];
    expect(endings).toBeDefined();
    expect((endings ?? '').split(',')).toContain('txt');
  });
});

interface Unlisted {
  line: number;
  text: string;
}

interface GuardOptions {
  markers?: string[];
  own?: string[];
  credits?: string[];
}

interface Generator {
  firstUnlistedNotice(source: string, options?: GuardOptions): Unlisted | null;
}

/**
 * The guard of the generator, on made-up files. It is what stops the script when an upgrade
 * brings code by someone else that the lists do not account for. Before review finding
 * verify-fixcheck-engine-1 it looked only for "Copyright (c)" in running text, so a library headed
 * by "@author" and "@license" lines (poly-decomp) went into the game unnoticed.
 */
describe('the guard on a bundled file', async () => {
  const script = pathToFileURL(resolve('scripts/gen-licences.mjs')).href;
  const writtenBefore = statSync('public/licenses.txt').mtimeMs;
  const { firstUnlistedNotice } = (await import(/* @vite-ignore */ script)) as Generator;

  const lines = (...all: string[]): string => all.join('\n');

  it('comes from the script itself, which writes nothing when it is imported instead of run', () => {
    expect(typeof firstUnlistedNotice).toBe('function');
    expect(statSync('public/licenses.txt').mtimeMs).toBe(writtenBefore);
  });

  it('passes a file that attributes nothing', () => {
    expect(firstUnlistedNotice(lines('/**', ' * Adds two numbers.', ' */', 'const add = (a, b) => a + b;'))).toBeNull();
    expect(firstUnlistedNotice('')).toBeNull();
  });

  it('stops at an @license line that belongs to no listed notice', () => {
    const source = lines('var a = 1;', '/**', ' * @license MIT', ' */', 'function decomp() {}');
    expect(firstUnlistedNotice(source)).toEqual({ line: 3, text: '* @license MIT' });
  });

  it('stops at an @author line that belongs to no listed notice', () => {
    const source = lines('/**', ' * @author       Someone Else <someone@example.org>', ' * @license      MIT License', ' */');
    expect(firstUnlistedNotice(source)).toEqual({ line: 2, text: '* @author       Someone Else <someone@example.org>' });
  });

  it('stops at an @copyright line that names someone else, also where it stands alone', () => {
    expect(firstUnlistedNotice(lines('/**', ' * @copyright 2020 Someone Else Ltd.', ' */'))).toEqual({ line: 2, text: '* @copyright 2020 Someone Else Ltd.' });
    expect(firstUnlistedNotice(lines('/**', ' * @copyright 2020 Someone Else Ltd.', ' */'), { own: ['The Engine Company'] })?.line).toBe(2);
    expect(firstUnlistedNotice(lines('/**', ' * @copyright 2013-2026 The Engine Company', ' */'), { own: ['The Engine Company'] })).toBeNull();
  });

  it('stops at a notice that a minifier kept on a line of code, and at one in a line comment', () => {
    expect(firstUnlistedNotice('/*! @license Shiny v1.2.3 | shiny.example */var a=1;')?.line).toBe(1);
    expect(firstUnlistedNotice(lines('var a = 1;', '// @license MIT, see shiny.example', 'var b = 2;'))?.line).toBe(2);
  });

  it('stops at a copyright stated in running text, as it did before', () => {
    const source = lines('/*', ' * Shiny', ' * Copyright (c) 2019, Someone Else', ' */');
    expect(firstUnlistedNotice(source)?.line).toBe(3);
    expect(firstUnlistedNotice(lines('/*', '(c) 2009-2013 by Someone Else. All rights reserved.', '*/'))?.line).toBe(2);
  });

  it('passes every line of a comment that holds the marker of a listed notice', () => {
    const source = lines(
      '/**',
      ' * @author       Someone Else <someone@example.org>',
      ' * @license      MIT License',
      ' */',
      'function decomp() {}',
    );
    expect(firstUnlistedNotice(source, { markers: ['@author       Someone Else'] })).toBeNull();
    // A second library in the same file is still found.
    const two = lines(source, '/**', ' * @author Another Person', ' * @license ISC', ' */');
    expect(firstUnlistedNotice(two, { markers: ['@author       Someone Else'] })).toEqual({ line: 7, text: '* @author Another Person' });
  });

  it("passes the package's own file headers, whoever they credit as an author", () => {
    const header = lines(
      '/**',
      ' * @author       A Contributor <contributor@example.org>',
      ' * @copyright    2013-2026 The Engine Company',
      ' * @license      {@link https://opensource.org/licenses/MIT|MIT License}',
      ' */',
    );
    expect(firstUnlistedNotice(header, { own: ['The Engine Company'] })).toBeNull();
    expect(firstUnlistedNotice(header, { own: [] })?.line).toBe(2);
    expect(firstUnlistedNotice(header, { own: ['Another Company'] })?.line).toBe(2);
  });

  it('does not take a header for the package\'s own when it also names another copyright holder', () => {
    const header = lines(
      '/**',
      ' * @author       A Contributor <contributor@example.org>',
      ' * @copyright    2018 Someone Else Ltd.',
      ' * @copyright    2013-2026 The Engine Company',
      ' * @license      MIT License',
      ' */',
    );
    expect(firstUnlistedNotice(header, { own: ['The Engine Company'] })?.line).toBe(2);
    expect(firstUnlistedNotice(header, { own: ['The Engine Company'], markers: ['2018 Someone Else Ltd.'] })).toBeNull();
  });

  it('does not take a header without a copyright line for the package\'s own', () => {
    const header = lines('/**', ' * @author       The Engine Company', ' * @license      MIT License', ' */');
    expect(firstUnlistedNotice(header, { own: ['The Engine Company'] })?.line).toBe(2);
  });

  it('passes a credit only when the comment is word for word the one that was looked at', () => {
    const credit = 'Checks the byte order.\n@author A Friend (@friend)';
    const source = lines('function check() {', '    // Checks the byte order.', '    // @author A Friend (@friend)', '    return 1;', '}');
    expect(firstUnlistedNotice(source, { credits: [credit] })).toBeNull();
    expect(firstUnlistedNotice(source)?.line).toBe(3);

    const grown = lines('    // Checks the byte order.', '    // @author A Friend (@friend)', '    // @license GPL-3.0');
    expect(firstUnlistedNotice(grown, { credits: [credit] })?.line).toBe(2);
  });

  it('does not account for a tag outside any comment', () => {
    const source = lines('var banner = "@license Shiny v1";');
    expect(firstUnlistedNotice(source, { own: ['The Engine Company'], credits: ['@license Shiny v1'] })?.line).toBe(1);
  });

  it('reads files with Windows line ends the same way', () => {
    const source = ['/**', ' * @author Someone Else', ' */', ''].join('\r\n');
    expect(firstUnlistedNotice(source)).toEqual({ line: 2, text: '* @author Someone Else' });
    expect(firstUnlistedNotice(source, { markers: ['@author Someone Else'] })).toBeNull();
  });
});

type Change = ((text: string) => string) | 'left out';

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * The generator itself, run on a copy of the project in which single files of node_modules are
 * changed or left out. The pure tests above prove what the guard finds; these prove that the
 * script uses it on every bundled file, reads its notices from the installed files and stops
 * loudly, writing nothing, when one of them is not there. Each case has a copy of its own, so
 * they run side by side.
 */
describe('the generator on a changed node_modules', { timeout: SCRIPT_TIMEOUT_MS }, () => {
  const made: string[] = [];
  afterAll(() => {
    for (const root of made) rmSync(root, { recursive: true, force: true });
  });

  function link(real: string, copy: string): void {
    if (statSync(real).isDirectory()) {
      symlinkSync(real, copy, 'junction');
      return;
    }
    try {
      symlinkSync(real, copy, 'file');
    } catch {
      // Where linking a file needs a privilege (Windows), a copy does the same.
      copyFileSync(real, copy);
    }
  }

  /** Links everything under `real` into `copy`, except the files named in `changes`. */
  function mirror(real: string, copy: string, changes: Record<string, Change>, prefix: string): void {
    mkdirSync(copy);
    for (const name of readdirSync(real)) {
      const path = prefix + name;
      const change = changes[path];
      if (change === 'left out') continue;
      if (change) {
        writeFileSync(join(copy, name), change(readFileSync(join(real, name), 'utf8')));
      } else if (Object.keys(changes).some((changed) => changed.startsWith(`${path}/`))) {
        mirror(join(real, name), join(copy, name), changes, `${path}/`);
      } else {
        link(join(real, name), join(copy, name));
      }
    }
  }

  /** Runs `--check` in a copy of the project whose node_modules differs by `changes`. */
  async function check(changes: Record<string, Change>): Promise<Run> {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'kl-licences-')));
    made.push(root);
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'public'));
    copyFileSync('scripts/gen-licences.mjs', join(root, 'scripts', 'gen-licences.mjs'));
    copyFileSync('public/licenses.txt', join(root, 'public', 'licenses.txt'));
    mirror(resolve('node_modules'), join(root, 'node_modules'), changes, '');

    const run = await new Promise<Run>((done, failed) => {
      const child = spawn(process.execPath, [join(root, 'scripts', 'gen-licences.mjs'), '--check']);
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
      child.on('error', failed);
      child.on('close', (status) => done({ status, stdout, stderr }));
    });
    // Whatever happened, a check must not have written the file.
    expect(readFileSync(join(root, 'public', 'licenses.txt'), 'utf8')).toBe(readFileSync('public/licenses.txt', 'utf8'));
    return run;
  }

  const PHASER = 'phaser/dist/phaser.esm.js';
  const GAMEANALYTICS = 'gameanalytics/dist/GameAnalytics.esm.js';
  const POSTHOG = 'posthog-js/dist/module.slim.no-external.js';

  it.concurrent('finds the copy up to date when nothing is changed (the control for the cases below)', async () => {
    const run = await check({ [GAMEANALYTICS]: (text) => text });
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('up to date');
    expect(run.status).toBe(0);
  });

  it.concurrent('stops at an @license comment that an upgrade brings into a bundled file', async () => {
    const run = await check({ [GAMEANALYTICS]: (text) => `${text}\n/*! @license Shiny v1.2.3 | shiny.example */\n` });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('gameanalytics/dist/GameAnalytics.esm.js line ');
    expect(run.stderr).toContain('attributes code to someone INCLUDED does not account for');
    expect(run.stderr).toContain('@license Shiny v1.2.3');
    expect(run.stdout).toBe('');
  });

  it.concurrent('stops at an @author header that an upgrade brings into the engine', async () => {
    const header = '\n/**\n * @author       Someone Else <someone@example.org>\n * @license      MIT License\n */\n';
    const run = await check({ [PHASER]: (text) => text + header });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('phaser/dist/phaser.esm.js line ');
    expect(run.stderr).toContain('@author       Someone Else');
  });

  it.concurrent('stops at a notice that a later posthog-js keeps in its minified file', async () => {
    const run = await check({ [POSTHOG]: (text) => `/*! @license Shiny v1 */${text}` });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('posthog-js/dist/module.slim.no-external.js line 1 ');
  });

  it.concurrent('stops when the licence file of Matter.js is not installed, instead of writing a text of its own', async () => {
    const run = await check({ 'phaser/src/physics/matter-js/lib/license.js': 'left out' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('phaser/src/physics/matter-js/lib/license.js cannot be read');
  });

  it.concurrent('stops when the header of poly-decomp no longer names its author', async () => {
    const run = await check({
      'phaser/src/physics/matter-js/poly-decomp/index.js': (text) => text.replace('Stefan Hedman <schteppe@gmail.com>', 'A New Maintainer'),
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('is no longer in a comment of phaser/src/physics/matter-js/poly-decomp/index.js');
  });

  it.concurrent('stops when the bundled file no longer states the version of Matter.js', async () => {
    const run = await check({ [PHASER]: (text) => text.replace("Matter.version = '", "Matter.release = '") });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('no longer states the version of Matter.js');
  });

  it.concurrent('stops when the bundled file no longer states the version of poly-decomp', async () => {
    const run = await check({ [PHASER]: (text) => text.replace(/\/\/  v\d+\.\d+\.\d+(?=\r?\n)/, '') });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('no longer states the version of poly-decomp');
  });

  it.concurrent('prints the version the bundled file states, so an upgraded library cannot keep its old entry', async () => {
    const run = await check({ [PHASER]: (text) => text.replace(/Matter\.version = '\d+\.\d+\.\d+';/, "Matter.version = '9.8.7';") });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('public/licenses.txt is missing or stale');
  });

  it.concurrent('stops when a comment listed as a credit has gone, so the list cannot grow stale', async () => {
    const run = await check({ [PHASER]: (text) => text.replace('// @author Matt DesLauriers (@mattdesl)', '// (credit removed)') });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('A comment listed under credits is no longer in phaser/dist/phaser.esm.js');
  });
});
