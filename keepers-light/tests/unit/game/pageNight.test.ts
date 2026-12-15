import { describe, expect, it } from 'vitest';
import { paintBackdrop, skyFrame } from '../../../src/game/board/backdrop';
import { PALETTE, PALETTE_HIGH_CONTRAST, cssColor } from '../../../src/game/palette';
import type { Palette } from '../../../src/game/palette';
import { recordingContext } from '../game-island/recordingContext';
import { bodyOf, sourceOf } from './source';

/**
 * The night round the stage, as the page's style sheets draw it: the stage and page rules of
 * src/ui/styles/layout.css, and the night's colours in tokens.css. Until the game has painted the
 * night (one frame after the first board can take input) the stage shows it as a CSS gradient, and
 * the painted night fades in over that: the two must agree, or the sky jumps as it fades in.
 */

/** A style sheet without its comments. */
function sheet(path: string): string {
  return sourceOf(path).replace(/\/\*[\s\S]*?\*\//g, '');
}

const LAYOUT = sheet('src/ui/styles/layout.css');
const TOKENS = sheet('src/ui/styles/tokens.css');

/** The night ramp of the palette and the custom property that carries each colour to the page. */
const RAMP: [keyof Palette, string][] = [
  ['zenith', '--zenith'],
  ['sky', '--sky'],
  ['haze', '--haze'],
  ['seaTop', '--sea-top'],
  ['seaMid', '--sea-mid'],
  ['deep', '--deep'],
];

/** The custom properties a rule's body sets, by name. */
function customProperties(body: string): Map<string, string> {
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((found) => [found[1]!, found[2]!.trim()]));
}

/** '#rrggbb' as the painter writes an opaque colour. */
function rgbaOf(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 0xff}, ${(value >> 8) & 0xff}, ${value & 0xff}, 1)`;
}

/** The items of a comma list at the top level of its brackets. */
function topLevelItems(list: string): string[] {
  const items: string[] = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < list.length; at++) {
    const char = list[at];
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) {
      items.push(list.slice(start, at).trim());
      start = at + 1;
    }
  }
  items.push(list.slice(start).trim());
  return items;
}

/** A stop's place on a stage `height` px tall whose horizon is `horizon` px down; NaN for a form this test does not know. */
function stopAt(place: string, height: number, horizon: number): number {
  const percent = /^(\d+(?:\.\d+)?)%$/.exec(place);
  if (percent) return (Number(percent[1]) / 100) * height;
  if (place === 'var(--horizon)') return horizon;
  const share = /^calc\((\d+(?:\.\d+)?) \* var\(--horizon\)\)$/.exec(place);
  return share ? Number(share[1]) * horizon : Number.NaN;
}

describe('the night round the stage, in the page style sheets', () => {
  const stageRule = bodyOf(LAYOUT, /^\.kl-stage \{/m);
  const bounded = customProperties(bodyOf(LAYOUT, /^@supports \(width: clamp\(1px, 2%, 3px\)\) \{/m)).get('--horizon') ?? '';
  const [, low, share, high] = /^clamp\((\d+)px, (\d+)%, (\d+)px\)$/.exec(bounded) ?? [];
  /** The stage gradient's horizon on a stage `height` px tall, in a browser that knows clamp(). */
  const cssHorizon = (height: number): number => Math.min(Number(high), Math.max(Number(low), (Number(share) / 100) * height));

  it.each([
    ['plain', /^:root \{/m, PALETTE],
    ['high contrast', /^body\.hc \{/m, PALETTE_HIGH_CONTRAST],
  ] as const)('gives the page the night ramp of the palette (%s)', (_look, rule, palette) => {
    const set = customProperties(bodyOf(TOKENS, rule));
    for (const [key, name] of RAMP) expect(set.get(name), name).toBe(cssColor(palette[key]));
  });

  it('puts the horizon of the stage gradient where the night is painted, on every stage height', () => {
    // A browser without clamp() keeps the share alone.
    expect(customProperties(stageRule).get('--horizon')).toBe(`${share}%`);
    for (let height = 60; height <= 1600; height += 7) {
      expect(Math.abs(cssHorizon(height) - skyFrame({ width: 390, height }).horizon), `a stage ${height} px tall`).toBeLessThanOrEqual(0.5);
    }
  });

  it.each([
    [390, 569],
    [760, 545],
    [489, 390],
  ])('draws on a %i x %i stage the colours the night is painted in, at the same heights', (width, height) => {
    const frame = skyFrame({ width, height });
    const { ctx, ops } = recordingContext(width, height);
    paintBackdrop(ctx, frame, { highContrast: false, dpr: 1 });
    /** The painted sky and sea: each vertical gradient that spans one of them, its stops in px down the stage. */
    const spans = [
      [0, frame.horizon],
      [frame.horizon, height],
    ];
    const painted = spans.flatMap(([top, bottom]) => {
      const set = ops.find((op) => {
        if (op.op !== 'set' || op.name !== 'fillStyle' || typeof op.value !== 'object' || op.value === null) return false;
        const args = (op.value as { args: number[] }).args;
        return args[0] === 0 && args[1] === top && args[2] === 0 && args[3] === bottom;
      });
      const stops = set && set.op === 'set' ? (set.value as { stops: [number, string][] }).stops : [];
      return stops.map(([offset, color]): [number, string] => [top! + offset * (bottom! - top!), color]);
    });
    expect(painted).toHaveLength(6);

    const tokens = customProperties(bodyOf(TOKENS, /^:root \{/m));
    const gradient = /background: linear-gradient\(([\s\S]*)\);/.exec(stageRule)?.[1] ?? '';
    const [direction, ...stops] = topLevelItems(gradient);
    expect(direction).toBe('to bottom');
    const drawn = stops.map((stop): [number, string] => {
      const [, name, place] = /^var\((--[\w-]+)\) (.+)$/.exec(stop) ?? [];
      return [stopAt(place ?? '', height, cssHorizon(height)), rgbaOf(tokens.get(name ?? '') ?? '')];
    });
    expect(drawn.map(([, color]) => color)).toEqual(painted.map(([, color]) => color));
    drawn.forEach(([y], i) => expect(Math.abs(y - painted[i]![0]), `stop ${i + 1}`).toBeLessThanOrEqual(0.5));
  });

  it('reaches 120 px under the stage with its swell: less than the rows under the stage in every one-column layout', () => {
    // Measured in a browser: 149 px under the stage at the least (a screen 460 px tall). A deeper
    // layer would reach past the foot of the page and give the page room to scroll.
    const layer = bodyOf(LAYOUT, /^\.kl-stagewrap::before \{/m);
    expect(layer).toMatch(/^\s*bottom: -120px;$/m);
    expect(layer).toMatch(/^\s*pointer-events: none;$/m);
  });

  it('draws no stars or swell round the stage when the stage is as tall as the screen (a phone on its side)', () => {
    // Wholly off screen there, and its 120 px under the stage let the page scroll: the layout shifted
    // up 68 px under the first board, and the top tab and the streak chip were out of reach.
    // The phone's rail layout, alone or with others that share its rules.
    const rail = bodyOf(LAYOUT, /^@media \(orientation: landscape\) and \(max-height: 500px\) and \(min-width: 560px\)(?:, [^{]+)? \{/m);
    expect(bodyOf(rail, /^\s*\.kl-stagewrap::before \{/m).trim()).toBe('display: none;');
  });
});
