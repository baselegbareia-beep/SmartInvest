import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * public/licenses.txt is generated from node_modules by scripts/gen-licences.mjs. `--check` makes
 * the file again and compares: it fails here as soon as a package is upgraded (or brings a new
 * notice) without the file being written again, so a stale notice cannot ship.
 */
describe('the licence notices that travel with the game', () => {
  const notices = (): string => readFileSync('public/licenses.txt', 'utf8');

  it('are what the generator would write today', () => {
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

  it('have no dates or machine paths that would change from one run to the next', () => {
    const text = notices();
    expect(text).not.toMatch(/Generated (on|at) /);
    expect(text).not.toContain(process.cwd());
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r');
  });
});
