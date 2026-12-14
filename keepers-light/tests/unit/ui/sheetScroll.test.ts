import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitInPlace, startShows, type FitField } from '../../../src/ui/lib/dom';
import {
  besideBody,
  bodyPartOf,
  coverOfBody,
  raisedByRoom,
  roomUnderToast,
  sheetToastSpot,
  sheetToastTop,
  TOAST_GAP,
  withoutRoom,
  type Box,
  type SheetParts,
} from '../../../src/ui/lib/notice';
import { bodyOf, codeOf, sourceOf } from '../game/source';

/**
 * FIX-TOASTS items 1 and 2 (review toast-layout-1 and toast-layout-2): a toast that rests over the
 * start of an open sheet's body. The keyboard scrolled a control under it (the reminder sheet's
 * time field at 568 x 320 with the stale-copy notice, "Read more" on the prologue and daily sheets
 * at 568 x 320 with large text, the share text); and a draw that changed nothing pulled back a
 * body the player had scrolled down (measuring took the room away; the share text was fitted
 * from scratch). The browser shows both (f1.cjs, f1fix.cjs, f2.cjs, clamp.cjs, clamp2.cjs); these
 * tests hold the decisions and their wiring.
 */

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

const code = codeOf(sourceOf('src/ui/index.ts'));
const css = readFileSync('src/ui/styles/overlay.css', 'utf8');

describe('a control the keyboard reaches under a toast over a sheet', () => {
  it('is scrolled in below the toast: the body\'s scroll padding is as far as the toast reaches into it, with its gap', () => {
    // 568 x 320, the reminder sheet with the stale-copy notice: the toast from 78 to 205, the body from 72.
    expect(coverOfBody(205, 72)).toBe(205 + TOAST_GAP - 72);
    expect(coverOfBody(205.3, 72)).toBe(140);
    // A toast that ends above the body asks for nothing.
    expect(coverOfBody(60, 72)).toBe(0);
  });

  it('a control shows from its start only below that padding and above the body\'s foot', () => {
    expect(startShows(211, 72, 320, 139)).toBe(true);
    expect(startShows(205, 72, 320, 139)).toBe(false);
    expect(startShows(72, 72, 320, 0)).toBe(true);
    expect(startShows(320, 72, 320, 0)).toBe(false);
    // Half a px is how a browser rounds a box: not under the toast.
    expect(startShows(210.6, 72, 320, 139)).toBe(true);
  });

  it('the padding is measured with the toast\'s place, kept with the room while the place is measured again, and dropped when the sheet leaves', () => {
    expect(bodyPartOf({ top: 78, left: 13, right: 13, room: 34, cover: 139 })).toEqual({ room: 34, cover: 139 });
    expect(bodyPartOf({ lift: 5, columnTop: 52, width: 484 })).toEqual({});
    const over = bodyOf(code, /const spotOverSheet = \(row: HTMLElement\): ToastSpot => \{/);
    expect(over).toContain('const cover = coverOfBody(top + height, (bodyNow ?? bare.body).top);');
    expect(over).toContain('return { ...spot, top, ...(room > 0 ? { room } : {}), cover };');
    // A leaving sheet keeps the room alone.
    expect(bodyOf(code, /const syncToastSpot = \(\): void => \{/)).toContain('{ ...spot, room: toastSpot.room }');
  });

  it('the stylesheet sets it as the body\'s scroll padding at its start', () => {
    expect(css).toMatch(/\n\.sheet__body \{[^}]*scroll-padding-top: var\(--sheet-cover, 0px\);/);
  });

  it('the share text, reached with the keyboard, is scrolled in from its start where its start lies under the toast; a press moves nothing', () => {
    // The browser brings a field taller than the body in by its end, its start under the toast.
    const select = bodyOf(code, /selectAll: \(event\) => \{/);
    expect(select).toContain("const body = field.closest<HTMLElement>('.sheet__body');");
    expect(select).toContain("if (event.type !== 'focus' || body === null || now() - pressedAt < PRESS_FOCUS_MS) return;");
    expect(select).toContain("if (!startShows(field.getBoundingClientRect().top, view.top, view.bottom, toastSpot.cover ?? 0)) field.scrollIntoView({ block: 'start', inline: 'nearest' });");
    expect(bodyOf(code, /const onPointerDown = \(event: PointerEvent\): void => \{/)).toMatch(/^\s*pressedAt = now\(\);/);
  });
});

describe('the room already given', () => {
  it('raised the sheet\'s head as far as it made the sheet taller', () => {
    // A sheet below its full height grows by the whole room.
    expect(raisedByRoom(123, { scrollHeight: 420, clientHeight: 420 }, 0)).toBe(123);
    // One that reached its full height on the way takes the rest into its overflow: 66 px up, 57 px to scroll.
    expect(raisedByRoom(123, { scrollHeight: 477, clientHeight: 420 }, 0)).toBe(66);
    // One that overflowed already does not move at all (568 x 320, large text, the reminder sheet).
    expect(raisedByRoom(34, { scrollHeight: 395, clientHeight: 248 }, 0)).toBe(0);
    // No room, no rise.
    expect(raisedByRoom(0, { scrollHeight: 300, clientHeight: 300 }, 0)).toBe(0);
  });

  it('on a phone on its side, only by what the body\'s content grew past the buttons beside it', () => {
    // The buttons stand 240 px tall beside the body; 150 px of content and 60 px of room fit beside them.
    expect(raisedByRoom(60, { scrollHeight: 240, clientHeight: 240 }, 240)).toBe(0);
    // With 120 px of room the content is 270 px tall: the row grew by 30.
    expect(raisedByRoom(120, { scrollHeight: 270, clientHeight: 270 }, 240)).toBe(30);
    expect(besideBody(box(1, 80, 380, 320), box(380, 80, 667, 320))).toBe(240);
    // Upright the buttons stand under the body.
    expect(besideBody(box(1, 86, 319, 506), box(1, 506, 319, 568))).toBe(0);
    expect(besideBody(box(1, 86, 319, 506), null)).toBe(0);
  });

  it('is taken away in the reading alone: the same place and the same room as measured without it, so nothing moves', () => {
    // 320 x 568: a sheet below its full height, its head where the toast rests at the top.
    const place = box(12, 12, 308, 135);
    const fresh: SheetParts = { head: box(1, 100, 319, 152), close: box(267, 108, 311, 152), body: box(1, 152, 319, 506), controlTops: [164] };
    const first = sheetToastSpot(320, place, fresh.head, fresh.close, fresh.body);
    expect(first).toEqual({ top: 158, left: 13, right: 13 });
    const room = roomUnderToast(first.top! + (place.bottom - place.top), fresh.controlTops);
    expect(room).toBe(123);
    // Drawn with that room the sheet reaches its full height after 66 px: head, close mark and the body's top go up
    // by 66, the body's foot stays, and the control starts 123 px further down in the body.
    const raised = raisedByRoom(room, { scrollHeight: 477, clientHeight: 420 }, 0);
    expect(raised).toBe(66);
    const drawn: SheetParts = { head: box(1, 34, 319, 86), close: box(267, 42, 311, 86), body: box(1, 86, 319, 506), controlTops: [164 - 66 + 123] };
    const bare = withoutRoom(drawn, room, raised);
    expect(bare).toEqual(fresh);
    expect(sheetToastSpot(320, place, bare.head, bare.close, bare.body)).toEqual(first);
    expect(roomUnderToast(first.top! + 123, bare.controlTops)).toBe(room);
    // Where it rests as drawn: under the raised head.
    expect(sheetToastTop(drawn.head)).toBe(92);
  });

  it('a body that overflowed already keeps its head; only its controls moved down by the room', () => {
    const drawn: SheetParts = { head: box(1, 20, 567, 72), close: box(515, 28, 559, 72), body: box(1, 72, 380, 320), controlTops: [240] };
    expect(withoutRoom(drawn, 34, 0)).toEqual({ ...drawn, controlTops: [206] });
    expect(withoutRoom({ ...drawn, body: null, controlTops: [] }, 0, 0)).toEqual({ ...drawn, body: null, controlTops: [] });
  });

  it('is never taken off the body while the place is measured', () => {
    const over = bodyOf(code, /const spotOverSheet = \(row: HTMLElement\): ToastSpot => \{/);
    expect(over).not.toContain('setToastSpot({})');
    expect(over).toMatch(/const given = body === null \? 0 : \(toastSpot\.room \?\? 0\);\s*const kept = bodyPartOf\(toastSpot\);\s*setToastSpot\(kept\);/);
    expect(over).toContain('const raised = body === null || bodyBox === null ? 0 : raisedByRoom(given, body, besideBody(bodyBox, footBox));');
    expect(over).toContain('const bare = withoutRoom({ head: headBox, close: closeBox, body: bodyBox, controlTops: tops }, given, raised);');
    // The room is set again only when it changes.
    expect(over).toContain('if (room !== given) setToastSpot(');
  });
});

describe('the share text, fitted at every draw', () => {
  /**
   * A share sheet's body as a browser lays it out: the text field (1 px border, two rows of 27 px
   * when its height is 'auto'), `rest` px of other content, `view` px shown. The browser pulls the
   * scroll position back as soon as the content gets shorter, at the next layout.
   */
  function sheetBody(rest: number, view: number) {
    const text = { height: 321 };
    let height = 'auto';
    let top = 0;
    const fieldHeight = (): number => (height === 'auto' ? 56 : Number.parseFloat(height));
    const max = (): number => Math.max(0, rest + fieldHeight() - view);
    const style = {
      get height(): string {
        return height;
      },
      set height(value: string) {
        height = value;
        top = Math.min(top, max());
      },
    };
    const field: FitField = {
      style: style as unknown as CSSStyleDeclaration,
      get scrollHeight() {
        return Math.max(text.height, fieldHeight() - 2);
      },
      get offsetHeight() {
        return fieldHeight();
      },
      get clientHeight() {
        return fieldHeight() - 2;
      },
    };
    const scroller = {
      get scrollTop(): number {
        return top;
      },
      set scrollTop(value: number) {
        top = Math.min(Math.max(0, value), max());
      },
    };
    return { text, field, scroller };
  }

  it('leaves the body where the player scrolled it when the field comes out as tall as it was', () => {
    // 320 x 568, large text, the copied share sheet with the stale-copy notice: the body scrolls 164 px.
    const { field, scroller } = sheetBody(179, 338);
    fitInPlace(field, null);
    expect(field.style.height).toBe('323px');
    scroller.scrollTop = 1000;
    expect(scroller.scrollTop).toBe(164);
    fitInPlace(field, scroller);
    expect(scroller.scrollTop).toBe(164);
    expect(field.style.height).toBe('323px');
    // Fitting from scratch alone pulls it back to the top (the review's 164 to 0).
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    expect(scroller.scrollTop).toBe(0);
  });

  it('follows a font that arrived after the first draw: a shorter field, and the body ends where its content ends', () => {
    const { text, field, scroller } = sheetBody(179, 338);
    text.height = 348;
    fitInPlace(field, scroller);
    expect(field.style.height).toBe('350px');
    scroller.scrollTop = 1000;
    expect(scroller.scrollTop).toBe(191);
    text.height = 321;
    fitInPlace(field, scroller);
    expect(field.style.height).toBe('323px');
    expect(scroller.scrollTop).toBe(164);
  });

  it('is wired into every draw, before the toast\'s place, keeping the sheet\'s body where it was', () => {
    const draw = bodyOf(code, /function renderNow\(\): void \{/);
    expect(draw).toMatch(/step\('share text', \(\) => \{\s*const shareText = [^\n]+\n\s*if \(shareText !== null\) fitInPlace\(shareText, shareText\.closest<HTMLElement>\('\.sheet__body'\)\);\s*\}\);\s*(\/\/[^\n]*\n\s*)?step\('toast spot', syncToastSpot\);/);
  });
});
