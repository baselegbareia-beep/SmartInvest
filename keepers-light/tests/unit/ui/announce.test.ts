import { describe, expect, it } from 'vitest';
import type { AppState, PlayVM } from '../../../src/app/state';
import { CAPTIONS } from '../../../src/content/strings';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { answeredTheSame, announcement, askOf, liveStep } from '../../../src/ui/lib/announce';

const base = FIXTURES['tonight']!();

function play(extra: Partial<PlayVM>): PlayVM {
  return { ...base.play, ...extra };
}

function withCaption(text: string, tone: 'calm' | 'notice', extra: Partial<AppState> = {}): AppState {
  return { ...base, ...extra, play: play({ caption: { text, tone } }) };
}

const MIRROR = CAPTIONS.mirror(3);

describe('announcement (ui-11: what the board says is heard)', () => {
  it('speaks a refused move', () => {
    expect(announcement(play({ caption: { text: MIRROR, tone: 'notice' } }))).toBe(MIRROR);
  });

  it('speaks the caption of a hint that points the way on, although its tone is calm', () => {
    expect(announcement(play({ caption: { text: CAPTIONS.hintForward, tone: 'calm' } }))).toBe('Follow the glow.');
  });

  it('speaks the caption of a hint that points back', () => {
    expect(announcement(play({ caption: { text: CAPTIONS.hintStepBack, tone: 'notice' } }))).toBe(CAPTIONS.hintStepBack);
  });

  it('keeps ordinary calm captions silent', () => {
    expect(announcement(play({ caption: { text: CAPTIONS.hardNight, tone: 'calm' } }))).toBe('');
    expect(announcement(play({ caption: { text: CAPTIONS.loadingWatch, tone: 'calm' } }))).toBe('');
    expect(announcement(play({ caption: { text: '', tone: 'calm' } }))).toBe('');
  });

  it('speaks the result of a finished board, stars first', () => {
    expect(announcement(play({ result: { stars: 2, text: 'Lit with 2 steps back. Watch 4 kept.' } }))).toBe(
      '2 of 3 stars. Lit with 2 steps back. Watch 4 kept.',
    );
  });
});

describe('askOf (ui-11: the keys whose answer is spoken)', () => {
  it('knows the keys that ask for a step, in either case', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'D']) expect(askOf(key)).toBe('move');
  });

  it('knows the key that asks for a hint', () => {
    expect(askOf('h')).toBe('hint');
    expect(askOf('H')).toBe('hint');
  });

  it('asks nothing with the keys that take the line back, or with any other key', () => {
    for (const key of ['z', 'Backspace', 'r', 'Enter', ' ', 'Tab', 'Escape', 'x', 'arrowup']) expect(askOf(key)).toBeNull();
  });
});

describe('answeredTheSame (ui-11: a refusal repeated for the same reason)', () => {
  it('is true when the refusal that was spoken is still the answer', () => {
    expect(answeredTheSame(withCaption(MIRROR, 'notice'), MIRROR)).toBe(true);
  });

  it('is true for a hint asked for twice, on either play tab', () => {
    expect(answeredTheSame(withCaption(CAPTIONS.hintForward, 'calm'), CAPTIONS.hintForward)).toBe(true);
    expect(answeredTheSame(withCaption(CAPTIONS.hintStepBack, 'notice', { tab: 'watch' }), CAPTIONS.hintStepBack)).toBe(true);
  });

  it('is false for the first answer: nothing had been spoken yet', () => {
    expect(answeredTheSame(withCaption(MIRROR, 'notice'), '')).toBe(false);
  });

  it('is false when the answer is new words: the redraw speaks those by itself', () => {
    expect(answeredTheSame(withCaption(CAPTIONS.fog, 'notice'), MIRROR)).toBe(false);
  });

  it('is false when the step was taken and the caption went away', () => {
    expect(answeredTheSame(withCaption('', 'calm'), MIRROR)).toBe(false);
  });

  it('is false for a calm caption that is never spoken', () => {
    expect(answeredTheSame(withCaption(CAPTIONS.hardNight, 'calm'), CAPTIONS.hardNight)).toBe(false);
  });

  it('is false under a sheet and away from the board', () => {
    expect(answeredTheSame(withCaption(MIRROR, 'notice', { sheet: FIXTURES['sheet-streak']!().sheet }), MIRROR)).toBe(false);
    expect(answeredTheSame(withCaption(MIRROR, 'notice', { tab: 'journal' }), MIRROR)).toBe(false);
    expect(answeredTheSame(withCaption(MIRROR, 'notice', { tab: 'island' }), MIRROR)).toBe(false);
  });

  it('is false on a finished board: a key there does not bring the result up again', () => {
    const lit: AppState = { ...base, play: play({ caption: { text: '', tone: 'calm' }, result: { stars: 3, text: 'Clean line. Watch 4 kept.' } }) };
    expect(answeredTheSame(lit, announcement(lit.play))).toBe(false);
  });
});

describe('liveStep (ui-11: the live region speaks the same words twice)', () => {
  it('says new words', () => {
    expect(liveStep('', MIRROR, false)).toBe('say');
    expect(liveStep(MIRROR, CAPTIONS.fog, false)).toBe('say');
  });

  it('keeps quiet while nothing changes', () => {
    expect(liveStep(MIRROR, MIRROR, false)).toBe('keep');
    expect(liveStep('', '', false)).toBe('keep');
  });

  it('repeats the same words when they were given again', () => {
    expect(liveStep(MIRROR, MIRROR, true)).toBe('repeat');
  });

  it('falls silent when there is nothing left to say, and never repeats silence', () => {
    expect(liveStep(MIRROR, '', false)).toBe('say');
    expect(liveStep('', '', true)).toBe('keep');
  });

  it('says different words at once even when a repeat was asked for', () => {
    expect(liveStep(MIRROR, CAPTIONS.fog, true)).toBe('say');
  });
});
