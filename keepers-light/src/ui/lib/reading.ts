/**
 * Reading time, kept apart from the DOM so it can be tested with a plain clock. Times are
 * milliseconds from any monotonic source (performance.now()).
 */

/** A pausable clock: the time a sheet has been open while the page was actually visible. */
export class Stopwatch {
  private total = 0;
  private since: number | null = null;

  start(nowMs: number): void {
    if (this.since === null) this.since = nowMs;
  }

  stop(nowMs: number): void {
    if (this.since === null) return;
    this.total += Math.max(0, nowMs - this.since);
    this.since = null;
  }

  elapsed(nowMs: number): number {
    return this.total + (this.since === null ? 0 : Math.max(0, nowMs - this.since));
  }
}

export interface ReadReport {
  id: string;
  readMs: number;
  /** The longer text was open at some point during the visit. */
  expanded: boolean;
}

interface Visit {
  since: number;
  expanded: boolean;
}

/**
 * Visits to journal cards. A visit lasts from the moment a card is at least half visible until it
 * leaves view, the journal is left or the page is hidden. A visit shorter than `minMs` is a card
 * scrolling past, not reading, and is not reported. Every visit is reported at most once.
 */
export class VisitLog {
  /** Cards at least half visible right now, with whether their longer text is open. */
  private readonly inView = new Map<string, boolean>();
  private readonly visits = new Map<string, Visit>();
  private active = true;

  constructor(private readonly minMs = 1000) {}

  /** A card became at least half visible (true) or stopped being so (false). */
  setInView(id: string, inView: boolean, expanded: boolean, nowMs: number): ReadReport | null {
    if (inView) {
      this.inView.set(id, expanded);
      if (this.active && !this.visits.has(id)) this.visits.set(id, { since: nowMs, expanded });
      return null;
    }
    this.inView.delete(id);
    return this.end(id, nowMs);
  }

  /** The longer text of a card was opened or closed. */
  setExpanded(id: string, expanded: boolean): void {
    if (this.inView.has(id)) this.inView.set(id, expanded);
    const visit = this.visits.get(id);
    if (visit && expanded) visit.expanded = true;
  }

  /**
   * The page was hidden or shown again. Hiding ends every visit; showing starts a new visit for
   * every card that is still in view.
   */
  setActive(active: boolean, nowMs: number): ReadReport[] {
    if (active === this.active) return [];
    this.active = active;
    if (!active) return this.endAll(nowMs);
    for (const [id, expanded] of this.inView) this.visits.set(id, { since: nowMs, expanded });
    return [];
  }

  /** The journal was left: end every visit and forget what was in view. */
  clear(nowMs: number): ReadReport[] {
    const reports = this.endAll(nowMs);
    this.inView.clear();
    return reports;
  }

  private endAll(nowMs: number): ReadReport[] {
    const reports: ReadReport[] = [];
    for (const id of [...this.visits.keys()]) {
      const report = this.end(id, nowMs);
      if (report) reports.push(report);
    }
    return reports;
  }

  private end(id: string, nowMs: number): ReadReport | null {
    const visit = this.visits.get(id);
    if (!visit) return null;
    this.visits.delete(id);
    const readMs = Math.round(nowMs - visit.since);
    return readMs >= this.minMs ? { id, readMs, expanded: visit.expanded } : null;
  }
}

/**
 * "At least half visible", with one allowance: a card taller than twice the viewport can never
 * show half of itself, so it also counts when it fills at least half of the viewport.
 */
export function isHalfVisible(visibleHeight: number, cardHeight: number, viewportHeight: number): boolean {
  if (cardHeight <= 0 || visibleHeight <= 0) return false;
  return visibleHeight >= cardHeight * 0.5 || (viewportHeight > 0 && visibleHeight >= viewportHeight * 0.5);
}

/** The id a page is reported under: 'prologue' for page 0, else 'page-<n>'. */
export function pageReadId(n: number): string {
  return n === 0 ? 'prologue' : `page-${n}`;
}

export function discoveryReadId(mechanic: string): string {
  return `discovery-${mechanic}`;
}
