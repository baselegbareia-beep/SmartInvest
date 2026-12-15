import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AppState, Sheet } from '../../../src/app/state';
import { DAILY_DONE, FIRST_NIGHT_END, HEADER, INTERLUDE } from '../../../src/content/strings';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { interludeKey } from '../../../src/ui/lib/interlude';
import { headerView } from '../../../src/ui/view/chrome';
import { layerView } from '../../../src/ui/view/overlay';
import { hudView, playBelowView } from '../../../src/ui/view/play';
import { sheetView } from '../../../src/ui/view/sheet';
import { flatten, keyedParts, localState, markup, noHandlers } from './flatten';

/**
 * The interface's part of the first-impression round (design H8, H15, H16, H18, H20, H25): what
 * each new state draws, as markup. How it moves is in the style sheets and is seen in a browser.
 */

function state(name: string): AppState {
  return FIXTURES[name]!();
}

type DailyDone = Extract<Sheet, { kind: 'daily_done' }>;

function daily(name: string): DailyDone {
  const sheet = state(name).sheet;
  if (sheet?.kind !== 'daily_done') throw new Error(`${name} is not a done sheet`);
  return sheet;
}

/** The template and everything in it, nested templates, lists and keyed templates followed. */
function valuesIn(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(valuesIn);
  if (typeof value !== 'object' || value === null) return [value];
  const inKey = keyedParts(value);
  if (inKey !== null) return [value, ...valuesIn(inKey.template)];
  const template = value as { strings?: readonly string[]; values?: readonly unknown[] };
  if (template.strings === undefined || template.values === undefined) return [value];
  return [value, ...template.values.flatMap(valuesIn)];
}

/** The CSS properties a template sets through cssProps (src/ui/view/style.ts), in the order they are set. */
function cssPropsIn(value: unknown): Array<Record<string, string>> {
  return valuesIn(value).flatMap((item) => {
    if (typeof item !== 'object' || item === null || !('_$litDirective$' in item)) return [];
    const props = (item as unknown as { values: readonly unknown[] }).values[0];
    return typeof props === 'object' && props !== null && !Array.isArray(props) && !('strings' in props) ? [props as Record<string, string>] : [];
  });
}

/** The sheet's buttons as "style action autofocus label", in the order they are drawn. */
function buttons(html: string): string[] {
  return [...html.matchAll(/class="btn btn--(\w+)" type="button" data-action=(\w+) data-value= \?data-autofocus=(\w+)>([^<]+)</g)].map((m) => m.slice(1).join(' '));
}

describe('the lantern counter pops as a lantern lights (H8)', () => {
  const tonight = state('tonight');
  const withLit = (lit: number): AppState => ({ ...tonight, play: { ...tonight.play, hud: { lit, lanterns: 5, covered: 12, total: 24 } } });
  const keys = (lit: number): unknown[] => valuesIn(hudView(withLit(lit), localState())).flatMap((item) => keyedParts(item)?.key ?? []);

  it('draws the lit count and its lantern anew for each count: they are keyed on hud.lit', () => {
    expect(keys(2)).toEqual([2]);
    expect(keys(3)).toEqual([3]);
    const parts = valuesIn(hudView(withLit(2), localState())).map(keyedParts).find((found) => found !== null);
    const inside = markup(parts?.template);
    expect(inside).toContain('<b class="hud__lit">2</b> / 5');
    expect(inside).toMatch(/^<svg class="icon icon--mark"/);
  });

  it('keeps the tiles counter as it was: not keyed, no class', () => {
    const html = markup(hudView(withLit(2), localState()));
    expect(html).toContain('<div class="hud__item" role="img" aria-label=12 of 24 tiles covered> <svg');
    expect(html.match(/hud__lit/g)).toHaveLength(1);
  });

  it('marks the counter for the pop only when the count rose, and never at nought', () => {
    expect(markup(hudView(withLit(2), localState({ litRose: true })))).toContain('<div class="hud__item hud__item--rose" role="img" aria-label=2 of 5 lanterns lit>');
    expect(markup(hudView(withLit(2), localState({ litRose: false })))).not.toContain('hud__item--rose');
    expect(markup(hudView(withLit(0), localState({ litRose: true })))).not.toContain('hud__item--rose');
  });
});

describe('a lit Night Watch board shows its stars one by one (H15)', () => {
  const below = (name: string): string => markup(playBelowView(state(name), localState(), noHandlers));

  it('stages the stars, the line and the buttons when the app says so', () => {
    const html = below('watch-result-staged');
    expect(html).toContain('<div class="caption caption--result caption--staged"><span class="stars stars--staged" role="img" aria-label="3 of 3 stars">');
    expect(html).toContain('<div class="controls controls--staged" role="group" aria-label="Board controls">');
  });

  it('has "Next watch" there and working from the start: only its look is staged', () => {
    expect(below('watch-result-staged')).toContain('data-control=next_watch ?disabled=false @click=>Next watch</button>');
  });

  it('shows a lit board as it is when it is shown again, or with reduced motion (no stagger)', () => {
    const html = below('watch-result');
    expect(html).toContain('<div class="caption caption--result"><span class="stars " role="img" aria-label="2 of 3 stars">');
    expect(html).toContain('<div class="controls" role="group"');
    expect(html).not.toMatch(/--staged/);
  });
});

describe('the first night ends in the story, under the board (H18)', () => {
  const html = markup(playBelowView(state('first-end'), localState(), noHandlers));

  it('sets the story in its own tone, in the caption\'s place', () => {
    expect(html).toContain(`<div class="caption caption--story"> <p class="caption__text">${FIRST_NIGHT_END.story}</p> </div>`);
  });

  it('offers the two ways on in the controls row, the later one quiet', () => {
    expect([...html.matchAll(/class="btn btn--(\w+) " type="button" data-control=(\w+) [^>]*>([^<]+)</g)].map((m) => m.slice(1).join(' '))).toEqual([
      `quiet first_night_later ${FIRST_NIGHT_END.tomorrow}`,
      `primary first_night_next ${FIRST_NIGHT_END.tonight}`,
    ]);
  });

  it('draws a calm and a notice caption as before', () => {
    expect(markup(playBelowView(state('tonight'), localState(), noHandlers))).toContain('<div class="caption "> <p class="caption__text">');
    expect(markup(playBelowView(state('stuck'), localState(), noHandlers))).toContain('<div class="caption caption--notice">');
  });
});

describe('tonight\'s island after the win, and the sheet over it (H16)', () => {
  it('lays one button over the whole page while the island is shown, named "Continue"', () => {
    const html = markup(layerView(state('interlude'), null, localState(), noHandlers));
    expect(INTERLUDE.skip).toBe('Continue');
    expect(html).toContain('<button class="interlude-skip" type="button" aria-label=Continue data-interlude-skip @click=></button>');
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it('has no such layer at any other time', () => {
    for (const name of ['tonight', 'sheet-daily-first', 'watch-result', 'first-end']) {
      expect(markup(layerView(state(name), state(name).sheet, localState(), noHandlers)), name).not.toContain('interlude-skip');
    }
  });

  it('says the house line under the island, as a caption that is spoken, with no counters and no controls', () => {
    const play = state('interlude').play;
    expect(play.caption).toMatchObject({ text: DAILY_DONE.house(1), spoken: true });
    expect(markup(hudView(state('interlude'), localState()))).toBe('');
    expect(markup(playBelowView(state('interlude'), localState(), noHandlers))).toContain('<div class="controls" role="group" aria-label="Board controls"></div>');
  });

  it('raises the done sheet over the island under a lighter scrim when the island said its house', () => {
    const over = markup(sheetView(daily('sheet-daily-first'), localState(), noHandlers));
    expect(over).toMatch(/^<div class="sheet-layer is-over-island" data-sheet=daily_done>/);
    const usual = markup(sheetView(daily('sheet-daily'), localState(), noHandlers));
    expect(usual).toMatch(/^<div class="sheet-layer " data-sheet=daily_done>/);
  });
});

describe('the keys while the island is shown (H16)', () => {
  it('goes on with Enter, Space or Escape', () => {
    for (const key of ['Enter', ' ', 'Escape']) expect(interludeKey(key, false, null, true), key).toBe('skip');
  });

  it('keeps Tab on the layer, and lets every other key be', () => {
    expect(interludeKey('Tab', false, null, true)).toBe('stay');
    for (const key of ['ArrowLeft', 'h', 'z', 'Shift']) expect(interludeKey(key, false, null, true), key).toBe('pass');
  });

  it('sends nowhere the repeats of the key that skipped while it is held, also once the sheet is up', () => {
    expect(interludeKey('Enter', true, 'Enter', false)).toBe('swallow');
    expect(interludeKey(' ', true, ' ', false)).toBe('swallow');
    // A fresh press, or another key, is the player's own.
    expect(interludeKey('Enter', false, 'Enter', false)).toBe('pass');
    expect(interludeKey('Tab', true, 'Enter', false)).toBe('pass');
  });

  it('does nothing once the island has given way', () => {
    for (const key of ['Enter', ' ', 'Escape', 'Tab']) expect(interludeKey(key, false, null, false), key).toBe('pass');
  });
});

describe('the first done sheet: a choice, not a default (H20)', () => {
  const first = daily('sheet-daily-first');
  const html = markup(sheetView(first, localState(), noHandlers));
  const foot = html.slice(html.indexOf('<div class="sheet__foot">'));

  it('offers "Done for today" and "Another island" side by side, both plain, in that order, and Share quietly under them', () => {
    expect(buttons(html)).toEqual([
      `plain primary false ${DAILY_DONE.done}`,
      `plain tertiary false ${DAILY_DONE.another}`,
      'quiet secondary false Share result',
    ]);
    expect(foot.indexOf('class="sheet__buttons"')).toBeLessThan(foot.indexOf('class="sheet__quiet"'));
  });

  it('says what Night Watch is in one line just above the two buttons', () => {
    expect(foot).toMatch(new RegExp(`^<div class="sheet__foot"> <p class="sheet__lead">${DAILY_DONE.watchNote}</p> <div class="sheet__buttons">`));
  });

  it('gives the focus to no button: the heading takes it, outside the Tab order', () => {
    expect(html).not.toContain('?data-autofocus=true');
    expect(html).toContain(`<h2 class="sheet__title" id=kl-sheet-title tabindex="-1" data-autofocus>${first.title}</h2>`);
  });

  it('leaves out the house line the island has said, and ends with when the next island arrives', () => {
    expect(first.houseLine).toBeNull();
    expect(html).not.toContain('class="tally__line"');
    expect(html).toMatch(/<p class="sheet__closing">The next island arrives at 01:00, in 7 h\.<\/p> <\/div> <\/section> <\/div>$/);
  });

  it('keeps the usual sheet as it was: Share plain, Done filled and focused, Night Watch quiet, the heading not focusable', () => {
    const usual = markup(sheetView(daily('sheet-daily'), localState(), noHandlers));
    expect(buttons(usual)).toEqual(['plain secondary false Share result', `primary primary true ${DAILY_DONE.done}`, `quiet tertiary false ${DAILY_DONE.watchOffer}`]);
    expect(usual).toContain('<h2 class="sheet__title" id=kl-sheet-title>Night 6 is lit</h2>');
    expect(usual).not.toContain('sheet__lead');
  });
});

describe('the done sheet\'s entrance: the stars one by one, the season bar filling (H20)', () => {
  const sheetWith = (sheet: Sheet, entrance: boolean): unknown => sheetView(sheet, localState({ sheetEntrance: entrance }), noHandlers);

  it('stages the stars and fills the bar from the night before when the sheet has just come in', () => {
    const sheet = daily('sheet-daily-first');
    const html = markup(sheetWith(sheet, true));
    expect(html).toContain('<span class="stars stars--large stars--staged" role="img" aria-label="2 of 3 stars">');
    expect(html).toContain('<div class="season__fill season__fill--rise" >');
    expect(cssPropsIn(sheetWith(sheet, true))).toEqual([{ '--fill': '13.2%', '--fill-from': '10%' }]);
  });

  it('shows both at rest when the sheet comes back from under the share sheet', () => {
    const sheet = daily('sheet-daily-first');
    const html = markup(sheetWith(sheet, false));
    expect(html).toContain('<span class="stars stars--large" role="img"');
    expect(html).toContain('<div class="season__fill" >');
    expect(cssPropsIn(sheetWith(sheet, false))).toEqual([{ '--fill': '13.2%' }]);
  });

  it('does not fill a bar that has no earlier fill, or none below its own', () => {
    const sheet = daily('sheet-daily');
    expect(cssPropsIn(sheetWith({ ...sheet, season: { ...sheet.season, fillFrom: null } }, true))).toEqual([{ '--fill': '29.3%' }]);
    expect(cssPropsIn(sheetWith({ ...sheet, season: { ...sheet.season, fillFrom: sheet.season.fill } }, true))).toEqual([{ '--fill': '29.3%' }]);
  });

  it('never stages anything on the other sheets that show stars', () => {
    expect(markup(sheetWith(state('sheet-challenge-done').sheet!, true))).not.toMatch(/--staged|--rise/);
  });
});

describe('sheets the app no longer opens draw nothing (stage 3.5 removes them from the type)', () => {
  it('draws neither the first night\'s journal sheet nor a mechanic\'s sheet', () => {
    const page = { n: 0, label: 'Prologue', short: 'Short.', more: '', fresh: true };
    expect(flatten(sheetView({ kind: 'prologue', title: 'The keeper’s journal', page, primary: 'One more night', secondary: 'Continue tomorrow' }, localState(), noHandlers))).toBe('');
    const discovery = { id: 'mirror' as const, title: 'Mirrors', text: 'Text.', rule: 'Rule.' };
    expect(flatten(sheetView({ kind: 'discovery', discovery, primary: 'Begin' }, localState(), noHandlers))).toBe('');
  });
});

describe('the lap marks in the Night Watch header (H25)', () => {
  const header = (name: string): string => markup(headerView(state(name), localState(), noHandlers));
  const marks = (html: string): string[] => [...html.matchAll(/<g class="lap__mark lap__mark--(\w+)"><(circle|path)/g)].map((m) => `${m[1]} ${m[2] === 'path' ? 'diamond' : 'dot'}`);

  it('is one picture named with the lap in words, after the subtitle', () => {
    const html = header('watch-lap');
    expect(html).toContain(`<div class="kl-subline"><p class="kl-subtitle">${HEADER.watch(11)}</p><span class="lap" role="img" aria-label=${HEADER.lapLabel(1, 4)}>`);
    expect(HEADER.lapLabel(1, 4)).toBe('Island 1 of 5 in this lap. Island 4 asks a little more.');
    expect(html).toContain('<svg class="lap__marks" viewBox="0 0 64 8" width="64" height="8" aria-hidden="true" focusable="false">');
  });

  it('draws five marks: lit ones filled, the board on the stage ringed, the ones to come hollow, the harder one a diamond', () => {
    expect(marks(header('watch-lap'))).toEqual(['current dot', 'ahead dot', 'ahead dot', 'ahead diamond', 'ahead dot']);
    expect(marks(header('watch'))).toEqual(['done dot', 'done dot', 'done dot', 'current diamond', 'ahead dot']);
    const fifth = state('watch');
    const last = markup(headerView({ ...fifth, header: { ...fifth.header, lap: { at: 5, peak: 4, label: HEADER.lapLabel(5, 4) } } }, localState(), noHandlers));
    expect(marks(last)).toEqual(['done dot', 'done dot', 'done dot', 'done diamond', 'current dot']);
  });

  it('sets each mark 8 px across and 6 px from the next', () => {
    const html = header('watch');
    const lap = html.slice(html.indexOf('class="lap"'), html.indexOf('</svg>', html.indexOf('class="lap"')));
    const centres = [...lap.matchAll(/cx=([\d.]+)|d="M([\d.]+) /g)].map((m) => Number(m[1] ?? m[2]));
    expect(centres).toEqual([4, 18, 32, 46, 60]);
  });

  it('gives way on one line before the subtitle is cut, and only when the watch number gains a digit', () => {
    const css = readFileSync('src/ui/styles/layout.css', 'utf8');
    const rule = (selector: string): string => {
      const start = css.indexOf(`\n${selector} {`);
      expect(start, selector).toBeGreaterThan(-1);
      return css.slice(start, css.indexOf('}', start));
    };
    const subline = rule('.kl-subline');
    for (const line of ['flex-wrap: wrap;', 'height: calc(var(--sub-lh) * var(--fs-sm));', 'overflow: hidden;']) expect(subline).toContain(line);
    expect(rule('.kl-subtitle')).toContain('font-variant-numeric: tabular-nums;');
    expect(rule('.lap')).toContain('flex: none;');
  });

  it('draws no marks where the header has no lap', () => {
    for (const name of ['tonight', 'watch-result-staged', 'challenge', 'journal']) {
      const html = header(name);
      expect(html, name).toContain('<div class="kl-subline"><p class="kl-subtitle">');
      if (state(name).header.lap === null) expect(html, name).not.toContain('class="lap"');
    }
  });
});
