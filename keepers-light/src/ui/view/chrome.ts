import { html, nothing, svg } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState, LapVM, TabId } from '../../app/state';
import { GAME } from '../../config/game';
import type { Handlers, LocalState } from './context';
import { lanternMark, tabIcon } from './icons';

export const STREAK_POPOVER_ID = 'kl-streak-detail';

/** Where a board stands in its lap: lit, the one on the stage, or still to come. */
type LapPlace = 'done' | 'current' | 'ahead';

/** Each mark is 8 px across, 6 px from the next: five of them are 64 px. */
const LAP_STEP = 14;
const LAP_SIZE = 8;

/**
 * The size of each kind of mark, in px from its centre: `r` for a dot, `d` to a diamond's corners.
 * Lit: filled. On the stage: a ring as wide as the mark. To come: a small hollow one. Shape tells
 * them apart, not colour (the colours and strokes in layout.css only follow).
 */
const LAP_SHAPE: Record<LapPlace, { r: number; d: number }> = {
  done: { r: 3, d: 3.8 },
  current: { r: 3.25, d: 3.2 },
  ahead: { r: 2.25, d: 2.7 },
};

/** One mark of the lap, centred at `x`: a dot, or a diamond for the lap's harder board. */
function lapMark(x: number, place: LapPlace, peak: boolean): TemplateResult {
  const y = LAP_SIZE / 2;
  const { r, d } = LAP_SHAPE[place];
  const shape = peak ? svg`<path d="M${x} ${y - d}L${x + d} ${y}L${x} ${y + d}L${x - d} ${y}Z"/>` : svg`<circle cx=${x} cy=${y} r=${r}/>`;
  return svg`<g class="lap__mark lap__mark--${place}">${shape}</g>`;
}

/**
 * The five boards of a Night Watch lap, after the subtitle: what is lit, the board on the stage,
 * what is to come, the harder one a diamond. One picture with the lap in words for a screen reader.
 */
export function lapMarks(lap: LapVM): TemplateResult {
  const marks = [1, 2, 3, 4, 5].map((n) =>
    lapMark(LAP_SIZE / 2 + (n - 1) * LAP_STEP, n < lap.at ? 'done' : n === lap.at ? 'current' : 'ahead', n === lap.peak),
  );
  return html`<span class="lap" role="img" aria-label=${lap.label}>
    <svg class="lap__marks" viewBox="0 0 64 8" width="64" height="8" aria-hidden="true" focusable="false">${marks}</svg>
  </span>`;
}

/**
 * The title, the subtitle with the lap marks after it, and the streak chip. The popover itself is
 * drawn in the overlay layer. The marks give way before the subtitle is cut (layout.css, `kl-subline`).
 */
export function headerView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const streak = state.header.streak;
  const lap = state.header.lap;
  return html`<div class="kl-header__text">
      <h1 class="kl-title">${GAME.title}</h1>
      <div class="kl-subline"><p class="kl-subtitle">${state.header.subtitle}</p>${lap === null ? nothing : lapMarks(lap)}</div>
    </div>
    ${streak === null
      ? nothing
      : html`<button class="chip ${streak.cold ? 'chip--cold' : ''}" type="button" data-streak-chip
          aria-label="Streak: ${streak.nights} ${streak.nights === 1 ? 'night' : 'nights'}"
          aria-expanded=${local.streakOpen ? 'true' : 'false'} aria-controls=${STREAK_POPOVER_ID} @click=${on.streak}>
          ${lanternMark(!streak.cold)}<span class="chip__n">${streak.nights}</span>
        </button>`}`;
}

export function streakPopover(state: AppState, local: LocalState): TemplateResult | typeof nothing {
  const streak = state.header.streak;
  if (streak === null || !local.streakOpen) return nothing;
  return html`<div class="popover" id=${STREAK_POPOVER_ID} role="status" data-streak-popover>${streak.detail}</div>`;
}

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'tonight', label: 'Tonight' },
  { id: 'watch', label: 'Night Watch' },
  { id: 'journal', label: 'Journal' },
  { id: 'island', label: 'Island' },
  { id: 'more', label: 'More' },
];

export function tabsView(state: AppState, on: Handlers): TemplateResult {
  return html`${TABS.map((tab) => {
    const current = state.tab === tab.id;
    const badge = state.badges.includes(tab.id);
    // The name is given outright: on a very short screen the visible label is dropped.
    return html`<button class="tab ${current ? 'is-current' : ''}" type="button" data-tab=${tab.id}
      aria-label=${badge ? `${tab.label}, something new` : tab.label} aria-current=${current ? 'page' : nothing} @click=${on.tab}>
      <span class="tab__icon">${tabIcon(tab.id)}${badge ? html`<span class="tab__dot"></span>` : nothing}</span>
      <span class="tab__label" aria-hidden="true">${tab.label}</span>
    </button>`;
  })}`;
}
