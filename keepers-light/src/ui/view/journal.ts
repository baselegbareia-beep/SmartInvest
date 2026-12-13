import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState } from '../../app/state';
import { scrollViewClass } from '../lib/notice';
import type { Handlers, LocalState } from './context';
import { discoveryCard, pageCard, seasonBar } from './parts';

/** The Journal tab: the chapter, its pages oldest first, then the keeper's notes on each mechanic met. */
export function journalView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const journal = state.journal;
  return html`<div class=${scrollViewClass('journal', state.toast)}>
    <header class="journal__head">
      <h2 class="journal__chapter">${journal.chapter}</h2>
      ${seasonBar(journal.season)}
    </header>
    ${journal.emptyNote === null ? nothing : html`<p class="journal__note journal__note--empty">${journal.emptyNote}</p>`}
    ${journal.pages.length === 0
      ? nothing
      : html`<div class="journal__pages">${journal.pages.map((page) => pageCard(page, 'journal', local, on))}</div>`}
    ${journal.teaser === null ? nothing : html`<p class="journal__note">${journal.teaser}</p>`}
    ${journal.completeNote === null ? nothing : html`<p class="journal__note">${journal.completeNote}</p>`}
    ${journal.discoveries.length === 0
      ? nothing
      : html`<section class="journal__notes" aria-labelledby="kl-notes-title">
          <h2 class="section-title" id="kl-notes-title">Keeper's notes</h2>
          ${journal.discoveries.map((discovery) => discoveryCard(discovery, 'journal', true))}
        </section>`}
  </div>`;
}
