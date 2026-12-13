import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAILURE_NOTE_STYLE, failureText, shortcutFor } from '../../../src/app/entry';
import { BOOT } from '../../../src/content/strings';

/** src/main.ts runs the game when it is imported, so what it does with these is checked in its text. */
const main = readFileSync('src/main.ts', 'utf8');

describe('the keyboard shortcuts (quality-5)', () => {
  it('Z and Backspace step back, R restarts, H shows a hint, in either case', () => {
    expect(['z', 'Z', 'Backspace', 'r', 'R', 'h', 'H'].map(shortcutFor)).toEqual(['undo', 'undo', 'undo', 'restart', 'restart', 'hint', 'hint']);
  });

  it('a key event without a key, or with any other key, stands for nothing', () => {
    for (const key of [undefined, null, 0, {}, '', 'x', 'Enter', ' ', 'Unidentified']) expect(shortcutFor(key)).toBeNull();
  });

  it('names that every object has are no keys', () => {
    for (const key of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) expect(shortcutFor(key)).toBeNull();
  });

  it('the page asks it, and never reads the key of an event itself', () => {
    expect(main).toContain('const shortcut = shortcutFor(event.key);');
    expect(main).not.toMatch(/event\.key\.toLowerCase\(\)/);
  });
});

describe('the note when the game cannot start (the double fault of fix-engine3)', () => {
  it('looks exactly like the note of the page itself, so it is laid out wherever that one is', () => {
    const page = readFileSync('index.html', 'utf8');
    const style = /note\.style\.cssText =\s*'([^']+)'/.exec(page)?.[1];
    expect(style).toBeDefined();
    expect(FAILURE_NOTE_STYLE).toBe(style);
    expect(FAILURE_NOTE_STYLE).not.toMatch(/inset|grid/);
  });

  it('keeps the words of the note it takes the place of: too old stays too old', () => {
    expect(failureText(null)).toBe(BOOT.failed);
    expect(failureText(BOOT.failed)).toBe(BOOT.failed);
    expect(failureText(BOOT.tooOld)).toBe(BOOT.tooOld);
    expect(failureText('')).toBe(BOOT.failed);
  });

  it('takes over a note that is already there instead of leaving it to the page, which takes its own away', () => {
    const body = /function showFailure\(\): void \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toContain("const previous = document.getElementById('kl-failed');");
    expect(body).toContain('note.textContent = failureText(previous ? previous.textContent : null);');
    expect(body).toContain('previous?.remove();');
    expect(body).toContain('note.style.cssText = FAILURE_NOTE_STYLE;');
    expect(body).toContain('document.body.appendChild(note);');
    // No early way out when a note is there: that was the fault.
    expect(body).not.toMatch(/return/);
    expect(main).toMatch(/try \{\s*boot\(\);\s*\} catch \(error\) \{\s*showFailure\(\);\s*throw error;\s*\}/);
  });
});
