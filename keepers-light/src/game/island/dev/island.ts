/**
 * Harness for the island map: its own Phaser.Game with only IslandScene, in a resizable stage,
 * with every part of the model on a button. Not part of the game.
 *
 * URL parameters (all optional) set the first state, for screenshots:
 *   w, h (stage size, CSS px), dpr (1 or 2), lit, just, tower=1, hc=1, rm=1, glass=<id>, pick=<house>,
 *   renderer=canvas (the 2D fallback renderer instead of WebGL)
 *
 * window.__island gives tests the scene, the model and a way to change it.
 */
import Phaser from 'phaser';
import { GAME } from '../../../config/game';
import { GLASSES, glassById } from '../../../content/cosmetics';
import type { IslandModel } from '../../contract';
import { cssColor } from '../../palette';
import { IslandScene } from '../IslandScene';

const params = new URLSearchParams(location.search);
const numberParam = (name: string, fallback: number): number => {
  const value = Number(params.get(name));
  return params.has(name) && Number.isFinite(value) ? value : fallback;
};

const stage = document.getElementById('stage') as HTMLDivElement;
const logBox = document.getElementById('log') as HTMLPreElement;

/**
 * Canvas pixels per CSS pixel. At 1 the game runs in scale mode RESIZE, as the brief describes.
 * Above 1 the harness sizes the canvas itself (mode NONE, zoom 1 / dpr), to check that the scene
 * also holds up when the integrator gives it a dense canvas.
 */
const dpr = Math.min(2, Math.max(1, numberParam('dpr', 1)));

const model: IslandModel = {
  lit: Math.min(GAME.chapterLength, Math.max(0, numberParam('lit', 7))),
  total: GAME.chapterLength,
  glass: glassById(params.get('glass') ?? 'amber').color,
  justLit: params.has('just') ? numberParam('just', 1) : null,
  towerLit: params.get('tower') === '1',
  highContrast: params.get('hc') === '1',
  reduceMotion: params.get('rm') === '1',
};

function setStage(width: number, height: number): void {
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
}

setStage(numberParam('w', 390), numberParam('h', 430));

const scene = new IslandScene();
scene.setModel(model);
scene.onHouse = (house) => {
  const line = house === null ? 'onHouse(null)' : `onHouse(${house})  ${house <= model.lit ? 'lit' : 'dark'}`;
  logBox.textContent = `${line}\n${logBox.textContent ?? ''}`.slice(0, 2000);
  harness.calls.push(house);
};

const game = new Phaser.Game({
  type: params.get('renderer') === 'canvas' ? Phaser.CANVAS : Phaser.AUTO,
  parent: stage,
  backgroundColor: '#0b1420',
  scale:
    dpr === 1
      ? { mode: Phaser.Scale.RESIZE, width: '100%', height: '100%' }
      : { mode: Phaser.Scale.NONE, width: stage.clientWidth * dpr, height: stage.clientHeight * dpr, zoom: 1 / dpr },
  scene: [scene],
});

new ResizeObserver(() => {
  if (dpr !== 1) game.scale.resize(stage.clientWidth * dpr, stage.clientHeight * dpr);
  document.getElementById('size-note')!.textContent = `${stage.clientWidth} x ${stage.clientHeight} CSS px, canvas x${dpr}`;
  renderControls();
}).observe(stage);

function apply(change: Partial<IslandModel>): void {
  Object.assign(model, change);
  scene.setModel(model);
  renderControls();
}

const harness = { game, scene, model, apply, setStage, calls: [] as (number | null)[] };
(window as unknown as { __island: typeof harness }).__island = harness;

function button(parent: HTMLElement, label: string, pressed: boolean, onClick: () => void, swatch?: number): void {
  const element = document.createElement('button');
  element.type = 'button';
  element.setAttribute('aria-pressed', String(pressed));
  if (swatch !== undefined) {
    const dot = document.createElement('span');
    dot.className = 'swatch';
    dot.style.background = cssColor(swatch);
    element.append(dot);
  }
  element.append(label);
  element.addEventListener('click', onClick);
  parent.append(element);
}

function renderControls(): void {
  const sizes = document.getElementById('sizes')!;
  sizes.replaceChildren();
  for (const [w, h] of [[390, 430], [360, 380], [640, 700], [320, 300], [700, 700], [600, 320]] as const) {
    button(sizes, `${w} x ${h}`, stage.clientWidth === w && stage.clientHeight === h, () => setStage(w, h));
  }

  const lit = document.getElementById('lit')!;
  lit.replaceChildren();
  for (const count of [0, 1, 7, 14, 27, 28]) {
    button(lit, String(count), model.lit === count, () => apply({ lit: count, justLit: null, towerLit: count === 28 && model.towerLit }));
  }

  const just = document.getElementById('just')!;
  just.replaceChildren();
  button(just, 'Light the next house', false, () => {
    if (model.lit >= model.total) return;
    // The chapter's last house lights the tower too, as it does in the game.
    apply({ lit: model.lit + 1, justLit: model.lit + 1, towerLit: model.lit + 1 === model.total });
  });
  button(just, 'Replay the last one', false, () => {
    if (model.lit < 1) return;
    apply({ justLit: null });
    // Two models in a row: the scene replays a justLit only after seeing a plain visit.
    requestAnimationFrame(() => requestAnimationFrame(() => apply({ justLit: model.lit })));
  });
  button(just, 'Plain visit (justLit = null)', model.justLit === null, () => apply({ justLit: null }));

  const look = document.getElementById('look')!;
  look.replaceChildren();
  button(look, 'Tower lit', model.towerLit, () => apply({ towerLit: !model.towerLit }));
  button(look, 'High contrast', model.highContrast, () => apply({ highContrast: !model.highContrast }));
  button(look, 'Reduced motion', model.reduceMotion, () => apply({ reduceMotion: !model.reduceMotion }));

  const glass = document.getElementById('glass')!;
  glass.replaceChildren();
  for (const item of GLASSES) {
    button(glass, item.name, model.glass === item.color, () => apply({ glass: item.color }), item.color);
  }
}

renderControls();
if (params.has('pick')) scene.setSelected(numberParam('pick', 1));
