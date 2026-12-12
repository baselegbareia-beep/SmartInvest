import type { TunableOverrides } from './tunables';

/**
 * The seven A/B tests from the plan, ranked from the largest expected effect to the smallest.
 * Every experiment ships DISABLED: with `enabled: false` every player gets the first variant
 * (the control) and no exposure is logged. Turn one on here, or from the remote config file,
 * only after writing down the metric and the sample size you will stop at. With a few hundred
 * players per arm only large effects are detectable, so run one experiment at a time.
 */

export interface ExperimentVariant {
  name: string;
  /** Relative weight. Weights need not sum to 100. */
  weight: number;
  /** Tunables this variant overrides. */
  set: TunableOverrides;
}

export interface Experiment {
  key: string;
  description: string;
  enabled: boolean;
  /** The first variant is the control. */
  variants: ExperimentVariant[];
}

export const EXPERIMENTS: Experiment[] = [
  {
    key: 'ftue_script',
    description: 'The scripted first 60 seconds versus starting on tonight\'s puzzle.',
    enabled: false,
    variants: [
      { name: 'scripted', weight: 50, set: { 'ftue.enabled': true } },
      { name: 'none', weight: 50, set: { 'ftue.enabled': false } },
    ],
  },
  {
    key: 'juice',
    description: 'Full juice versus minimal feedback.',
    enabled: false,
    variants: [
      { name: 'full', weight: 50, set: { juice: 'full' } },
      { name: 'minimal', weight: 50, set: { juice: 'minimal' } },
    ],
  },
  {
    key: 'watch_curve',
    description: 'Saw-tooth difficulty versus a steady climb in Night Watch. The first 17 boards are the same hand-checked ones in both arms: read it only for players past board 17.',
    enabled: false,
    variants: [
      { name: 'saw', weight: 50, set: { 'watch.curve': 'saw' } },
      { name: 'linear', weight: 50, set: { 'watch.curve': 'linear' } },
    ],
  },
  {
    key: 'watch_access',
    description: 'Night Watch open from the first day versus only after the daily puzzle.',
    enabled: false,
    variants: [
      { name: 'always', weight: 50, set: { 'watch.access': 'always' } },
      { name: 'after_daily', weight: 50, set: { 'watch.access': 'afterDaily' } },
    ],
  },
  {
    key: 'daily_reward',
    description: 'A journal page for each daily puzzle versus a lit lantern only.',
    enabled: false,
    variants: [
      { name: 'journal', weight: 50, set: { 'daily.reward': 'journal' } },
      { name: 'lantern', weight: 50, set: { 'daily.reward': 'lantern' } },
    ],
  },
  {
    key: 'share_wording',
    description: 'Wording of the share button and sheet.',
    enabled: false,
    variants: [
      { name: 'a', weight: 50, set: { 'share.wording': 'a' } },
      { name: 'b', weight: 50, set: { 'share.wording': 'b' } },
    ],
  },
  {
    key: 'streak',
    description: 'A forgiving streak with freezes versus no streak at all.',
    enabled: false,
    variants: [
      { name: 'freeze', weight: 50, set: { 'streak.mode': 'freeze' } },
      { name: 'none', weight: 50, set: { 'streak.mode': 'none' } },
    ],
  },
];
