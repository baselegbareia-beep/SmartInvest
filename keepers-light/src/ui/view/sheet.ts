import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Sheet, SheetAction } from '../../app/state';
import type { Handlers, LocalState } from './context';
import { closeIcon } from './icons';
import { discoveryCard, pageCard, seasonBar, stars } from './parts';

export const SHEET_TITLE_ID = 'kl-sheet-title';

type ButtonStyle = 'primary' | 'plain' | 'quiet';

/** `focus` marks the button that takes the focus when the sheet opens. */
function button(label: string, style: ButtonStyle, action: SheetAction, focus = false, value: string | null = null): TemplateResult {
  return html`<button class="btn btn--${style}" type="button" data-action=${action} data-value=${value ?? nothing}
    ?data-autofocus=${focus}>${label}</button>`;
}

interface Parts {
  /** The heading. It stays in the sheet's head, beside the close mark, while the body scrolls under it. */
  title: string;
  /** Centred, with the stars beneath: the two sheets that close a board. */
  crown: boolean;
  /** What scrolls. `nothing` when the title says it all. */
  body: TemplateResult | typeof nothing;
  /** Buttons that sit side by side when they fit: the outlined one, then the filled one. */
  buttons: TemplateResult;
  /** Quiet extras under the buttons. */
  after: TemplateResult | typeof nothing;
}

/** What this night earned beyond its house: lamp glass, a mechanic to come, the end of the chapter. */
function earned(unlocks: string[], chapterComplete: string | null): TemplateResult | typeof nothing {
  if (unlocks.length === 0 && chapterComplete === null) return nothing;
  return html`<div class="earned">
    ${unlocks.length === 0 ? nothing : html`<ul class="unlocks">${unlocks.map((line) => html`<li>${line}</li>`)}</ul>`}
    ${chapterComplete === null ? nothing : html`<p class="earned__chapter">${chapterComplete}</p>`}
  </div>`;
}

function parts(sheet: Sheet, local: LocalState, on: Handlers): Parts {
  switch (sheet.kind) {
    case 'prologue':
      return {
        title: sheet.title,
        crown: false,
        body: pageCard(sheet.page, 'sheet', local, on),
        buttons: html`${button(sheet.secondary, 'plain', 'secondary')}${button(sheet.primary, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'daily_done':
      // What was earned tonight comes before the page to read, so that it is on screen when the
      // sheet opens: a player who taps "Done for today" at once has still seen it.
      return {
        title: sheet.title,
        crown: true,
        body: html`<div class="sheet__crown">${stars(sheet.stars, 'stars--large')}
            <p class="sheet__summary">${sheet.summary}</p>
          </div>
          ${earned(sheet.unlocks, sheet.chapterComplete)}
          <div class="tally">
            ${sheet.streakLine === null ? nothing : html`<p class="tally__line">${sheet.streakLine}</p>`}
            ${sheet.houseLine === null ? nothing : html`<p class="tally__line">${sheet.houseLine}</p>`}
            ${seasonBar(sheet.season)}
          </div>
          ${sheet.page === null ? nothing : pageCard(sheet.page, 'sheet', local, on)}`,
        buttons: html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.doneLabel, 'primary', 'primary', true)}`,
        after: html`${sheet.watchLabel === null ? nothing : html`<div class="sheet__quiet">${button(sheet.watchLabel, 'quiet', 'tertiary')}</div>`}
          <p class="sheet__closing">${sheet.closing}</p>`,
      };
    case 'challenge_intro':
      return {
        title: sheet.title,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>`,
        buttons: button(sheet.primary, 'primary', 'primary', true),
        after: nothing,
      };
    case 'challenge_done':
      return {
        title: sheet.title,
        crown: true,
        body: html`<div class="sheet__crown">${stars(sheet.stars, 'stars--large')}
          <p class="sheet__summary">${sheet.summary}</p>
        </div>`,
        buttons: html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.closeLabel, 'primary', 'primary', true)}`,
        after: html`<div class="sheet__quiet">${button(sheet.watchLabel, 'quiet', 'tertiary')}</div>`,
      };
    case 'discovery':
      return {
        title: sheet.discovery.title,
        crown: false,
        body: discoveryCard(sheet.discovery, 'sheet', false),
        buttons: button(sheet.primary, 'primary', 'primary', true),
        after: nothing,
      };
    case 'streak_repair':
      return {
        title: sheet.title,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>`,
        buttons: html`${button(sheet.freshLabel, 'plain', 'secondary')}${button(sheet.mendLabel, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'reminder_prompt':
      return {
        title: sheet.title,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>
          <label class="row row--field row--boxed">
            <span class="row__label">Time</span>
            <input class="timefield" type="time" .value=${local.promptTime} data-prompt-time @input=${on.promptTime} />
          </label>
          <p class="sheet__note">${sheet.note}</p>`,
        buttons: html`${button(sheet.declineLabel, 'plain', 'secondary')}${button(sheet.acceptLabel, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'survey':
      return {
        title: sheet.question,
        crown: false,
        body: nothing,
        buttons: html`${button(sheet.yes, 'plain', 'primary', false, 'yes')}${button(sheet.unsure, 'plain', 'primary', false, 'unsure')}${button(
          sheet.no,
          'plain',
          'primary',
          false,
          'no',
        )}`,
        after: html`<div class="sheet__quiet">${button(sheet.skip, 'quiet', 'dismiss')}</div>`,
      };
    case 'share':
      // The text is a read-only field: every browser lets its content be selected and copied by
      // hand, also where the game itself may not copy. A tap selects all of it. The field is named
      // by the sheet's title; the interface fits its height to the text (data-share-text), so the
      // whole of what goes out is in view and no empty line follows it (`rows` is only the least
      // it can be). The note's paragraph is always there, empty until copying is refused, so that
      // a screen reader hears it arrive.
      return {
        title: sheet.title,
        crown: false,
        body: html`<div class="sharebox">
          <textarea class="sharetext" readonly rows="2" spellcheck="false" aria-labelledby=${SHEET_TITLE_ID} data-share-text
            .value=${sheet.text} @focus=${on.selectAll} @click=${on.selectAll}></textarea>
          <p class="sharenote" role="status">${sheet.note ?? nothing}</p>
        </div>`,
        buttons:
          sheet.shareLabel === null
            ? button(sheet.copyLabel, 'primary', 'primary', true)
            : html`${button(sheet.copyLabel, 'plain', 'secondary')}${button(sheet.shareLabel, 'primary', 'primary', true)}`,
        after: html`<div class="sheet__quiet">${button(sheet.closeLabel, 'quiet', 'dismiss')}</div>`,
      };
  }
}

/**
 * The bottom sheet over its scrim, in three parts. The head holds the title and the close mark and
 * never moves; the body scrolls under the head's lower edge when it is tall, so nothing slides
 * beneath the mark or through the rounded top; the buttons stay in view below, so the first focus
 * (the filled button) never drags the top of the sheet off screen.
 */
export function sheetView(sheet: Sheet | null, local: LocalState, on: Handlers): TemplateResult | typeof nothing {
  if (sheet === null) return nothing;
  const { title, crown, body, buttons, after } = parts(sheet, local, on);
  return html`<div class="sheet-layer ${local.sheetLeaving ? 'is-leaving' : ''}" data-sheet=${sheet.kind}>
    <div class="scrim" data-scrim @click=${on.scrim}></div>
    <section class="sheet sheet--${sheet.kind}" role="dialog" aria-modal="true" aria-labelledby=${SHEET_TITLE_ID} tabindex="-1"
      @click=${on.sheetAction}>
      <header class="sheet__head ${crown ? 'sheet__head--crown' : ''}">
        <h2 class="sheet__title" id=${SHEET_TITLE_ID}>${title}</h2>
        <button class="iconbtn sheet__close" type="button" aria-label="Close" data-action="dismiss">${closeIcon()}</button>
      </header>
      ${body === nothing ? nothing : html`<div class="sheet__body">${body}</div>`}
      <div class="sheet__foot">
        <div class="sheet__buttons">${buttons}</div>
        ${after}
      </div>
    </section>
  </div>`;
}
