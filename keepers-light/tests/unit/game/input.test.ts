import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Dir } from '../../../src/core/types';
import { packFrames } from '../../../src/game/board/atlas';
import type { BoardInputTarget, KeyOrigin } from '../../../src/game/board/input';
import { attachBoardInput, keepsItsKeys, keyDir } from '../../../src/game/board/input';
import { mix, rgba } from '../../../src/game/shared/color';

describe('keyDir', () => {
  it('maps the arrow keys: 0 north, 1 east, 2 south, 3 west', () => {
    expect(keyDir('ArrowUp')).toBe(0);
    expect(keyDir('ArrowRight')).toBe(1);
    expect(keyDir('ArrowDown')).toBe(2);
    expect(keyDir('ArrowLeft')).toBe(3);
  });

  it('maps W, A, S, D in either case', () => {
    expect(keyDir('w')).toBe(0);
    expect(keyDir('D')).toBe(1);
    expect(keyDir('s')).toBe(2);
    expect(keyDir('A')).toBe(3);
  });

  it('leaves every other key alone, the app shortcuts included', () => {
    for (const key of ['z', 'Z', 'r', 'h', 'Backspace', 'Enter', ' ', 'Tab', 'Escape', 'arrowup', 'W ', 'constructor', 'toString']) {
      expect(keyDir(key)).toBeNull();
    }
  });

  it('takes a key that is not a string for no key at all (quality-5)', () => {
    // A keydown made by a script or an extension may carry no `key`: reading its length threw.
    for (const key of [undefined, null, 0, 87, {}, ['w'], true]) {
      expect(keyDir(key)).toBeNull();
    }
  });
});

/** A stand-in for a DOM element: as much of one as the board reads. */
function element(tagName: string, attributes: Record<string, string> = {}, parentElement: KeyOrigin | null = null, isContentEditable = false): KeyOrigin {
  return { tagName, isContentEditable, parentElement, getAttribute: (name) => attributes[name] ?? null };
}

describe('keepsItsKeys: who the arrow keys belong to', () => {
  it('gives the board the keys of every kind of button (board-1)', () => {
    const controls = element('DIV', { role: 'group' }, element('BODY'));
    expect(keepsItsKeys(element('BUTTON', { type: 'button', 'data-control': 'undo' }, controls))).toBe(false);
    expect(keepsItsKeys(element('BUTTON', { 'data-tab': 'watch', 'aria-current': 'page' }, element('NAV')))).toBe(false);
    expect(keepsItsKeys(element('BUTTON', { role: 'switch', 'aria-checked': 'true' }))).toBe(false);
    expect(keepsItsKeys(element('BUTTON', { 'aria-pressed': 'false' }))).toBe(false);
    // The icon inside a button is what a click lands on.
    expect(keepsItsKeys(element('svg', {}, element('SPAN', {}, element('BUTTON'))))).toBe(false);
  });

  it('gives the board the keys of plain page furniture', () => {
    expect(keepsItsKeys(element('BODY'))).toBe(false);
    expect(keepsItsKeys(element('DIV', { id: 'stage', role: 'application', tabindex: '0' }))).toBe(false);
    expect(keepsItsKeys(element('A', { href: '#watch-ABC' }))).toBe(false);
    expect(keepsItsKeys(element('SUMMARY', {}, element('DETAILS')))).toBe(false);
  });

  it('leaves the keys to fields that type or step with them', () => {
    expect(keepsItsKeys(element('INPUT', { type: 'time' }))).toBe(true);
    expect(keepsItsKeys(element('INPUT', { type: 'text' }))).toBe(true);
    expect(keepsItsKeys(element('TEXTAREA', { readonly: '' }))).toBe(true);
    expect(keepsItsKeys(element('SELECT'))).toBe(true);
    expect(keepsItsKeys(element('input'))).toBe(true);
    expect(keepsItsKeys(element('DIV', {}, null, true))).toBe(true);
  });

  it('leaves the keys to widgets that move with arrow keys, found from the item that has focus', () => {
    expect(keepsItsKeys(element('DIV', { role: 'slider' }))).toBe(true);
    expect(keepsItsKeys(element('BUTTON', { role: 'radio' }, element('DIV', { role: 'radiogroup' })))).toBe(true);
    expect(keepsItsKeys(element('BUTTON', { role: 'tab' }, element('DIV', { role: 'TabList' })))).toBe(true);
    expect(keepsItsKeys(element('LI', { role: 'option' }, element('UL', { role: 'listbox' })))).toBe(true);
  });

  it('copes with a key press that was aimed at nothing it can read', () => {
    expect(keepsItsKeys(null)).toBe(false);
    expect(keepsItsKeys(undefined)).toBe(false);
    expect(keepsItsKeys({})).toBe(false);
  });
});

describe('attachBoardInput: key presses', () => {
  type Listener = (event: unknown) => void;

  /** Attaches the board's input to a stand-in window and canvas; `press` sends a keydown the way the browser would. */
  function attach() {
    const listeners = new Map<string, Listener>();
    vi.stubGlobal('window', {
      addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
      removeEventListener: (name: string) => listeners.delete(name),
    });
    const keys: { dir: Dir; repeat: boolean }[] = [];
    let taking = true;
    const board: BoardInputTarget = {
      pointerDown: () => undefined,
      pointerMove: () => undefined,
      pointerUp: () => undefined,
      pointerCancel: () => undefined,
      canvasMoved: () => undefined,
      key: (dir, repeat) => {
        keys.push({ dir, repeat });
        return taking;
      },
    };
    const canvas = { addEventListener: () => undefined, removeEventListener: () => undefined };
    const detach = attachBoardInput(canvas as unknown as HTMLCanvasElement, board);
    const press = (key: unknown, target: unknown, more: Record<string, unknown> = {}): boolean => {
      let prevented = false;
      const event = { key, target, repeat: false, defaultPrevented: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault: () => (prevented = true), ...more };
      listeners.get('keydown')?.(event);
      return prevented;
    };
    return { keys, press, detach, listening: () => listeners.has('keydown'), refuse: () => (taking = false) };
  }

  afterEach(() => vi.unstubAllGlobals());

  it('steers the line while a button has focus, and keeps the page from scrolling (board-1)', () => {
    const { keys, press } = attach();
    const undo = element('BUTTON', { 'data-control': 'undo' }, element('DIV', { role: 'group' }));
    expect(press('ArrowLeft', undo)).toBe(true);
    expect(press('s', undo)).toBe(true);
    expect(press('ArrowUp', element('BUTTON', { 'data-tab': 'watch' }), { repeat: true })).toBe(true);
    expect(keys).toEqual([
      { dir: 3, repeat: false },
      { dir: 2, repeat: false },
      { dir: 0, repeat: true },
    ]);
  });

  it('does not take a key from a text or time field', () => {
    const { keys, press } = attach();
    expect(press('ArrowLeft', element('INPUT', { type: 'time' }))).toBe(false);
    expect(press('a', element('TEXTAREA'))).toBe(false);
    expect(press('ArrowDown', element('SELECT'))).toBe(false);
    expect(keys).toEqual([]);
  });

  it('leaves alone keys with a modifier, keys already handled and keys that are not directions', () => {
    const { keys, press } = attach();
    const body = element('BODY');
    expect(press('ArrowLeft', body, { ctrlKey: true })).toBe(false);
    expect(press('d', body, { metaKey: true })).toBe(false);
    expect(press('ArrowLeft', body, { altKey: true })).toBe(false);
    expect(press('ArrowLeft', body, { defaultPrevented: true })).toBe(false);
    expect(press('z', body)).toBe(false);
    expect(press('Enter', element('BUTTON'))).toBe(false);
    expect(keys).toEqual([]);
  });

  it('lets a keydown without a key pass: nothing thrown, nothing steered, nothing prevented (quality-5)', () => {
    const { keys, press } = attach();
    const body = element('BODY');
    expect(press(undefined, body)).toBe(false);
    expect(press(null, body)).toBe(false);
    expect(press(undefined, null)).toBe(false);
    expect(keys).toEqual([]);
    // The board still hears the next real key.
    expect(press('ArrowRight', body)).toBe(true);
    expect(keys).toEqual([{ dir: 1, repeat: false }]);
  });

  it('prevents the default only when the board used the key', () => {
    const { keys, press, refuse } = attach();
    refuse();
    expect(press('ArrowDown', element('BODY'))).toBe(false);
    expect(keys).toHaveLength(1);
  });

  it('stops listening when it is detached', () => {
    const { detach, listening } = attach();
    expect(listening()).toBe(true);
    detach();
    expect(listening()).toBe(false);
  });
});

describe('packFrames', () => {
  const frames = [
    { name: 'a', w: 100, h: 40 },
    { name: 'b', w: 60, h: 90 },
    { name: 'c', w: 200, h: 10 },
    { name: 'd', w: 30, h: 30 },
    { name: 'e', w: 120, h: 64 },
  ];

  it('places every frame inside the sheet with the padding kept clear around it', () => {
    const pad = 3;
    const { placed, width, height } = packFrames(frames, 256, pad);
    expect(placed).toHaveLength(frames.length);
    for (const frame of placed) {
      expect(frame.x).toBeGreaterThanOrEqual(pad);
      expect(frame.y).toBeGreaterThanOrEqual(pad);
      expect(frame.x + frame.w + pad).toBeLessThanOrEqual(width);
      expect(frame.y + frame.h + pad).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const apart = a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it('keeps each frame with its own data', () => {
    const { placed } = packFrames(frames, 256, 2);
    expect(placed.map((f) => f.name).sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(placed.find((f) => f.name === 'b')?.h).toBe(90);
  });

  it('widens the sheet for a frame that is wider than it', () => {
    const { placed, width } = packFrames([{ w: 500, h: 10 }], 256, 3);
    expect(width).toBe(506);
    expect(placed[0].x).toBe(3);
  });
});

describe('colour helpers', () => {
  it('mixes two colours channel by channel', () => {
    expect(mix(0x000000, 0xffffff, 0)).toBe(0x000000);
    expect(mix(0x000000, 0xffffff, 1)).toBe(0xffffff);
    expect(mix(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mix(0xff0000, 0x0000ff, 0.5)).toBe(0x800080);
  });

  it('clamps the blend factor', () => {
    expect(mix(0x102030, 0xa0b0c0, -1)).toBe(0x102030);
    expect(mix(0x102030, 0xa0b0c0, 2)).toBe(0xa0b0c0);
  });

  it('writes a colour for Canvas 2D', () => {
    expect(rgba(0xffbf5e)).toBe('rgba(255, 191, 94, 1)');
    expect(rgba(0x0b1420, 0.5)).toBe('rgba(11, 20, 32, 0.5)');
    expect(rgba(0x000000, 3)).toBe('rgba(0, 0, 0, 1)');
  });
});
