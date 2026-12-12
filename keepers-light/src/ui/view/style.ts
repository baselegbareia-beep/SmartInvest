import { noChange } from 'lit-html';
import { Directive, directive, PartType } from 'lit-html/directive.js';
import type { ElementPart, PartInfo } from 'lit-html/directive.js';

/**
 * Sets CSS properties on an element through the style object, never through a `style` attribute.
 * A strict content security policy (style-src without 'unsafe-inline') refuses style attributes,
 * including the one lit-html's own styleMap writes on its first render; the style object is
 * always allowed.
 *
 *   html`<div ${cssProps({ width: '40%' })}></div>`
 */
class CssPropsDirective extends Directive {
  private applied = new Map<string, string>();

  constructor(partInfo: PartInfo) {
    super(partInfo);
    if (partInfo.type !== PartType.ELEMENT) throw new Error('cssProps must be used as an element directive');
  }

  render(_props: Readonly<Record<string, string>>): typeof noChange {
    return noChange;
  }

  override update(part: ElementPart, [props]: [Readonly<Record<string, string>>]): typeof noChange {
    const style = (part.element as HTMLElement).style;
    for (const name of this.applied.keys()) {
      if (!(name in props)) {
        style.removeProperty(name);
        this.applied.delete(name);
      }
    }
    for (const [name, value] of Object.entries(props)) {
      if (this.applied.get(name) === value) continue;
      style.setProperty(name, value);
      this.applied.set(name, value);
    }
    return noChange;
  }
}

export const cssProps = directive(CssPropsDirective);
