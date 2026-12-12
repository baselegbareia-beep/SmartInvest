/** Colour arithmetic for the island painter. Colours are 0xRRGGBB numbers, as in the palette. */

/** `a` at t = 0, `b` at t = 1, a straight blend per channel in between. */
export function mix(a: number, b: number, t: number): number {
  const k = Math.min(1, Math.max(0, t));
  const channel = (shift: number): number => {
    const from = (a >> shift) & 0xff;
    const to = (b >> shift) & 0xff;
    return Math.round(from + (to - from) * k);
  };
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** A CSS colour for a 2D canvas context. */
export function rgba(color: number, alpha: number): string {
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${(color >> 16) & 0xff},${(color >> 8) & 0xff},${color & 0xff},${Math.round(a * 1000) / 1000})`;
}
