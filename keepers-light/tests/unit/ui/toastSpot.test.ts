import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AppState } from '../../../src/app/state';
import { FIXTURES, fixtureHouse } from '../../../src/ui/dev/fixtures';
import {
  besideClose,
  fitsUnderHead,
  islandToastSpot,
  laidOutBox,
  playToastSpot,
  roomUnderToast,
  sheetToastSpot,
  sheetToastTop,
  TOAST_GAP,
  TOAST_SPOT_PROPERTIES,
  toastSpotStyle,
  type Box,
  type IslandLayout,
  type LaidOut,
  type PlayLayout,
} from '../../../src/ui/lib/notice';
import { islandBelowView } from '../../../src/ui/view/island';
import { layerView } from '../../../src/ui/view/overlay';
import { playBelowView } from '../../../src/ui/view/play';
import { bodyOf, codeOf, sourceOf } from '../game/source';
import { localState, markup, noHandlers } from './flatten';

/**
 * FIX-POLISH item 5 (results/impl-e2e.md, the GAME BUG): at 320 x 568 with large text, a toast that
 * came while a tall sheet was open rested at the top of the screen over the sheet's head, and a
 * tap on the close mark reached the toast. The end-to-end test "a small phone with large text > a
 * toast shown over an open sheet leaves its close mark clear" shows it in a browser; these tests
 * hold the decision and its wiring. The same pass settles the review's two near cases on the play
 * tabs: the toast over the controls row at 360 x 640 with large text, and over the counters on a
 * phone on its side.
 */

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

/** Whether two boxes share any area. */
function meet(a: Box, b: Box): boolean {
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
}

describe('a toast while a sheet is open', () => {
  // Measured in Chromium at 320 x 568 with large text, the daily sheet open (the e2e test's case).
  const width = 320;
  const head = box(1, 35, 319, 87);
  const close = box(267, 43, 311, 87);
  const body = box(1, 87, 319, 506);
  const atTop = box(12, 12, 308, 135);

  it('stays at the top while the sheet\'s head is clear of that place', () => {
    expect(sheetToastSpot(390, box(12, 12, 378, 60), box(1, 300, 389, 352), box(337, 308, 381, 352), box(1, 352, 389, 700))).toEqual({});
    // Its own gap counts: a head that begins just under the toast leaves it where it is.
    expect(sheetToastSpot(390, box(12, 12, 378, 60), box(1, 60 + TOAST_GAP, 389, 120), close, body)).toEqual({});
  });

  it('rests just under the head, over the start of the body, when the head reaches into that place', () => {
    const spot = sheetToastSpot(width, atTop, head, close, body);
    expect(spot).toEqual({ top: 87 + TOAST_GAP, left: 13, right: 13 });
    expect(spot.top).toBe(sheetToastTop(head));
    // As drawn: never over the close mark, nor over the head at all.
    const drawn = box(spot.left!, spot.top!, width - spot.right!, spot.top! + (atTop.bottom - atTop.top));
    expect(meet(drawn, close)).toBe(false);
    expect(meet(drawn, head)).toBe(false);
    // A head that reaches into the place by a single px is enough.
    expect(sheetToastSpot(width, box(12, 12, 308, 60), box(1, 60 + TOAST_GAP - 1, 319, 120), close, body).top).toBe(120 + TOAST_GAP);
  });

  it('keeps to the body\'s width, so that on a phone on its side it stays clear of the buttons beside the body', () => {
    // 667 x 375: the body on the left, the buttons in a column of their own on the right.
    const sideBody = box(1, 76, 402, 375);
    const spot = sheetToastSpot(667, box(12, 4, 655, 60), box(1, 24, 666, 76), box(614, 32, 658, 76), sideBody);
    expect(spot).toEqual({ top: 76 + TOAST_GAP, left: 13, right: 667 - 402 + 12 });
    expect(667 - spot.right!).toBe(sideBody.right - 12);
  });

  it('keeps to the top, short of the close mark, when there is no body to rest over or it is too short', () => {
    // The survey on a phone on its side: a question and four buttons, nothing that scrolls.
    const surveyClose = box(515, 28, 559, 72);
    expect(sheetToastSpot(568, box(12, 4, 556, 79), box(1, 20, 567, 101), surveyClose, null)).toEqual({ right: 568 - 515 + TOAST_GAP });
    expect(besideClose(568, surveyClose)).toEqual({ right: 59 });
    // A body that cannot hold the toast and its gap below the head.
    const short = box(1, 87, 319, 87 + TOAST_GAP + 123 + TOAST_GAP - 1);
    expect(sheetToastSpot(width, atTop, head, close, short)).toEqual(besideClose(width, close));
    const enough = { ...short, bottom: short.bottom + 1 };
    expect(sheetToastSpot(width, atTop, head, close, enough).top).toBe(93);
  });

  it('fits under the head only with its gap to spare above the body\'s foot', () => {
    expect(fitsUnderHead(93, 100, box(1, 87, 319, 93 + 100 + TOAST_GAP))).toBe(true);
    expect(fitsUnderHead(93, 100, box(1, 87, 319, 93 + 100 + TOAST_GAP - 1))).toBe(false);
  });

  it('gives the body room at its start when a control there would lie under the toast, and only then', () => {
    // The share sheet's text field begins right at the body's start.
    expect(roomUnderToast(202, [121])).toBe(202 + TOAST_GAP - 121);
    expect(roomUnderToast(202.4, [121, 400])).toBe(88);
    // Controls lower down are clear as they are, and no controls ask for nothing.
    expect(roomUnderToast(202, [208, 400])).toBe(0);
    expect(roomUnderToast(202, [])).toBe(0);
  });
});

describe('a toast on a play tab', () => {
  const upright = (controlsTop: number): PlayLayout => ({
    layer: box(0, 0, 360, 640),
    header: box(0, 0, 360, 62),
    stage: box(0, 88, 360, 420),
    hud: box(0, 62, 360, 88),
    controls: box(16, controlsTop, 344, controlsTop + 62),
    result: null,
  });

  it('upright, ends above the controls row: lifted where a taller tab bar raised the row (360 x 640, large text)', () => {
    // The usual place is 126 px above the foot (a 56 px tab bar, a 48 px button, 22 px).
    expect(playToastSpot(upright(508), 50)).toEqual({ lift: 640 - 508 + TOAST_GAP });
    expect(playToastSpot(upright(508), 50).lift).toBeGreaterThan(126);
    // At normal text the row is lower and the usual place wins (the stylesheet takes the larger).
    expect(playToastSpot(upright(521), 50).lift).toBeLessThanOrEqual(126);
    // Upright, a lit board's result changes nothing here: the stylesheet rests the toast at the top of the stage.
    expect(playToastSpot({ ...upright(508), result: box(16, 440, 344, 500) }, 50)).toEqual({ lift: 640 - 508 + TOAST_GAP });
  });

  // 568 x 320 on its side: the rail, the stage, and the column with the header, the counters, the caption and the controls.
  const side = (hudTop: number, controlsTop: number): PlayLayout => ({
    layer: box(0, 0, 568, 320),
    header: box(320, 0, 568, 46),
    stage: box(68, 0, 320, 320),
    hud: box(320, hudTop, 568, hudTop + 24),
    controls: box(336, controlsTop, 552, 320),
    result: null,
  });

  it('on its side, rests just under the header as drawn, clear of the counters where the column has room', () => {
    expect(playToastSpot(side(141, 214), 67)).toEqual({ columnTop: 46 + TOAST_GAP });
    expect(playToastSpot(side(141, 214), 141 - TOAST_GAP - 52)).toEqual({ columnTop: 52 });
  });

  it('or over the caption just above the controls row, where that keeps the counters clear and no result is shown', () => {
    // A friend's island: the counters high in the column, the caption tall.
    const layout = side(69, 175);
    expect(playToastSpot(layout, 75)).toEqual({ columnTop: 175 - TOAST_GAP - 75 });
    expect(175 - TOAST_GAP - 75).toBeGreaterThanOrEqual(69 + 24);
  });

  it('lies over the counters where neither place has room, but not over the board', () => {
    expect(playToastSpot(side(141, 214), 107)).toEqual({ columnTop: 52 });
    // Down to the controls row with its gap, and no further.
    expect(playToastSpot(side(141, 214), 214 - TOAST_GAP - 52)).toEqual({ columnTop: 52 });
  });

  it('reaches across the stage only where the column cannot hold it above the controls row', () => {
    const spot = playToastSpot(side(141, 214), 214 - TOAST_GAP - 52 + 1);
    // From 8 px inside the stage's left edge to 8 px from the right edge, as the column's own toast is.
    expect(spot).toEqual({ columnTop: 52, width: 568 - 8 - (68 + 8) });
  });

  it('without counters on screen, rests under the header', () => {
    expect(playToastSpot({ ...side(141, 214), hud: null }, 120)).toEqual({ columnTop: 52 });
  });
});

/**
 * FIX-TOASTS item 3 (toast-layout-3): on a phone on its side, a lit board's stars and result line
 * stand in the column between the counters and the controls row, and a toast that lay over the
 * counters reached down over them (568 x 320 large text: the rare lantern, the mended streak; the
 * stale-copy notice at 667 x 375 and 844 x 390). The result stays in view as the controls do.
 */
describe('a toast on a play tab on its side, with a lit board\'s result in the column', () => {
  // Measured in Chromium at 568 x 320, the lit Night Watch board (harness fixture watch-result).
  const lit: PlayLayout = {
    layer: box(0, 0, 568, 320),
    header: box(320, 0, 568, 46),
    stage: box(68, 0, 320, 320),
    hud: box(320, 137.5, 568, 161.5),
    controls: box(336, 214, 552, 320),
    result: box(336, 161.5, 552, 214),
  };
  const across = { columnTop: 52, width: 568 - 8 - (68 + 8) };

  it('stays in the column where it ends above the counters, and so above the result', () => {
    expect(playToastSpot(lit, 44)).toEqual({ columnTop: 52 });
  });

  it('lies over the counters, under the header, where it still ends above the result by its gap', () => {
    expect(playToastSpot(lit, 90)).toEqual({ columnTop: 52 });
    expect(playToastSpot(lit, Math.floor(161.5 - TOAST_GAP - 52))).toEqual({ columnTop: 52 });
  });

  it('reaches across the stage at the same top, over the top of the lit board, where the column would reach the result', () => {
    const height = Math.floor(161.5 - TOAST_GAP - 52) + 1;
    expect(playToastSpot(lit, height)).toEqual(across);
    // Across the stage it folds over fewer lines and ends well above the result (the stale-copy notice: 66.5 px).
    expect(playToastSpot(lit, height, 66.5)).toEqual(across);
    // The result's box begins with its own padding above the stars: ending at its top edge is clear.
    expect(playToastSpot(lit, height, 161.5 - 52)).toEqual(across);
    // As drawn: clear of the result and of the controls row.
    const drawn = box(68 + 8, 52, 568 - 8, 52 + 66.5);
    expect(meet(drawn, lit.result!)).toBe(false);
    expect(meet(drawn, lit.controls)).toBe(false);
  });

  it('never rests over the caption in the result\'s place, even where that would keep the counters clear', () => {
    const layout: PlayLayout = { ...lit, hud: box(320, 69, 568, 93), controls: box(336, 175, 552, 320), result: box(336, 93, 552, 175) };
    // Without a result it would rest over the caption at 94; with one it goes across the stage.
    expect(playToastSpot({ ...layout, result: null }, 75)).toEqual({ columnTop: 94 });
    expect(playToastSpot(layout, 75)).toEqual(across);
    expect(playToastSpot(layout, 75, 40)).toEqual(across);
  });

  it('lies in the column over the counters after all only where across the stage it would reach the result too', () => {
    const height = 120;
    expect(playToastSpot(lit, height, 161.5 - 52 + 1)).toEqual({ columnTop: 52 });
    // Never over the controls row for it: a toast the column cannot hold stays across the stage.
    const tall = 214 - TOAST_GAP - 52 + 1;
    expect(playToastSpot(lit, tall, 161.5 - 52 + 1)).toEqual(across);
  });

  it('keeps its place upright and without a result as before', () => {
    expect(playToastSpot({ ...lit, result: null }, 90)).toEqual({ columnTop: 52 });
    expect(playToastSpot({ ...lit, result: null }, 214 - TOAST_GAP - 52 + 1)).toEqual(across);
  });
});

/**
 * FIX-TOASTS item 4 (toast-layout-5): on the Island tab the toast's usual place lay over the panel
 * under the map, over a house card's "Read page", its steps from lit house to lit house and its
 * close mark, and the stale-copy notice over the steps with no card open (320 x 568 large text,
 * 568 x 320, 667 x 375 and 844 x 390 large text).
 */
describe('a toast on the Island tab', () => {
  it('upright, rests at the top of the map, just under the header as drawn', () => {
    // 390 x 844 with a house card open (harness fixture island-plain, house 1).
    const layout: IslandLayout = { layer: box(0, 0, 390, 844), header: box(0, 0, 390, 70.4), stage: box(0, 70.4, 390, 639.5), panel: box(14, 635.5, 376, 787) };
    expect(islandToastSpot(layout, 87)).toEqual({ columnTop: 76 });
    // However tall it is: upright the map is tall and its top is open sea.
    expect(islandToastSpot(layout, 300)).toEqual({ columnTop: 76 });
  });

  // 568 x 320 on its side: the map in the middle, the header and the panel in the right-hand column.
  const side = (panelTop: number): IslandLayout => ({ layer: box(0, 0, 568, 320), header: box(320, 0, 568, 46), stage: box(68, 0, 320, 320), panel: box(336, panelTop, 552, 320) });

  it('on its side, rests in the column under the header where it ends above the panel', () => {
    expect(islandToastSpot(side(177.7), 40)).toEqual({ columnTop: 52 });
    expect(islandToastSpot(side(177.7), Math.floor(177.7 - TOAST_GAP - 52))).toEqual({ columnTop: 52 });
  });

  it('and otherwise at the same top over the map alone, clear of the panel and the house card', () => {
    // A house card begins high in the column: even a short toast would reach it.
    const spot = islandToastSpot(side(96.5), 40);
    expect(spot).toEqual({ columnTop: 52, width: 320 - 68 - 16, right: 568 - 320 + 8 });
    const drawn = box(568 - spot.right! - spot.width!, 52, 568 - spot.right!, 52 + 168);
    expect(drawn.left).toBe(68 + 8);
    expect(meet(drawn, box(330, 96.5, 558, 312))).toBe(false);
    expect(islandToastSpot(side(177.7), Math.floor(177.7 - TOAST_GAP - 52) + 1)).toEqual(spot);
  });
});

describe('the boxes the toast is placed by', () => {
  interface Node extends LaidOut {
    parent: Node | null;
  }
  const node = (offsetLeft: number, offsetTop: number, width: number, height: number, parent: Node | null, border = 0): Node => ({
    offsetLeft,
    offsetTop,
    offsetWidth: width,
    offsetHeight: height,
    clientLeft: border,
    clientTop: border,
    parent,
  });
  const parentOf = (n: Node): Node | null => n.parent;

  it('are read from the layout: each offset parent\'s place and border added on the way up to the root', () => {
    const root = node(0, 0, 320, 568, null);
    const layer = node(0, 0, 320, 568, root);
    const sheet = node(0, 34, 320, 534, layer, 1);
    const head = node(0, 0, 318, 52, sheet);
    const close = node(266, 8, 44, 44, head);
    expect(laidOutBox(head, root, parentOf)).toEqual(box(1, 35, 319, 87));
    expect(laidOutBox(close, root, parentOf)).toEqual(box(267, 43, 311, 87));
    expect(laidOutBox(layer, root, parentOf)).toEqual(box(0, 0, 320, 568));
  });

  it('are nothing when the root is not on the way up', () => {
    const root = node(0, 0, 320, 568, null);
    const stray = node(10, 10, 20, 20, node(0, 0, 100, 100, null));
    expect(laidOutBox(stray, root, parentOf)).toBeNull();
  });

  it('are set as custom properties in px, each one only while it is needed', () => {
    const all = { top: 1, left: 2, right: 3, room: 4, cover: 5, lift: 6, columnTop: 7, width: 8 };
    expect(toastSpotStyle(all)).toEqual(Object.entries(TOAST_SPOT_PROPERTIES).map(([key, property]) => [property, `${all[key as keyof typeof all]}px`]));
    expect(toastSpotStyle({ top: 93 }).filter(([, value]) => value !== null)).toEqual([['--toast-top', '93px']]);
    expect(toastSpotStyle({}).every(([, value]) => value === null)).toBe(true);
  });
});

describe('the wiring of the toast\'s place', () => {
  const code = codeOf(sourceOf('src/ui/index.ts'));

  it('is measured after every draw, after the share text is fitted and before the room under a notice that stays', () => {
    const draw = bodyOf(code, /function renderNow\(\): void \{/);
    expect(draw).toMatch(/step\('layer', [^\n]+\n[\s\S]*step\('share text', [\s\S]*step\('toast spot', syncToastSpot\);\s*step\('notice room', syncNoticeRoom\)/);
  });

  it('over an open sheet: from the layout with the row unmoved, then the row\'s height where it rests, then the room', () => {
    const over = bodyOf(code, /const spotOverSheet = \(row: HTMLElement\): ToastSpot => \{/);
    expect(over).toContain("'.sheet-layer:not(.is-leaving) .sheet'");
    // The row is put back where it rests unmoved, the room it gave the body kept (see "the room already given").
    const unmoved = over.indexOf('setToastSpot(kept)');
    expect(unmoved).toBeGreaterThan(-1);
    expect(over.indexOf('inLayer(row)')).toBeGreaterThan(unmoved);
    expect(over).toContain('sheetToastSpot(width, place, bare.head, bare.close, bare.body)');
    expect(over).toMatch(/setToastSpot\(\{ \.\.\.spot, \.\.\.kept \}\);\s*const height = row\.offsetHeight;\s*if \(!fitsUnderHead\(spot\.top, height, bare\.body\)\) return besideClose\(width, bare\.close\);/);
    expect(over).toContain('focusableIn(body)');
    expect(over).toContain('roomUnderToast(spot.top + height, bare.controlTops)');
    // The room raises a sheet that was not yet at its full height: the toast goes up with its head.
    expect(over).toMatch(/if \(room !== given\) setToastSpot\(\{ \.\.\.spot, \.\.\.\(room > 0 \? \{ room \} : \{\}\) \}\);\s*const headNow = room === given \? headBox : inLayer\(head\);/);
    expect(over).toContain('sheetToastTop(headNow)');
    // An opening sheet still rises into place: its head and close mark are not read from the screen.
    expect(over).not.toMatch(/(head|close|row)\.getBoundingClientRect/);
  });

  it('reads the layout through the offset parents, up to the interface\'s root', () => {
    const inLayer = bodyOf(code, /const inLayer = \(element: HTMLElement\): Box \| null => \{/);
    expect(inLayer).toContain('node.offsetParent instanceof HTMLElement ? node.offsetParent : null');
    expect(inLayer).toContain('laidOutBox(element, shell.el, parentOf)');
    expect(inLayer).toContain('laidOutBox(shell.layer, shell.el, parentOf)');
  });

  it('on a play tab: the header, stage, counters, controls row and a lit board\'s result, with the toast at its usual width', () => {
    const play = bodyOf(code, /const spotOnPlayTab = \(row: HTMLElement\): ToastSpot => \{/);
    expect(play).toContain("shell.below.querySelector<HTMLElement>('.controls')");
    expect(play).toMatch(/if \(toastSpot\.width !== undefined\) setToastSpot\(\{\}\);[\s\S]*row\.offsetHeight/);
    expect(play).toContain("shell.below.querySelector<HTMLElement>('.caption--result')");
    expect(play).toContain('const layout = { layer, header, stage, hud, controls: controlsBox, result };');
    expect(play).toContain('const spot = playToastSpot(layout, height);');
    // Across the stage it is measured where it rests, then decided once more.
    expect(play).toMatch(/if \(spot\.width === undefined \|\| result === null\) return spot;\s*setToastSpot\(spot\);\s*return playToastSpot\(layout, height, row\.offsetHeight\);/);
  });

  it('on the Island tab: the header, the map and the panel, with a house card that lies over it', () => {
    const island = bodyOf(code, /const spotOnIsland = \(row: HTMLElement\): ToastSpot => \{/);
    expect(island).toContain("shell.below.querySelector<HTMLElement>('.island')");
    expect(island).toContain("panel.querySelector<HTMLElement>('.house')");
    expect(island).toMatch(/if \(toastSpot\.width !== undefined\) setToastSpot\(\{\}\);[\s\S]*row\.offsetHeight/);
    expect(island).toContain('Math.min(panelBox.top, cardBox?.top ?? panelBox.top)');
    expect(island).toContain('islandToastSpot({ layer, header, stage, panel: { ...panelBox, top } }, row.offsetHeight)');
  });

  it('chooses between them by the toast row\'s class and the tab, and a leaving sheet keeps its room', () => {
    const sync = bodyOf(code, /const syncToastSpot = \(\): void => \{/);
    expect(sync).toMatch(/state\.toast !== null && row\.classList\.contains\(TOAST_TOP\)\) \{\s*setToastSpot\(spotOverSheet\(row\)\);/);
    expect(sync).toContain("state.tab === 'tonight' || state.tab === 'watch'");
    expect(sync).toContain("onPlayTab ? spotOnPlayTab(row) : state.tab === 'island' ? spotOnIsland(row) : {}");
    expect(sync).toContain("'.sheet-layer.is-leaving'");
    expect(sync).toContain('room: toastSpot.room');
  });

  it('is measured again when the window is resized while a toast is shown', () => {
    expect(bodyOf(code, /const onResize = \(\): void => \{/)).toContain('state.toast !== null');
  });

  it('finds the parts it measures in the markup the views draw', () => {
    const state: AppState = { ...FIXTURES['sheet-daily']!(), toast: { id: 3, text: 'Copied.', action: null, durationMs: 4000 } };
    const layer = markup(layerView(state, state.sheet, localState(), noHandlers));
    for (const part of ['sheet-layer', 'sheet__head', 'iconbtn sheet__close', 'sheet__body', 'toasts toasts--top']) expect(layer, part).toContain(part);
    const watch = FIXTURES['watch']!();
    expect(markup(playBelowView(watch, localState(), noHandlers))).toMatch(/class="?controls/);
    const lit = FIXTURES['watch-result']!();
    expect(markup(playBelowView(lit, localState(), noHandlers))).toContain('caption--result');
    expect(markup(playBelowView(watch, localState(), noHandlers))).not.toContain('caption--result');
    const island = { ...FIXTURES['island-plain']!(), toast: state.toast };
    expect(markup(layerView(island, null, localState(), noHandlers))).toContain('toasts toasts--map');
    expect(markup(islandBelowView(island, noHandlers))).toMatch(/class="island /);
    const card = markup(islandBelowView({ ...island, island: { ...island.island, selected: fixtureHouse(1) } }, noHandlers));
    expect(card).toContain('class="house"');
  });
});

describe('the stylesheet places the toast by what was measured', () => {
  const css = readFileSync('src/ui/styles/overlay.css', 'utf8');
  const landscape = css.indexOf('@media (orientation: landscape) and (max-height: 500px)');

  it('reads every property the measurement sets', () => {
    for (const property of Object.values(TOAST_SPOT_PROPERTIES)) expect(css, property).toContain(`var(${property}`);
  });

  it('at the top over a sheet: the measured top and sides, or the usual ones', () => {
    expect(css).toMatch(/\n\.toasts--top \{\s*top: var\(--toast-top, calc\(env\(safe-area-inset-top\) \+ 12px\)\);\s*right: var\(--toast-right, 12px\);\s*bottom: auto;\s*left: var\(--toast-left, 12px\);/);
    expect(css).toMatch(/\.kl\.is-debug \.toasts--top \{\s*top: var\(--toast-top, /);
    expect(css.slice(landscape)).toMatch(/\.kl \.toasts--top \{\s*top: var\(--toast-top, [^;]+;\s*right: var\(--toast-right, 12px\);\s*left: var\(--toast-left, 12px\);/);
  });

  it('gives the sheet\'s body the room measured for it at its start', () => {
    expect(css).toMatch(/\n\.sheet__body \{[^}]*padding: calc\(12px \+ var\(--sheet-room, 0px\)\) var\(--pad\) 0;/);
  });

  it('on the Island tab: at the top of the map, under the header as measured, and over the map alone on its side where asked', () => {
    expect(css.slice(0, landscape)).toMatch(/\n\.toasts\.toasts--map \{\s*top: var\(--toast-column-top, calc\(env\(safe-area-inset-top\) \+ 76px \* var\(--ts\)\)\);\s*bottom: auto;\s*\}/);
    // On its side the column's own rule sets the width (--toast-width) and the top; the Island's rule moves its right edge.
    expect(css.slice(landscape)).toMatch(/\.kl \.toasts\.toasts--map \{\s*right: var\(--toast-right, 8px\);\s*\}/);
  });

  /**
   * FIX-TOASTS item 5 (toast-layout-6): the streak popover, opened by the player to read it, lay
   * under a toast at the top of the screen on a phone on its side and on a lit board's tab.
   */
  it('under the streak popover the player opened, wherever the toast rests', () => {
    const zOf = (rule: RegExp): number => {
      const found = rule.exec(css);
      expect(found, String(rule)).not.toBeNull();
      const z = /z-index: (\d+);/.exec(found![1]!);
      return z === null ? 0 : Number(z[1]);
    };
    const popover = zOf(/\n\.popover \{([^}]*)\}/);
    for (const row of [/\n\.toasts \{([^}]*)\}/, /\n\.toasts--top \{([^}]*)\}/, /\n\.toasts\.toasts--map \{([^}]*)\}/, /\.toasts\.toasts--clear \{([^}]*)\}/]) {
      expect(popover, String(row)).toBeGreaterThan(zOf(row));
    }
  });

  it('on the play tabs: lifted above the controls row upright, in the column or across the stage on its side', () => {
    expect(css.slice(0, landscape)).toMatch(
      /\.kl:is\(\[data-view='tonight'\], \[data-view='watch'\]\) \.toasts:not\(\.toasts--top\) \{\s*bottom: max\(calc\(env\(safe-area-inset-bottom\) \+ 56px \+ var\(--tap\) \+ 22px\), var\(--toast-lift, 0px\)\);/,
    );
    expect(css.slice(landscape)).toMatch(
      /\.toasts--top\) \{\s*top: var\(--toast-column-top, calc\(env\(safe-area-inset-top\) \+ 62px \* var\(--ts\)\)\);\s*right: 8px;\s*bottom: auto;\s*left: auto;\s*width: var\(--toast-width, calc\(var\(--side\) - 16px\)\);/,
    );
  });
});
