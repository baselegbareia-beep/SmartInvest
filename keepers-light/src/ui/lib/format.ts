/** Event properties on one line for the debug panel: `mode=daily stars=3`, cut at `max` characters. */
export function compactProps(props: object, max = 160): string {
  const text = Object.entries(props)
    .map(([key, value]) => `${key}=${typeof value === 'number' && !Number.isInteger(value) ? value.toFixed(2) : String(value)}`)
    .join(' ');
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

/** Clock time of an event for the debug panel, 'HH:MM:SS' in local time. */
export function clockStamp(atMs: number): string {
  const d = new Date(atMs);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** A width for a progress bar: `fill` (0..1) as a percentage, kept inside 0..100. */
export function fillPercent(fill: number): string {
  const clamped = Number.isFinite(fill) ? Math.min(1, Math.max(0, fill)) : 0;
  return `${Math.round(clamped * 1000) / 10}%`;
}

/**
 * The next lit house when stepping through the island with the keyboard or the arrow buttons.
 * Houses are 1..lit; stepping wraps round. Null when no house is lit.
 */
export function stepHouse(current: number | null, lit: number, delta: 1 | -1): number | null {
  if (lit <= 0) return null;
  if (current === null || current < 1 || current > lit) return delta === 1 ? 1 : lit;
  return ((current - 1 + delta + lit) % lit) + 1;
}
