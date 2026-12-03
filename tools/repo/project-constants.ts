import releaseState from '../../docs/release/release-state.json' with { type: 'json' };

export const PACKAGE_VERSION = releaseState.sourceVersion;
export const RETAINED_PACKAGE_NAMES = Object.freeze(
  releaseState.packages.map((entry) => entry.name),
);

export const PACKAGE_COUNT = RETAINED_PACKAGE_NAMES.length;
