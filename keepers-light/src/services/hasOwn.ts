/**
 * True when `key` is a property of `object` itself, not one it inherits.
 *
 * This is `Object.hasOwn`, written with what every browser has had for twenty years: that one
 * built-in (Safari 15.4, Chrome 93) was all that kept the game from starting in older browsers
 * that can run everything else in it. The method is taken from `Object.prototype` and never from
 * the object, so it also answers for an object without a prototype and for one that carries a
 * key named `hasOwnProperty` of its own (both arrive in stored and fetched JSON).
 */
export function hasOwn(object: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}
