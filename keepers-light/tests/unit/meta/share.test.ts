import { describe, expect, it } from 'vitest';
import type { Stars } from '../../../src/contracts/save';
import { challengeReplyText, dailyShareText, gameLinkText, lanternsText, starsText, triesText, watchChallengeText } from '../../../src/meta/share';

const URL = 'https://example.com/';
const CHALLENGE_URL = 'https://example.com/#watch-1-abc';

function count(text: string, piece: string): number {
  return text.split(piece).length - 1;
}

describe('dailyShareText', () => {
  it('wording a is exactly the planned text', () => {
    expect(dailyShareText({ night: 6, lanterns: 4, stars: 3, attempts: 1, url: URL, wording: 'a' })).toBe(
      "Keeper's Light · Night 6\n🏮🏮🏮🏮 ⭐⭐⭐\nLit on the first try\nhttps://example.com/",
    );
  });

  it('wording b adds one inviting line before the link', () => {
    expect(dailyShareText({ night: 6, lanterns: 4, stars: 3, attempts: 1, url: URL, wording: 'b' })).toBe(
      "Keeper's Light · Night 6\n🏮🏮🏮🏮 ⭐⭐⭐\nLit on the first try\nOne line, every tile. Same island for everyone tonight.\nhttps://example.com/",
    );
  });

  it('several tries, two stars', () => {
    expect(dailyShareText({ night: 123, lanterns: 2, stars: 2, attempts: 3, url: URL, wording: 'a' })).toBe(
      "Keeper's Light · Night 123\n🏮🏮 ⭐⭐☆\nLit in 3 tries\nhttps://example.com/",
    );
  });

  it('one star, many tries', () => {
    expect(dailyShareText({ night: 30, lanterns: 6, stars: 1, attempts: 12, url: URL, wording: 'a' })).toBe(
      "Keeper's Light · Night 30\n🏮🏮🏮🏮🏮🏮 ⭐☆☆\nLit in 12 tries\nhttps://example.com/",
    );
  });

  it('has one lantern emoji per lantern and three star marks, for every count', () => {
    for (let lanterns = 1; lanterns <= 12; lanterns++) {
      for (const stars of [1, 2, 3] as Stars[]) {
        const text = dailyShareText({ night: 9, lanterns, stars, attempts: 2, url: URL, wording: 'a' });
        expect(count(text, '🏮')).toBe(lanterns);
        expect(count(text, '⭐')).toBe(stars);
        expect(count(text, '☆')).toBe(3 - stars);
      }
    }
  });

  it('without a link there is no empty last line', () => {
    expect(dailyShareText({ night: 6, lanterns: 1, stars: 3, attempts: 1, url: '', wording: 'a' })).toBe(
      "Keeper's Light · Night 6\n🏮 ⭐⭐⭐\nLit on the first try",
    );
  });

  it('two results of the same night with the same counts are the same text: the route is not in it', () => {
    const one = dailyShareText({ night: 6, lanterns: 4, stars: 2, attempts: 2, url: URL, wording: 'a' });
    const other = dailyShareText({ night: 6, lanterns: 4, stars: 2, attempts: 2, url: URL, wording: 'a' });
    expect(one).toBe(other);
    expect(one.split('\n')).toHaveLength(4);
  });
});

describe('the pieces', () => {
  it.each<[Stars, string]>([
    [3, '⭐⭐⭐'],
    [2, '⭐⭐☆'],
    [1, '⭐☆☆'],
  ])('%i stars read %s', (stars, text) => {
    expect(starsText(stars)).toBe(text);
  });

  it.each([
    [1, 'Lit on the first try'],
    [0, 'Lit on the first try'],
    [2, 'Lit in 2 tries'],
    [3, 'Lit in 3 tries'],
    [40, 'Lit in 40 tries'],
  ])('%i attempts read "%s"', (attempts, text) => {
    expect(triesText(attempts)).toBe(text);
  });

  it.each([
    [0, ''],
    [-2, ''],
    [1, '🏮'],
    [3, '🏮🏮🏮'],
    [2.9, '🏮🏮'],
  ])('%d lanterns', (lanterns, text) => {
    expect(lanternsText(lanterns)).toBe(text);
  });
});

describe('watchChallengeText', () => {
  it('wording a', () => {
    expect(watchChallengeText({ stars: 2, url: CHALLENGE_URL, wording: 'a' })).toBe(
      "Keeper's Light · Night Watch\n⭐⭐☆\nI lit this island. Would you like to try the same one?\nhttps://example.com/#watch-1-abc",
    );
  });

  it('wording b adds one line before the link', () => {
    expect(watchChallengeText({ stars: 3, url: CHALLENGE_URL, wording: 'b' })).toBe(
      "Keeper's Light · Night Watch\n⭐⭐⭐\nI lit this island. Would you like to try the same one?\nOne line, every tile. Take as long as you like.\nhttps://example.com/#watch-1-abc",
    );
  });

  it("carries the friend's link as its last line", () => {
    for (const wording of ['a', 'b'] as const) {
      expect(watchChallengeText({ stars: 1, url: CHALLENGE_URL, wording }).split('\n').pop()).toBe(CHALLENGE_URL);
    }
  });
});

describe('challengeReplyText', () => {
  it.each<[Stars, number, string]>([
    [3, 1, "Keeper's Light · Your island\n⭐⭐⭐\nLit on the first try. Thank you for sending it.\nhttps://example.com/#watch-1-abc"],
    [1, 4, "Keeper's Light · Your island\n⭐☆☆\nLit in 4 tries. Thank you for sending it.\nhttps://example.com/#watch-1-abc"],
  ])('%i stars in %i tries', (stars, attempts, text) => {
    expect(challengeReplyText({ stars, attempts, url: CHALLENGE_URL })).toBe(text);
  });
});

describe('gameLinkText', () => {
  it('is the title, one line about the game, and the link', () => {
    expect(gameLinkText(URL)).toBe("Keeper's Light\nOne line, every tile. A new island every night.\nhttps://example.com/");
  });
});

describe('every share text', () => {
  const texts: string[] = [];
  for (const wording of ['a', 'b'] as const) {
    for (const stars of [1, 2, 3] as Stars[]) {
      for (const attempts of [1, 2, 7]) {
        texts.push(dailyShareText({ night: 41, lanterns: 5, stars, attempts, url: URL, wording }));
        texts.push(challengeReplyText({ stars, attempts, url: CHALLENGE_URL }));
      }
      texts.push(watchChallengeText({ stars, url: CHALLENGE_URL, wording }));
    }
  }
  texts.push(gameLinkText(URL));

  it('has no exclamation mark and no hashtag outside the link', () => {
    for (const text of texts) {
      const words = text.split('\n').slice(0, -1).join('\n');
      expect(words).not.toContain('!');
      expect(words).not.toContain('#');
    }
  });

  it('says nothing about the shape of the island or the route', () => {
    const spoilers = /\b(up|down|left|right|north|south|east|west|row|column|corner|turn|mirror|bridge|fog|path|route|start|end|\d+\s*x\s*\d+)\b/i;
    for (const text of texts) {
      const words = text.split('\n').slice(0, -1).join('\n');
      expect(words).not.toMatch(spoilers);
      expect(words).not.toMatch(/[←→↑↓↖↗↘↙⬆⬇⬅➡]/u);
    }
  });

  it('is never a taunt and never hurries anyone', () => {
    const unkind = /\b(beat|faster|better than|can you|bet you|dare|only|hurry|quick|last chance|now)\b/i;
    for (const text of texts) expect(text.split('\n').slice(0, -1).join('\n')).not.toMatch(unkind);
  });

  it('starts with the name of the game and ends with the link', () => {
    for (const text of texts) {
      expect(text.startsWith("Keeper's Light")).toBe(true);
      expect(text.split('\n').pop()).toMatch(/^https:\/\/example\.com\//);
    }
  });
});
