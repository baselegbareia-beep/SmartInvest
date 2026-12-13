import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mechanic } from '../../../src/config/game';
import type { WatchKey } from '../../../src/contracts/levels';
import { mulberry32 } from '../../../src/core/rng';
import { decodeWatchCode, encodeWatchCode } from '../../../src/core/watchCode';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const SUBSETS: Mechanic[][] = [[], ['mirror'], ['fog'], ['bridge'], ['mirror', 'fog'], ['mirror', 'bridge'], ['fog', 'bridge'], ['mirror', 'fog', 'bridge']];

const KEY: WatchKey = { seedBase: 0xcafef00d, index: 41, mechanics: ['mirror', 'bridge'], curve: 'saw' };

afterEach(() => {
  vi.doUnmock('../../../src/config/game');
  vi.resetModules();
});

describe('watch codes', () => {
  it('round-trip every field, including the extremes', () => {
    const rng = mulberry32(8);
    const keys: WatchKey[] = [
      { seedBase: 0, index: 0, mechanics: [], curve: 'saw' },
      { seedBase: 0xffffffff, index: 0xffffff, mechanics: ['mirror', 'fog', 'bridge'], curve: 'linear' },
      { seedBase: 0x80000000, index: 1_000_000, mechanics: ['fog'], curve: 'saw' },
    ];
    for (let i = 0; i < 300; i++) {
      keys.push({ seedBase: rng(), index: rng() % 1_200_000, mechanics: SUBSETS[rng() % 8]!, curve: rng() % 2 === 0 ? 'saw' : 'linear' });
    }
    for (const key of keys) expect(decodeWatchCode(encodeWatchCode(key)), JSON.stringify(key)).toEqual(key);
  });

  it('are 16 characters of digits, capital letters and hyphens, safe in a URL fragment', () => {
    const rng = mulberry32(9);
    for (let i = 0; i < 200; i++) {
      const code = encodeWatchCode({ seedBase: rng(), index: rng() % 5000, mechanics: SUBSETS[i % 8]!, curve: i % 2 === 0 ? 'saw' : 'linear' });
      expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]{4}$/);
      expect(code.length).toBeLessThanOrEqual(16);
      expect(encodeURIComponent(code)).toBe(code);
    }
  });

  it('give different codes to different boards', () => {
    const codes = new Set<string>();
    for (let index = 0; index < 50; index++) {
      for (const mechanics of SUBSETS) {
        codes.add(encodeWatchCode({ ...KEY, index, mechanics }));
        codes.add(encodeWatchCode({ ...KEY, index, mechanics, curve: 'linear' }));
        codes.add(encodeWatchCode({ ...KEY, index, mechanics, seedBase: KEY.seedBase + 1 }));
      }
    }
    expect(codes.size).toBe(50 * 8 * 3);
  });

  it('return mechanics in the order mirror, fog, bridge whatever order the key had', () => {
    const code = encodeWatchCode({ ...KEY, mechanics: ['bridge', 'mirror', 'fog', 'mirror'] });
    expect(decodeWatchCode(code)!.mechanics).toEqual(['mirror', 'fog', 'bridge']);
    expect(code).toBe(encodeWatchCode({ ...KEY, mechanics: ['mirror', 'fog', 'bridge'] }));
  });

  it('normalise the key: a negative or fractional index and a signed seed mean the same board', () => {
    expect(decodeWatchCode(encodeWatchCode({ ...KEY, index: -3 }))!.index).toBe(0);
    expect(decodeWatchCode(encodeWatchCode({ ...KEY, index: 7.9 }))!.index).toBe(7);
    expect(decodeWatchCode(encodeWatchCode({ ...KEY, index: 1e12 }))!.index).toBe(0xffffff);
    expect(decodeWatchCode(encodeWatchCode({ ...KEY, seedBase: -1 }))!.seedBase).toBe(0xffffffff);
  });

  it('reject every single mistyped character', () => {
    const code = encodeWatchCode(KEY);
    let tried = 0;
    for (let at = 0; at < code.length; at++) {
      if (code[at] === '-') continue;
      for (const wrong of ALPHABET) {
        if (wrong === code[at]) continue;
        expect(decodeWatchCode(code.slice(0, at) + wrong + code.slice(at + 1)), `position ${at}, ${wrong}`).toBeNull();
        tried++;
      }
    }
    expect(tried).toBe(14 * 31);
  });

  it('reject every swap of two different neighbouring characters', () => {
    const rng = mulberry32(10);
    let tried = 0;
    for (let i = 0; i < 40; i++) {
      const plain = encodeWatchCode({ seedBase: rng(), index: rng() % 100000, mechanics: SUBSETS[i % 8]!, curve: 'saw' }).replace(/-/g, '');
      for (let at = 0; at + 1 < plain.length; at++) {
        if (plain[at] === plain[at + 1]) continue;
        const swapped = plain.slice(0, at) + plain[at + 1] + plain[at] + plain.slice(at + 2);
        expect(decodeWatchCode(swapped)).toBeNull();
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(400);
  });

  it('accept lower case and any hyphenation, and nothing else', () => {
    const code = encodeWatchCode(KEY);
    expect(decodeWatchCode(code.toLowerCase())).toEqual(KEY);
    expect(decodeWatchCode(code.replace(/-/g, ''))).toEqual(KEY);
    expect(decodeWatchCode(`-${code.replace(/-/g, '--')}-`)).toEqual(KEY);
    for (const bad of ['', '-', code.slice(0, -1), `${code}0`, `${code} `, code.replace('-', '_'), code.replace('-', ' '), 'watch-' + code, 'IIIII-LLLLL-OOOO', '?'.repeat(16), 'A'.repeat(4000)]) {
      expect(decodeWatchCode(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(decodeWatchCode(undefined as unknown as string)).toBeNull();
    expect(decodeWatchCode(12345 as unknown as string)).toBeNull();
  });

  it('refuse the four letters left out of the alphabet, even where they look like a digit or letter of the code', () => {
    const rng = mulberry32(12);
    const lookalikes: [string, string][] = [
      ['1', 'I'],
      ['1', 'L'],
      ['0', 'O'],
      ['V', 'U'],
    ];
    const tried = new Map<string, number>();
    for (let i = 0; i < 200; i++) {
      const code = encodeWatchCode({ seedBase: rng(), index: rng() % 100000, mechanics: SUBSETS[i % 8]!, curve: 'saw' });
      expect(code).not.toMatch(/[ILOU]/);
      for (const [symbol, lookalike] of lookalikes) {
        if (!code.includes(symbol)) continue;
        expect(decodeWatchCode(code.replace(symbol, lookalike)), `${code} with ${lookalike}`).toBeNull();
        expect(decodeWatchCode(code.replace(symbol, lookalike.toLowerCase())), `${code} with ${lookalike}`).toBeNull();
        tried.set(lookalike, (tried.get(lookalike) ?? 0) + 1);
      }
    }
    for (const [, lookalike] of lookalikes) expect(tried.get(lookalike), lookalike).toBeGreaterThan(20);
  });

  it('refuse characters that only turn into letters of the alphabet when upper-cased', () => {
    // The long s (U+017F) upper-cases to S: a code with one in the place of an S used to decode to the same key.
    const rng = mulberry32(11);
    let tried = 0;
    for (let i = 0; i < 300; i++) {
      const key: WatchKey = { seedBase: rng(), index: rng() % 100000, mechanics: SUBSETS[i % 8]!, curve: i % 2 === 0 ? 'saw' : 'linear' };
      const code = encodeWatchCode(key);
      if (!code.includes('S')) continue;
      const withLongS = code.replace('S', '\u017f');
      expect(withLongS.toUpperCase()).toBe(code);
      expect(decodeWatchCode(code)).toEqual(key);
      expect(decodeWatchCode(withLongS), code).toBeNull();
      expect(decodeWatchCode(withLongS.toLowerCase()), code).toBeNull();
      tried++;
    }
    expect(tried).toBeGreaterThan(50);
    // The three strings of the review that found this.
    for (const code of ['10000-31WDV-SP4M', '10000-3ATMS-PH62', '16000-3G000-0ZPS']) {
      expect(decodeWatchCode(code.replace('S', '\u017f')), code).toBeNull();
    }

    // The ligature ff (U+FB00) upper-cases to the two letters FF.
    const doubled = encodeWatchCode({ seedBase: 495, index: 20, mechanics: [], curve: 'saw' });
    expect(doubled).toContain('FF');
    expect(doubled.replace('FF', '\ufb00').toUpperCase()).toBe(doubled);
    expect(decodeWatchCode(doubled)).not.toBeNull();
    expect(decodeWatchCode(doubled.replace('FF', '\ufb00'))).toBeNull();

    // Nothing outside ASCII letters, digits and hyphens is a code, whatever it looks like.
    const code = encodeWatchCode(KEY);
    for (const odd of ['\u212a', '\u0131', '\u0130', '\uff21', '\u00df', '\u0660', '\u00e9', '\u0391', '\n', '\u200b', '_', '+', '/', '%2D']) {
      expect(decodeWatchCode(odd + code), JSON.stringify(odd)).toBeNull();
      expect(decodeWatchCode(code + odd), JSON.stringify(odd)).toBeNull();
      expect(decodeWatchCode(code.replace('-', odd)), JSON.stringify(odd)).toBeNull();
      expect(decodeWatchCode(odd + code.slice(1)), JSON.stringify(odd)).toBeNull();
    }
  });

  it('reject a code made by a different generator version', async () => {
    const code = encodeWatchCode(KEY);
    vi.resetModules();
    vi.doMock('../../../src/config/game', async (original) => {
      const real = await original<typeof import('../../../src/config/game')>();
      return { ...real, GAME: { ...real.GAME, generatorVersion: real.GAME.generatorVersion + 1 } };
    });
    const next = await import('../../../src/core/watchCode');
    expect(next.decodeWatchCode(code)).toBeNull();
    const newer = next.encodeWatchCode(KEY);
    expect(newer).not.toBe(code);
    expect(next.decodeWatchCode(newer)).toEqual(KEY);
    expect(decodeWatchCode(newer)).toBeNull();
  });

  it('is pinned: these codes are in shared links and must keep decoding', () => {
    expect(encodeWatchCode(KEY)).toBe('1A000-575FX-W0DD');
    expect(encodeWatchCode({ seedBase: 1, index: 17, mechanics: [], curve: 'saw' })).toBe('10000-24000-001G');
    expect(decodeWatchCode('1ZZZZ-ZZZZZ-ZZZQ')).toEqual({ seedBase: 0xffffffff, index: 0xffffff, mechanics: ['mirror', 'fog', 'bridge'], curve: 'linear' });
  });
});
