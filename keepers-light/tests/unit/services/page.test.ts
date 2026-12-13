import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BOOT } from '../../../src/content/strings';

/**
 * index.html carries a few lines of plain script that say "could not start" when one of the
 * game's own files cannot be loaded. It cannot import the sentence, so this test keeps its copy
 * equal to the one the game shows for failures after loading (src/main.ts, BOOT.failed).
 */
describe('the page the game is served in', () => {
  const page = readFileSync('index.html', 'utf8');
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';

  it('says the same sentence as the game when a script or stylesheet of its own is blocked', () => {
    const literal = /note\.textContent = ("(?:[^"\\]|\\.)*");/.exec(script)?.[1];
    expect(literal).toBeDefined();
    expect(JSON.parse(literal ?? '""')).toBe(BOOT.failed);
  });

  it('uses the same element as the game, so the two never show at once', () => {
    expect(script).toContain("note.id = 'kl-failed'");
    expect(script).toContain("document.getElementById('kl-failed')");
    expect(readFileSync('src/main.ts', 'utf8')).toContain("note.id = 'kl-failed'");
  });

  it('listens before any file of the game is asked for', () => {
    const listener = page.indexOf("addEventListener(\n        'error'");
    expect(listener).toBeGreaterThan(-1);
    expect(listener).toBeLessThan(page.indexOf('src="/src/main.ts"'));
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('</head>'));
    // Capture phase: a failed load does not bubble.
    expect(script).toMatch(/,\s*true\s*\);\s*$/);
  });
});
