/// <reference types="vite/client" />

/** Build-time variables. Every one is optional; `.env.example` documents them. */
interface ImportMetaEnv {
  /** Which host the build is for. Default 'web' (the PWA). */
  readonly VITE_PLATFORM?: 'web' | 'crazygames' | 'artifact';
  /** PostHog project key. Unset: PostHog is not loaded. */
  readonly VITE_POSTHOG_KEY?: string;
  /** PostHog ingestion host. Default https://eu.i.posthog.com */
  readonly VITE_POSTHOG_HOST?: string;
  /** GameAnalytics game key and secret key. Both must be set, or GameAnalytics is not loaded. */
  readonly VITE_GA_GAME_KEY?: string;
  readonly VITE_GA_SECRET_KEY?: string;
  /** Address of the static remote-config JSON file. Unset: nothing is fetched. */
  readonly VITE_REMOTE_CONFIG_URL?: string;
  /** The public address of the game, used in share links and the reminder calendar entry. */
  readonly VITE_PUBLIC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
