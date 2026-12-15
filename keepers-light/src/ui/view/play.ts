import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import type { TemplateResult } from 'lit-html';
import type { AppState, CaptionTone, ControlVM, HudVM, PlayVM } from '../../app/state';
import { nextPuzzleText } from '../lib/time';
import type { Handlers, LocalState } from './context';
import { lanternMark, skipIcon, tileMark } from './icons';
import { stars } from './parts';

/** The two counters in words: what a screen reader is given in place of the marks and figures. */
export function hudLabels(hud: HudVM): { lanterns: string; tiles: string } {
  return { lanterns: `${hud.lit} of ${hud.lanterns} lanterns lit`, tiles: `${hud.covered} of ${hud.total} tiles covered` };
}

/**
 * Counters above the board. They change on every step, so they are kept to few text nodes, and
 * they are not live regions (they would talk over every move). Each is one picture with a name:
 * `role="img"` may carry a label where a paragraph may not, so the sentence reaches a screen
 * reader whenever the player looks for it. The lit count and its lantern are drawn anew for each
 * count (keyed), so that a lantern lit makes them pop in the lamp's colour (layout.css, `hud__lit`).
 */
export function hudView(state: AppState, local: LocalState): TemplateResult | typeof nothing {
  const hud = state.play.hud;
  if (hud === null) return nothing;
  const labels = hudLabels(hud);
  const rose = local.litRose && hud.lit > 0;
  return html`<div class="hud__item${rose ? ' hud__item--rose' : ''}" role="img" aria-label=${labels.lanterns}>
      ${keyed(hud.lit, html`${lanternMark(hud.lit === hud.lanterns && hud.lanterns > 0)}<span aria-hidden="true"><b class="hud__lit">${hud.lit}</b> / ${hud.lanterns}</span>`)}
    </div>
    <div class="hud__item" role="img" aria-label=${labels.tiles}>
      ${tileMark()}<span aria-hidden="true"><b>${hud.covered}</b> / ${hud.total}</span>
    </div>`;
}

/** The controls that lead away from the board on the table, past a lesson island or out of a friend's island. */
const PHRASE_CONTROLS: ReadonlySet<ControlVM['id']> = new Set<ControlVM['id']>(['skip_lesson', 'leave_challenge']);

/**
 * The way on from a board that is not the player's own puzzle. Its label is a whole phrase where
 * the other controls are one word, so it is set smaller and folds, with a mark that points onward
 * where there is room for one (layout.css, the row with a phrase).
 */
function phraseButton(control: ControlVM, on: Handlers): TemplateResult {
  return html`<button class="btn btn--${control.style} btn--onward" type="button"
    data-control=${control.id} ?disabled=${control.disabled} @click=${on.control}><span class="btn__phrase">${control.label}</span>${skipIcon()}</button>`;
}

export function controlButton(control: ControlVM, on: Handlers, extraClass = ''): TemplateResult {
  if (PHRASE_CONTROLS.has(control.id)) return phraseButton(control, on);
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

/** The class of a caption in each tone: a notice is marked; the story is set in the journal's type. */
const TONE_CLASS: Record<CaptionTone, string> = { calm: '', notice: 'caption--notice', story: 'caption--story' };

/**
 * A lit board's stars and line, or tonight's lit island and when the next arrives, or the
 * caption. With `result.stagger` the stars come one by one and the line after them (H15).
 */
function captionView(play: PlayVM, local: LocalState): TemplateResult {
  if (play.result !== null) {
    const staged = play.result.stagger;
    return html`<div class="caption caption--result${staged ? ' caption--staged' : ''}">${stars(play.result.stars, '', staged)}<p class="caption__text">${play.result.text}</p></div>`;
  }
  if (play.done !== null) {
    return html`<div class="caption caption--done">
      <p class="caption__text">${play.done.text}</p>
      <p class="caption__next"><time datetime=${new Date(play.done.nextAtMs).toISOString()}>${nextPuzzleText(play.done.nextAtMs, local.nowMs, play.done.nextAtClock)}</time></p>
    </div>`;
  }
  return html`<div class="caption ${TONE_CLASS[play.caption.tone]}">
    <p class="caption__text">${play.caption.text}</p>
  </div>`;
}

/**
 * The caption line and the row of controls under the board. While a lit board's stars come one by
 * one, the buttons are already there and work; they only fade in after the last star.
 */
export function playBelowView(state: AppState, local: LocalState, on: Handlers): TemplateResult {
  const play = state.play;
  const phrase = play.controls.some((control) => PHRASE_CONTROLS.has(control.id));
  const staged = play.result?.stagger === true;
  return html`${captionView(play, local)}
    <div class="controls${phrase ? ' controls--phrase' : ''}${staged ? ' controls--staged' : ''}" role="group" aria-label="Board controls">${play.controls.map((control) => controlButton(control, on))}</div>`;
}
