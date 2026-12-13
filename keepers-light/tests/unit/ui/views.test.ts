import { describe, expect, it } from 'vitest';
import type { AppState, Sheet } from '../../../src/app/state';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { pageReadId } from '../../../src/ui/lib/reading';
import { headerView, streakPopover } from '../../../src/ui/view/chrome';
import { islandBelowView } from '../../../src/ui/view/island';
import { journalView } from '../../../src/ui/view/journal';
import { ERASE_TEXT, moreView } from '../../../src/ui/view/more';
import { pageLabelId } from '../../../src/ui/view/parts';
import { hudLabels, hudView, playBelowView } from '../../../src/ui/view/play';
import { sheetView } from '../../../src/ui/view/sheet';
import { localState, markup, noHandlers } from './flatten';

function state(name: string): AppState {
  return FIXTURES[name]!();
}

function sheetMarkup(sheet: Sheet | null, expanded: string[] = []): string {
  return markup(sheetView(sheet, localState({ expanded: new Set(expanded) }), noHandlers));
}

const SHEET_FIXTURES = Object.keys(FIXTURES).filter((name) => name.startsWith('sheet-'));

describe('board counters (ui-5: the counters are spoken)', () => {
  it('puts both counts in words', () => {
    expect(hudLabels({ lit: 2, lanterns: 5, covered: 12, total: 34 })).toEqual({
      lanterns: '2 of 5 lanterns lit',
      tiles: '12 of 34 tiles covered',
    });
  });

  it('gives each counter a role that may carry its name, and no live region', () => {
    const html = markup(hudView({ ...state('tonight'), play: { ...state('tonight').play, hud: { lit: 2, lanterns: 5, covered: 12, total: 34 } } }));
    expect(html).toContain('<div class="hud__item" role="img" aria-label=2 of 5 lanterns lit>');
    expect(html).toContain('<div class="hud__item" role="img" aria-label=12 of 34 tiles covered>');
    expect(html).not.toMatch(/<p[ >]/);
    expect(html).not.toMatch(/aria-live|role="status"/);
  });

  it('draws nothing when the board shows no counters', () => {
    expect(markup(hudView(state('first')))).toBe('');
  });
});

describe('the row of a lesson island (plan-2: four controls in the thumb zone)', () => {
  const below = (name: string): string => markup(playBelowView(state(name), localState(), noHandlers));

  it('draws the way on as a phrase with its mark, after the three one-word controls', () => {
    const html = below('lesson');
    expect(html).toContain('<div class="controls controls--phrase" role="group" aria-label="Board controls">');
    expect(html).toContain(
      'class="btn btn--quiet btn--onward" type="button" data-control=skip_lesson ?disabled=false @click=><span class="btn__phrase">Skip to tonight’s puzzle</span><svg class="icon "',
    );
    expect([...html.matchAll(/data-control=(\w+)/g)].map((match) => match[1])).toEqual(['undo', 'restart', 'hint', 'skip_lesson']);
    // The mark is decoration: the button is named by its words.
    expect(html).toMatch(/btn__phrase">[^<]+<\/span><svg[^>]*aria-hidden="true"/);
  });

  it('follows the app: a control that is switched off is, and the caption is the lesson\'s', () => {
    const lesson = state('lesson');
    const off: AppState = { ...lesson, play: { ...lesson.play, controls: lesson.play.controls.map((control) => ({ ...control, disabled: true })) } };
    const html = markup(playBelowView(off, localState(), noHandlers));
    expect(html).toContain('data-control=skip_lesson ?disabled=true');
    expect(below('lesson')).toContain('<p class="caption__text">This small island is for trying mirrors. Tonight’s puzzle follows.</p>');
  });

  it('leaves every other row as it was: no phrase class, no mark', () => {
    for (const name of ['tonight', 'watch', 'first']) {
      const html = below(name);
      expect(html, name).not.toContain('controls--phrase');
      expect(html, name).not.toContain('btn--onward');
      expect(html, name).not.toContain('<svg');
    }
  });
});

describe('done-for-today sheet (ui-3: nothing earned sits below the fold)', () => {
  const order = (html: string, ...needles: string[]): number[] => needles.map((needle) => html.indexOf(needle));

  it('shows new lamp glass straight after the stars, before the tally and the page', () => {
    const html = sheetMarkup(state('sheet-daily-12').sheet);
    const [stars, unlock, tally, page] = order(html, 'class="sheet__crown"', 'New lamp glass: Blue glass.', 'class="tally"', '<article class="page');
    expect(stars).toBeGreaterThan(-1);
    expect(unlock).toBeGreaterThan(stars!);
    expect(tally).toBeGreaterThan(unlock!);
    expect(page).toBeGreaterThan(tally!);
  });

  it('shows the end of the chapter before the tally and the page', () => {
    const html = sheetMarkup(state('sheet-daily-28').sheet);
    const [stars, chapter, tally, page] = order(html, 'class="sheet__crown"', 'Chapter One is complete.', 'class="tally"', '<article class="page');
    expect(chapter).toBeGreaterThan(stars!);
    expect(tally).toBeGreaterThan(chapter!);
    expect(page).toBeGreaterThan(tally!);
  });

  it('has no earned block on an ordinary night', () => {
    expect(sheetMarkup(state('sheet-daily').sheet)).not.toContain('class="earned"');
  });

  it('keeps its three buttons in the foot, outside what scrolls', () => {
    const html = sheetMarkup(state('sheet-daily-full').sheet);
    const foot = html.slice(html.indexOf('class="sheet__foot"'));
    expect(html.indexOf('class="sheet__foot"')).toBeGreaterThan(html.indexOf('class="sheet__body"'));
    for (const label of ['Share result', 'Done for today', 'One more night in Night Watch']) expect(foot).toContain(label);
  });
});

describe('sheet head (ui-4: the close mark never sits on content)', () => {
  it.each(SHEET_FIXTURES)('%s: title and close mark are in the head, before and outside the scrolling body', (name) => {
    const html = sheetMarkup(state(name).sheet);
    const head = html.indexOf('<header class="sheet__head');
    const headEnd = html.indexOf('</header>');
    const body = html.indexOf('class="sheet__body"');
    const close = html.indexOf('class="iconbtn sheet__close"');
    const title = html.indexOf('class="sheet__title"');
    expect(head).toBeGreaterThan(-1);
    expect(title).toBeGreaterThan(head);
    expect(title).toBeLessThan(headEnd);
    expect(close).toBeGreaterThan(title);
    expect(close).toBeLessThan(headEnd);
    if (body !== -1) expect(body).toBeGreaterThan(headEnd);
    expect(html.match(/class="sheet__title"/g)).toHaveLength(1);
    expect(html.match(/aria-label="Close"/g)).toHaveLength(1);
  });

  it('draws no empty scrolling body when the title says it all', () => {
    expect(sheetMarkup(state('sheet-survey').sheet)).not.toContain('class="sheet__body"');
  });
});

describe('erase progress (ui-1: the armed state says what happens)', () => {
  const more = (armed: boolean): string => markup(moreView(state('more'), localState({ eraseArmed: armed }), noHandlers));

  it('is one button until it is armed', () => {
    const html = more(false);
    expect(html).toContain('data-erase=arm');
    expect(html).toContain('>Erase progress</button>');
    expect(html).not.toContain(ERASE_TEXT.question);
    expect(html).not.toContain('data-erase-cancel');
  });

  it('asks in a full sentence, says that settings stay, and offers Erase and Cancel', () => {
    const html = more(true);
    expect(ERASE_TEXT.question).toBe('Erase all progress? Your settings stay as they are.');
    expect(html).toContain('role="status">Erase all progress? Your settings stay as they are.</p>');
    expect(html).toContain('data-erase=confirm');
    expect(html).toContain('>Erase</button>');
    expect(html).toContain('data-erase-cancel');
    expect(html).toContain('>Cancel</button>');
    expect(html).not.toContain('Erase everything');
  });
});

describe('reminders in More, calendar mode (fix brief item 11)', () => {
  const html = markup(moreView(state('more-unsaved'), localState(), noHandlers));
  const block = html.slice(html.indexOf('id="kl-more-reminders"'), html.indexOf('class="more__actions"'));

  it('has a time and "Add to calendar" and no switch', () => {
    expect(block).toContain('type="time"');
    expect(block).toContain('>Add to calendar</button>');
    expect(block).not.toContain('role="switch"');
    expect(block).not.toContain('Daily reminder');
  });

  it('adds no promise of its own to the note the app gives', () => {
    const note = state('more-unsaved').more.reminder!.note;
    const own = block.replace(note, '');
    expect(own).not.toMatch(/never after|switch/i);
  });

  it('keeps the switch where the game itself reminds', () => {
    const web = markup(moreView(state('more'), localState(), noHandlers));
    expect(web).toContain('id="kl-reminder-label">Daily reminder</span>');
  });
});

describe('journal pages (ui-12: focus is never dropped)', () => {
  it('gives every page a heading that can take the focus without joining the Tab order', () => {
    const html = markup(journalView(state('journal'), localState(), noHandlers));
    for (const page of state('journal').journal.pages) {
      const id = pageLabelId('journal', pageReadId(page.n));
      expect(html).toContain(`<h3 class="page__label" id=${id} tabindex="-1">${page.label}</h3>`);
    }
  });

  it('names the heading of a page after its scope, so a sheet and the journal never share an id', () => {
    expect(pageLabelId('journal', 'page-9')).toBe('kl-journal-page-9-label');
    expect(pageLabelId('sheet', 'page-9')).not.toBe(pageLabelId('journal', 'page-9'));
  });
});

describe('house card (ui-7: docked, with the way on in one row)', () => {
  const html = markup(islandBelowView(state('island'), noHandlers));

  it('marks the panel as holding a card', () => {
    expect(html).toContain('class="island has-house"');
    expect(markup(islandBelowView(state('island-plain'), noHandlers))).not.toContain('has-house');
  });

  it('keeps the title row to the title and the close mark, and puts the page and the steps in the foot', () => {
    const head = html.slice(html.indexOf('class="house__head"'), html.indexOf('class="house__detail"'));
    const foot = html.slice(html.indexOf('class="house__foot"'));
    expect(head).toContain('data-house-close');
    expect(head).not.toContain('data-step');
    expect(foot).toContain('Read page 3');
    expect(foot).toContain('data-step="-1"');
    expect(foot).toContain('data-step="1"');
  });
});

describe('streak chip (ui-2: aria-expanded follows the popover)', () => {
  it('says collapsed and draws no popover while shut', () => {
    const shut = localState();
    expect(markup(headerView(state('resting'), shut, noHandlers))).toContain('aria-expanded=false');
    expect(markup(streakPopover(state('resting'), shut))).toBe('');
  });

  it('says expanded and draws the popover while open', () => {
    const open = localState({ streakOpen: true });
    expect(markup(headerView(state('resting'), open, noHandlers))).toContain('aria-expanded=true');
    expect(markup(streakPopover(state('resting'), open))).toContain('Your streak of 29 nights is resting.');
  });
});
