/**
 * The colours of the canvas, shared by the board and the island map. Four colours on a dark sea:
 * slate for land, fog white for marks, the lamp-glass colour for light (it comes from BoardLook /
 * IslandModel, not from here), and sea-glass teal for water that matters. Numbers are 0xRRGGBB.
 * The same values are used by the DOM interface in src/ui (as CSS custom properties).
 */
export const PALETTE = {
  /** Page and canvas background. */
  sea: 0x0b1420,
  /** A slightly lighter sea, for soft shapes on the background (swell lines, the island's shadow). */
  seaSoft: 0x101d2e,
  /** A land tile. */
  slate: 0x1b2b42,
  /** A raised or highlighted tile, tile edges. */
  slateLight: 0x27405f,
  /** A tile the line has covered (before the lamp-glass tint is mixed in). */
  slateDeep: 0x16233a,
  /** Text, outlines, mirrors, mist, the head of the line. */
  fog: 0xe1e8ee,
  /** Dimmed marks: unlit lantern outlines, hints of detail. */
  fogDim: 0x8fa0b3,
  /** Water under bridges and around the island map. */
  teal: 0x7ec4b8,
  /** The default lamp glass (amber). */
  amber: 0xffbf5e,
  /** Destructive controls only. Never used on the board. */
  coral: 0xef7d6a,
} as const;

/** High-contrast variants: darker ground, brighter and thicker marks. */
export const PALETTE_HIGH_CONTRAST = {
  ...PALETTE,
  sea: 0x05090f,
  seaSoft: 0x0a121d,
  slate: 0x22364f,
  slateLight: 0x3a5a80,
  slateDeep: 0x101a2b,
  fog: 0xffffff,
  fogDim: 0xc4d0dc,
} as const;

export type Palette = { readonly [K in keyof typeof PALETTE]: number };

export function paletteFor(highContrast: boolean): Palette {
  return highContrast ? PALETTE_HIGH_CONTRAST : PALETTE;
}

/** '#rrggbb' for a 0xRRGGBB number. */
export function cssColor(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}
