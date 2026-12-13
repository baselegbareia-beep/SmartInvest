import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAILURE_NOTE_STYLE, failureText, shortcutFor, unseenBefore } from '../../../src/app/entry';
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

/** The page's record of [time, state] pairs (index.html) summed up for the controller (AppDeps.unseen). */
describe('the time a page spent hidden before the game started (fixcheck-last F1)', () => {
  it('a page hidden from its first moment and still hidden: the stretch runs from 0', () => {
    expect(unseenBefore([[0, 'hidden']], 3_000, true)).toEqual({ ms: 0, since: 0 });
  });

  it('a page never hidden: nothing', () => {
    expect(unseenBefore([[0, 'visible']], 3_000, false)).toEqual({ ms: 0, since: null });
  });

  it('every stretch that is over is added up, and only those', () => {
    const record = [[0, 'visible'], [400, 'hidden'], [1_000, 'visible'], [1_500, 'hidden'], [2_500, 'visible']];
    expect(unseenBefore(record, 3_000, false)).toEqual({ ms: 1_600, since: null });
    expect(unseenBefore([...record, [2_800, 'hidden']], 3_000, true)).toEqual({ ms: 1_600, since: 2_800 });
  });

  it('hidden from the start and shown since: the whole stretch is over', () => {
    expect(unseenBefore([[0, 'hidden'], [2_200, 'visible']], 3_000, false)).toEqual({ ms: 2_200, since: null });
  });

  it('the page as it is now wins over a record that missed the last change', () => {
    // Hidden again after the last note: the stretch began no later than now.
    expect(unseenBefore([[0, 'visible']], 3_000, true)).toEqual({ ms: 0, since: 3_000 });
    // In front now though the record ends hidden: that stretch ends now.
    expect(unseenBefore([[0, 'hidden']], 3_000, false)).toEqual({ ms: 3_000, since: null });
  });

  it('two hidden notes in a row are one stretch, from the first', () => {
    expect(unseenBefore([[0, 'hidden'], [800, 'hidden'], [1_200, 'visible']], 3_000, false)).toEqual({ ms: 1_200, since: null });
  });

  it('a record that is missing or damaged counts for nothing, and never for more than the page has been open', () => {
    for (const record of [null, undefined, 'hidden', {}, [], [null], [['0', 'hidden']], [[Number.NaN, 'hidden']]]) {
      expect(unseenBefore(record, 3_000, false)).toEqual({ ms: 0, since: null });
    }
    expect(unseenBefore(null, 3_000, true)).toEqual({ ms: 0, since: 3_000 });
    // Times from the future or out of order are held between the last note and now.
    expect(unseenBefore([[0, 'visible'], [9_000, 'hidden']], 3_000, true)).toEqual({ ms: 0, since: 3_000 });
    expect(unseenBefore([[0, 'hidden'], [2_000, 'visible'], [1_000, 'hidden']], 3_000, false)).toEqual({ ms: 3_000, since: null });
    expect(unseenBefore([[-500, 'hidden'], [1_000, 'visible']], 3_000, false)).toEqual({ ms: 1_000, since: null });
  });

  it('the page takes the record over on the clock the controller counts with, and says how it starts', () => {
    const body = /function boot\(\): void \{([\s\S]*?)\n\}/.exec(main)?.[1] ?? '';
    expect(body).toContain("const hiddenNow = document.visibilityState === 'hidden';");
    expect(body).toContain("const record = typeof window.klTakeVisibility === 'function' ? window.klTakeVisibility() : null;");
    expect(body).toContain('unseen: unseenBefore(record, timers.now(), hiddenNow),');
    expect(body).toContain('if (hiddenNow) app.pageHidden();');
    // Taken over in the same task in which the game starts listening: no change falls between.
    const taken = body.indexOf('window.klTakeVisibility()');
    const listening = body.indexOf("document.addEventListener('visibilitychange'");
    expect(taken).toBeGreaterThan(0);
    expect(listening).toBeGreaterThan(taken);
    expect(body.slice(taken, listening)).not.toMatch(/await|then\(|setTimeout|after\(/);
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
