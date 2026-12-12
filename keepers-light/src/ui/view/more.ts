import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState, GlassVM, MoreVM, ReminderVM, ToggleVM } from '../../app/state';
import type { Handlers, LocalState } from './context';
import { checkIcon } from './icons';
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
      <input class="timefield" type="time" .value=${reminder.time} data-reminder-time @change=${on.reminderTime} />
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

/**
 * Two steps, in place. The same button turns from "Erase progress" into "Erase everything?", so
 * the keyboard focus stays on it, and Cancel appears beside it.
 */
function erase(local: LocalState, on: Handlers): TemplateResult {
  return html`<div class="erase">
    <button class="btn btn--danger ${local.eraseArmed ? 'is-armed' : ''}" type="button" data-erase=${local.eraseArmed ? 'confirm' : 'arm'}
      @click=${on.eraseArm}>${local.eraseArmed ? 'Erase everything?' : 'Erase progress'}</button>
    ${local.eraseArmed
      ? html`<button class="btn btn--plain" type="button" data-erase-cancel @click=${on.eraseCancel}>Cancel</button>`
      : nothing}
  </div>`;
}

/** The More tab: collection, statistics, settings, reminders, help, privacy, and erasing progress last. */
export function moreView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const more: MoreVM = state.more;
  return html`<div class="more">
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
    <div class="more__actions">
      ${more.canInstall
        ? html`<button class="btn btn--plain" type="button" data-intent="install" @click=${on.simple}>Install the game</button>`
        : nothing}
      <button class="btn btn--plain" type="button" data-intent="share_game" @click=${on.simple}>Share the game</button>
    </div>
    ${section('how', 'How to play', prose(more.howToPlay))}
    ${section('privacy', 'Privacy', prose(more.privacy))}
    ${section('about', 'About', html`${prose(more.credits)}<p class="more__version">${more.version}</p>`)}
    ${erase(local, on)}
  </div>`;
}
