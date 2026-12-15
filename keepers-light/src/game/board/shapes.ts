/**
 * Paths and gradients shared by the board's painters (paint.ts, land.ts). Each path helper begins
 * a new path; the caller fills or strokes it.
 */

export const TAU = Math.PI * 2;
export const WHITE = 0xffffff;

/** Corner radii of a rectangle, clockwise from the top-left. */
export interface Corners {
  nw: number;
  ne: number;
  se: number;
  sw: number;
}

/**
 * Adds a rectangle with each corner rounded by its own radius (each kept within half a side) to
 * the current path, as a closed subpath that runs clockwise. Many of them filled together make
 * their union: where they overlap they are painted once.
 */
export function traceCorners(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: Corners): void {
  const most = Math.max(0, Math.min(w, h) / 2);
  const nw = Math.max(0, Math.min(r.nw, most));
  const ne = Math.max(0, Math.min(r.ne, most));
  const se = Math.max(0, Math.min(r.se, most));
  const sw = Math.max(0, Math.min(r.sw, most));
  ctx.moveTo(x + nw, y);
  ctx.lineTo(x + w - ne, y);
  ctx.arcTo(x + w, y, x + w, y + ne, ne);
  ctx.lineTo(x + w, y + h - se);
  ctx.arcTo(x + w, y + h, x + w - se, y + h, se);
  ctx.lineTo(x + sw, y + h);
  ctx.arcTo(x, y + h, x, y + h - sw, sw);
  ctx.lineTo(x, y + nw);
  ctx.arcTo(x, y, x + nw, y, nw);
  ctx.closePath();
}

/** The same corners for all four. */
export function evenCorners(r: number): Corners {
  return { nw: r, ne: r, se: r, sw: r };
}

/** A rectangle with each corner rounded by its own radius, as a new path. */
export function cornerRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: Corners): void {
  ctx.beginPath();
  traceCorners(ctx, x, y, w, h, r);
}

export function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  cornerRect(ctx, x, y, w, h, evenCorners(r));
}

export function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.closePath();
}

/** A diamond `rx` wide and `ry` tall either side of (cx, cy). */
export function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry = rx): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

export function radial(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, stops: [number, string][]): CanvasGradient {
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

/** An ellipse `rx` x `ry` round (cx, cy), as a path of its own. */
export function oval(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number): void {
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, TAU);
  ctx.closePath();
}

/** A closed polygon through `points` (x0, y0, x1, y1, ...), as a new path. */
export function polygon(ctx: CanvasRenderingContext2D, points: readonly number[]): void {
  ctx.beginPath();
  ctx.moveTo(points[0] ?? 0, points[1] ?? 0);
  for (let i = 2; i + 1 < points.length; i += 2) ctx.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
  ctx.closePath();
}
