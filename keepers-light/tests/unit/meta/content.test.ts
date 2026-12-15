import { describe, expect, it } from 'vitest';
import { GAME } from '../../../src/config/game';
import { DISCOVERIES, DISCOVERY_ORDER } from '../../../src/content/discoveries';
import { CHAPTER_ONE, journalPage, PAGES, PROLOGUE } from '../../../src/content/journal';

/**
 * The rules the plan sets for the journal: every page's short text is two or three sentences and
 * ends on a question (the curiosity gap), and there is more to read for those who want it.
 */

/** A sentence ends at '.', '?' or '!', optionally inside a closing quote, followed by a space or the end. */
function sentences(text: string): string[] {
  return text.match(/[^.?!]+[.?!]+['"’”]?(?=\s|$)/g) ?? [];
}

describe('the sentence counter used below', () => {
  it.each([
    ['One. Two. Three?', 3],
    ['Just one?', 1],
    ["She said: 'Tonight I will leave it dark and see who comes to'. Then nothing. Why?", 3],
    ["It read: 'Come at three.' So I went. Would you?", 3],
    ['Forty-one going down, forty-three coming back. Where did the path find two more steps?', 2],
    ['One letter an hour: K, E, E, P, E, R. Keeper of what?', 2],
  ])('%j has %i', (text, count) => {
    expect(sentences(text)).toHaveLength(count);
  });
});

describe('chapter one', () => {
  it('has one page for every night of the chapter', () => {
    expect(PAGES).toHaveLength(GAME.chapterLength);
    expect(GAME.chapterLength).toBe(28);
  });

  it('numbers its pages 1 to 28 in order, after prologue 0', () => {
    expect(PROLOGUE.n).toBe(0);
    expect(PAGES.map((page) => page.n)).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
  });

  it('journalPage finds the prologue, every page, and nothing past the end', () => {
    expect(journalPage(0)).toBe(PROLOGUE);
    for (const page of PAGES) expect(journalPage(page.n)).toBe(page);
    expect(journalPage(29)).toBeUndefined();
  });

  it('the prologue contains the opening line', () => {
    expect(PROLOGUE.short).toContain('The last lantern went out at three in the morning.');
  });

  it('has a title, an island and a closing note', () => {
    expect(CHAPTER_ONE.title.length).toBeGreaterThan(0);
    expect(CHAPTER_ONE.island.length).toBeGreaterThan(0);
    expect(CHAPTER_ONE.complete.length).toBeGreaterThan(0);
  });
});

describe.each([PROLOGUE, ...PAGES].map((page) => [page.n, page] as const))('page %i', (_n, page) => {
  it('short text is two or three sentences', () => {
    const count = sentences(page.short).length;
    expect(count, `"${page.short}" has ${count} sentences`).toBeGreaterThanOrEqual(2);
    expect(count, `"${page.short}" has ${count} sentences`).toBeLessThanOrEqual(3);
  });

  it('short text ends with a question mark', () => {
    expect(page.short.trim().endsWith('?')).toBe(true);
  });

  it('has more to read', () => {
    expect(page.more.trim().length).toBeGreaterThan(0);
    expect(page.more).not.toBe(page.short);
  });

  it('is calm: no exclamation marks, no stray spaces', () => {
    for (const text of [page.short, page.more]) {
      expect(text).not.toContain('!');
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/\s{2,}/);
    }
  });
});

describe("the keeper's notes on the mechanics", () => {
  it('come in the order the mechanics first appear in the nights: fog, mirrors, bridges', () => {
    expect(DISCOVERY_ORDER).toEqual(['fog', 'mirror', 'bridge']);
    const debuts = DISCOVERY_ORDER.map((mechanic) => GAME.mechanicDebutNight[mechanic]);
    expect(debuts).toEqual([...debuts].sort((a, b) => a - b));
  });

  it('each says under its board what to do, in at most two plain sentences that fit one caption', () => {
    expect(DISCOVERY_ORDER.map((mechanic) => DISCOVERIES[mechanic].teach)).toEqual([
      'Fog: you cannot step into it. A lit lantern clears the fog around it.',
      'A mirror turns your line: leave it by the side it reflects you to.',
      'A bridge is crossed straight: on at one end, off at the other.',
    ]);
    for (const mechanic of DISCOVERY_ORDER) {
      const { id, teach } = DISCOVERIES[mechanic];
      expect(id).toBe(mechanic);
      expect(sentences(teach).length, mechanic).toBeLessThanOrEqual(2);
      expect(teach.length, mechanic).toBeLessThanOrEqual(80);
      expect(teach, mechanic).not.toContain('!');
    }
  });
});
