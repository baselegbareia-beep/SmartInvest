import { html, svg } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { TabId } from '../../app/state';

/**
 * Every mark in the interface, drawn here as inline SVG: simple geometric shapes on a 24-unit
 * grid, stroked in the current text colour. They are decoration (aria-hidden); the buttons that
 * carry them have their own text or aria-label.
 */
function icon(body: TemplateResult, className = ''): TemplateResult {
  return html`<svg class="icon ${className}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

/** The lantern of the board: a diamond. Filled when lit, hollow when dark, so it reads without colour. */
export function lanternMark(lit: boolean): TemplateResult {
  return icon(
    svg`<path class=${lit ? 'fill' : ''} d="M12 4.5 18.5 12 12 19.5 5.5 12Z"/>`,
    'icon--mark',
  );
}

/** A land tile: a rounded square. */
export function tileMark(): TemplateResult {
  return icon(svg`<rect x="5.5" y="5.5" width="13" height="13" rx="3"/>`, 'icon--mark');
}

export function closeIcon(): TemplateResult {
  return icon(svg`<path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"/>`);
}

export function chevronIcon(direction: 'left' | 'right'): TemplateResult {
  return icon(direction === 'left' ? svg`<path d="M14.5 6 8.5 12l6 6"/>` : svg`<path d="M9.5 6l6 6-6 6"/>`);
}

/** On to what comes next: a chevron up against a bar. */
export function skipIcon(): TemplateResult {
  return icon(svg`<path d="M7.5 6.5 13 12l-5.5 5.5M16.5 6.5v11"/>`);
}

export function checkIcon(): TemplateResult {
  return icon(svg`<path d="M6 12.5 10.5 17 18 8"/>`);
}

const TAB_ICONS: Record<TabId, TemplateResult> = {
  // A lit lantern: the diamond with four short rays.
  tonight: svg`<path class="fill" d="M12 7.5 16.5 12 12 16.5 7.5 12Z"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/>`,
  // A lighthouse with its beam.
  watch: svg`<path d="M9.4 21 10.4 10.5h3.2L14.6 21M7 21h10M10 10.5V7.2h4v3.3M9.4 7.2 12 4.6l2.6 2.6M16.8 7.4 21 6M16.8 9.6 21 11M7.2 7.4 3 6M7.2 9.6 3 11"/>`,
  // An open book.
  journal: svg`<path d="M12 6.8C10 5.3 6.6 5 4 5.7v12.6c2.6-.7 6-.4 8 1.1 2-1.5 5.4-1.8 8-1.1V5.7c-2.6-.7-6-.4-8 1.1ZM12 6.8v12.6"/>`,
  // An island with one house, on the water.
  island: svg`<path d="M3.5 16.5c2.2-4.6 5.4-7 9-7 3.4 0 6 2.4 8 7M10.2 9.9V6.8l2.1-1.7 2.1 1.7v3M3 20c1.5-1 3-1 4.5 0s3 1 4.5 0 3-1 4.5 0 3 1 4.5 0"/>`,
  // Three dots.
  more: svg`<circle class="fill" cx="5.5" cy="12" r="1.3"/><circle class="fill" cx="12" cy="12" r="1.3"/><circle class="fill" cx="18.5" cy="12" r="1.3"/>`,
};

export function tabIcon(tab: TabId): TemplateResult {
  return icon(TAB_ICONS[tab]);
}

function starPath(cx: number, cy: number, outer: number, inner: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join('L')}Z`;
}

const STAR = starPath(12, 12.6, 8.6, 3.7);

/** One star: filled when earned, an outline when not, so the count reads without colour. */
export function starIcon(earned: boolean): TemplateResult {
  return icon(svg`<path class=${earned ? 'fill' : ''} d=${STAR}/>`, earned ? 'star star--earned' : 'star');
}
