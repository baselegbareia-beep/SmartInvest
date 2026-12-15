import type Phaser from 'phaser';

/**
 * Additive light over a see-through canvas.
 *
 * The engine's WebGL renderer blends ADD as (ONE, DST_ALPHA) for colour and alpha: what is
 * already on the canvas is weighed by its own cover before the light is added. Over an opaque
 * picture that weight is 1 and it is plain addition. The game's canvas is transparent, with the
 * night under it, and much of it is only partly covered: the soft shallows, the foam, the
 * reflection, the antialiased edge of every stone. The line's glow is one additive picture over
 * the whole island, its empty texels included, so under it every partly covered pixel had its
 * cover squared (0.45 came out 0.20) and the shallows showed darker than the 2D renderer draws
 * them. (ONE, ONE) adds the light and keeps the cover, as the 2D renderer's 'lighter' does, and is
 * the same as before wherever the canvas is opaque or empty.
 */

/** The parts of the engine's WebGL renderer this sets: its context's constants and its blend table. */
interface BlendTable {
  gl: { readonly ONE: number };
  blendModes: { func: number[] }[];
}

function hasBlendTable(renderer: object): renderer is BlendTable {
  return 'gl' in renderer && 'blendModes' in renderer && Array.isArray(renderer.blendModes);
}

/**
 * Makes the blend mode at `add` (Phaser.BlendModes.ADD) plain addition on a WebGL renderer, before
 * the first frame. Nothing to do for the 2D renderer, whose 'lighter' already is. The table
 * outlives a lost context, so once is enough.
 */
export function addLightAsIs(renderer: Phaser.Renderer.Canvas.CanvasRenderer | Phaser.Renderer.WebGL.WebGLRenderer, add: number): void {
  if (!hasBlendTable(renderer)) return;
  const mode = renderer.blendModes[add];
  if (!mode) return;
  const one = renderer.gl.ONE;
  // A new array, not the old one changed: the drawing contexts keep a reference to the one they last set.
  mode.func = [one, one, one, one];
}
