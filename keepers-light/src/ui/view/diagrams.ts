import { html, svg } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Mechanic } from '../../config/game';

/**
 * One small picture per mechanic, shown with its discovery note: the rule as the board would
 * draw it, so nobody has to decode a sentence to play. Drawn here as inline SVG in the board's
 * own shapes (rounded tiles, the glowing line, the bar of a mirror, planks and rails, mist).
 *
 * What is allowed is the solid line with the head at its end; what is refused is a dashed stub
 * ending in a cross. The two differ by shape, never by colour alone.
 */

const TILE = 40;
const GAP = 6;
const STEP = TILE + GAP;
/** Top-left corner of the three-by-two layout used by the mirror and bridge pictures, centred in a 220-wide box. */
const X0 = (220 - (3 * TILE + 2 * GAP)) / 2;
const Y0 = 9;

function tile(col: number, row: number, extra = ''): TemplateResult {
  return svg`<rect class="dg-tile ${extra}" x=${X0 + col * STEP} y=${Y0 + row * STEP} width=${TILE} height=${TILE} rx="9"/>`;
}

function centre(col: number, row: number): { x: number; y: number } {
  return { x: X0 + col * STEP + TILE / 2, y: Y0 + row * STEP + TILE / 2 };
}

/** The player's line through the given tile centres, with its head on the last one. */
function line(points: { x: number; y: number }[]): TemplateResult {
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join('');
  const head = points[points.length - 1]!;
  return svg`<path class="dg-line" d=${d}/><path class="dg-core" d=${d}/>
    <circle class="dg-head" cx=${head.x} cy=${head.y} r="7"/>`;
}

/** A refused way: a dashed stub from `from` toward `to`, ending in a cross. */
function refused(from: { x: number; y: number }, to: { x: number; y: number }): TemplateResult {
  const r = 5;
  const cross = `M${to.x - r} ${to.y - r}l${2 * r} ${2 * r}M${to.x + r} ${to.y - r}l${-2 * r} ${2 * r}`;
  // The dark halo keeps the cross legible where it lies over a tile edge or a rail.
  return svg`<path class="dg-no" d="M${from.x} ${from.y}L${to.x} ${to.y}"/>
    <path class="dg-cross-halo" d=${cross}/><path class="dg-cross" d=${cross}/>`;
}

function frame(label: string, height: number, body: TemplateResult): TemplateResult {
  return html`<figure class="diagram">
    <svg viewBox="0 0 220 ${height}" role="img" aria-label=${label} focusable="false">${body}</svg>
  </figure>`;
}

/** The line comes in from the left, meets a '/' mirror and leaves upward; straight on is refused. */
function mirrorDiagram(): TemplateResult {
  const a = centre(0, 1);
  const m = centre(1, 1);
  const up = centre(1, 0);
  const on = centre(2, 1);
  return frame(
    'The line enters a mirror from the left and leaves upward. It cannot go straight on.',
    104,
    svg`${tile(0, 1)}${tile(1, 1)}${tile(2, 1)}${tile(1, 0)}
      ${refused({ x: m.x + 18, y: m.y }, { x: on.x, y: on.y })}
      ${line([a, m, up])}
      <path class="dg-mirror" d="M${m.x - 13} ${m.y + 13}L${m.x + 13} ${m.y - 13}"/>`,
  );
}

/** The line runs straight over a bridge; stepping onto it from the side is refused. */
function bridgeDiagram(): TemplateResult {
  const a = centre(0, 1);
  const b = centre(1, 1);
  const c = centre(2, 1);
  const side = centre(1, 0);
  const planks = [-12, -4, 4, 12].map((dx) => svg`<path class="dg-plank" d="M${b.x + dx} ${b.y - 10}V${b.y + 10}"/>`);
  return frame(
    'The line crosses a bridge in a straight line, end to end. It cannot step onto the bridge from its side.',
    104,
    svg`${tile(0, 1)}${tile(2, 1)}${tile(1, 0)}
      <rect class="dg-water" x=${b.x - TILE / 2} y=${b.y - TILE / 2} width=${TILE} height=${TILE} rx="9"/>
      <rect class="dg-deck" x=${b.x - TILE / 2 - 2} y=${b.y - 11} width=${TILE + 4} height="22"/>
      ${planks}
      <path class="dg-rail" d="M${b.x - TILE / 2 - 2} ${b.y - 11}H${b.x + TILE / 2 + 2}M${b.x - TILE / 2 - 2} ${b.y + 11}H${b.x + TILE / 2 + 2}"/>
      ${refused({ x: side.x, y: side.y - 8 }, { x: side.x, y: side.y + TILE / 2 + 1 })}
      ${line([a, b, c])}`,
  );
}

const SMALL = 28;
const SMALL_GAP = 4;

function smallTile(x: number, y: number, fogged: boolean): TemplateResult {
  return svg`<rect class="dg-tile ${fogged ? 'dg-tile--fog' : ''}" x=${x} y=${y} width=${SMALL} height=${SMALL} rx="7"/>
    ${fogged
      ? svg`<path class="dg-wave" d="M${x + 6} ${y + 10}q4 -4 8 0t8 0M${x + 6} ${y + 18}q4 -4 8 0t8 0"/>`
      : svg``}`;
}

function diamond(cx: number, cy: number, lit: boolean): TemplateResult {
  const r = 8;
  const rays = lit
    ? svg`<path class="dg-ray" d="M${cx - 11} ${cy - 11}l3 3M${cx + 11} ${cy - 11}l-3 3M${cx - 11} ${cy + 11}l3 -3M${cx + 11} ${cy + 11}l-3 -3"/>`
    : svg``;
  return svg`<path class="dg-lantern ${lit ? 'dg-lantern--lit' : ''}" d="M${cx} ${cy - r}L${cx + r} ${cy}L${cx} ${cy + r}L${cx - r} ${cy}Z"/>${rays}`;
}

/** Before and after: fog lies beside a dark lantern; once the line lights the lantern, the fog is gone. */
function fogDiagram(): TemplateResult {
  const y = 12;
  const cy = y + SMALL / 2;
  const scene = (x: number, lit: boolean): TemplateResult => {
    const xs = [x, x + SMALL + SMALL_GAP, x + 2 * (SMALL + SMALL_GAP)];
    const head = lit ? xs[1]! : xs[0]!;
    const d = lit ? `M${xs[0]! + SMALL / 2} ${cy}H${xs[1]! + SMALL / 2}` : '';
    return svg`${smallTile(xs[0]!, y, false)}${smallTile(xs[1]!, y, false)}${smallTile(xs[2]!, y, !lit)}
      ${lit ? svg`<path class="dg-line dg-line--small" d=${d}/><path class="dg-core dg-core--small" d=${d}/>` : svg``}
      ${diamond(xs[1]! + SMALL / 2, cy, lit)}
      ${lit ? svg`` : svg`<circle class="dg-head" cx=${head + SMALL / 2} cy=${cy} r="6"/>`}`;
  };
  const sceneWidth = 3 * SMALL + 2 * SMALL_GAP;
  const arrowGap = 28;
  const left = (220 - (2 * sceneWidth + arrowGap)) / 2;
  const right = left + sceneWidth + arrowGap;
  const ax = left + sceneWidth + 6;
  return frame(
    'Before: fog lies beside a dark lantern and cannot be entered. After: the line has lit the lantern and the fog beside it is gone.',
    52,
    svg`${scene(left, false)}
      <path class="dg-arrow" d="M${ax} ${cy}H${ax + 16}M${ax + 11} ${cy - 5}l5 5l-5 5"/>
      ${scene(right, true)}`,
  );
}

export function discoveryDiagram(mechanic: Mechanic): TemplateResult {
  switch (mechanic) {
    case 'mirror':
      return mirrorDiagram();
    case 'fog':
      return fogDiagram();
    case 'bridge':
      return bridgeDiagram();
  }
}
