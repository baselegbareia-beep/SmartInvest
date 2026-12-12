import { GAME } from '../config/game';
import type { Clock, KeyValueStore, Services } from '../contracts/services';
import { createAnalytics } from './analytics';
import { createHaptics } from './haptics';
import { createPlatform } from './platform';
import { createReminders } from './reminders';
import { createRemoteConfig } from './remoteConfig';
import { createSfx } from './sfx';

/**
 * Everything between the game and the outside world, assembled once at boot:
 * createStore() -> createClock(store) -> the save is loaded -> createServices({ ... }).
 * Nothing here waits for the network or for a permission.
 */

export { createClock } from './clock';
export { createMemoryStore, createStore } from './storage';

export interface ServicesInput {
  store: KeyValueStore;
  clock: Clock;
  playerId: string;
  /** This session's number (SaveData.stats.sessions after counting this one). */
  session: number;
  /** SaveData.ab: experiment assignments from earlier sessions. */
  sticky: Readonly<Record<string, string>>;
  /** SaveData.settings.analytics. Default on; Analytics.setEnabled changes it later. */
  analyticsEnabled?: boolean;
}

/** After the first board is up: the remote file only matters to the next session. */
const REMOTE_CONFIG_DELAY_MS = 4000;

export function createServices(input: ServicesInput): { services: Services; assignments: Record<string, string> } {
  const { store, clock, playerId, session } = input;

  const platform = createPlatform();
  const config = createRemoteConfig({ store, playerId, sticky: input.sticky });
  const analytics = createAnalytics({ store, clock, platform: platform.id, playerId, session, enabled: input.analyticsEnabled });

  // Every event carries the app version, the platform and the player's variants (one `ab_<key>`
  // property per enabled experiment).
  const context: Record<string, string> = { app_version: GAME.version, platform: platform.id };
  for (const [key, variant] of Object.entries(config.variants)) context[`ab_${key}`] = variant;
  analytics.setContext(context);

  const reminders = createReminders({ platform, clock });

  if (import.meta.env.VITE_REMOTE_CONFIG_URL) setTimeout(() => void config.refresh(), REMOTE_CONFIG_DELAY_MS);

  return {
    services: { clock, store, analytics, config, platform, reminders, sfx: createSfx(), haptics: createHaptics() },
    assignments: config.assignments,
  };
}
