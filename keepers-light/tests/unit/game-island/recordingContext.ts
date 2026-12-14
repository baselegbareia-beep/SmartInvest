import { createHash } from 'node:crypto';

/**
 * A 2D canvas context that draws nothing and writes down everything it is asked to do, so that a
 * painter can be tested in plain Node (there is no canvas there). Every method call and every
 * property set is kept in order, with its arguments, as plain data that can be compared and
 * hashed. A gradient set as a style is written down as what it is (how it was made and its colour
 * stops), not as which one it was, so a painter records the same wherever it runs in a picture.
 * Reading a property gives what was last set, honouring save() and restore(), or the canvas
 * default.
 */

export type Op = { op: 'call'; name: string; args: unknown[] } | { op: 'set'; name: string; value: unknown };

export interface Recording {
  ctx: CanvasRenderingContext2D;
  /** Every call and property set, oldest first. */
  ops: Op[];
}

/** The context's state properties and their defaults in a fresh canvas. */
const DEFAULTS: Readonly<Record<string, unknown>> = {
  fillStyle: '#000000',
  strokeStyle: '#000000',
  lineWidth: 1,
  lineCap: 'butt',
  lineJoin: 'miter',
  miterLimit: 10,
  lineDashOffset: 0,
  globalAlpha: 1,
  globalCompositeOperation: 'source-over',
  shadowBlur: 0,
  shadowColor: 'rgba(0, 0, 0, 0)',
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  font: '10px sans-serif',
  textAlign: 'start',
  textBaseline: 'alphabetic',
  imageSmoothingEnabled: true,
  filter: 'none',
};

/** A copy as plain data, taken at the moment of the call or the set. */
function plain(value: unknown): unknown {
  return value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);
}

/** A gradient that writes itself down as `{ gradient, args, stops }` when it is set as a style. */
function gradient(made: string, args: unknown[]): { addColorStop: (offset: number, color: string) => void; toJSON: () => unknown } {
  const stops: [number, string][] = [];
  return {
    addColorStop: (offset, color) => void stops.push([offset, color]),
    toJSON: () => ({ gradient: made, args, stops }),
  };
}

export function recordingContext(width = 300, height = 150): Recording {
  const ops: Op[] = [];
  const canvas = { width, height };
  let state: Record<string, unknown> = { ...DEFAULTS };
  const saved: Record<string, unknown>[] = [];

  const call = (name: string, args: unknown[]): unknown => {
    const copy = args.map(plain);
    ops.push({ op: 'call', name, args: copy });
    if (name === 'save') saved.push({ ...state });
    if (name === 'restore') state = saved.pop() ?? state;
    if (name.endsWith('Gradient')) return gradient(name, copy);
    return undefined;
  };

  const ctx = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key !== 'string') return undefined;
        if (key === 'canvas') return canvas;
        if (key in DEFAULTS) return state[key];
        return (...args: unknown[]) => call(key, args);
      },
      set(_target, key, value: unknown) {
        if (typeof key !== 'string') return false;
        ops.push({ op: 'set', name: key, value: plain(value) });
        state[key] = value;
        return true;
      },
    },
  ) as CanvasRenderingContext2D;

  return { ctx, ops };
}

/** A short, stable summary of a recording: how many operations, and a hash of all of them in order. */
export function fingerprint(ops: readonly Op[]): { count: number; hash: string } {
  return { count: ops.length, hash: createHash('sha256').update(JSON.stringify(ops)).digest('hex').slice(0, 16) };
}
