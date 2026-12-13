import { describe, expect, it } from 'vitest';
import { withoutVainCancel } from '../../../src/game/shared/touch';

interface FakeEvent {
  cancelable: boolean;
  prevented: number;
}

/**
 * Phaser's touchcancel handler, as far as it matters here: it takes the event in, and calls
 * preventDefault() whenever the manager captures, without asking whether the event can be cancelled.
 */
function engine(touch: { capture: boolean }) {
  const taken: FakeEvent[] = [];
  const handler = (event: FakeEvent): void => {
    taken.push(event);
    if (touch.capture) event.prevented++;
  };
  return { taken, handler };
}

describe('withoutVainCancel (board-6)', () => {
  it('lets the engine take in a touchcancel that cannot be cancelled, and prevents nothing', () => {
    const touch = { capture: true };
    const { taken, handler } = engine(touch);
    const event = { cancelable: false, prevented: 0 };
    withoutVainCancel(touch, handler)(event);
    expect(taken).toEqual([event]);
    expect(event.prevented).toBe(0);
    expect(touch.capture).toBe(true);
  });

  it('is the fault it repairs: the bare handler does call preventDefault on such an event', () => {
    const touch = { capture: true };
    const { handler } = engine(touch);
    const event = { cancelable: false, prevented: 0 };
    handler(event);
    expect(event.prevented).toBe(1);
  });

  it('leaves an event that can be cancelled to the engine as it is', () => {
    const touch = { capture: true };
    const { taken, handler } = engine(touch);
    const event = { cancelable: true, prevented: 0 };
    withoutVainCancel(touch, handler)(event);
    expect(taken).toEqual([event]);
    expect(event.prevented).toBe(1);
    expect(touch.capture).toBe(true);
  });

  it('keeps capture off when it was off', () => {
    const touch = { capture: false };
    const { taken, handler } = engine(touch);
    const event = { cancelable: false, prevented: 0 };
    withoutVainCancel(touch, handler)(event);
    expect(taken).toHaveLength(1);
    expect(event.prevented).toBe(0);
    expect(touch.capture).toBe(false);
  });

  it('turns capture back on even when the engine throws', () => {
    const touch = { capture: true };
    const wrapped = withoutVainCancel(touch, () => {
      throw new Error('inside the engine');
    });
    expect(() => wrapped({ cancelable: false })).toThrow('inside the engine');
    expect(touch.capture).toBe(true);
  });
});
