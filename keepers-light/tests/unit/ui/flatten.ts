import { nothing } from 'lit-html';
import { keyed } from 'lit-html/directives/keyed.js';
import type { Handlers, LocalState } from '../../../src/ui/view/context';

/** What lit-html keeps of a directive in a template: the directive's class and the values it was given. */
interface DirectiveResult {
  _$litDirective$: unknown;
  values: readonly unknown[];
}

const KEYED = (keyed(0, nothing) as unknown as DirectiveResult)._$litDirective$;

/** The key and the template of a `keyed(key, template)` in a template, or null for any other value. */
export function keyedParts(value: unknown): { key: unknown; template: unknown } | null {
  if (typeof value !== 'object' || value === null || !('_$litDirective$' in value)) return null;
  const result = value as DirectiveResult;
  return result._$litDirective$ === KEYED ? { key: result.values[0], template: result.values[1] } : null;
}

/**
 * A lit-html template as text, for tests that run without a DOM: the static markup with every
 * dynamic value written where it stands. Nested templates and lists are followed, and so is the
 * template inside `keyed`; `nothing`, event handlers and other directives (which only act on a
 * live element) leave no text.
 */
export function flatten(value: unknown): string {
  if (value === nothing || value === null || value === undefined || typeof value === 'function') return '';
  if (Array.isArray(value)) return value.map(flatten).join('');
  const inKey = keyedParts(value);
  if (inKey !== null) return flatten(inKey.template);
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
    sheetEntrance: false,
    litRose: false,
    nowMs: 0,
    ...extra,
  };
}
