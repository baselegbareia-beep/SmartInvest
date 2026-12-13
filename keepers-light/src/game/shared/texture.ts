import type Phaser from 'phaser';

/**
 * A canvas the game has painted, as a texture that is shown and never read back.
 *
 * The engine's own way for this (TextureManager.addCanvas, a CanvasTexture) copies every pixel of
 * the canvas out again when the texture is made, into an ImageData for pixel reads the board
 * never does. For the picture of an island that copy was about a tenth of the time a new board
 * took to appear. A plain Texture over the same canvas does without it, and everything else is
 * the same, because it is the texture's source that does it in both cases: the upload, the
 * upload again after a lost WebGL context, and drawing with the 2D canvas renderer.
 */

/** The frame every texture has for its whole picture. */
const WHOLE = '__BASE';

/** A texture showing `canvas` under `key`, or null when the key is taken. */
export function addPaintedCanvas(textures: Phaser.Textures.TextureManager, key: string, canvas: HTMLCanvasElement): Phaser.Textures.Texture | null {
  const texture = textures.create(key, canvas, canvas.width, canvas.height);
  if (!texture) return null;
  texture.add(WHOLE, 0, 0, 0, canvas.width, canvas.height);
  return texture;
}

/** The canvas has been painted on again: bring the texture up to it. */
export function repainted(texture: Phaser.Textures.Texture): void {
  texture.source[0]?.update();
}
