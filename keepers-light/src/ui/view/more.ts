import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState, GlassVM, MoreVM, ReminderVM, ToggleVM } from '../../app/state';
import { scrollViewClass } from '../lib/notice';
import type { Handlers, LocalState } from './context';
import { checkIcon, chevronIcon } from './icons';
import { cssProps } from './style';

function section(id: string, title: string, body: TemplateResult): TemplateResult {
  return html`<section class="more__section" aria-labelledby="kl-more-${id}">
    <h2 class="section-title" id="kl-more-${id}">${title}</h2>
    ${body}
  </section>`;
}

function swatch(glass: GlassVM, on: Handlers): TemplateResult {
  const disc = html`<span class="glass__disc" ${cssProps({ '--swatch': glass.color })}>${glass.equipped ? checkIcon() : nothing}</span>`;
  if (!glass.owned) {
    return html`<li class="glass glass--locked">
      ${disc}
      <span class="glass__text"><span class="glass__name">${glass.name}</span><span class="glass__hint">${glass.hint}</span></span>
    </li>`;
  }
  return html`<li>
    <button class="glass glass--owned ${glass.equipped ? 'is-worn' : ''}" type="button" aria-pressed=${glass.equipped ? 'true' : 'false'}
      data-glass=${glass.id} @click=${on.glass}>
      ${disc}
      <span class="glass__text"><span class="glass__name">${glass.name}</span></span>
    </button>
  </li>`;
}

/** A real switch: one button for the whole row, named by its label and described by its help text. */
function switchRow(id: string, label: string, help: string, isOn: boolean, handler: (event: Event) => void, key: string): TemplateResult {
  return html`<button class="row row--switch" type="button" role="switch" aria-checked=${isOn ? 'true' : 'false'}
    aria-labelledby="${id}-label" aria-describedby=${help === '' ? nothing : `${id}-help`} data-key=${key} @click=${handler}>
    <span class="row__text">
      <span class="row__label" id="${id}-label">${label}</span>
      ${help === '' ? nothing : html`<span class="row__help" id="${id}-help">${help}</span>`}
    </span>
    <span class="switch" aria-hidden="true"><span class="switch__thumb"></span></span>
  </button>`;
}

function toggleRow(toggle: ToggleVM, on: Handlers): TemplateResult {
  return switchRow(`kl-set-${toggle.key}`, toggle.label, toggle.help, toggle.on, on.setting, toggle.key);
}

function reminders(reminder: ReminderVM, on: Handlers): TemplateResult {
  return html`<div class="card">
    ${reminder.capability === 'calendar'
      ? nothing
      : switchRow('kl-reminder', 'Daily reminder', '', reminder.enabled, on.reminderToggle, 'reminder')}
    <label class="row row--field">
      <span class="row__label">Time</span>
      <input class="timefield" type="time" .value=${reminder.time} data-reminder-time
        @change=${on.reminderTime} @keydown=${on.reminderTime} @pointerdown=${on.reminderTime} @blur=${on.reminderTime} />
    </label>
    ${reminder.capability === 'calendar'
      ? html`<div class="row row--action">
          <button class="btn btn--plain" type="button" data-intent="reminder_calendar" @click=${on.simple}>Add to calendar</button>
        </div>`
      : nothing}
    <p class="card__note">${reminder.note}</p>
  </div>`;
}

function prose(lines: string[]): TemplateResult {
  return html`<div class="prose">${lines.map((line) => html`<p>${line}</p>`)}</div>`;
}

/** The wording of the two-step erase. The second step says what happens: progress goes, settings stay. */
export const ERASE_TEXT = {
  arm: 'Erase progress',
  question: 'Erase all progress? Your settings stay as they are.',
  confirm: 'Erase',
  cancel: 'Cancel',
} as const;

/**
 * Two steps, in place. The same button turns from "Erase progress" into "Erase", so the keyboard
 * focus stays on it; the question appears above it and Cancel beside it. The question's paragraph
 * is always there, empty until the button is armed, so that a screen reader hears it arrive.
 */
function erase(local: LocalState, on: Handlers): TemplateResult {
  const armed = local.eraseArmed;
  return html`<div class="erase">
    <p class="erase__question" id="kl-erase-question" role="status">${armed ? ERASE_TEXT.question : nothing}</p>
    <button class="btn btn--danger ${armed ? 'is-armed' : ''}" type="button" data-erase=${armed ? 'confirm' : 'arm'}
      aria-describedby=${armed ? 'kl-erase-question' : nothing} @click=${on.eraseArm}>${armed ? ERASE_TEXT.confirm : ERASE_TEXT.arm}</button>
    ${armed
      ? html`<button class="btn btn--plain" type="button" data-erase-cancel @click=${on.eraseCancel}>${ERASE_TEXT.cancel}</button>`
      : nothing}
  </div>`;
}

export const LICENCES_LABEL = 'Open-source licences';

/**
 * The licence notices, under About: a line that opens them, and beneath it what the app has to
 * show. The file is long and is shown as it is written, in a block of its own that scrolls and
 * takes the keyboard (a scrolling block that cannot be focused cannot be read without a pointer).
 * The sentence shown while the file is read, or when it cannot be, has a paragraph that is always
 * there, so that a screen reader hears it arrive; the file itself is not read out unasked.
 */
function licences(notices: MoreVM['licences'], on: Handlers): TemplateResult {
  const open = notices.state !== 'closed';
  return html`<div class="licences ${open ? 'is-open' : ''}">
    <button class="link licences__toggle" type="button" aria-expanded=${open ? 'true' : 'false'} aria-controls="kl-licences"
      data-intent="licences" @click=${on.simple}>${LICENCES_LABEL}${chevronIcon('right')}</button>
    <div class="licences__block" id="kl-licences">
      <p class="more__note licences__status" role="status">${notices.state === 'loading' || notices.state === 'missing' ? notices.text : nothing}</p>
      ${notices.state === 'ready'
        ? html`<div class="licences__scroll" role="group" aria-label=${LICENCES_LABEL} tabindex="0"><pre class="licences__text">${notices.text}</pre></div>`
        : nothing}
    </div>
  </div>`;
}

/** The More tab: collection, statistics, settings, reminders, help, privacy, and erasing progress last. */
export function moreView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const more: MoreVM = state.more;
  return html`<div class=${scrollViewClass('more', state.toast)}>
    ${more.progressIsSaved
      ? nothing
      : html`<p class="notice" role="note">Progress lasts for this visit only. This browser is not letting the game save.</p>`}
    ${section(
      'collection',
      'Collection',
      html`<ul class="glasses">${more.glasses.map((glass) => swatch(glass, on))}</ul>
        <p class="more__note">${more.collectionNote}</p>`,
    )}
    ${section(
      'nights',
      'Your nights',
      html`<dl class="card">
        ${more.stats.map(
          (stat) => html`<div class="row row--stat ${stat.highlight ? 'is-highlight' : ''}"><dt>${stat.label}</dt><dd>${stat.value}</dd></div>`,
        )}
      </dl>`,
    )}
    ${section('settings', 'Settings', html`<div class="card">${more.toggles.map((toggle) => toggleRow(toggle, on))}</div>`)}
    ${more.reminder === null ? nothing : section('reminders', 'Reminders', reminders(more.reminder, on))}
    ${more.canInstall || more.canShareGame
      ? html`<div class="more__actions">
          ${more.canInstall
            ? html`<button class="btn btn--plain" type="button" data-intent="install" @click=${on.simple}>Install the game</button>`
            : nothing}
          ${more.canShareGame
            ? html`<button class="btn btn--plain" type="button" data-intent="share_game" @click=${on.simple}>Share the game</button>`
            : nothing}
        </div>`
      : nothing}
    ${section('how', 'How to play', prose(more.howToPlay))}
    ${section('privacy', 'Privacy', prose(more.privacy))}
    ${section('about', 'About', html`${prose(more.credits)}${licences(more.licences, on)}<p class="more__version">${more.version}</p>`)}
    ${erase(local, on)}
  </div>`;
}
