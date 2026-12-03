import { tryParseLineVersion } from '../../tools/lib/version.ts';

export interface NpmTags {
  latest?: string;
  alpha?: string;
}

/** A timestamped public npm observation. A null package entry means its query failed. */
export interface NpmTagObservation {
  observedAt: string;
  packages: Record<string, NpmTags | null>;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseNpmTagObservation(text: string, names: readonly string[]): NpmTagObservation {
  const value: unknown = JSON.parse(text);
  if (
    !isObject(value) ||
    typeof value.observedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.observedAt) ||
    !isObject(value.packages)
  ) {
    throw new Error('npm tag observation must contain an ISO UTC observedAt and a packages object');
  }

  const timestamp = new Date(value.observedAt);
  if (Number.isNaN(timestamp.valueOf()) || timestamp.toISOString() !== value.observedAt) {
    throw new Error('npm tag observation timestamp must be a canonical ISO UTC date');
  }

  const packages: NpmTagObservation['packages'] = {};
  for (const [name, tags] of Object.entries(value.packages)) {
    if (!names.includes(name)) throw new Error(`unexpected npm package in observation: ${name}`);
    if (tags === null) {
      packages[name] = null;
      continue;
    }
    if (!isObject(tags)) throw new Error(`invalid npm tag observation for ${name}`);
    const entry: NpmTags = {};
    for (const tag of ['latest', 'alpha'] as const) {
      const version = tags[tag];
      if (version === undefined) continue;
      if (typeof version !== 'string' || !tryParseLineVersion(version)) {
        throw new Error(`invalid ${tag} value in npm observation for ${name}`);
      }
      entry[tag] = version;
    }
    packages[name] = entry;
  }
  return { observedAt: value.observedAt, packages };
}
