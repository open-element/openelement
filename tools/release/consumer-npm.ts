/** Fixture installs must not execute dependency scripts or request npm audit data. */
export const CONSUMER_NPM_FLAGS = ['--ignore-scripts', '--no-audit', '--no-fund'] as const;
