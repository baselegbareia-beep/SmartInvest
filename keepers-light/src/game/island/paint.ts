/**
 * Painters for the island map. They draw with a plain 2D canvas context into textures that the
 * scene shows as images: the static picture is painted once per resize or model change and costs
 * nothing per frame, and a 2D context gives soft gradients without filters or shaders.
 *
 * Everything is placed from an IslandLayout, so the painters hold no geometry of their own apart
 * from the shapes of a house and of the tower.
 */
import type { Palette } from '../palette';
import { mix, rgba } from './color';
import { DESIGN_H, DESIGN_W, distanceToLine, pointInPolygon, seededRandom, sliceAlong } from './layout';
import type { HouseSpot, IslandLayout, Pt } from './layout';

export interface IslandLook {
  palette: Palette;
  /** Lamp-glass colour, 0xRRGGBB. */
  glass: number;
  highContrast: boolean;
  /** Canvas pixels per CSS pixel. Thin lines are at least this wide, so they survive a dense screen. */
  px: number;
}

export interface IslandProgress {
  /** Houses 1..lit are lit. */
  lit: number;
  /** The house marked as the next to light, or null. */
  next: number | null;
  towerLit: boolean;
  /** How far along the path the line of light reaches, in pixels from the quay. */
  pathLit: number;
  /** A house painted dark although it counts as lit, because its lighting animation plays over it. */
  held: number | null;
}

type Ctx = CanvasRenderingContext2D;

const WHITE = 0xffffff;

function trace(ctx: Ctx, points: Pt[], closed: boolean): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  if (closed) ctx.closePath();
}

function polygon(ctx: Ctx, flat: number[]): void {
  ctx.beginPath();
  for (let i = 0; i + 1 < flat.length; i += 2) {
    if (i === 0) ctx.moveTo(flat[i]!, flat[i + 1]!);
    else ctx.lineTo(flat[i]!, flat[i + 1]!);
  }
  ctx.closePath();
}

/** A soft round glow: `color` at `alpha` in the middle, fading to nothing at `radius`. `squash` flattens it into a pool on the ground. */
function glow(ctx: Ctx, x: number, y: number, radius: number, color: number, alpha: number, squash = 1): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, squash);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(0.45, rgba(color, alpha * 0.42));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function thin(look: IslandLook, width: number): number {
  return Math.max(look.px * (look.highContrast ? 1.5 : 1), width * (look.highContrast ? 1.4 : 1));
}

// --- Sea ----------------------------------------------------------------------------------------

/**
 * The swell: small wave marks scattered over open water, on a transparent ground. The marks come
 * from a fixed grid in design space, so they sit in the same places at every stage size.
 */
export function paintSwell(ctx: Ctx, layout: IslandLayout, look: IslandLook): void {
  const { width, height, unit } = layout;
  ctx.clearRect(0, 0, width, height);
  const ox = (width - DESIGN_W * unit) / 2;
  const oy = (height - DESIGN_H * unit) / 2;
  const cellW = 44;
  const cellH = 26;
  ctx.lineCap = 'round';
  // The swell stays faint in high contrast too: it is decoration, and must not compete with the marks that matter.
  ctx.lineWidth = Math.max(look.px, unit * 0.9);
  ctx.strokeStyle = rgba(mix(look.palette.seaSoft, look.palette.slateLight, look.highContrast ? 0.5 : 0.7), 0.95);
  const firstColumn = Math.floor(-ox / unit / cellW);
  const lastColumn = Math.ceil((width - ox) / unit / cellW);
  const firstRow = Math.floor(-oy / unit / cellH);
  const lastRow = Math.ceil((height - oy) / unit / cellH);
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const random = seededRandom(Math.imul(column + 911, 73856093) ^ Math.imul(row + 577, 19349663));
      random();
      if (random() > 0.62) continue;
      const p = {
        x: ox + (column + 0.15 + 0.7 * random()) * cellW * unit,
        y: oy + (row + 0.2 + 0.6 * random()) * cellH * unit,
      };
      const half = (5 + 5 * random()) * unit;
      const rise = (1.1 + 0.8 * random()) * unit;
      const nearLand =
        pointInPolygon(p, layout.coast) ||
        distanceToLine(p, layout.coast, true) < half + 12 * unit ||
        layout.skerries.some((rock) => distanceToLine(p, rock, true) < half + 6 * unit);
      if (nearLand) continue;
      ctx.beginPath();
      ctx.moveTo(p.x - half, p.y);
      ctx.quadraticCurveTo(p.x - half / 2, p.y - rise, p.x, p.y);
      ctx.quadraticCurveTo(p.x + half / 2, p.y + rise, p.x + half, p.y);
      ctx.stroke();
    }
  }
}

function paintShallows(ctx: Ctx, layout: IslandLayout, look: IslandLook): void {
  const { unit } = layout;
  const { seaSoft, teal } = look.palette;
  ctx.lineJoin = 'round';
  const bands: [number, number, number][] = [
    [34, seaSoft, 0.55],
    [22, seaSoft, 0.9],
    [11, mix(seaSoft, teal, 0.1), 1],
    [4.5, mix(seaSoft, teal, 0.22), 1],
  ];
  for (const [width, color, alpha] of bands) {
    ctx.strokeStyle = rgba(color, alpha);
    ctx.lineWidth = width * unit;
    trace(ctx, layout.coast, true);
    ctx.stroke();
    ctx.lineWidth = width * unit * 0.6;
    for (const rock of layout.skerries) {
      trace(ctx, rock, true);
      ctx.stroke();
    }
  }
}

// --- Land ---------------------------------------------------------------------------------------

function paintLand(ctx: Ctx, layout: IslandLayout, look: IslandLook): void {
  const { unit } = layout;
  const { slate, slateLight, slateDeep, fog, fogDim } = look.palette;
  const shore = look.highContrast ? fog : mix(slateLight, fogDim, 0.55);

  trace(ctx, layout.coast, true);
  ctx.fillStyle = rgba(slate, 1);
  ctx.fill();

  ctx.save();
  trace(ctx, layout.coast, true);
  ctx.clip();
  // The strand: a paler band just inside the shore line.
  ctx.lineJoin = 'round';
  ctx.strokeStyle = rgba(slateLight, 0.4);
  ctx.lineWidth = 9 * unit;
  trace(ctx, layout.coast, true);
  ctx.stroke();
  // Higher ground, as on a chart: each contour a shade lighter.
  layout.hills.forEach((hill, i) => {
    trace(ctx, hill, true);
    ctx.fillStyle = rgba(slateLight, i === 1 ? 0.2 : 0.16);
    ctx.fill();
    ctx.strokeStyle = rgba(slateLight, look.highContrast ? 0.9 : 0.5);
    ctx.lineWidth = thin(look, unit * 0.5);
    ctx.stroke();
  });
  paintTufts(ctx, layout, look);
  ctx.restore();

  ctx.strokeStyle = rgba(shore, look.highContrast ? 1 : 0.85);
  ctx.lineWidth = thin(look, unit * 1.1);
  trace(ctx, layout.coast, true);
  ctx.stroke();

  for (const rock of layout.skerries) {
    trace(ctx, rock, true);
    ctx.fillStyle = rgba(mix(slate, slateDeep, 0.3), 1);
    ctx.fill();
    ctx.strokeStyle = rgba(shore, look.highContrast ? 1 : 0.7);
    ctx.lineWidth = thin(look, unit * 0.9);
    ctx.stroke();
  }
}

/** Grass: a scatter of small marks on open ground, clear of the path, the houses and the tower. */
function paintTufts(ctx: Ctx, layout: IslandLayout, look: IslandLook): void {
  const { unit } = layout;
  const random = seededRandom(0x7af7);
  const ox = (layout.width - DESIGN_W * unit) / 2;
  const oy = (layout.height - DESIGN_H * unit) / 2;
  ctx.strokeStyle = rgba(mix(look.palette.slateLight, look.palette.fogDim, 0.2), look.highContrast ? 0.9 : 0.75);
  ctx.lineWidth = thin(look, unit * 0.55);
  ctx.lineCap = 'round';
  for (let i = 0; i < 150; i++) {
    const p = { x: ox + random() * DESIGN_W * unit, y: oy + random() * DESIGN_H * unit };
    const blade = (1.5 + random()) * unit;
    const clear =
      pointInPolygon(p, layout.coast) &&
      distanceToLine(p, layout.coast, true) > 9 * unit &&
      distanceToLine(p, layout.path, false) > 6 * unit &&
      Math.abs(p.x - layout.tower.x) + Math.abs(p.y - layout.tower.y) > 22 * unit &&
      layout.houses.every((house) => Math.abs(house.x - p.x) > house.size * 0.9 || Math.abs(house.y - p.y) > house.size * 0.9);
    if (!clear) continue;
    ctx.beginPath();
    ctx.moveTo(p.x - blade * 0.7, p.y - blade);
    ctx.lineTo(p.x, p.y);
    ctx.lineTo(p.x + blade * 0.7, p.y - blade);
    ctx.stroke();
  }
}

/** Width of the path's dots and of the core of the line of light, pixels. */
function pathWidth(look: IslandLook, unit: number): number {
  return Math.max(look.px * 1.6, unit * 1.9) * (look.highContrast ? 1.25 : 1);
}

/** The halo round the line of light, widest first: [width as a multiple of pathWidth, alpha]. */
const LIT_PATH_LAYERS: readonly (readonly [number, number])[] = [
  [4.2, 0.1],
  [2.4, 0.2],
  [1, 1],
];

/** How far the halo of the line of light spreads to each side of the path, pixels. */
export function litPathReach(look: IslandLook, unit: number): number {
  return (pathWidth(look, unit) * LIT_PATH_LAYERS[0]![0]) / 2;
}

function paintPath(ctx: Ctx, layout: IslandLayout, look: IslandLook, pathLit: number): void {
  const { unit, path, pathLen } = layout;
  const total = pathLen[pathLen.length - 1]!;
  const width = pathWidth(look, unit);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const dark = sliceAlong(path, pathLen, pathLit, total);
  if (dark.length > 1) {
    ctx.setLineDash([0, width * 2.6]);
    ctx.strokeStyle = look.highContrast ? rgba(look.palette.fog, 0.9) : rgba(look.palette.fogDim, 0.62);
    ctx.lineWidth = width;
    trace(ctx, dark, false);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  paintLitPath(ctx, sliceAlong(path, pathLen, 0, pathLit), look, unit);
}

/** A stretch of the line of light: a soft halo with a solid core. */
export function paintLitPath(ctx: Ctx, stretch: Pt[], look: IslandLook, unit: number): void {
  if (stretch.length < 2) return;
  const width = pathWidth(look, unit);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const [scale, alpha] of LIT_PATH_LAYERS) {
    ctx.strokeStyle = rgba(look.glass, alpha);
    ctx.lineWidth = width * scale;
    trace(ctx, stretch, false);
    ctx.stroke();
  }
}

function paintQuay(ctx: Ctx, layout: IslandLayout, look: IslandLook): void {
  const { unit, quay } = layout;
  const { slateLight, slateDeep, fog, fogDim } = look.palette;
  const outline = look.highContrast ? rgba(fog, 1) : rgba(fogDim, 0.75);
  const dx = quay.to.x - quay.from.x;
  const dy = quay.to.y - quay.from.y;
  const length = Math.sqrt(dx * dx + dy * dy) || 1;
  const ax = dx / length;
  const ay = dy / length;
  const half = quay.width / 2;
  const corner = (along: number, across: number): [number, number] => [
    quay.from.x + ax * along - ay * across,
    quay.from.y + ay * along + ax * across,
  ];

  // A boat moored beside the quay, bow to the open sea.
  const boatAt = corner(length * 0.62, -half - 5.2 * unit);
  ctx.save();
  ctx.translate(boatAt[0], boatAt[1]);
  ctx.beginPath();
  ctx.moveTo(0, 7 * unit);
  ctx.quadraticCurveTo(3.6 * unit, 2 * unit, 2.6 * unit, -5.5 * unit);
  ctx.lineTo(-2.6 * unit, -5.5 * unit);
  ctx.quadraticCurveTo(-3.6 * unit, 2 * unit, 0, 7 * unit);
  ctx.closePath();
  ctx.fillStyle = rgba(slateDeep, 1);
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = thin(look, unit * 0.7);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-2.4 * unit, -1.5 * unit);
  ctx.lineTo(2.4 * unit, -1.5 * unit);
  ctx.stroke();
  ctx.restore();

  polygon(ctx, [...corner(0, -half), ...corner(length, -half), ...corner(length, half), ...corner(0, half)]);
  ctx.fillStyle = rgba(mix(slateLight, slateDeep, 0.25), 1);
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = thin(look, unit * 0.8);
  ctx.stroke();

  // Planks, then the two mooring posts at the seaward end.
  ctx.strokeStyle = rgba(slateDeep, 0.9);
  ctx.lineWidth = thin(look, unit * 0.5);
  const planks = 7;
  for (let i = 1; i < planks; i++) {
    const a = corner((length * i) / planks, -half);
    const b = corner((length * i) / planks, half);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.stroke();
  }
  ctx.fillStyle = look.highContrast ? rgba(fog, 1) : rgba(fogDim, 0.9);
  for (const across of [-half, half]) {
    const post = corner(length, across);
    ctx.beginPath();
    ctx.arc(post[0], post[1], Math.max(look.px, unit * 1.3), 0, Math.PI * 2);
    ctx.fill();
  }
}

// --- Houses -------------------------------------------------------------------------------------

/** Centre of a house's window: where its light comes from. */
export function windowPoint(house: HouseSpot): Pt {
  const side = house.flip ? -1 : 1;
  return { x: house.x - side * house.size * 0.08, y: house.y + house.size * (house.variant === 2 ? 0.18 : 0.22) };
}

/** The pool of light a lit house throws on the ground. Painted under every house. */
export function paintHousePool(ctx: Ctx, house: HouseSpot, look: IslandLook): void {
  glow(ctx, house.x, house.y + house.size * 0.36, house.size * 1.75, look.glass, 0.4, 0.6);
}

/**
 * One house, front on. Dark: deep body, dim outline, hollow window. Lit: the window is filled
 * with the glass colour and three short rays stand over the roof, so the two states differ by
 * shape and not only by colour.
 */
export function paintHouse(ctx: Ctx, house: HouseSpot, look: IslandLook, lit: boolean): void {
  const { x, y, size: s } = house;
  const { slate, slateDeep, slateLight, fog, fogDim } = look.palette;
  const side = house.flip ? -1 : 1;
  const tall = house.variant === 2;
  const halfBody = s * (tall ? 0.34 : 0.42);
  const eaves = y - s * (tall ? 0.1 : 0.02);
  const ground = y + s * 0.46;
  const ridge = y - s * (tall ? 0.58 : house.variant === 1 ? 0.4 : 0.5);
  const overhang = halfBody + s * 0.09;
  const line = thin(look, s * 0.065);

  // In high contrast a dark house gets the dimmer of the two bright outlines, so that the lit
  // houses still stand out from it.
  const outline = lit
    ? rgba(mix(look.glass, fog, look.highContrast ? 0.3 : 0.15), 1)
    : look.highContrast
      ? rgba(fogDim, 1)
      : rgba(fogDim, 0.78);
  const wall = lit ? mix(slateDeep, look.glass, look.highContrast ? 0.34 : 0.2) : mix(slateDeep, 0x000000, 0.25);
  const roof = lit ? mix(slate, look.glass, 0.34) : mix(slateDeep, slateLight, 0.3);

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = line;
  ctx.strokeStyle = outline;

  // Chimney first, so that the roof covers its foot.
  const chimneyX = x + side * s * 0.22;
  ctx.fillStyle = rgba(wall, 1);
  ctx.beginPath();
  ctx.rect(chimneyX - s * 0.07, ridge - s * 0.04, s * 0.14, s * 0.3);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.rect(x - halfBody, eaves, halfBody * 2, ground - eaves);
  ctx.fill();
  ctx.stroke();

  if (house.variant === 1) {
    polygon(ctx, [x - overhang, eaves, x - s * 0.26, ridge, x + s * 0.26, ridge, x + overhang, eaves]);
  } else {
    polygon(ctx, [x - overhang, eaves, x, ridge, x + overhang, eaves]);
  }
  ctx.fillStyle = rgba(roof, 1);
  ctx.fill();
  ctx.stroke();

  const pane = s * 0.27;
  const window = windowPoint(house);
  const paneX = window.x - pane / 2;
  const paneY = window.y - pane / 2;
  if (lit) {
    ctx.fillStyle = rgba(look.glass, 1);
    ctx.fillRect(paneX, paneY, pane, pane);
    ctx.fillStyle = rgba(mix(look.glass, WHITE, 0.55), 1);
    ctx.fillRect(paneX + pane * 0.25, paneY + pane * 0.25, pane * 0.5, pane * 0.5);
    ctx.strokeStyle = rgba(look.glass, look.highContrast ? 1 : 0.92);
    ctx.lineWidth = thin(look, s * 0.075);
    // Rays fan out from a point just over the ridge; they start clear of the roof.
    const near = s * 0.2;
    const far = s * 0.46;
    for (const [dx, dy] of [
      [0, -1],
      [-0.78, -0.62],
      [0.78, -0.62],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(x + dx * near, ridge + dy * near);
      ctx.lineTo(x + dx * far, ridge + dy * far);
      ctx.stroke();
    }
  } else {
    ctx.fillStyle = rgba(mix(slateDeep, 0x000000, 0.5), 1);
    ctx.fillRect(paneX, paneY, pane, pane);
    ctx.lineWidth = thin(look, s * 0.05);
    ctx.strokeStyle = look.highContrast ? rgba(fogDim, 1) : rgba(fogDim, 0.7);
    ctx.strokeRect(paneX, paneY, pane, pane);
  }
}

/** The calm "this one is next" mark: a dotted circle round the house. */
function paintNextMark(ctx: Ctx, house: HouseSpot, look: IslandLook): void {
  const width = Math.max(look.px * 1.3, house.size * 0.085) * (look.highContrast ? 1.3 : 1);
  const radius = house.size * 0.98;
  // Whole dots: fit the gap to the circumference.
  const dots = Math.max(8, Math.round((2 * Math.PI * radius) / (width * 2.9)));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.setLineDash([0, (2 * Math.PI * radius) / dots]);
  ctx.lineWidth = width;
  ctx.strokeStyle = rgba(look.palette.fog, look.highContrast ? 1 : 0.8);
  ctx.beginPath();
  ctx.arc(house.x, house.y - house.size * 0.03, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// --- Tower --------------------------------------------------------------------------------------

/** Centre of the lamp room of a tower whose foot is at (x, y), `height` tall; it rises towards smaller y. */
function lampAbove(base: { x: number; y: number; height: number }): Pt {
  return { x: base.x, y: base.y - base.height * 0.78 };
}

/** Centre of the lamp room, where the beam turns. */
export function lampPoint(layout: IslandLayout): Pt {
  return lampAbove(layout.tower);
}

/**
 * The lighthouse standing at `base` (its foot), `height` tall: the island map's tower, and the
 * one on the board's horizon. Dark: a dim lamp room behind a glazing bar. Lit: the lamp room
 * filled with the glass colour, a glow round it and six short rays, so the two differ by shape.
 */
export function paintTowerAt(ctx: Ctx, base: { x: number; y: number; height: number }, look: IslandLook, lit: boolean): void {
  const { x, y, height: h } = base;
  const { slate, slateDeep, slateLight, fog, fogDim } = look.palette;
  const lamp = lampAbove(base);
  const outline = look.highContrast ? rgba(fog, 1) : rgba(mix(fogDim, fog, 0.25), 0.9);
  const line = thin(look, h * 0.022);
  const galleryY = y - h * 0.68;
  const lampTop = y - h * 0.88;

  if (lit) {
    // The wide glow is flattened so that it fades out before the top of the chart.
    glow(ctx, lamp.x, lamp.y, h * 1.1, look.glass, 0.5, 0.6);
    glow(ctx, lamp.x, lamp.y, h * 0.42, look.glass, 0.55);
  }

  // The rock it stands on.
  ctx.fillStyle = rgba(mix(slate, slateLight, 0.55), 1);
  ctx.beginPath();
  ctx.ellipse(x, y, h * 0.3, h * 0.075, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.lineWidth = line;
  ctx.strokeStyle = outline;

  const body = [x - h * 0.15, y, x - h * 0.095, galleryY, x + h * 0.095, galleryY, x + h * 0.15, y];
  polygon(ctx, body);
  ctx.fillStyle = rgba(mix(slateDeep, 0x000000, 0.2), 1);
  ctx.fill();
  ctx.save();
  polygon(ctx, body);
  ctx.clip();
  ctx.fillStyle = rgba(lit ? mix(slateLight, look.glass, 0.18) : slateLight, 1);
  ctx.fillRect(x - h * 0.2, y - h * 0.3, h * 0.4, h * 0.13);
  ctx.fillRect(x - h * 0.2, y - h * 0.56, h * 0.4, h * 0.13);
  ctx.restore();
  polygon(ctx, body);
  ctx.stroke();

  // Door.
  ctx.fillStyle = rgba(mix(slateDeep, 0x000000, 0.55), 1);
  ctx.fillRect(x - h * 0.035, y - h * 0.1, h * 0.07, h * 0.1);

  // Gallery, lamp room, cap.
  ctx.fillStyle = rgba(slateLight, 1);
  ctx.beginPath();
  ctx.rect(x - h * 0.15, galleryY - h * 0.035, h * 0.3, h * 0.035);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.rect(x - h * 0.078, lampTop, h * 0.156, galleryY - h * 0.035 - lampTop);
  if (lit) {
    ctx.fillStyle = rgba(look.glass, 1);
    ctx.fill();
    ctx.fillStyle = rgba(mix(look.glass, WHITE, 0.6), 1);
    ctx.fillRect(x - h * 0.035, lampTop + h * 0.035, h * 0.07, galleryY - h * 0.105 - lampTop);
    ctx.beginPath();
    ctx.rect(x - h * 0.078, lampTop, h * 0.156, galleryY - h * 0.035 - lampTop);
    ctx.strokeStyle = rgba(mix(look.glass, fog, 0.3), 1);
    ctx.stroke();
    ctx.strokeStyle = outline;
  } else {
    // A dim lamp room: dull glass behind a glazing bar, with nothing burning.
    ctx.fillStyle = rgba(mix(slateDeep, fogDim, 0.3), 1);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, lampTop);
    ctx.lineTo(x, galleryY - h * 0.035);
    ctx.stroke();
  }

  polygon(ctx, [x - h * 0.115, lampTop, x, y - h * 0.985, x + h * 0.115, lampTop]);
  ctx.fillStyle = rgba(mix(slateDeep, slateLight, 0.45), 1);
  ctx.fill();
  ctx.stroke();

  if (lit) {
    // Short rays round the lamp: the lit tower differs from the dark one by shape, with or without the beam.
    ctx.strokeStyle = rgba(look.glass, 0.95);
    ctx.lineWidth = thin(look, h * 0.028);
    const near = h * 0.17;
    const far = h * 0.29;
    for (const [dx, dy] of [
      [-1, 0],
      [1, 0],
      [-0.82, -0.57],
      [0.82, -0.57],
      [-0.82, 0.57],
      [0.82, 0.57],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(lamp.x + dx * near, lamp.y + dy * near);
      ctx.lineTo(lamp.x + dx * far, lamp.y + dy * far);
      ctx.stroke();
    }
  }
}

// --- The whole picture ----------------------------------------------------------------------------

/** The static picture: shallows, land, path, quay, houses and tower, on a transparent sea. */
export function paintIsland(ctx: Ctx, layout: IslandLayout, look: IslandLook, progress: IslandProgress): void {
  ctx.clearRect(0, 0, layout.width, layout.height);
  paintShallows(ctx, layout, look);
  paintLand(ctx, layout, look);
  paintPath(ctx, layout, look, progress.pathLit);
  paintQuay(ctx, layout, look);

  const isLit = (n: number): boolean => n <= progress.lit && n !== progress.held;
  layout.houses.forEach((house, i) => {
    if (isLit(i + 1)) paintHousePool(ctx, house, look);
  });
  // Far houses first, so that a nearer roof may overlap a farther glow, never the reverse.
  const order = layout.houses.map((_, i) => i).sort((a, b) => layout.houses[a]!.y - layout.houses[b]!.y || a - b);
  for (const i of order) paintHouse(ctx, layout.houses[i]!, look, isLit(i + 1));
  paintTowerAt(ctx, layout.tower, look, progress.towerLit);
  if (progress.next !== null && layout.houses[progress.next - 1]) {
    paintNextMark(ctx, layout.houses[progress.next - 1]!, look);
  }
}

// --- Small textures for the moving parts ----------------------------------------------------------

/**
 * The textures below carry their colour themselves instead of being tinted by the renderer, so
 * that they look the same wherever tinting is unavailable (the Canvas renderer).
 */

/** A round glow of `color` filling a `size` x `size` canvas. */
export function paintGlowSprite(ctx: Ctx, size: number, color: number): void {
  ctx.clearRect(0, 0, size, size);
  glow(ctx, size / 2, size / 2, size / 2, color, 1);
}

/**
 * A beam of light on a `width` x `height` canvas: it starts at the middle of the left edge,
 * widens to the right and fades with distance. Nested wedges give it a soft edge.
 */
export function paintBeamSprite(ctx: Ctx, width: number, height: number, color: number): void {
  ctx.clearRect(0, 0, width, height);
  const fade = ctx.createLinearGradient(0, 0, width, 0);
  fade.addColorStop(0, rgba(color, 0.5));
  fade.addColorStop(0.5, rgba(color, 0.2));
  fade.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = fade;
  for (const spread of [1, 0.66, 0.36]) {
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2 - (height / 2) * spread);
    ctx.lineTo(width, height / 2 + (height / 2) * spread);
    ctx.closePath();
    ctx.fill();
  }
}

/** A ring of `color` filling a `size` x `size` canvas, `line` pixels thick: the mark on the picked house. */
export function paintRingSprite(ctx: Ctx, size: number, line: number, color: number): void {
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = rgba(color, 1);
  ctx.lineWidth = line;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - line, 0, Math.PI * 2);
  ctx.stroke();
}
