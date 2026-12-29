import { readFileSync } from 'node:fs';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import root from '../../package.json' with { type: 'json' };

export const REPOSITORY = {
  type: 'git',
  url: 'git+https://github.com/open-element/openelement.git',
};

const HOMEPAGE = 'https://openelement.org';
export const BUGS = { url: 'https://github.com/open-element/openelement/issues' };

/** The npm facade metadata the coordinator writes into a packed manifest. */
export interface PackedMetadata {
  description: string;
  keywords?: string[];
  homepage: string;
  engines?: Record<string, string>;
  sideEffects?: false | string[];
  bin?: Record<string, string>;
  customElements?: string;
}

/**
 * Expected published metadata for a package, and the single source the
 * coordinator writes from. tools/release/check-package-artifacts.ts re-reads the packed
 * tarball against this, so an added package cannot ship half-declared
 * metadata.
 */
export function packedMetadata(name: string): PackedMetadata {
  // Fail closed for anything outside the retained line: an unknown name used to
  // quietly produce a metadata tuple with an undefined description, which the
  // pack-surface parity then skipped (the weak tuple M4-03 names).
  if (!RETAINED_PACKAGE_NAMES.includes(name)) {
    throw new Error(
      `npm-manifest: '${name}' is not a retained package; packed metadata has no owner entry`,
    );
  }
  const path = new URL(
    '../../packages/' + name.slice('@openelement/'.length) + '/package.json',
    import.meta.url,
  );
  const source = JSON.parse(readFileSync(path, 'utf8'));
  const { description, keywords, customElements } = source;
  if (
    source.name !== name ||
    typeof description !== 'string' ||
    !description.trim() ||
    !Array.isArray(keywords) ||
    !keywords.length
  )
    throw Error('Invalid package metadata for ' + name);
  const bin = source.bin
    ? Object.fromEntries(
        Object.entries<string>(source.bin).map(([alias, target]) => [
          alias,
          target.replace(/\.ts$/, '.js'),
        ]),
      )
    : name === '@openelement/create'
      ? CREATE_BIN
      : undefined;
  return {
    description,
    keywords,
    homepage: HOMEPAGE,
    engines: root.engines,
    sideEffects: source.sideEffects ?? (name === '@openelement/create' ? ['./src/cli.js'] : false),
    bin,
    ...(customElements !== undefined ? { customElements } : {}),
  };
}

/**
 * The npm bins the packed Create artifact exposes (post-pack manifest
 * mutation below). Both names point at the same packed `src/cli.js`, whose
 * shebang is `#!/usr/bin/env node` — the qualification tooling and every
 * documented install path run the CLI through these real bins, never by
 * reaching into the installed tree for the entry file.
 */
export const CREATE_BIN: Record<string, string> = {
  'openelement-create': './src/cli.js',
  'create-openelement': './src/cli.js',
};

/**
 * The only `package.json` fields the coordinator may change after the pack.
 * Everything else (name, version, exports, ...) must be byte-identical; the
 * proof is enforced by assertOnlyApprovedManifestChanges at pack time and
 * documented in the internal pack post-processing notes (not published).
 */
const APPROVED_MANIFEST_MUTATIONS: ReadonlySet<string> = new Set([
  'type',
  'repository',
  'homepage',
  'bugs',
  'license',
  'description',
  'keywords',
  'engines',
  'sideEffects',
  'bin',
  'customElements',
  'dependencies',
  'peerDependencies',
  'peerDependenciesMeta',
]);

export function assertOnlyApprovedManifestChanges(
  rawPackageJson: Record<string, unknown>,
  finalPackageJson: Record<string, unknown>,
): void {
  const changed = new Set<string>();
  for (const key of new Set([...Object.keys(rawPackageJson), ...Object.keys(finalPackageJson)])) {
    if (JSON.stringify(rawPackageJson[key]) !== JSON.stringify(finalPackageJson[key])) {
      changed.add(key);
    }
  }
  const unapproved = [...changed].filter((key) => !APPROVED_MANIFEST_MUTATIONS.has(key));
  if (unapproved.length > 0) {
    throw new Error(
      `[npm] repack changed unapproved manifest fields (failing closed): ${unapproved.join(', ')}`,
    );
  }
}

export function packageBinArchivePaths(pkgJson: Record<string, unknown>): string[] {
  const bin = pkgJson.bin;
  if (typeof bin === 'string') {
    return [`package/${bin.replace(/^\.\//, '')}`];
  }
  if (bin && typeof bin === 'object') {
    return Object.values(bin as Record<string, unknown>)
      .filter((value): value is string => typeof value === 'string')
      .map((value) => `package/${value.replace(/^\.\//, '')}`);
  }
  return [];
}
