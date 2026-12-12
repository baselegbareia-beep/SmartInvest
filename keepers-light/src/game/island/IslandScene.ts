import Phaser from 'phaser';
import type { IslandModel } from '../contract';

/**
 * The island map of Skerry Wick: one house for every daily puzzle lit in this chapter, and the
 * tower. PLACEHOLDER: the real scene replaces the body of this class and keeps its public shape,
 * which src/game/index.ts relies on:
 *   - static KEY
 *   - setModel(model): may be called before create(), and again whenever anything changes
 *   - onHouse: set by the game view; call it with a 1-based house number, or null for the background
 */
export class IslandScene extends Phaser.Scene {
  static readonly KEY = 'island';

  onHouse: ((house: number | null) => void) | null = null;

  protected model: IslandModel | null = null;

  constructor() {
    super(IslandScene.KEY);
  }

  setModel(model: IslandModel): void {
    this.model = model;
  }
}
