/**
 * The fixed skeleton of the interface. It is built once with plain DOM calls and never rebuilt:
 * the stage (where the canvas lives) must stay the same node in the same place for the life of
 * the interface, so lit-html only ever renders into the empty regions around it.
 *
 *   .kl
 *     .kl-frame                      made inert while a sheet is open
 *       header.kl-header             region
 *       main.kl-main
 *         .kl-play                   kept laid out on every tab, so the canvas never resizes to nothing
 *           .kl-hud                  region
 *           .kl-stagewrap
 *             .kl-stage              the canvas mounts here
 *             .kl-cover              region (Night Watch locked)
 *           .kl-below                region (caption and controls, or the island panel)
 *           .kl-live                 announcements for screen readers
 *         .kl-scroll--journal        region
 *         .kl-scroll--more           region
 *       nav.kl-tabs                  region
 *     .kl-layer                      region (popover, toast, sheet, debug)
 */
export interface Shell {
  readonly el: HTMLElement;
  readonly frame: HTMLElement;
  readonly header: HTMLElement;
  readonly play: HTMLElement;
  readonly hud: HTMLElement;
  readonly stage: HTMLElement;
  readonly cover: HTMLElement;
  readonly below: HTMLElement;
  readonly live: HTMLElement;
  readonly journal: HTMLElement;
  readonly more: HTMLElement;
  readonly tabs: HTMLElement;
  readonly layer: HTMLElement;
}

function el(tag: string, className: string, parent: HTMLElement, attrs: Record<string, string> = {}): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  parent.appendChild(node);
  return node;
}

export function buildShell(root: HTMLElement): Shell {
  const app = el('div', 'kl', root);
  const frame = el('div', 'kl-frame', app);
  const header = el('header', 'kl-header', frame);
  const main = el('main', 'kl-main', frame);
  const play = el('div', 'kl-play', main);
  const hud = el('div', 'kl-hud', play);
  const stagewrap = el('div', 'kl-stagewrap', play);
  const stage = el('div', 'kl-stage', stagewrap, { id: 'stage', role: 'application', tabindex: '0' });
  const cover = el('div', 'kl-cover', stagewrap);
  const below = el('div', 'kl-below', play);
  const live = el('p', 'kl-live sr-only', play, { role: 'status', 'aria-live': 'polite' });
  // The scrolling tabs take the focus themselves, so the keyboard can scroll text that holds no button.
  const journal = el('div', 'kl-scroll kl-scroll--journal', main, { hidden: '', tabindex: '0', role: 'region', 'aria-label': 'Journal' });
  const more = el('div', 'kl-scroll kl-scroll--more', main, { hidden: '', tabindex: '0', role: 'region', 'aria-label': 'More' });
  const tabs = el('nav', 'kl-tabs', frame, { 'aria-label': 'Sections' });
  const layer = el('div', 'kl-layer', app);
  return { el: app, frame, header, play, hud, stage, cover, below, live, journal, more, tabs, layer };
}
