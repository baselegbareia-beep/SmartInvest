/** Colour arithmetic for the canvas painters. Colours are 0xRRGGBB numbers, as in ../palette. */

function channel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

/** A straight blend of two colours: `t` = 0 gives `a`, 1 gives `b`. */
export function mix(a: number, b: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const r = ((a >> 16) & 0xff) + (((b >> 16) & 0xff) - ((a >> 16) & 0xff)) * k;
  const g = ((a >> 8) & 0xff) + (((b >> 8) & 0xff) - ((a >> 8) & 0xff)) * k;
  const bl = (a & 0xff) + ((b & 0xff) - (a & 0xff)) * k;
  return (channel(r) << 16) | (channel(g) << 8) | channel(bl);
}

/** A CSS colour for Canvas 2D: 'rgba(r, g, b, a)'. */
export function rgba(color: number, alpha = 1): string {
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff}, ${a})`;
}
