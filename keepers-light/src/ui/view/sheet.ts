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
  body: TemplateResult;
  /** Buttons that sit side by side when they fit: the outlined one, then the filled one. */
  buttons: TemplateResult;
  /** Quiet extras under the buttons. */
  after: TemplateResult | typeof nothing;
}

function title(text: string): TemplateResult {
  return html`<h2 class="sheet__title" id=${SHEET_TITLE_ID}>${text}</h2>`;
}

function parts(sheet: Sheet, local: LocalState, on: Handlers): Parts {
  switch (sheet.kind) {
    case 'prologue':
      return {
        body: html`${title(sheet.title)}${pageCard(sheet.page, 'sheet', local, on)}`,
        buttons: html`${button(sheet.secondary, 'plain', 'secondary')}${button(sheet.primary, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'daily_done':
      return {
        body: html`<div class="sheet__crown">${title(sheet.title)}${stars(sheet.stars, 'stars--large')}
            <p class="sheet__summary">${sheet.summary}</p>
          </div>
          <div class="tally">
            ${sheet.streakLine === null ? nothing : html`<p class="tally__line">${sheet.streakLine}</p>`}
            <p class="tally__line">${sheet.houseLine}</p>
            ${seasonBar(sheet.season)}
          </div>
          ${sheet.page === null ? nothing : pageCard(sheet.page, 'sheet', local, on)}
          ${sheet.unlocks.length === 0 ? nothing : html`<ul class="unlocks">${sheet.unlocks.map((line) => html`<li>${line}</li>`)}</ul>`}
          ${sheet.chapterComplete === null ? nothing : html`<p class="sheet__text sheet__text--serif">${sheet.chapterComplete}</p>`}`,
        buttons: html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.doneLabel, 'primary', 'primary', true)}`,
        after: html`${sheet.watchLabel === null ? nothing : html`<div class="sheet__quiet">${button(sheet.watchLabel, 'quiet', 'tertiary')}</div>`}
          <p class="sheet__closing">${sheet.closing}</p>`,
      };
    case 'challenge_intro':
      return {
        body: html`${title(sheet.title)}<p class="sheet__text">${sheet.body}</p>`,
        buttons: button(sheet.primary, 'primary', 'primary', true),
        after: nothing,
      };
    case 'challenge_done':
      return {
        body: html`<div class="sheet__crown">${title(sheet.title)}${stars(sheet.stars, 'stars--large')}
          <p class="sheet__summary">${sheet.summary}</p>
        </div>`,
        buttons: html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.closeLabel, 'primary', 'primary', true)}`,
        after: html`<div class="sheet__quiet">${button(sheet.watchLabel, 'quiet', 'tertiary')}</div>`,
      };
    case 'discovery':
      return {
        body: html`${title(sheet.discovery.title)}${discoveryCard(sheet.discovery, 'sheet', false)}`,
        buttons: button(sheet.primary, 'primary', 'primary', true),
        after: nothing,
      };
    case 'streak_repair':
      return {
        body: html`${title(sheet.title)}<p class="sheet__text">${sheet.body}</p>`,
        buttons: html`${button(sheet.freshLabel, 'plain', 'secondary')}${button(sheet.mendLabel, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'reminder_prompt':
      return {
        body: html`${title(sheet.title)}
          <p class="sheet__text">${sheet.body}</p>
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
        body: title(sheet.question),
        buttons: html`${button(sheet.yes, 'plain', 'primary', false, 'yes')}${button(sheet.unsure, 'plain', 'primary', false, 'unsure')}${button(
          sheet.no,
          'plain',
          'primary',
          false,
          'no',
        )}`,
        after: html`<div class="sheet__quiet">${button(sheet.skip, 'quiet', 'dismiss')}</div>`,
      };
    case 'share_fallback':
      return {
        body: html`${title(sheet.title)}
          <p class="sheet__text">${sheet.body}</p>
          <textarea class="copyfield" readonly rows="4" aria-label=${sheet.title} .value=${sheet.text} @focus=${on.selectAll}
            @click=${on.selectAll}></textarea>`,
        buttons: button(sheet.closeLabel, 'primary', 'primary', true),
        after: nothing,
      };
  }
}

/**
 * The bottom sheet over its scrim. The body scrolls when it is tall; the buttons stay in view
 * below it, so the first focus (the filled button) never drags the top of the sheet off screen.
 */
export function sheetView(sheet: Sheet | null, local: LocalState, on: Handlers): TemplateResult | typeof nothing {
  if (sheet === null) return nothing;
  const { body, buttons, after } = parts(sheet, local, on);
  return html`<div class="sheet-layer ${local.sheetLeaving ? 'is-leaving' : ''}" data-sheet=${sheet.kind}>
    <div class="scrim" data-scrim @click=${on.scrim}></div>
    <section class="sheet sheet--${sheet.kind}" role="dialog" aria-modal="true" aria-labelledby=${SHEET_TITLE_ID} tabindex="-1"
      @click=${on.sheetAction}>
      <button class="iconbtn sheet__close" type="button" aria-label="Close" data-action="dismiss">${closeIcon()}</button>
      <div class="sheet__body">${body}</div>
      <div class="sheet__foot">
        <div class="sheet__buttons">${buttons}</div>
        ${after}
      </div>
    </section>
  </div>`;
}
