import type { Page } from '@playwright/test';
import { expect } from './fixtures';
import { stillDrawn } from './game';
import type { EdgeDifference, EdgeOptions, PixelReader } from './pixels';

/**
 * Reading the focus ring (DESIGN.md section 9, Focus) as a player sees it. A button, a tab, a
 * heading are read from the outline the browser computes. The stage is read from its pixels: its
 * canvas lies over anything the stage itself draws, so its ring is a layer over the canvas
 * (`.kl-stage::after`), and only a picture says whether it is seen.
 */

export const STAGE = '.kl-stage';

/** What has the focus, and how it is drawn. */
export interface Ring {
  /** The focused element, in words a failure message can show ('nothing' for the page itself). */
  focus: string;
  /** The outline drawn round it, or 'none'. */
  outline: string;
  /** Whether the browser itself judges that the focus should be seen. */
  focusVisible: boolean;
}

/** The ring of what has the focus now. */
export async function focusRing(page: Page): Promise<Ring> {
  await stillDrawn(page, ':focus');
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) return { focus: 'nothing', outline: 'none', focusVisible: false };
    const style = getComputedStyle(active);
    const drawn = style.outlineStyle !== 'none' && style.outlineWidth !== '0px';
    const data = Object.entries(active.dataset).map(([key, value]) => `${key}=${value}`).join(' ');
    return {
      focus: `${active.tagName.toLowerCase()}${active.id ? `#${active.id}` : ''} ${data}`.trim(),
      outline: drawn ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}` : 'none',
      focusVisible: active.matches(':focus-visible'),
    };
  });
}

/** Does the element `selector` matches have the focus? */
export function hasFocus(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((wanted) => document.activeElement !== null && document.activeElement === document.querySelector(wanted), selector);
}

/** The interface's fog white, as the browser computes a colour. */
export async function fog(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--fog)';
    document.querySelector('.kl')!.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
}

/** The ring the design asks for: 2 px, solid, in the interface's fog white. */
export async function fogRing(page: Page): Promise<string> {
  return `solid 2px ${await fog(page)}`;
}

export async function blur(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
}

/**
 * A picture of the stage at one CSS pixel a pixel, its box rounded inwards to whole pixels: its
 * outermost line then lies wholly within the ring's 2 px, at any fraction of a pixel the stage
 * starts at.
 */
export async function stagePicture(page: Page): Promise<Buffer> {
  await stillDrawn(page, STAGE);
  const box = (await page.locator(STAGE).boundingBox())!;
  const x = Math.ceil(box.x);
  const y = Math.ceil(box.y);
  const clip = { x, y, width: Math.floor(box.x + box.width) - x, height: Math.floor(box.y + box.height) - y };
  return page.screenshot({ clip, scale: 'css', animations: 'disabled', caret: 'hide' });
}

/**
 * Where to look for the ring: the outermost line of pixels, away from the corners (rounded with
 * 14 px after a key); everything 6 px or more in must not change with it.
 */
export async function ringPlaces(page: Page): Promise<EdgeOptions> {
  return { band: 1, corner: 16, inside: 6, colour: await fog(page) };
}

/** The stage's ring, as two pictures show it: the first with the focus on the stage, the second after `blur()`. */
export function expectRing(found: EdgeDifference, what: string): void {
  expect(found.edge, `${what}: pixels along the stage's edge`).toBeGreaterThan(1000);
  expect(found.edgeInColour, `${what}: pixels along the stage's edge in fog white`).toBe(found.edge);
  expect(found.edgeApart, `${what}: pixels along the stage's edge that blur() changed`).toBe(found.edge);
  expect(found.insideApart, `${what}: pixels inside the stage that blur() changed`).toBe(0);
}

/**
 * How many pixels of the stage its focus changes: the picture now against the picture after
 * `blur()`. 0 when no ring shows. The stage must have the focus (else nothing would be read),
 * and keeps none afterwards.
 */
export async function pixelsOfStageFocus(page: Page, reader: PixelReader): Promise<number> {
  expect(await hasFocus(page, STAGE), 'the stage has the focus').toBe(true);
  const focused = await stagePicture(page);
  await blur(page);
  const blurred = await stagePicture(page);
  return (await reader.edgeDifference(focused, blurred, await ringPlaces(page))).apart;
}
