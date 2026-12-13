import { describe, expect, it } from 'vitest';
import { codeOf, sourceOf } from '../game/source';
import { hasOwn } from '../../../src/services/hasOwn';

/**
 * Review finding quality-2 (results/review-quality.md): `Object.hasOwn` was the one built-in that
 * kept the game from starting before Safari 15.4 / Chrome 93. The helper answers the same
 * question with what older browsers have.
 */
describe('hasOwn', () => {
  it('is true for a key the object holds itself, whatever its value', () => {
    const held = { a: 1, b: undefined, c: null, 0: 'zero', '': 'empty' };
    for (const key of ['a', 'b', 'c', '0', '']) expect(hasOwn(held, key), key).toBe(true);
    expect(hasOwn(held, 0)).toBe(true);
    expect(hasOwn(['x'], 0)).toBe(true);
    expect(hasOwn(['x'], 'length')).toBe(true);
  });

  it('is false for a key that is missing or only inherited', () => {
    const held = { a: 1 };
    for (const key of ['b', 'toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf']) expect(hasOwn(held, key), key).toBe(false);
    expect(hasOwn(Object.create({ inherited: 1 }) as object, 'inherited')).toBe(false);
    expect(hasOwn(['x'], 1)).toBe(false);
  });

  it('answers for an object without a prototype, which has no method of its own to ask', () => {
    const bare = Object.create(null) as Record<string, unknown>;
    bare.a = 1;
    expect(hasOwn(bare, 'a')).toBe(true);
    expect(hasOwn(bare, 'b')).toBe(false);
    expect(hasOwn(bare, 'toString')).toBe(false);
  });

  it('is not fooled by an own key named hasOwnProperty, as parsed JSON may carry', () => {
    const parsed = JSON.parse('{"hasOwnProperty":"not a function","juice":"minimal"}') as object;
    expect(hasOwn(parsed, 'hasOwnProperty')).toBe(true);
    expect(hasOwn(parsed, 'juice')).toBe(true);
    expect(hasOwn(parsed, 'missing')).toBe(false);
    const lying = { hasOwnProperty: () => true };
    expect(hasOwn(lying, 'missing')).toBe(false);
  });

  it('sees a key named __proto__ that JSON made an own property, and symbols', () => {
    const parsed = JSON.parse('{"__proto__":{"polluted":true}}') as object;
    expect(hasOwn(parsed, '__proto__')).toBe(true);
    expect(hasOwn(parsed, 'polluted')).toBe(false);
    const mark = Symbol('mark');
    expect(hasOwn({ [mark]: 1 }, mark)).toBe(true);
    expect(hasOwn({}, mark)).toBe(false);
  });

  it('does not call the built-in it replaces', () => {
    expect(codeOf(sourceOf('src/services/hasOwn.ts'))).not.toMatch(/Object\s*\.\s*hasOwn\b(?!Property)/);
  });
});
