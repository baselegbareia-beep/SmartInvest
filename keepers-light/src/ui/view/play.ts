import { html, nothing } from 'lit-html';
import type { TemplateResult } from 'lit-html';
import type { AppState, ControlVM, PlayVM } from '../../app/state';
import { nextPuzzleText } from '../lib/time';
import type { Handlers, LocalState } from './context';
import { lanternMark, tileMark } from './icons';
import { stars } from './parts';

/** Counters above the board. They change on every step, so they are kept to four text nodes. */
export function hudView(state: AppState): TemplateResult | typeof nothing {
  const hud = state.play.hud;
  if (hud === null) return nothing;
  return html`<p class="hud__item" aria-label="${hud.lit} of ${hud.lanterns} lanterns lit">
      ${lanternMark(hud.lit === hud.lanterns && hud.lanterns > 0)}<span aria-hidden="true"><b>${hud.lit}</b> / ${hud.lanterns}</span>
    </p>
    <p class="hud__item" aria-label="${hud.covered} of ${hud.total} tiles covered">
      ${tileMark()}<span aria-hidden="true"><b>${hud.covered}</b> / ${hud.total}</span>
    </p>`;
}

export function controlButton(control: ControlVM, on: Handlers, extraClass = ''): TemplateResult {
  return html`<button class="btn btn--${control.style} ${control.glow ? 'btn--glow' : ''} ${extraClass}" type="button"
    data-control=${control.id} ?disabled=${control.disabled} @click=${on.control}>${control.label}</button>`;
}

/** Shown over the stage when Night Watch is still closed: the message and the way to tonight's puzzle. */
export function coverView(state: AppState, on: Handlers): TemplateResult | typeof nothing {
  const locked = state.play.locked;
  if (locked === null || state.tab !== 'watch') return nothing;
  return html`<div class="locked">
    <h2 class="locked__title">${locked.title}</h2>
    <p class="locked__body">${locked.body}</p>
    ${controlButton(locked.action, on, 'locked__action')}
  </div>`;
}

function captionView(play: PlayVM, local: LocalState): TemplateResult {
  if (play.result !== null) {
    return html`<div class="caption caption--result">${stars(play.result.stars)}<p class="caption__text">${play.result.text}</p></div>`;
  }
  if (play.done !== null) {
    return html`<div class="caption caption--done">
      <p class="caption__text">${play.done.text}</p>
      <p class="caption__next"><time datetime=${new Date(play.done.nextAtMs).toISOString()}>${nextPuzzleText(play.done.nextAtMs, local.nowMs)}</time></p>
    </div>`;
  }
  return html`<div class="caption ${play.caption.tone === 'notice' ? 'caption--notice' : ''}">
    <p class="caption__text">${play.caption.text}</p>
  </div>`;
}

/** The caption line and the row of controls under the board. */
export function playBelowView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const play = state.play;
  return html`${captionView(play, local)}
    <div class="controls" role="group" aria-label="Board controls">${play.controls.map((control) => controlButton(control, on))}</div>`;
}

/** What a screen reader should hear without being asked: a refused move, or a finished board. */
export function announcement(play: PlayVM): string {
  if (play.result !== null) return `${play.result.stars} of 3 stars. ${play.result.text}`;
  return play.caption.tone === 'notice' ? play.caption.text : '';
}
