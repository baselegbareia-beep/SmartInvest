import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * FIX-LAST 15. The ring was drawn only on `:focus-visible`, after `:focus { outline: none }`. A
 * browser that runs the game but does not know that selector (Safari 14.1 to 15.3, Firefox 79 to
 * 84) drops the whole rule that names it, and showed no focus at all: keyboard play blind. The
 * ring is drawn on `:focus` and hidden by `:focus:not(:focus-visible)`, so such a browser drops
 * only the rule that hides it.
 *
 * FIX-FOCUS. A ring shows only while the player uses the keyboard (DESIGN.md section 9, Focus).
 * The browser's judgement was not enough: Chromium showed a focus the game moved by script after a
 * tap (closing a sheet put a ring round the board that stayed through every tap on it), and it does
 * not show again a focus a tap left without its ring when a key is then pressed. The interface
 * marks its root with the kind of the last input (`data-input`, src/ui/lib/inputKind.ts), and the
 * style sheets follow it: after a press no ring, after a key the ring wherever the focus is.
 */
const STYLES = 'src/ui/styles';

/** After a press: the rules that take every ring away start with this. */
const AFTER_PRESS = ".kl[data-input='pointer'] ";
/** After a key: the rules that show the ring wherever the focus is start with this. */
const AFTER_KEY = ".kl[data-input='keyboard'] ";
/** The rules that hide the ring where the browser says it need not be seen start with this: not after a key. */
const UNLESS_KEY = ".kl:not([data-input='keyboard']) ";

interface Rule {
  file: string;
  selector: string;
  body: string;
  /** Where the rule stands in the cascade: the file's place among the interface's imports, then its place in the file. */
  order: number;
}

/** The style sheets in the order the interface imports them, which is the order of the cascade. */
function imports(): string[] {
  return [...readFileSync('src/ui/index.ts', 'utf8').matchAll(/^import '\.\/styles\/([a-z]+\.css)';$/gm)].map((found) => found[1]!);
}

/** Every innermost rule of the interface's stylesheets, comments left out. */
function rules(): Rule[] {
  const sheets = imports();
  return readdirSync(STYLES)
    .filter((name) => name.endsWith('.css'))
    .flatMap((name) => {
      const text = readFileSync(`${STYLES}/${name}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((found, index) => ({
        file: name,
        selector: found[1]!.trim(),
        body: found[2]!.trim(),
        order: sheets.indexOf(name) * 10_000 + index,
      }));
    });
}

/** The declarations of a rule's body, as [property, value]. */
function declarations(body: string): Array<[string, string]> {
  return body
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    });
}

/** The declared properties of a rule's body. */
function properties(body: string): string[] {
  return declarations(body).map(([name]) => name);
}

/** The selector without its `:not(...)` parts: what must be true of an element for the rule to match it. */
function withoutNegations(selector: string): string {
  return selector.replace(/:not\([^()]*\)/g, '');
}

/** Does the selector need `:focus-visible` to match, rather than only ask that it be absent? */
function needsFocusVisible(selector: string): boolean {
  return withoutNegations(selector).includes(':focus-visible');
}

/** Does the rule apply to a focused element (`:focus` or `:focus-visible`, not only inside a `:not`)? */
function onFocus(selector: string): boolean {
  return /:focus\b/.test(withoutNegations(selector)) || needsFocusVisible(selector);
}

/**
 * The specificity of one selector (no lists) as [ids, classes, types]: attributes and
 * pseudo-classes count as classes, pseudo-elements as types, and `:not(x)` as x.
 */
function specificity(selector: string): [number, number, number] {
  const total: [number, number, number] = [0, 0, 0];
  const count = (pattern: RegExp, place: 0 | 1 | 2, text: string): string =>
    text.replace(pattern, () => {
      total[place] += 1;
      return ' ';
    });
  let rest = selector.replace(/:not\(([^()]*)\)/g, (_, inner: string) => {
    specificity(inner).forEach((value, place) => (total[place] += value));
    return ' ';
  });
  rest = count(/\[[^\]]*\]/g, 1, rest);
  rest = count(/::[a-z-]+/g, 2, rest);
  rest = count(/#[\w-]+/g, 0, rest);
  rest = count(/\.[\w-]+/g, 1, rest);
  rest = count(/:[a-z-]+/g, 1, rest);
  count(/[a-z][\w-]*/gi, 2, rest);
  return total;
}

/** Is `a` at least as specific as `b`? */
function atLeastAsSpecific(a: string, b: string): boolean {
  const [one, other] = [specificity(a), specificity(b)];
  for (let place = 0; place < 3; place++) if (one[place] !== other[place]) return one[place]! > other[place]!;
  return true;
}

/** The properties that draw a ring, with what they draw. `none` draws nothing. */
const RING_PROPERTIES = ['outline', 'box-shadow'] as const;

/** The ring properties a rule on a focused element draws with: a value other than none. */
function drawsRing(rule: Rule): string[] {
  if (!onFocus(rule.selector)) return [];
  return declarations(rule.body)
    .filter(([name, value]) => (RING_PROPERTIES as readonly string[]).includes(name) && !/^(none|0)(\s*!important)?$/.test(value))
    .map(([name]) => name);
}

describe('reading the style sheets', () => {
  it('weighs selectors as the browser does', () => {
    expect(specificity('.kl :focus')).toEqual([0, 2, 0]);
    expect(specificity(".kl[data-input='pointer'] :focus")).toEqual([0, 3, 0]);
    expect(specificity(".kl:not([data-input='keyboard']) :focus:not(:focus-visible)")).toEqual([0, 4, 0]);
    expect(specificity('.kl .kl-stage:focus::after')).toEqual([0, 3, 1]);
    expect(specificity('#stage a.b')).toEqual([1, 1, 1]);
    expect(atLeastAsSpecific('.a .b', '.a')).toBe(true);
    expect(atLeastAsSpecific('.a', '.a .b')).toBe(false);
    expect(atLeastAsSpecific('.a::after', '.a')).toBe(true);
  });

  it('reads the files in the order the interface imports them, the base first', () => {
    const order = imports();
    expect(order.indexOf('base.css')).toBeGreaterThanOrEqual(0);
    for (const file of ['controls.css', 'journal.css', 'layout.css', 'more.css', 'overlay.css']) expect(order.indexOf(file), file).toBeGreaterThan(order.indexOf('base.css'));
    expect(rules().every((rule) => rule.order >= 0)).toBe(true);
  });
});

describe('the focus ring', () => {
  const all = rules();
  const find = (file: string, selector: string): Rule | undefined => all.find((rule) => rule.file === file && rule.selector === selector);

  it('is drawn on :focus, hidden where the browser says the focus need not be seen unless a key was pressed last, and hidden after a press, in that order', () => {
    const ring = find('base.css', '.kl :focus');
    const hide = find('base.css', `${UNLESS_KEY}:focus:not(:focus-visible)`);
    const gate = find('base.css', `${AFTER_PRESS}:focus`);
    expect(ring?.body).toMatch(/^outline: 2px solid var\(--fog\);\s*outline-offset: 2px;$/);
    expect(hide?.body).toBe('outline: none;');
    expect(gate?.body).toBe('outline: none !important;');
    expect(hide!.order).toBeGreaterThan(ring!.order);
    expect(gate!.order).toBeGreaterThan(hide!.order);
  });

  it('no rule that a browser without :focus-visible drops is needed to show the ring, or to hide it after a press', () => {
    // Such a browser drops each rule whose selector names :focus-visible, whole. The ones left only
    // ask that it be absent, and only hide: such a browser shows every focus, and hides it after a press.
    expect(all.filter((rule) => needsFocusVisible(rule.selector)).map((rule) => `${rule.file} ${rule.selector}`)).toEqual([]);
    const naming = all.filter((rule) => rule.selector.includes(':focus-visible'));
    expect(naming.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual([
      `base.css ${UNLESS_KEY}:focus:not(:focus-visible)`,
      `layout.css ${UNLESS_KEY}.kl-stage:focus:not(:focus-visible)::after`,
    ]);
    for (const rule of naming) expect(declarations(rule.body).every(([, value]) => value === 'none'), rule.selector).toBe(true);
  });

  it('after a press no ring shows: each rule that draws one has a rule after it, under data-input="pointer", at least as specific and important, that takes it away', () => {
    const drawing = all.filter((rule) => drawsRing(rule).length > 0);
    expect(drawing.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual(['base.css .kl :focus', 'layout.css .kl .kl-stage:focus::after']);
    for (const rule of drawing) {
      expect(rule.selector.startsWith('.kl '), rule.selector).toBe(true);
      const gateSelector = AFTER_PRESS + rule.selector.slice('.kl '.length);
      const gate = all.find((other) => other.selector === gateSelector);
      expect(gate, `${rule.selector}: no rule ${gateSelector}`).toBeDefined();
      expect(gate!.order, `${gateSelector} comes after ${rule.selector}`).toBeGreaterThan(rule.order);
      expect(atLeastAsSpecific(gate!.selector, rule.selector), `${gateSelector} is at least as specific as ${rule.selector}`).toBe(true);
      // A browser that does not know :focus-visible keeps it.
      expect(gate!.selector).not.toContain(':focus-visible');
      expect(declarations(gate!.body)).toEqual(drawsRing(rule).map((name) => [name, 'none !important']));
    }
  });

  it('after a key the ring shows wherever the focus is: what hides it where the browser says it need not be seen is lifted then, and the corners are rounded then', () => {
    const hiding = all.filter((rule) => rule.selector.includes(':not(:focus-visible)'));
    expect(hiding.length).toBe(2);
    for (const rule of hiding) expect(rule.selector.startsWith(UNLESS_KEY), rule.selector).toBe(true);

    // The corners round the ring only where it shows: never after a press, which on the stage would clip the canvas under the finger.
    const corners = all.filter((rule) => onFocus(rule.selector) && properties(rule.body).includes('border-radius'));
    expect(corners.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual([
      `controls.css ${AFTER_KEY}.row--switch:focus`,
      `layout.css ${AFTER_KEY}.kl-stage:focus`,
      `layout.css ${AFTER_KEY}.tab:focus`,
    ]);
    for (const rule of corners) expect(properties(rule.body), rule.selector).toEqual(['border-radius']);
  });

  /**
   * Found by the end-to-end test of an older browser: the build's minifier merged the rule that
   * hides the ring after a press into the rule beside it, which names :focus-visible and had the
   * same declarations. A browser that does not know :focus-visible drops a rule whole, and so
   * dropped both: a click showed the ring there.
   */
  it('each rule that names :focus-visible has declarations unlike those of the rules beside it, so that no minifier merges them', () => {
    const cascade = [...all].sort((a, b) => a.order - b.order);
    const said = (rule: Rule | undefined): string => (rule === undefined ? '' : JSON.stringify(declarations(rule.body)));
    const naming = cascade.flatMap((rule, index) => (rule.selector.includes(':focus-visible') ? [index] : []));
    expect(naming.length).toBe(2);
    for (const index of naming) {
      const rule = cascade[index]!;
      for (const beside of [cascade[index - 1], cascade[index + 1]]) {
        expect(said(beside), `${rule.selector} and ${beside?.selector ?? 'nothing'}`).not.toBe(said(rule));
      }
    }
  });

  it('no rule hides the ring on :focus alone, except on the sheet and its heading, which never show one, on the stage, which draws its own, and after a press', () => {
    const hiding = all.filter((rule) => /outline:\s*(none|0)\b/.test(rule.body));
    expect(hiding.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual([
      `base.css ${UNLESS_KEY}:focus:not(:focus-visible)`,
      `base.css ${AFTER_PRESS}:focus`,
      'layout.css .kl .kl-stage:focus',
      'overlay.css .kl .sheet:focus',
      'overlay.css .kl .sheet__title:focus',
    ]);
  });

  /**
   * Release-check RC-2: the stage's ring was its own outline, set inside its edge, and the canvas,
   * placed absolutely in the stage and as large as it, was painted over it: a board reached with
   * Tab showed no ring at all. The ring is drawn by a layer over the canvas, the stage's last box,
   * shown on :focus and hidden after it as every ring is.
   */
  it('the stage draws its ring over the canvas, 2 px of fog white inside its edge, taking no input', () => {
    const layout = all.filter((rule) => rule.file === 'layout.css');
    const at = (selector: string): number => layout.findIndex((rule) => rule.selector === selector);
    const stage = at('.kl-stage');
    const layer = at('.kl .kl-stage::after');
    const shown = at('.kl .kl-stage:focus::after');
    const hidden = at(`${UNLESS_KEY}.kl-stage:focus:not(:focus-visible)::after`);
    const pressed = at(`${AFTER_PRESS}.kl-stage:focus::after`);
    expect([stage, layer, shown, hidden, pressed].every((index) => index >= 0)).toBe(true);

    // The layer is placed against the stage, over all of it; it stays under Night Watch's cover,
    // which follows the stage, so it takes no z-index.
    expect(layout[stage]!.body).toContain('position: absolute;');
    expect(properties(layout[stage]!.body)).not.toContain('border-radius');
    expect(layout[layer]!.body.split(/;\s*/).filter((part) => part !== '')).toEqual([
      "content: ''",
      'position: absolute',
      'inset: 0',
      'border-radius: inherit',
      'pointer-events: none',
    ]);
    expect(layout[shown]!.body).toBe('box-shadow: inset 0 0 0 2px var(--fog);');
    expect(hidden).toBeGreaterThan(shown);
    expect(layout[hidden]!.body).toBe('box-shadow: none;');
    expect(pressed).toBeGreaterThan(hidden);
    expect(layout[pressed]!.body).toBe('box-shadow: none !important;');
    // No other rule draws on the layer: the ring is the same fog white everywhere, high contrast included.
    expect(all.filter((rule) => rule.selector.includes('kl-stage') && rule.selector.includes('::after')).length).toBe(4);
  });

  it('the places of the ring are set on :focus, where the ring is; only the base rule draws it', () => {
    const offsets = all.filter((rule) => properties(rule.body).includes('outline-offset')).map((rule) => `${rule.file} ${rule.selector}`);
    expect(offsets.sort()).toEqual([
      'base.css .kl :focus',
      'controls.css .row--switch:focus',
      'journal.css .kl .kl-scroll:focus',
      'layout.css .kl .tab:focus',
      'more.css .glass:focus',
      // The layer over the whole screen while tonight's island is shown: its ring runs just inside the screen's edge.
      'overlay.css .kl .interlude-skip:focus',
    ]);
    // So the rule that takes the outline away after a press takes every outline ring away.
    const outlines = all.filter((rule) => onFocus(rule.selector) && declarations(rule.body).some(([name, value]) => /^outline(-style|-width|-color)?$/.test(name) && !/^none( !important)?$/.test(value)));
    expect(outlines.map((rule) => `${rule.file} ${rule.selector}`)).toEqual(['base.css .kl :focus']);
  });
});
