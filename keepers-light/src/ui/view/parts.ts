import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import { styleMap } from 'lit-html/directives/style-map.js';
import type { DiscoveryVM, PageVM, SeasonVM } from '../../app/state';
import type { Stars } from '../../contracts/save';
import { fillPercent } from '../lib/format';
import { discoveryReadId, pageReadId } from '../lib/reading';
import { expandedKey } from './context';
import type { CardScope, Handlers, LocalState } from './context';
import { starIcon } from './icons';

export function stars(count: Stars, className = ''): TemplateResult {
  return html`<span class="stars ${className}" role="img" aria-label="${count} of 3 stars">
    ${starIcon(count >= 1)}${starIcon(count >= 2)}${starIcon(count >= 3)}
  </span>`;
}

/**
 * Chapter progress: a bar and its label. The width is set through the style object (never a
 * style attribute) so it also works under a strict content security policy.
 */
export function seasonBar(season: SeasonVM): TemplateResult {
  return html`<div class="season">
    <div class="season__bar" role="progressbar" aria-label=${season.label} aria-valuemin="0" aria-valuemax=${season.total}
      aria-valuenow=${season.lit}>
      <div class="season__fill" style=${styleMap({ width: fillPercent(season.fill) })}></div>
    </div>
    <p class="season__label">${season.label}</p>
  </div>`;
}

function paragraphs(text: string, className: string): TemplateResult[] {
  return text
    .split(/\n+/)
    .filter((part) => part.trim() !== '')
    .map((part) => html`<p class=${className}>${part}</p>`);
}

/**
 * A journal page: its label, the short text, and "Read more" that unfolds the longer text in
 * place. `data-read-id` is what reading time is reported under.
 */
export function pageCard(page: PageVM, scope: CardScope, local: LocalState, on: Handlers): TemplateResult {
  const readId = pageReadId(page.n);
  const open = local.expanded.has(expandedKey(scope, readId));
  const foldId = `kl-${scope}-${readId}-more`;
  return html`<article class="page ${page.fresh ? 'page--fresh' : ''}" id="kl-${scope}-${readId}" data-read-id=${readId} data-read-source="journal">
    <header class="page__head">
      <h3 class="page__label">${page.label}</h3>
      ${page.fresh ? html`<span class="mark-new">new</span>` : nothing}
    </header>
    ${paragraphs(page.short, 'page__text')}
    ${page.more.trim() === ''
      ? nothing
      : html`<div class="fold ${open ? 'is-open' : ''}" id=${foldId}>
            <div class="fold__inner">${paragraphs(page.more, 'page__text page__text--more')}</div>
          </div>
          <button class="link" type="button" aria-expanded=${open ? 'true' : 'false'} aria-controls=${foldId} data-scope=${scope}
            data-read-id=${readId} @click=${on.toggleCard}>${open ? 'Show less' : 'Read more'}</button>`}
  </article>`;
}

/** A keeper's note about a mechanic: the story text, then the rule set apart in plain words. */
export function discoveryCard(discovery: DiscoveryVM, scope: CardScope, headingId: string | null = null): TemplateResult {
  const readId = discoveryReadId(discovery.id);
  return html`<article class="page page--note" id="kl-${scope}-${readId}" data-read-id=${readId} data-read-source="discovery">
    ${headingId === null ? html`<h3 class="page__label">${discovery.title}</h3>` : nothing}
    ${paragraphs(discovery.text, 'page__text')}
    <p class="rule">${discovery.rule}</p>
  </article>`;
}
