import { describe, expect, it } from 'vitest';
import { discoveryReadId, isHalfVisible, pageReadId, Stopwatch, VisitLog } from '../../../src/ui/lib/reading';

describe('Stopwatch', () => {
  it('counts only while running', () => {
    const watch = new Stopwatch();
    expect(watch.elapsed(500)).toBe(0);
    watch.start(1000);
    expect(watch.elapsed(1400)).toBe(400);
    watch.stop(3000);
    expect(watch.elapsed(9000)).toBe(2000);
    watch.start(10_000);
    watch.stop(10_500);
    expect(watch.elapsed(20_000)).toBe(2500);
  });

  it('ignores a second start and a stop while stopped', () => {
    const watch = new Stopwatch();
    watch.start(100);
    watch.start(900);
    expect(watch.elapsed(1100)).toBe(1000);
    watch.stop(1100);
    watch.stop(5000);
    expect(watch.elapsed(6000)).toBe(1000);
  });

  it('never goes backwards if the clock does', () => {
    const watch = new Stopwatch();
    watch.start(1000);
    expect(watch.elapsed(900)).toBe(0);
    watch.stop(900);
    expect(watch.elapsed(2000)).toBe(0);
  });
});

describe('VisitLog', () => {
  it('reports a card that was in view for at least a second, once, when it leaves', () => {
    const log = new VisitLog();
    expect(log.setInView('page-3', true, false, 1000)).toBeNull();
    expect(log.setInView('page-3', false, false, 3500)).toEqual({ id: 'page-3', readMs: 2500, expanded: false });
    expect(log.setInView('page-3', false, false, 9000)).toBeNull();
  });

  it('does not report a card that only scrolled past', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    expect(log.setInView('page-1', false, false, 999)).toBeNull();
  });

  it('reports exactly at the one-second mark', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    expect(log.setInView('page-1', false, false, 1000)?.readMs).toBe(1000);
  });

  it('starts a new visit each time the card comes back', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    expect(log.setInView('page-1', false, false, 2000)?.readMs).toBe(2000);
    log.setInView('page-1', true, false, 10_000);
    expect(log.setInView('page-1', false, false, 11_500)?.readMs).toBe(1500);
  });

  it('does not restart a visit when told twice that a card is in view', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    log.setInView('page-1', true, false, 4000);
    expect(log.setInView('page-1', false, false, 5000)?.readMs).toBe(5000);
  });

  it('remembers that the longer text was open at any point of the visit', () => {
    const log = new VisitLog();
    log.setInView('page-2', true, false, 0);
    log.setExpanded('page-2', true);
    log.setExpanded('page-2', false);
    expect(log.setInView('page-2', false, false, 4000)).toEqual({ id: 'page-2', readMs: 4000, expanded: true });
  });

  it('knows a card that arrives already expanded', () => {
    const log = new VisitLog();
    log.setInView('page-2', true, true, 0);
    expect(log.setInView('page-2', false, true, 1200)?.expanded).toBe(true);
  });

  it('does not carry "expanded" over to the next visit once the text is shut', () => {
    const log = new VisitLog();
    log.setInView('page-2', true, false, 0);
    log.setExpanded('page-2', true);
    log.setInView('page-2', false, true, 2000);
    log.setExpanded('page-2', false);
    log.setInView('page-2', true, false, 3000);
    expect(log.setInView('page-2', false, false, 5000)?.expanded).toBe(false);
  });

  it('ends every visit when the page is hidden and starts new ones when it is shown again', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    log.setInView('page-2', true, false, 600);
    const hidden = log.setActive(false, 2000);
    expect(hidden).toEqual([{ id: 'page-1', readMs: 2000, expanded: false }, { id: 'page-2', readMs: 1400, expanded: false }]);
    // An hour in the background is not reading time.
    expect(log.setActive(true, 3_600_000)).toEqual([]);
    expect(log.setInView('page-1', false, false, 3_603_000)).toEqual({ id: 'page-1', readMs: 3000, expanded: false });
  });

  it('does not count cards that come into view while the page is hidden', () => {
    const log = new VisitLog();
    log.setActive(false, 0);
    log.setInView('page-1', true, false, 100);
    expect(log.setInView('page-1', false, false, 5000)).toBeNull();
    log.setInView('page-2', true, false, 6000);
    log.setActive(true, 10_000);
    expect(log.setInView('page-2', false, false, 12_000)?.readMs).toBe(2000);
  });

  it('ignores a repeated hide or show', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    expect(log.setActive(true, 500)).toEqual([]);
    expect(log.setActive(false, 2000)).toHaveLength(1);
    expect(log.setActive(false, 9000)).toEqual([]);
  });

  it('reports everything long enough when the journal is left, and forgets what was in view', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0);
    log.setInView('discovery-fog', true, false, 1500);
    expect(log.clear(2000)).toEqual([{ id: 'page-1', readMs: 2000, expanded: false }]);
    expect(log.clear(9000)).toEqual([]);
    // Nothing is in view any more, so showing the page again starts no visit.
    log.setActive(false, 10_000);
    log.setActive(true, 11_000);
    expect(log.setInView('page-1', false, false, 20_000)).toBeNull();
  });

  it('takes the minimum as a setting', () => {
    const log = new VisitLog(0);
    log.setInView('prologue', true, false, 10);
    expect(log.setInView('prologue', false, false, 10)).toEqual({ id: 'prologue', readMs: 0, expanded: false });
  });

  it('reports whole milliseconds', () => {
    const log = new VisitLog();
    log.setInView('page-1', true, false, 0.4);
    expect(log.setInView('page-1', false, false, 1500.9)?.readMs).toBe(1501);
  });
});

describe('isHalfVisible', () => {
  it('is true from half of the card upwards', () => {
    expect(isHalfVisible(100, 200, 600)).toBe(true);
    expect(isHalfVisible(99, 200, 600)).toBe(false);
    expect(isHalfVisible(200, 200, 600)).toBe(true);
  });

  it('counts a card too tall to ever show half of itself once it fills half of the viewport', () => {
    expect(isHalfVisible(300, 1400, 600)).toBe(true);
    expect(isHalfVisible(299, 1400, 600)).toBe(false);
  });

  it('is false for nothing visible and for cards with no size', () => {
    expect(isHalfVisible(0, 200, 600)).toBe(false);
    expect(isHalfVisible(-20, 200, 600)).toBe(false);
    expect(isHalfVisible(10, 0, 600)).toBe(false);
    expect(isHalfVisible(60, 200, 0)).toBe(false);
  });
});

describe('read ids', () => {
  it('names the prologue, pages and discoveries', () => {
    expect(pageReadId(0)).toBe('prologue');
    expect(pageReadId(1)).toBe('page-1');
    expect(pageReadId(28)).toBe('page-28');
    expect(discoveryReadId('mirror')).toBe('discovery-mirror');
  });
});
