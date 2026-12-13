import { readFileSync } from 'node:fs';

/**
 * Helpers for the few tests that read source text (wiring.test.ts here and in ../game-island).
 *
 * Most of a fix is tested where it can run without the engine: the pure function it was moved
 * into. What such a test cannot see is whether the scene still calls that function. A scene needs
 * Phaser and a canvas, which the unit tests do not have, so these tests read the one statement
 * that does the wiring instead. They are narrow on purpose: when one fails after an honest
 * rewrite, read the fault named above it, make sure the new code still prevents it, and then
 * bring the pattern in line.
 */

/** A source file of the project, with Unix line ends. */
export function sourceOf(path: string): string {
  return readFileSync(path, 'utf8').replace(/\r\n?/g, '\n');
}

/**
 * The text without its comments, so that a statement that was commented out does not count as
 * present. Plain text matching: a "//" inside a string would be cut as well, which none of the
 * statements read here has.
 */
export function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

/**
 * The body of the function or method whose opening `signature` matches; the pattern has to end
 * with the opening brace. Braces are counted as they stand (a `${...}` in a template opens and
 * closes one). An empty text when the signature is gone or the braces do not close: every check
 * on it then fails and names what it looked for.
 */
export function bodyOf(source: string, signature: RegExp): string {
  const found = signature.exec(source);
  if (!found || !found[0].endsWith('{')) return '';
  const open = found.index + found[0].length;
  let depth = 1;
  for (let at = open; at < source.length; at++) {
    const char = source[at];
    if (char === '{') depth += 1;
    else if (char === '}') depth -= 1;
    if (depth === 0) return source.slice(open, at);
  }
  return '';
}

/** How often `pattern` (a global one) is found in the text. */
export function countOf(text: string, pattern: RegExp): number {
  return (text.match(pattern) ?? []).length;
}
