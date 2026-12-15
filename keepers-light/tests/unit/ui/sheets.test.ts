import { describe, expect, it } from 'vitest';
import type { Sheet } from '../../../src/app/state';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { gainedItsNote, lostItsFocus, sheetKey, sheetStep } from '../../../src/ui/lib/sheets';

function sheet(name: string): Sheet {
  return FIXTURES[name]!().sheet!;
}

const share = sheet('sheet-share') as Extract<Sheet, { kind: 'share' }>;

describe('sheetKey: when two sheets are one and the same', () => {
  it('is null for no sheet and the kind for most sheets', () => {
    expect(sheetKey(null)).toBeNull();
    expect(sheetKey(sheet('sheet-survey'))).toBe('survey');
    expect(sheetKey(share)).toBe('share');
  });

  it('tells two nights apart, the first lit night among them', () => {
    expect(sheetKey(sheet('sheet-daily'))).toBe('daily_done:6');
    expect(sheetKey(sheet('sheet-daily-12'))).toBe('daily_done:12');
    expect(sheetKey(sheet('sheet-daily-first'))).toBe('daily_done:1');
    expect(sheetKey(sheet('sheet-daily-bare'))).toBe('daily_done:none');
  });

  it('does not change when the share sheet gains its note or loses its Share button', () => {
    expect(sheetKey({ ...share, note: 'A note.' })).toBe(sheetKey(share));
    expect(sheetKey({ ...share, shareLabel: null })).toBe(sheetKey(share));
  });
});

describe('sheetStep: what a change of the sheet on top means (plan-3: the share sheet lies over the sheet it came from)', () => {
  it('stays while the key is the same', () => {
    expect(sheetStep(null, null, null)).toBe('stay');
    expect(sheetStep('share', 'share', 'daily_done:5')).toBe('stay');
  });

  it('opens from nothing and closes to nothing, the share sheet like any other', () => {
    expect(sheetStep(null, 'survey', null)).toBe('open');
    expect(sheetStep(null, 'share', null)).toBe('open');
    expect(sheetStep('share', null, null)).toBe('close');
    expect(sheetStep('daily_done:5', null, null)).toBe('close');
  });

  it('covers the sheet that was open when the share sheet opens over it', () => {
    expect(sheetStep('daily_done:5', 'share', null)).toBe('cover');
    expect(sheetStep('challenge_done', 'share', null)).toBe('cover');
  });

  it('uncovers that same sheet when the share sheet closes', () => {
    expect(sheetStep('share', 'daily_done:5', 'daily_done:5')).toBe('uncover');
    expect(sheetStep('share', 'challenge_done', 'challenge_done')).toBe('uncover');
  });

  it('is a new sheet when something else follows: the covered one is over, and so is its reading', () => {
    expect(sheetStep('share', 'daily_done:6', 'daily_done:5')).toBe('next');
    expect(sheetStep('share', 'survey', null)).toBe('next');
    expect(sheetStep('challenge_intro', 'streak_repair', null)).toBe('next');
    expect(sheetStep('share', null, 'daily_done:5')).toBe('close');
  });
});

describe('gainedItsNote: copying was refused just now', () => {
  it('is true only when the note arrives in a share sheet that stays', () => {
    expect(gainedItsNote(share, { ...share, note: 'A note.' })).toBe(true);
    expect(gainedItsNote({ ...share, note: 'A note.' }, { ...share, note: 'A note.' })).toBe(false);
    expect(gainedItsNote(share, share)).toBe(false);
    expect(gainedItsNote({ ...share, note: 'A note.' }, share)).toBe(false);
  });

  it('is false for any other pair', () => {
    expect(gainedItsNote(null, { ...share, note: 'A note.' })).toBe(false);
    expect(gainedItsNote(sheet('sheet-daily'), { ...share, note: 'A note.' })).toBe(false);
    expect(gainedItsNote(share, null)).toBe(false);
  });
});

describe('lostItsFocus: the share sheet lost the button that had the focus', () => {
  it('is true only when the Share button goes while the sheet stays', () => {
    expect(lostItsFocus(share, { ...share, shareLabel: null })).toBe(true);
    expect(lostItsFocus(share, share)).toBe(false);
    expect(lostItsFocus(share, { ...share, note: 'A note.' })).toBe(false);
    expect(lostItsFocus({ ...share, shareLabel: null }, { ...share, shareLabel: null, note: 'A note.' })).toBe(false);
    expect(lostItsFocus({ ...share, shareLabel: null }, share)).toBe(false);
  });

  it('is false for any other pair', () => {
    expect(lostItsFocus(null, { ...share, shareLabel: null })).toBe(false);
    expect(lostItsFocus(share, null)).toBe(false);
    expect(lostItsFocus(sheet('sheet-daily'), { ...share, shareLabel: null })).toBe(false);
  });
});
