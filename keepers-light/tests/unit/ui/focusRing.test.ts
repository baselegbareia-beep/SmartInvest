import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * FIX-LAST 15. The ring was drawn only on `:focus-visible`, after `:focus { outline: none }`. A
 * browser that runs the game but does not know that selector (Safari 14.1 to 15.3, Firefox 79 to
 * 84) drops the whole rule that names it, and showed no focus at all: keyboard play blind. The
 * ring is drawn on `:focus` and hidden by `:focus:not(:focus-visible)`, so such a browser drops
 * only the rule that hides it.
 */
const STYLES = 'src/ui/styles';

interface Rule {
  file: string;
  selector: string;
  body: string;
}

/** Every innermost rule of the interface's stylesheets, comments left out. */
function rules(): Rule[] {
  return readdirSync(STYLES)
    .filter((name) => name.endsWith('.css'))
    .flatMap((name) => {
      const text = readFileSync(`${STYLES}/${name}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((found) => ({ file: name, selector: found[1]!.trim(), body: found[2]!.trim() }));
    });
}

/** The declared properties of a rule's body. */
function properties(body: string): string[] {
  return body
    .split(';')
    .map((part) => part.split(':')[0]!.trim())
    .filter((name) => name !== '');
}

/** Does the selector need `:focus-visible` to match, rather than only ask that it be absent? */
function needsFocusVisible(selector: string): boolean {
  return selector.replace(/:not\([^()]*\)/g, '').includes(':focus-visible');
}

describe('the focus ring', () => {
  const all = rules();

  it('is drawn on :focus and hidden after it where the browser says the focus need not be seen', () => {
    const base = all.filter((rule) => rule.file === 'base.css');
    const ring = base.findIndex((rule) => rule.selector === '.kl :focus');
    const hide = base.findIndex((rule) => rule.selector === '.kl :focus:not(:focus-visible)');
    expect(ring).toBeGreaterThanOrEqual(0);
    expect(base[ring]!.body).toMatch(/^outline: 2px solid var\(--fog\);\s*outline-offset: 2px;$/);
    expect(hide).toBeGreaterThan(ring);
    expect(base[hide]!.body).toBe('outline: none;');
  });

  it('no rule that a browser without :focus-visible drops is the one that shows the ring', () => {
    const visibleOnly = all.filter((rule) => needsFocusVisible(rule.selector));
    // What is left under :focus-visible only rounds the ring's corners (see the stage's rule for why).
    expect(visibleOnly.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual([
      'controls.css .row--switch:focus-visible',
      'layout.css .kl .kl-stage:focus-visible',
      'layout.css .kl .tab:focus-visible',
    ]);
    for (const rule of visibleOnly) expect(properties(rule.body), rule.selector).toEqual(['border-radius']);
  });

  it('no rule hides the ring on :focus alone, except on the sheet, which never shows one, and on the stage, which draws its own', () => {
    const hiding = all.filter((rule) => /outline:\s*(none|0)\b/.test(rule.body));
    expect(hiding.map((rule) => `${rule.file} ${rule.selector}`).sort()).toEqual([
      'base.css .kl :focus:not(:focus-visible)',
      'layout.css .kl .kl-stage:focus',
      'overlay.css .kl .sheet:focus',
    ]);
  });

  /**
   * Release-check RC-2: the stage's ring was its own outline, set inside its edge, and the canvas,
   * placed absolutely in the stage and as large as it, was painted over it: a board reached with
   * Tab showed no ring at all. The ring is drawn by a layer over the canvas, the stage's last box,
   * shown on :focus and hidden on :focus:not(:focus-visible) after it, as every ring is.
   */
  it('the stage draws its ring over the canvas, 2 px of fog white inside its edge, taking no input', () => {
    const layout = all.filter((rule) => rule.file === 'layout.css');
    const find = (selector: string): number => layout.findIndex((rule) => rule.selector === selector);
    const stage = find('.kl-stage');
    const layer = find('.kl .kl-stage::after');
    const shown = find('.kl .kl-stage:focus::after');
    const hidden = find('.kl .kl-stage:focus:not(:focus-visible)::after');
    expect([stage, layer, shown, hidden].every((index) => index >= 0)).toBe(true);

    // The layer is placed against the stage, over all of it; it stays under Night Watch's cover,
    // which follows the stage, so it takes no z-index.
    expect(layout[stage]!.body).toContain('position: absolute;');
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
    // No other rule draws on the layer: the ring is the same fog white everywhere, high contrast included.
    expect(all.filter((rule) => rule.selector.includes('kl-stage') && rule.selector.includes('::after')).length).toBe(3);
  });

  it('the places of the ring are set on :focus, where the ring is, after the base rule', () => {
    const offsets = all.filter((rule) => properties(rule.body).includes('outline-offset')).map((rule) => `${rule.file} ${rule.selector}`);
    expect(offsets.sort()).toEqual([
      'base.css .kl :focus',
      'controls.css .row--switch:focus',
      'journal.css .kl .kl-scroll:focus',
      'layout.css .kl .tab:focus',
      'more.css .glass:focus',
    ]);
    // The base stylesheet is read first, so a component's own offset wins at equal weight.
    const imports = [...readFileSync('src/ui/index.ts', 'utf8').matchAll(/^import '\.\/styles\/([a-z]+\.css)';$/gm)].map((found) => found[1]);
    expect(imports.indexOf('base.css')).toBeGreaterThanOrEqual(0);
    for (const file of ['controls.css', 'journal.css', 'layout.css', 'more.css', 'overlay.css']) expect(imports.indexOf(file), file).toBeGreaterThan(imports.indexOf('base.css'));
  });
});
