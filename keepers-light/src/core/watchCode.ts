import { GAME } from '../config/game';
import type { WatchKey } from '../contracts/levels';
import { mechanicsFromMask, mechanicsMask, normalizeWatchKey } from './recipes';

/**
 * Watch codes: the short text that reproduces a Night Watch board on another device.
 *
 * A code is 14 symbols written as XXXXX-XXXXX-XXXX (16 characters): 13 symbols of payload and one
 * check symbol. The alphabet has 32 symbols, digits and capital letters without I, L, O and U, so
 * a code survives being read aloud or typed by hand; lower case is accepted when decoding and
 * hyphens may be anywhere or missing.
 *
 * Payload, 65 bits, most significant first:
 *   generator version (5) | curve (1: 0 saw, 1 linear) | mechanics mask (3) | index (24) | seedBase (32)
 * Only the low five bits of the generator version fit, which is enough to tell neighbours apart.
 *
 * Check symbol: the payload symbols v0..v12 are read as elements of the field GF(32) and the check
 * is the sum of a^(i+1) * v_i, with `a` a generator of the field. Every single wrong symbol and
 * every swap of two neighbouring symbols changes that sum, so a mistyped code decodes to null
 * instead of to some other board.
 */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * What a code may be written with. Checked before upper-casing, because upper-casing turns some
 * other characters into letters of the alphabet (the long s into S, the ligature ff into FF) and
 * such text is not a code.
 */
const WRITTEN = /^[0-9A-Za-z-]*$/;
const PAYLOAD_SYMBOLS = 13;
const VERSION_BITS = 5;
const INDEX_BITS = 24;

/** Field sizes in payload order. */
const FIELD_BITS: readonly number[] = [VERSION_BITS, 1, 3, INDEX_BITS, 32];

/** Multiplies an element of GF(32) by the generator x, modulo x^5 + x^2 + 1. */
function timesGenerator(value: number): number {
  const shifted = value << 1;
  return shifted & 0x20 ? shifted ^ 0x25 : shifted;
}

function checkSymbol(symbols: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < PAYLOAD_SYMBOLS; i++) {
    let term = symbols[i]!;
    for (let k = 0; k <= i; k++) term = timesGenerator(term);
    sum ^= term;
  }
  return sum;
}

function versionField(): number {
  return GAME.generatorVersion % (1 << VERSION_BITS);
}

/**
 * The code of a key. The key is normalised first (see normalizeWatchKey), so keys that mean the
 * same board give the same code.
 */
export function encodeWatchCode(key: WatchKey): string {
  const k = normalizeWatchKey(key);
  const fields = [versionField(), k.curve === 'saw' ? 0 : 1, mechanicsMask(k.mechanics), k.index, k.seedBase];
  const bits: number[] = [];
  fields.forEach((value, f) => {
    for (let bit = FIELD_BITS[f]! - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  });

  const symbols: number[] = [];
  for (let i = 0; i < PAYLOAD_SYMBOLS; i++) {
    let symbol = 0;
    for (let b = 0; b < 5; b++) symbol = (symbol << 1) | bits[i * 5 + b]!;
    symbols.push(symbol);
  }
  symbols.push(checkSymbol(symbols));

  const text = symbols.map((symbol) => ALPHABET[symbol]!).join('');
  return `${text.slice(0, 5)}-${text.slice(5, 10)}-${text.slice(10)}`;
}

/** The key a code stands for, or null when it is malformed, mistyped or from another generator version. */
export function decodeWatchCode(code: string): WatchKey | null {
  if (typeof code !== 'string' || code.length > 32 || !WRITTEN.test(code)) return null;
  const symbols: number[] = [];
  for (const char of code.toUpperCase()) {
    if (char === '-') continue;
    const symbol = ALPHABET.indexOf(char);
    if (symbol < 0) return null;
    symbols.push(symbol);
  }
  if (symbols.length !== PAYLOAD_SYMBOLS + 1) return null;
  if (checkSymbol(symbols) !== symbols[PAYLOAD_SYMBOLS]) return null;

  const bits: number[] = [];
  for (let i = 0; i < PAYLOAD_SYMBOLS; i++) {
    for (let b = 4; b >= 0; b--) bits.push((symbols[i]! >>> b) & 1);
  }
  let at = 0;
  const fields = FIELD_BITS.map((width) => {
    let value = 0;
    // Doubling instead of shifting keeps the 32-bit seed unsigned.
    for (let b = 0; b < width; b++) value = value * 2 + bits[at++]!;
    return value;
  });
  const [version, curve, mask, index, seedBase] = fields as [number, number, number, number, number];
  if (version !== versionField()) return null;
  return { seedBase, index, mechanics: mechanicsFromMask(mask), curve: curve === 0 ? 'saw' : 'linear' };
}
