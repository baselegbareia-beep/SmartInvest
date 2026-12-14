import { describe, expect, it } from 'vitest';
import type { AppState, PlayVM } from '../../../src/app/state';
import { CAPTIONS } from '../../../src/content/strings';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { announcement, liveStep, spokenIn } from '../../../src/ui/lib/announce';

const base = FIXTURES['tonight']!();

type Caption = PlayVM['caption'];

/** A caption the app marks as spoken (a refusal, a stuck line, a hint), given for the `said`-th time. */
function spoken(text: string, said: number, tone: Caption['tone'] = 'notice'): Caption {
  return { text, tone, spoken: true, said };
}

/** An ordinary caption: shown, never spoken. The serial is whatever it was when the state was made. */
function shown(text: string, said = 0): Caption {
  return { text, tone: 'calm', spoken: false, said };
}

function play(extra: Partial<PlayVM>): PlayVM {
  return { ...base.play, ...extra };
}

function state(caption: Caption, extra: Partial<AppState> = {}): AppState {
  return { ...base, ...extra, play: play({ caption }) };
}

const MIRROR = CAPTIONS.mirror(3);
const LIT = { stars: 2 as const, text: 'Lit with 2 steps back. Watch 4 kept.', stagger: false };

describe('announcement (ui-11: what the board says is heard)', () => {
  it('speaks a caption the app marks as spoken, whatever its tone', () => {
    expect(announcement(play({ caption: spoken(MIRROR, 1) }))).toBe(MIRROR);
    expect(announcement(play({ caption: spoken(CAPTIONS.hintForward, 1, 'calm') }))).toBe('Follow the glow.');
    expect(announcement(play({ caption: spoken(CAPTIONS.hintStepBack, 1) }))).toBe(CAPTIONS.hintStepBack);
  });

  it('keeps every other caption silent, by the mark and not by its words', () => {
    expect(announcement(play({ caption: shown(CAPTIONS.hardNight) }))).toBe('');
    expect(announcement(play({ caption: shown(CAPTIONS.lesson('mirrors')) }))).toBe('');
    expect(announcement(play({ caption: shown('') }))).toBe('');
    expect(announcement(play({ caption: shown(CAPTIONS.hintForward) }))).toBe('');
    expect(announcement(play({ caption: { text: MIRROR, tone: 'notice', spoken: false, said: 4 } }))).toBe('');
  });

  it('speaks the result of a finished board, stars first', () => {
    expect(announcement(play({ result: LIT }))).toBe('2 of 3 stars. Lit with 2 steps back. Watch 4 kept.');
  });
});

describe('spokenIn (ui-11: the live region belongs to the board)', () => {
  it('holds the words of the board on its two tabs', () => {
    expect(spokenIn(state(spoken(MIRROR, 1)))).toBe(MIRROR);
    expect(spokenIn(state(spoken(MIRROR, 1), { tab: 'watch' }))).toBe(MIRROR);
  });

  it('holds nothing on the other tabs, where the board is not on screen', () => {
    expect(spokenIn(state(spoken(MIRROR, 1), { tab: 'journal' }))).toBe('');
    expect(spokenIn(state(spoken(MIRROR, 1), { tab: 'island' }))).toBe('');
    expect(spokenIn(state(spoken(MIRROR, 1), { tab: 'more' }))).toBe('');
  });
});

describe('liveStep (ui-11: the same words are said again when the app gives them again)', () => {
  it('says the first words of a page', () => {
    expect(liveStep(null, state(spoken(MIRROR, 1)))).toBe('say');
  });

  it('has nothing to do on a first draw without words', () => {
    expect(liveStep(null, state(shown(CAPTIONS.hardNight)))).toBe('keep');
  });

  it('says new words', () => {
    expect(liveStep(state(shown('')), state(spoken(MIRROR, 1)))).toBe('say');
    expect(liveStep(state(spoken(MIRROR, 1)), state(spoken(CAPTIONS.fog, 2)))).toBe('say');
  });

  it('repeats the same words when the app gave them again: the serial has risen', () => {
    expect(liveStep(state(spoken(MIRROR, 1)), state(spoken(MIRROR, 2)))).toBe('repeat');
    expect(liveStep(state(spoken(CAPTIONS.hintForward, 4, 'calm')), state(spoken(CAPTIONS.hintForward, 5, 'calm')))).toBe('repeat');
    expect(liveStep(state(spoken(MIRROR, 7), { tab: 'watch' }), state(spoken(MIRROR, 9), { tab: 'watch' }))).toBe('repeat');
  });

  it('keeps quiet on a redraw for any other reason: the serial has not moved', () => {
    const before = state(spoken(MIRROR, 3));
    expect(liveStep(before, state(spoken(MIRROR, 3)))).toBe('keep');
    expect(liveStep(before, { ...before, badges: ['journal'] })).toBe('keep');
    expect(liveStep(before, { ...before, toast: { id: 1, text: 'A new night has begun.', action: null, durationMs: 4000 } })).toBe('keep');
  });

  it('falls silent when the caption goes away, and never repeats silence', () => {
    expect(liveStep(state(spoken(MIRROR, 1)), state(shown('', 1)))).toBe('say');
    expect(liveStep(state(shown('', 1)), state(shown('', 2)))).toBe('keep');
  });

  it('does not speak an ordinary caption, although the serial has risen since the last draw', () => {
    expect(liveStep(state(shown(CAPTIONS.hardNight, 1)), state(shown(CAPTIONS.hardNight, 2)))).toBe('keep');
  });

  it('does not say the result of a finished board again', () => {
    const lit: AppState = { ...base, play: play({ caption: spoken(MIRROR, 2), result: LIT }) };
    const again: AppState = { ...base, play: play({ caption: spoken(MIRROR, 3), result: LIT }) };
    expect(liveStep(state(spoken(MIRROR, 2)), lit)).toBe('say');
    expect(liveStep(lit, again)).toBe('keep');
  });

  it('says nothing away from the board, and speaks the caption that is there on the way back', () => {
    const board = state(spoken(MIRROR, 2));
    const journal = state(spoken(MIRROR, 2), { tab: 'journal' });
    expect(liveStep(board, journal)).toBe('say');
    expect(liveStep(journal, { ...journal, play: play({ caption: spoken(MIRROR, 3) }) })).toBe('keep');
    expect(liveStep(journal, board)).toBe('say');
  });
});
