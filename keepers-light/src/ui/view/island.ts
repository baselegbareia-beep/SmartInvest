import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState } from '../../app/state';
import type { Handlers } from './context';
import { chevronIcon, closeIcon } from './icons';
import { seasonBar } from './parts';

/**
 * Stepping through the lit houses with two arrow buttons. The houses themselves are drawn on the
 * canvas, where only a pointer can reach them; these buttons are the keyboard's way in.
 */
function houseStepper(lit: number, on: Handlers): TemplateResult {
  return html`<button class="iconbtn" type="button" aria-label="Previous lit house" data-step="-1" ?disabled=${lit <= 0}
      @click=${on.houseStep}>${chevronIcon('left')}</button>
    <button class="iconbtn" type="button" aria-label="Next lit house" data-step="1" ?disabled=${lit <= 0}
      @click=${on.houseStep}>${chevronIcon('right')}</button>`;
}

/**
 * Under the map: the island's name, the season bar and a caption. The card of a tapped house takes
 * the panel's place. Its three rows are the title with the close mark, the night's result, and
 * the way on: the page to read on the left, the steps to the neighbouring houses on the right.
 */
export function islandBelowView(state: AppState, on: Handlers): TemplateResult {
  const island = state.island;
  const selected = island.selected;
  return html`<section class="island ${selected === null ? '' : 'has-house'}" aria-label=${island.name}>
    <div class="island__head">
      <h2 class="island__name">${island.name}</h2>
      <div class="island__tools">${houseStepper(island.season.lit, on)}</div>
    </div>
    ${seasonBar(island.season)}
    <p class="island__caption">${island.caption}</p>
    ${selected === null
      ? nothing
      : html`<div class="house" role="group" aria-label=${selected.title} data-house=${selected.house}>
          <div class="house__head">
            <h3 class="house__title">${selected.title}</h3>
            <button class="iconbtn house__close" type="button" aria-label="Close" data-house-close @click=${on.houseClose}>${closeIcon()}</button>
          </div>
          <p class="house__detail">${selected.detail}</p>
          <div class="house__foot">
            ${selected.page === null
              ? nothing
              : html`<button class="btn btn--plain house__read" type="button" data-page=${selected.page} @click=${on.readPage}>Read page ${selected.page}</button>`}
            <div class="island__tools house__steps">${houseStepper(island.season.lit, on)}</div>
          </div>
        </div>`}
  </section>`;
}
