/**
 * Renders the app icons from one SVG drawing with the Chromium that Playwright already has:
 *
 *   node scripts/make-icons.mjs
 *
 * writes public/favicon.svg and public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon}.png.
 * The output is committed; run this again only when the mark or the palette changes.
 *
 * The mark is the game in one glance: the keeper's disc, a short line of light, and a lit
 * lantern diamond, on the night sea. Colours are read from src/game/palette.ts.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** '#rrggbb' for each named colour of the PALETTE object in src/game/palette.ts. */
async function readPalette() {
  const source = await readFile(resolve(root, 'src/game/palette.ts'), 'utf8');
  const block = source.slice(source.indexOf('export const PALETTE = {'), source.indexOf('} as const;'));
  const colours = {};
  for (const [, name, hex] of block.matchAll(/^\s*(\w+):\s*0x([0-9a-fA-F]{6}),/gm)) colours[name] = `#${hex.toLowerCase()}`;
  for (const name of ['sea', 'seaSoft', 'fog', 'amber']) {
    if (!colours[name]) throw new Error(`make-icons: colour "${name}" not found in src/game/palette.ts`);
  }
  return colours;
}

/**
 * The drawing on a 512 x 512 canvas.
 *   corner: radius of the background's corners (0 = a full square, for masks applied by the system)
 *   scale:  size of the mark around the centre (maskable icons keep it inside the safe circle)
 */
function iconSvg(colours, { corner, scale }) {
  const { sea, seaSoft, fog, amber } = colours;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="${amber}" stop-opacity="0.55"/>
      <stop offset="0.5" stop-color="${amber}" stop-opacity="0.2"/>
      <stop offset="1" stop-color="${amber}" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="frame"><rect width="512" height="512" rx="${corner}"/></clipPath>
  </defs>
  <g clip-path="url(#frame)">
    <rect width="512" height="512" fill="${sea}"/>
    <path d="M0 400 Q128 360 256 400 T512 400 V512 H0 Z" fill="${seaSoft}"/>
    <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
      <circle cx="331" cy="181" r="250" fill="url(#glow)"/>
      <path d="M121 391 H331 V200" fill="none" stroke="${amber}" stroke-width="52" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="121" cy="391" r="54" fill="${fog}"/>
      <circle cx="121" cy="391" r="21" fill="${sea}"/>
      <path d="M331 65 L447 181 L331 297 L215 181 Z" fill="${amber}" stroke="${sea}" stroke-width="14" stroke-linejoin="round"/>
      <path d="M331 129 L383 181 L331 233 L279 181 Z" fill="#fff4dc"/>
    </g>
  </g>
</svg>
`;
}

const colours = await readPalette();
const rounded = iconSvg(colours, { corner: 112, scale: 1 });
const square = iconSvg(colours, { corner: 0, scale: 1 });
// A maskable icon may be cropped to a circle of 80% of its width: the mark stays inside it.
const maskable = iconSvg(colours, { corner: 0, scale: 0.78 });

const targets = [
  { file: 'icons/icon-192.png', svg: rounded, size: 192 },
  { file: 'icons/icon-512.png', svg: rounded, size: 512 },
  { file: 'icons/maskable-512.png', svg: maskable, size: 512 },
  // iOS rounds the corners itself and shows black behind transparency: a full, opaque square.
  { file: 'icons/apple-touch-icon.png', svg: square, size: 180 },
];

await mkdir(resolve(root, 'public/icons'), { recursive: true });
await writeFile(resolve(root, 'public/favicon.svg'), rounded);

const browser = await chromium.launch();
try {
  for (const { file, svg, size } of targets) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
    );
    await page.screenshot({ path: resolve(root, 'public', file), omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
    await page.close();
    console.log(`public/${file}  ${size} x ${size}`);
  }
} finally {
  await browser.close();
}
console.log('public/favicon.svg');
