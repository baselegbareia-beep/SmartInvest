import { describe, expect, it } from 'vitest';
import type { AppState, Sheet } from '../../../src/app/state';
import { DISCOVERIES } from '../../../src/content/discoveries';
import { MORE, SHARE } from '../../../src/content/strings';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { pageReadId } from '../../../src/ui/lib/reading';
import { headerView, streakPopover } from '../../../src/ui/view/chrome';
import { islandBelowView } from '../../../src/ui/view/island';
import { journalView } from '../../../src/ui/view/journal';
import { ERASE_TEXT, LICENCES_LABEL, moreView } from '../../../src/ui/view/more';
import { pageLabelId } from '../../../src/ui/view/parts';
import { hudLabels, hudView, playBelowView } from '../../../src/ui/view/play';
import { sheetView } from '../../../src/ui/view/sheet';
import { flatten, localState, markup, noHandlers } from './flatten';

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
    const html = markup(hudView({ ...state('tonight'), play: { ...state('tonight').play, hud: { lit: 2, lanterns: 5, covered: 12, total: 34 } } }, localState()));
    expect(html).toContain('<div class="hud__item" role="img" aria-label=2 of 5 lanterns lit>');
    expect(html).toContain('<div class="hud__item" role="img" aria-label=12 of 34 tiles covered>');
    expect(html).not.toMatch(/<p[ >]/);
    expect(html).not.toMatch(/aria-live|role="status"/);
  });

  it('draws nothing when the board shows no counters', () => {
    expect(markup(hudView(state('first'), localState()))).toBe('');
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

  it('follows the app: a control that is switched off is, and the caption is the mechanic\'s teach line', () => {
    const lesson = state('lesson');
    const off: AppState = { ...lesson, play: { ...lesson.play, controls: lesson.play.controls.map((control) => ({ ...control, disabled: true })) } };
    const html = markup(playBelowView(off, localState(), noHandlers));
    expect(html).toContain('data-control=skip_lesson ?disabled=true');
    expect(below('lesson')).toContain(`<p class="caption__text">${DISCOVERIES.mirror.teach}</p>`);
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

describe('the row of a friend\'s island (app-7: the way back to the player\'s own watch)', () => {
  const html = markup(playBelowView(state('challenge'), localState(), noHandlers));

  it('draws "Back to your own watch" as the lesson row draws its phrase: same row, same button, same mark', () => {
    expect(html).toContain('<div class="controls controls--phrase" role="group" aria-label="Board controls">');
    expect(html).toContain(
      'class="btn btn--quiet btn--onward" type="button" data-control=leave_challenge ?disabled=false @click=><span class="btn__phrase">Back to your own watch</span><svg class="icon "',
    );
    const lesson = markup(playBelowView(state('lesson'), localState(), noHandlers));
    const drawing = (text: string, id: string): string => text.slice(text.indexOf(`<button class="btn btn--quiet btn--onward" type="button" data-control=${id}`)).replace(/<span class="btn__phrase">[^<]+/, '').replace(id, '');
    expect(drawing(html, 'leave_challenge')).toBe(drawing(lesson, 'skip_lesson'));
  });

  it('puts it last, after the three one-word controls', () => {
    expect([...html.matchAll(/data-control=(\w+)/g)].map((match) => match[1])).toEqual(['undo', 'restart', 'hint', 'leave_challenge']);
  });
});

describe('the share sheet (plan-3: the text is shown before anything is sent)', () => {
  type ShareSheet = Extract<Sheet, { kind: 'share' }>;
  const SHARE_FIXTURES = SHEET_FIXTURES.filter((name) => state(name).sheet?.kind === 'share');
  const sheetOf = (name: string): ShareSheet => state(name).sheet as ShareSheet;
  const buttons = (html: string): string[] => [...html.matchAll(/class="btn btn--(\w+)" type="button" data-action=(\w+) data-value= \?data-autofocus=(\w+)>([^<]+)</g)].map((m) => m.slice(1).join(' '));

  it('has a fixture for each of the four places it opens from, with and without the device\'s share sheet, and with the note', () => {
    expect(SHARE_FIXTURES).toHaveLength(4);
    expect(SHARE_FIXTURES.map((name) => sheetOf(name).title)).toEqual(['Share result', 'Send this island to a friend', 'Send your result back', 'Send the game to a friend']);
    expect(SHARE_FIXTURES.map((name) => sheetOf(name).shareLabel)).toEqual(['Share', null, null, 'Share']);
    expect(SHARE_FIXTURES.map((name) => sheetOf(name).note)).toEqual([null, null, SHARE.copyRefused, null]);
  });

  it.each(SHARE_FIXTURES)('%s: shows the whole text with its link, line breaks kept, in a read-only field named by the title', (name) => {
    const sheet = sheetOf(name);
    const exact = flatten(sheetView(sheet, localState(), noHandlers));
    expect(sheet.text.split('\n').length).toBeGreaterThan(2);
    expect(sheet.text).toMatch(/\nhttps:\/\/keeperslight\.example\/\?source=share_(daily|watch|reply|game)\S*$/);
    expect(exact).toContain(`.value=${sheet.text} @focus= @click=></textarea>`);
    const html = sheetMarkup(sheet);
    expect(html).toContain('<textarea class="sharetext" readonly rows="2" spellcheck="false" aria-labelledby=kl-sheet-title data-share-text');
    expect(html).toContain(`<h2 class="sheet__title" id=kl-sheet-title>${sheet.title}</h2>`);
    expect(html.indexOf('class="sharetext"')).toBeGreaterThan(html.indexOf('class="sheet__body"'));
    expect(html.indexOf('class="sharetext"')).toBeLessThan(html.indexOf('class="sheet__foot"'));
  });

  it('offers the device\'s share sheet first and copying beside it: primary shares, secondary copies, Close dismisses', () => {
    expect(buttons(sheetMarkup(sheetOf('sheet-share')))).toEqual(['plain secondary false Copy the text', 'primary primary true Share', 'quiet dismiss false Close']);
  });

  it('where there is no share sheet, copying is the one filled button and takes the focus; nothing is secondary', () => {
    const html = sheetMarkup(sheetOf('sheet-share-copy'));
    expect(buttons(html)).toEqual(['primary primary true Copy the text', 'quiet dismiss false Close']);
    expect(html).not.toContain('data-action=secondary');
    expect(html).not.toContain('>Share<');
  });

  it('marks exactly one button for the focus in every variant', () => {
    for (const name of SHARE_FIXTURES) expect(sheetMarkup(sheetOf(name)).match(/\?data-autofocus=true/g), name).toHaveLength(1);
  });

  it('keeps a status line under the text: empty until copying is refused, then the one calm sentence', () => {
    expect(sheetMarkup(sheetOf('sheet-share'))).toContain('<p class="sharenote" role="status"></p>');
    expect(sheetMarkup(sheetOf('sheet-share-note'))).toContain(`<p class="sharenote" role="status">${SHARE.copyRefused}</p>`);
    expect(SHARE.copyRefused).not.toMatch(/!|sorry|error|fail/i);
  });

  it('has no link and nothing that opens another window', () => {
    for (const name of SHARE_FIXTURES) {
      const html = sheetMarkup(sheetOf(name));
      expect(html, name).not.toMatch(/<a[ >]/);
      expect(html, name).not.toContain('target=');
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

  it('draws the house line as a line of the tally, and nothing at all when there is none', () => {
    const sheet = state('sheet-daily').sheet;
    if (sheet?.kind !== 'daily_done' || sheet.houseLine === null) throw new Error('The fixture is a done sheet with a house line');
    const lines = (html: string): string[] => [...html.matchAll(/<p class="tally__line">([^<]*)<\/p>/g)].map((match) => match[1]!);
    expect(lines(sheetMarkup(sheet))).toEqual([sheet.streakLine, sheet.houseLine]);
    expect(lines(sheetMarkup({ ...sheet, houseLine: null }))).toEqual([sheet.streakLine]);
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

describe('More offers only what can work (L7, platform-9)', () => {
  const more = (name: string, extra: Partial<AppState['more']> = {}): string => {
    const base = state(name);
    return markup(moreView({ ...base, more: { ...base.more, ...extra } }, localState(), noHandlers));
  };

  it('offers "Share the game" where the game has an address to send', () => {
    const html = more('more');
    expect(html).toContain('data-intent="share_game" @click=>Share the game</button>');
    expect(html).toContain('data-intent="install" @click=>Install the game</button>');
  });

  it('does not offer it where it has none, and leaves the other offer alone', () => {
    const html = more('more', { canShareGame: false });
    expect(html).not.toContain('Share the game');
    expect(html).not.toContain('share_game');
    expect(html).toContain('>Install the game</button>');
  });

  it('draws no empty row when neither can be offered (the sandboxed preview)', () => {
    const html = more('more-preview');
    expect(html).not.toContain('Share the game');
    expect(html).not.toContain('Install the game');
    expect(html).not.toContain('more__actions');
  });
});

describe('licence notices in More (platform-10: readable in the game)', () => {
  const about = (name: string): string => {
    const html = flatten(moreView(state(name), localState(), noHandlers));
    return html.slice(html.indexOf('id="kl-more-about"'), html.indexOf('class="erase"'));
  };
  const oneLine = (text: string): string => text.replace(/\s+/g, ' ');

  it('is a disclosure under About, after the credits and before the version: shut, with nothing in it', () => {
    const html = oneLine(about('more'));
    expect(html).toContain(`aria-expanded=false aria-controls="kl-licences" data-intent="licences" @click=>${LICENCES_LABEL}<svg`);
    expect(LICENCES_LABEL).toBe('Open-source licences');
    expect(html).toContain('<div class="licences__block" id="kl-licences"> <p class="more__note licences__status" role="status"></p> </div>');
    expect(html).not.toContain('<pre');
    expect(html.indexOf('class="licences')).toBeGreaterThan(html.indexOf('SIL Open Font License.</p>'));
    expect(html.indexOf('class="licences')).toBeLessThan(html.indexOf('class="more__version"'));
  });

  it('says one quiet line while the file is read', () => {
    const html = oneLine(about('more-licences-loading'));
    expect(html).toContain('aria-expanded=true');
    expect(html).toContain(`role="status">${MORE.licencesLoading}</p>`);
    expect(html).not.toContain('<pre');
  });

  it('shows the file as it is written, line for line, in a block that scrolls and takes the keyboard', () => {
    const exact = about('more-licences');
    const text = state('more-licences').more.licences.text;
    expect(text.split('\n').length).toBeGreaterThan(40);
    expect(exact).toContain(`<div class="licences__scroll" role="group" aria-label=${LICENCES_LABEL} tabindex="0"><pre class="licences__text">${text}</pre></div>`);
    expect(oneLine(exact)).toContain('aria-expanded=true');
    // The file is not read out unasked: the status line stays empty beside it.
    expect(oneLine(exact)).toContain('role="status"></p>');
  });

  it('says where the notices are when the file cannot be read', () => {
    const html = oneLine(about('more-licences-missing'));
    expect(html).toContain('aria-expanded=true');
    expect(html).toContain(`role="status">${MORE.licencesMissing}</p>`);
    expect(MORE.licencesMissing).toContain('licenses.txt');
    expect(html).not.toContain('<pre');
  });

  it('never links out of the game', () => {
    for (const name of ['more', 'more-licences-loading', 'more-licences', 'more-licences-missing', 'more-preview']) {
      const html = about(name);
      expect(html, name).not.toMatch(/<a[ >]/);
      expect(html, name).not.toContain('target=');
      expect(html, name).not.toContain('href');
    }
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

  it('names every page by its heading, for a reader that lists the pages', () => {
    const html = markup(journalView(state('journal'), localState(), noHandlers));
    const pages = state('journal').journal.pages;
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      const readId = pageReadId(page.n);
      const labelId = pageLabelId('journal', readId);
      expect(html).toMatch(new RegExp(`<article class="page[^"]*" id="kl-journal-${readId}" aria-labelledby=${labelId} `));
      expect(html).toContain(`id=${labelId} tabindex="-1">${page.label}</h3>`);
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
