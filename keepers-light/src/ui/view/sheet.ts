import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { Sheet, SheetAction } from '../../app/state';
import type { Handlers, LocalState } from './context';
import { closeIcon } from './icons';
import { pageCard, seasonBar, stars } from './parts';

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
  /** The heading takes the focus when the sheet opens: no button is the default. */
  titleFocus: boolean;
  /** Centred, with the stars beneath: the two sheets that close a board. */
  crown: boolean;
  /** What scrolls. `nothing` when the title says it all. */
  body: TemplateResult | typeof nothing;
  /** One line just above the buttons, about them. */
  lead: TemplateResult | typeof nothing;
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

/**
 * The sheets this interface draws. The first night's journal sheet and the sheet that introduced a
 * mechanic are no longer opened by the app (the story is told under the board, a mechanic by its
 * lesson island); their members leave the Sheet type later (stage 3.5), and until then such a
 * sheet is drawn as nothing.
 */
type DrawnSheet = Exclude<Sheet, { kind: 'prologue' | 'discovery' }>;

function parts(sheet: DrawnSheet, local: LocalState, on: Handlers): Parts {
  switch (sheet.kind) {
    case 'daily_done': {
      // What was earned tonight comes before the page to read, so that it is on screen when the
      // sheet opens: a player who taps "Done for today" at once has still seen it. On the first
      // lit daily the way on is a choice between two equal, plain buttons, the line above them
      // saying what Night Watch is; nothing is the default, and sharing is a quiet line.
      const first = sheet.layout === 'first';
      const watch = sheet.watchLabel;
      return {
        title: sheet.title,
        titleFocus: first,
        crown: true,
        body: html`<div class="sheet__crown">${stars(sheet.stars, 'stars--large', local.sheetEntrance)}
            <p class="sheet__summary">${sheet.summary}</p>
          </div>
          ${earned(sheet.unlocks, sheet.chapterComplete)}
          <div class="tally">
            ${sheet.streakLine === null ? nothing : html`<p class="tally__line">${sheet.streakLine}</p>`}
            ${sheet.houseLine === null ? nothing : html`<p class="tally__line">${sheet.houseLine}</p>`}
            ${seasonBar(sheet.season, local.sheetEntrance)}
          </div>
          ${sheet.page === null ? nothing : pageCard(sheet.page, 'sheet', local, on)}`,
        lead: sheet.watchNote === null ? nothing : html`<p class="sheet__lead">${sheet.watchNote}</p>`,
        buttons: first
          ? html`${button(sheet.doneLabel, 'plain', 'primary')}${watch === null ? nothing : button(watch, 'plain', 'tertiary')}`
          : html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.doneLabel, 'primary', 'primary', true)}`,
        after: html`${first
            ? html`<div class="sheet__quiet">${button(sheet.shareLabel, 'quiet', 'secondary')}</div>`
            : watch === null
              ? nothing
              : html`<div class="sheet__quiet">${button(watch, 'quiet', 'tertiary')}</div>`}
          <p class="sheet__closing">${sheet.closing}</p>`,
      };
    }
    case 'challenge_intro':
      return {
        title: sheet.title,
        titleFocus: false,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>`,
        lead: nothing,
        buttons: button(sheet.primary, 'primary', 'primary', true),
        after: nothing,
      };
    case 'challenge_done':
      return {
        title: sheet.title,
        titleFocus: false,
        crown: true,
        body: html`<div class="sheet__crown">${stars(sheet.stars, 'stars--large')}
          <p class="sheet__summary">${sheet.summary}</p>
        </div>`,
        lead: nothing,
        buttons: html`${button(sheet.shareLabel, 'plain', 'secondary')}${button(sheet.closeLabel, 'primary', 'primary', true)}`,
        after: html`<div class="sheet__quiet">${button(sheet.watchLabel, 'quiet', 'tertiary')}</div>`,
      };
    case 'streak_repair':
      return {
        title: sheet.title,
        titleFocus: false,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>`,
        lead: nothing,
        buttons: html`${button(sheet.freshLabel, 'plain', 'secondary')}${button(sheet.mendLabel, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'reminder_prompt':
      return {
        title: sheet.title,
        titleFocus: false,
        crown: false,
        body: html`<p class="sheet__text">${sheet.body}</p>
          <label class="row row--field row--boxed">
            <span class="row__label">Time</span>
            <input class="timefield" type="time" .value=${local.promptTime} data-prompt-time @input=${on.promptTime} />
          </label>
          <p class="sheet__note">${sheet.note}</p>`,
        lead: nothing,
        buttons: html`${button(sheet.declineLabel, 'plain', 'secondary')}${button(sheet.acceptLabel, 'primary', 'primary', true)}`,
        after: nothing,
      };
    case 'survey':
      return {
        title: sheet.question,
        titleFocus: false,
        crown: false,
        body: nothing,
        lead: nothing,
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
        titleFocus: false,
        crown: false,
        body: html`<div class="sharebox">
          <textarea class="sharetext" readonly rows="2" spellcheck="false" aria-labelledby=${SHEET_TITLE_ID} data-share-text
            .value=${sheet.text} @focus=${on.selectAll} @click=${on.selectAll}></textarea>
          <p class="sharenote" role="status">${sheet.note ?? nothing}</p>
        </div>`,
        lead: nothing,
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
  if (sheet === null || sheet.kind === 'prologue' || sheet.kind === 'discovery') return nothing;
  const { title, titleFocus, crown, body, lead, buttons, after } = parts(sheet, local, on);
  // Tonight's done sheet rises over the lit island when the island has said its house: the island
  // stays in view above it, under a lighter scrim (design H16).
  const overIsland = sheet.kind === 'daily_done' && sheet.houseLine === null;
  return html`<div class="sheet-layer ${local.sheetLeaving ? 'is-leaving' : ''}${overIsland ? ' is-over-island' : ''}" data-sheet=${sheet.kind}>
    <div class="scrim" data-scrim @click=${on.scrim}></div>
    <section class="sheet sheet--${sheet.kind}" role="dialog" aria-modal="true" aria-labelledby=${SHEET_TITLE_ID} tabindex="-1"
      @click=${on.sheetAction}>
      <header class="sheet__head ${crown ? 'sheet__head--crown' : ''}">
        ${titleFocus
          ? html`<h2 class="sheet__title" id=${SHEET_TITLE_ID} tabindex="-1" data-autofocus>${title}</h2>`
          : html`<h2 class="sheet__title" id=${SHEET_TITLE_ID}>${title}</h2>`}
        <button class="iconbtn sheet__close" type="button" aria-label="Close" data-action="dismiss">${closeIcon()}</button>
      </header>
      ${body === nothing ? nothing : html`<div class="sheet__body">${body}</div>`}
      <div class="sheet__foot">
        ${lead}
        <div class="sheet__buttons">${buttons}</div>
        ${after}
      </div>
    </section>
  </div>`;
}
