import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState, TabId } from '../../app/state';
import { GAME } from '../../config/game';
import type { Handlers, LocalState } from './context';
import { lanternMark, tabIcon } from './icons';

export const STREAK_POPOVER_ID = 'kl-streak-detail';

/** The title, the subtitle and the streak chip. The popover itself is drawn in the overlay layer. */
export function headerView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const streak = state.header.streak;
  return html`<div class="kl-header__text">
      <h1 class="kl-title">${GAME.title}</h1>
      <p class="kl-subtitle">${state.header.subtitle}</p>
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
