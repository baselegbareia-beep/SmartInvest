import { describe, expect, it } from 'vitest';
import type { AppState, PlayVM } from '../../../src/app/state';
import { CAPTIONS } from '../../../src/content/strings';
import { FIXTURES } from '../../../src/ui/dev/fixtures';
import { announcement, liveStep, saysAgain } from '../../../src/ui/lib/announce';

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

describe('saysAgain (ui-11: a refusal repeated for the same reason)', () => {
  it('is true when the caption is replaced by a new one of the same words', () => {
    expect(saysAgain(withCaption(MIRROR, 'notice'), withCaption(MIRROR, 'notice'))).toBe(true);
  });

  it('is true for a hint asked for twice', () => {
    expect(saysAgain(withCaption(CAPTIONS.hintForward, 'calm'), withCaption(CAPTIONS.hintForward, 'calm'))).toBe(true);
  });

  it('is false while the very same caption stays on screen', () => {
    const before = withCaption(MIRROR, 'notice');
    const after: AppState = { ...before, play: { ...before.play, hud: { lit: 1, lanterns: 5, covered: 3, total: 24 } } };
    expect(after.play.caption).toBe(before.play.caption);
    expect(saysAgain(after, before)).toBe(false);
  });

  it('is false when the words change: that is a new announcement, not a repeat', () => {
    expect(saysAgain(withCaption(CAPTIONS.fog, 'notice'), withCaption(MIRROR, 'notice'))).toBe(false);
  });

  it('is false when the caption was only rebuilt while a toast, a sheet or the tab changed', () => {
    const before = withCaption(CAPTIONS.stuck, 'notice');
    const toast = { id: 7, text: 'Copied. Paste it wherever you like.', action: null, durationMs: 4000 };
    expect(saysAgain(withCaption(CAPTIONS.stuck, 'notice', { toast }), before)).toBe(false);
    expect(saysAgain(withCaption(CAPTIONS.stuck, 'notice', { sheet: FIXTURES['sheet-streak']!().sheet }), before)).toBe(false);
    expect(saysAgain(withCaption(CAPTIONS.stuck, 'notice', { tab: 'watch' }), before)).toBe(false);
  });

  it('is false around a finished board, whose result is what is spoken', () => {
    const lit: AppState = { ...base, play: play({ caption: { text: '', tone: 'calm' }, result: { stars: 3, text: 'Clean line. Watch 4 kept.' } }) };
    expect(saysAgain({ ...lit, play: { ...lit.play, caption: { text: '', tone: 'calm' } } }, lit)).toBe(false);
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
