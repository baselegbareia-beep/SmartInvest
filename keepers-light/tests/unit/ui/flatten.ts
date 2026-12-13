import { nothing } from 'lit-html';
import type { Handlers, LocalState } from '../../../src/ui/view/context';

/**
 * A lit-html template as text, for tests that run without a DOM: the static markup with every
 * dynamic value written where it stands. Nested templates and lists are followed; `nothing`,
 * event handlers and directives (which only act on a live element) leave no text.
 */
export function flatten(value: unknown): string {
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return '';
  if (Array.isArray(value)) return value.map(flatten).join('');
  if (typeof value === 'object') {
    const template = value as { strings?: readonly string[]; values?: readonly unknown[] };
    if (template.strings === undefined || template.values === undefined) return '';
    const values = template.values;
    return template.strings.map((text, i) => text + (i < values.length ? flatten(values[i]) : '')).join('');
  }
  return String(value);
}

/** The same, with runs of white space made one space, so that a test can quote markup on one line. */
export function markup(value: unknown): string {
  return flatten(value).replace(/\s+/g, ' ').trim();
}

/** Handlers that do nothing: a template only stores them. */
export const noHandlers: Handlers = new Proxy({} as Handlers, { get: () => () => undefined });

export function localState(extra: Partial<LocalState> = {}): LocalState {
  return {
    expanded: new Set(),
    streakOpen: false,
    eraseArmed: false,
    debugOpen: false,
    promptTime: '',
    stageTab: 'tonight',
    sheetLeaving: false,
    nowMs: 0,
    ...extra,
  };
}
