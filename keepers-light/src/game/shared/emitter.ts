import { guard } from './guard';

/**
 * A minimal typed event emitter for the game view's events. A handler that throws does not stop
 * the other handlers or the view (see guard).
 */
export class Emitter<Events> {
  private readonly handlers = new Map<keyof Events, Set<(payload: never) => void>>();

  on<K extends keyof Events>(event: K, handler: (payload: Events[K]) => void): () => void {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(handler as (payload: never) => void);
    return () => {
      this.handlers.get(event)?.delete(handler as (payload: never) => void);
    };
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return;
    // Copy first: a handler may unsubscribe itself, or subscribe another, while we iterate.
    for (const handler of Array.from(set)) guard(() => (handler as (payload: Events[K]) => void)(payload));
  }

  clear(): void {
    this.handlers.clear();
  }
}
