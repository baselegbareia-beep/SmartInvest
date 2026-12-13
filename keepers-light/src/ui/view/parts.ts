import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { DiscoveryVM, PageVM, SeasonVM } from '../../app/state';
import type { Stars } from '../../contracts/save';
import { fillPercent } from '../lib/format';
import { discoveryReadId, pageReadId } from '../lib/reading';
import { expandedKey } from './context';
import { discoveryDiagram } from './diagrams';
import type { CardScope, Handlers, LocalState } from './context';
import { starIcon } from './icons';
import { cssProps } from './style';

export function stars(count: Stars, className = ''): TemplateResult {
  return html`<span class="stars ${className}" role="img" aria-label="${count} of 3 stars">
    ${starIcon(count >= 1)}${starIcon(count >= 2)}${starIcon(count >= 3)}
  </span>`;
}

/** Chapter progress: a bar and its label. */
export function seasonBar(season: SeasonVM): TemplateResult {
  return html`<div class="season">
    <div class="season__bar" role="progressbar" aria-label=${season.label} aria-valuemin="0" aria-valuemax=${season.total}
      aria-valuenow=${season.lit}>
      <div class="season__fill" ${cssProps({ width: fillPercent(season.fill) })}></div>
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

/** The id of a page's heading: where the keyboard focus lands when "Read page N" opens the Journal at that page. */
export function pageLabelId(scope: CardScope, readId: string): string {
  return `kl-${scope}-${readId}-label`;
}

/**
 * A journal page: its label, the short text, and "Read more" that unfolds the longer text in
 * place. `data-read-id` is what reading time is reported under. The label can take the focus (it
 * is not in the Tab order), so that a jump to this page can put the keyboard here.
 */
export function pageCard(page: PageVM, scope: CardScope, local: LocalState, on: Handlers): TemplateResult {
  const readId = pageReadId(page.n);
  const open = local.expanded.has(expandedKey(scope, readId));
  const foldId = `kl-${scope}-${readId}-more`;
  const labelId = pageLabelId(scope, readId);
  return html`<article class="page ${page.fresh ? 'page--fresh' : ''}" id="kl-${scope}-${readId}" aria-labelledby=${labelId}
    data-read-id=${readId} data-read-source="journal">
    <header class="page__head">
      <h3 class="page__label" id=${labelId} tabindex="-1">${page.label}</h3>
      ${page.fresh ? html`<span class="mark-new">new</span>` : nothing}
    </header>
    ${paragraphs(page.short, 'page__text')}
    ${page.more.trim() === ''
      ? nothing
      : html`<div class="fold ${open ? 'is-open' : ''}" id=${foldId}>
            <div class="fold__inner">${paragraphs(page.more, 'page__text page__text--more')}</div>
          </div>
          <button class="link" type="button" aria-expanded=${open ? 'true' : 'false'} aria-controls=${foldId} data-scope=${scope}
            data-card=${readId} @click=${on.toggleCard}>${open ? 'Show less' : 'Read more'}</button>`}
  </article>`;
}

/**
 * A keeper's note about a mechanic: a small picture of the rule, the rule in plain words, and the
 * keeper's telling of it. On the sheet that introduces a mechanic the picture and the rule come
 * first, because that is what the player needs before the board; in the journal the story leads.
 */
export function discoveryCard(discovery: DiscoveryVM, scope: CardScope, showTitle: boolean): TemplateResult {
  const readId = discoveryReadId(discovery.id);
  const story = paragraphs(discovery.text, 'page__text');
  const picture = discoveryDiagram(discovery.id);
  const rule = html`<p class="rule">${discovery.rule}</p>`;
  return html`<article class="page page--note" id="kl-${scope}-${readId}" data-read-id=${readId} data-read-source="discovery">
    ${showTitle ? html`<h3 class="page__label">${discovery.title}</h3>` : nothing}
    ${scope === 'sheet' ? html`${picture}${rule}${story}` : html`${story}${picture}${rule}`}
  </article>`;
}
