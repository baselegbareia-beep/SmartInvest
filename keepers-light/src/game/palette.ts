/**
 * The colours of the canvas, shared by the board and the island map. Four hues on a dark sea:
 * slate for land, fog white for marks, the lamp-glass colour for light (it comes from BoardLook /
 * IslandModel, not from here), and sea-glass teal for water that matters. Numbers are 0xRRGGBB.
 * The same values are used by the DOM interface in src/ui (as CSS custom properties).
 *
 * The board's night, its stone and the far lighthouse use short ramps of the same hues (night,
 * stone, moon and lamp, below the first block). Every colour is painted into a texture: the 2D
 * renderer does not tint, so nothing may rely on a tint.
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

  // The night behind the board, from the top of the stage down.
  zenith: 0x04080f,
  sky: 0x0b1729,
  /** The sky at the horizon, and the band of haze on it. */
  haze: 0x1c3050,
  seaTop: 0x13253d,
  seaMid: 0x0a1626,
  /** The sea at the foot of the stage, and the island's reflection. */
  deep: 0x060d18,
  swell: 0x2a4568,
  shallows: 0x113150,

  // The stone of the island.
  /** Between the flagstones, the strata of the cliff, the dark rocks. */
  groove: 0x15233a,
  stoneLow: 0x28405f,
  stoneHigh: 0x38557a,
  /** Moonlight on the top and left edges of a stone. */
  rim: 0x6d8bb3,
  cliffTop: 0x1f3049,
  cliffFoot: 0x0b1422,

  // Moonlight.
  /** The moon, the foam and the stars. */
  moon: 0xe1e8ee,
  /** A lantern's frame: 5:1 or more against every flagstone as painted (5.18 at the lightest; island.test.ts). */
  frame: 0xc4d0dc,

  // The lamp. The far lighthouse burns in these always; the board's light takes the player's glass.
  hot: 0xfff4de,
  light: 0xffd58f,
  ember: 0xff9a48,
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
  zenith: 0x000000,
  sky: 0x05090f,
  haze: 0x0a121d,
  seaTop: 0x05090f,
  seaMid: 0x05090f,
  deep: 0x000000,
  rim: 0xe1e8ee,
  frame: 0xe1e8ee,
} as const;

export type Palette = { readonly [K in keyof typeof PALETTE]: number };

export function paletteFor(highContrast: boolean): Palette {
  return highContrast ? PALETTE_HIGH_CONTRAST : PALETTE;
}

/** '#rrggbb' for a 0xRRGGBB number. */
export function cssColor(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}
