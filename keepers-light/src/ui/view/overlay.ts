import { html, nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import type { TemplateResult } from 'lit-html';
import type { AppState, DebugAction, DebugVM, ToastVM } from '../../app/state';
import { clockStamp, compactProps } from '../lib/format';
import { toastPlace } from '../lib/notice';
import { streakPopover } from './chrome';
import type { Handlers, LocalState } from './context';
import { closeIcon } from './icons';
import { sheetView } from './sheet';

function toastView(toast: ToastVM | null, on: Handlers): TemplateResult | typeof nothing {
  if (toast === null) return nothing;
  return html`<div class="toast" data-toast=${toast.id}>
    <p class="toast__text">${toast.text}</p>
    ${toast.action === null
      ? nothing
      : html`<button class="toast__action" type="button" data-intent="toast_action" @click=${on.simple}>${toast.action.label}</button>`}
    ${toast.durationMs === 0
      ? html`<button class="iconbtn toast__close" type="button" aria-label="Dismiss" data-intent="toast_dismiss" @click=${on.simple}>${closeIcon()}</button>`
      : nothing}
  </div>`;
}

const DEBUG_ACTIONS: ReadonlyArray<{ action: DebugAction; label: string }> = [
  { action: 'day_minus', label: 'Day -1' },
  { action: 'day_plus', label: 'Day +1' },
  { action: 'day_reset', label: 'Day reset' },
  { action: 'solve', label: 'Solve' },
  { action: 'unlock_all', label: 'Unlock all' },
  { action: 'reset_save', label: 'Reset save' },
  { action: 'toggle', label: 'Toggle' },
];

const DEBUG_EVENTS_SHOWN = 30;

function debugView(debug: DebugVM | null, local: LocalState, on: Handlers): TemplateResult | typeof nothing {
  if (debug === null) return nothing;
  const fps = Math.round(debug.fps);
  if (!local.debugOpen) {
    return html`<aside class="debug" aria-label="Debug">
      <button class="debug__toggle" type="button" aria-expanded="false" data-debug-toggle @click=${on.debugToggle}>debug · ${fps} fps</button>
    </aside>`;
  }
  const events = debug.events.slice(-DEBUG_EVENTS_SHOWN).reverse();
  return html`<aside class="debug is-open" aria-label="Debug">
    <button class="debug__toggle" type="button" aria-expanded="true" data-debug-toggle @click=${on.debugToggle}>debug · ${fps} fps · hide</button>
    <dl class="debug__facts">
      <dt>night</dt><dd>${debug.night}</dd>
      <dt>day offset</dt><dd>${debug.dayOffset}</dd>
      <dt>level</dt><dd>${debug.level}</dd>
      <dt>grade</dt><dd>${debug.grade}</dd>
      <dt>variants</dt><dd>${debug.variants}</dd>
      <dt>sinks</dt><dd>${debug.sinks}</dd>
    </dl>
    <div class="debug__actions">
      ${DEBUG_ACTIONS.map(
        (item) => html`<button type="button" data-debug=${item.action} @click=${on.debugAction}>${item.label}</button>`,
      )}
    </div>
    <ol class="debug__events">
      ${events.map((event) => html`<li><span>${clockStamp(event.at)}</span> <b>${event.name}</b> ${compactProps(event.props)}</li>`)}
    </ol>
  </aside>`;
}

/**
 * While tonight's house lights on the island, before the done sheet: one transparent button over
 * the whole page, so that any tap goes on at once. It is named for a screen reader; the house line
 * itself is said by the caption. The keys that press it (Enter, Space, Escape) are heard in
 * ../index.ts, which also gives it the focus.
 */
function interludeView(state: AppState, on: Handlers): TemplateResult | typeof nothing {
  const interlude = state.interlude;
  if (interlude === null) return nothing;
  return html`<button class="interlude-skip" type="button" aria-label=${interlude.skipLabel} data-interlude-skip @click=${on.interludeSkip}></button>`;
}

/**
 * Everything that floats over the column: the streak popover, the toast, the sheet, the layer that
 * skips the island after tonight's win and the debug panel. The toast region is always present so that screen readers announce what appears in it;
 * while a sheet is open the toast moves to the top, clear of the sheet's buttons, while a lit
 * board shows its result (or Night Watch's cover fills the stage) it rests at the top of the stage,
 * and on the Island tab at the top of the map (toastPlace). The exact place is measured as drawn:
 * over a sheet that reaches the top, for one, it rests just under the head (sheetToastSpot).
 */
export function layerView(state: AppState, sheet: AppState['sheet'], local: LocalState, on: Handlers): TemplateResult {
  return html`${streakPopover(state, local)}
    ${sheetView(sheet, local, on)}
    <div class="toasts ${toastPlace(state, sheet !== null && !local.sheetLeaving)}" aria-live="polite">
      ${keyed(state.toast?.id ?? 0, toastView(state.toast, on))}
    </div>
    ${interludeView(state, on)}
    ${debugView(state.debug, local, on)}`;
}
