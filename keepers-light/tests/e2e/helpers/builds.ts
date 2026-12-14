import { KEYED_BUILD_ENV } from './addresses';

/**
 * What every build of the suite is made with. Vite takes build variables from the shell and from
 * the project's `.env*` files (a `.env.local` with an owner's real keys, a `.env.crazygames` that
 * names its platform), and the shell wins. So each build command gets every variable the code
 * reads in its own environment: blank, or the value that build needs. An owner's keys, hosts or
 * platform can then never reach a build under test, nor send a test's events anywhere.
 */

/**
 * Every build variable the code reads: `import.meta.env.VITE_*` in src/ and ENV_NAMES in
 * vite.config.ts. sealed.spec.ts fails, before anything else runs, if the code reads one more.
 */
export const BUILD_VARIABLES = [
  'VITE_PLATFORM',
  'VITE_POSTHOG_KEY',
  'VITE_POSTHOG_HOST',
  'VITE_GA_GAME_KEY',
  'VITE_GA_SECRET_KEY',
  'VITE_REMOTE_CONFIG_URL',
  'VITE_PUBLIC_URL',
] as const;

export type Platform = 'web' | 'crazygames' | 'artifact';

export type BuildName = 'web' | 'crazygames' | 'artifact' | 'keyed';

/** The platform each build is for; the keyed build is the web build with made-up statistics keys. */
const PLATFORM: Readonly<Record<BuildName, Platform>> = { web: 'web', crazygames: 'crazygames', artifact: 'artifact', keyed: 'web' };

/**
 * The variables of one build: all blank but its platform, the keyed build's made-up keys over the
 * blanks, and NODE_ENV=production so that `import.meta.env.DEV` is false whatever the shell says.
 */
export function buildEnv(build: BuildName): Record<string, string> {
  const env: Record<string, string> = { NODE_ENV: 'production' };
  for (const name of BUILD_VARIABLES) env[name] = '';
  env.VITE_PLATFORM = PLATFORM[build];
  return build === 'keyed' ? { ...env, ...KEYED_BUILD_ENV } : env;
}
