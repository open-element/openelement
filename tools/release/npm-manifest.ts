/**
 * npm package manifest assembly for packed workspaces.
 *
 * Owns the approved post-pack manifest mutations (metadata, dependency and
 * peer derivation, Create bin) and their proof: only the allowlisted fields
 * may differ from the raw pack output, and every other file must stay
 * byte-identical. Pure enough to test without packing.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { sha256HexSync } from '../lib/deterministic-tar.ts';
import { ROUTER_BIN_ENTRY } from '../lib/vp-pack-entries.ts';

export const REPOSITORY = {
  type: 'git',
  url: 'git+https://github.com/open-element/openelement.git',
};

const HOMEPAGE = 'https://openelement.org';
export const BUGS = 'https://github.com/open-element/openelement/issues';

/**
 * Per-package keyword sets (#1412): npm search relevance is per artifact, so
 * each package names its own surface instead of sharing one framework list.
 */
const PACKAGE_KEYWORDS: Record<string, string[]> = {
  '@openelement/protocol': ['openelement', 'web-components', 'protocol', 'contracts', 'ir'],
  '@openelement/element': [
    'openelement',
    'web-components',
    'custom-elements',
    'typescript',
    'signals',
    'ssg',
  ],
  '@openelement/compiler': [
    'openelement',
    'web-components',
    'compiler',
    'tsx',
    'vite',
    'vite-plugin',
    'part-program',
  ],
  '@openelement/router': ['openelement', 'web-components', 'router', 'ssg', 'vite', 'nitro'],
  '@openelement/create': ['openelement', 'web-components', 'scaffolding', 'generator', 'starter'],
  '@openelement/ui': ['openelement', 'web-components', 'ui', 'design-tokens', 'experimental'],
};

/**
 * Host floors (#1412). `node >=24.2` is the Alpha floor every retained
 * package declares: ADR-0154 names the Node 24 line, and CI runs the packed
 * consumers on Node 24 plus a 24/26 serve matrix. The floor is 24.2, not
 * bare 24: the Router CLI entries (`src/cli/build.ts`, `src/cli/start.ts`)
 * gate their main block on `import.meta.main`, which Node added in 24.2.0 —
 * on 24.0/24.1 the guard is `undefined`, so an unguarded CLI would exit 0
 * without doing anything. This range is the *declared* floor only: npm warns
 * on a mismatch and installs anyway, so the runtime half of the same contract
 * lives in the CLI entries themselves (the shared `node-version` module each
 * Router bin calls before its `import.meta.main` dispatch, and Create's
 * pre-filesystem check), which fail closed with one actionable message. The
 * starter template, the root engines, the template's `.node-version`, and the
 * docs state the same 24.2 floor (one version contract, five surfaces). The
 * former `deno` engine entries retired with the Deno consumer surface (owner
 * ruling 2026-10-03, ADR-0161 amendment): every retained package is a plain
 * Node program, and Create's CLI is a Node bin (`#!/usr/bin/env node`).
 */
const ENGINES: Record<string, Record<string, string>> = {
  '@openelement/protocol': { node: '>=24.2' },
  '@openelement/element': { node: '>=24.2' },
  '@openelement/compiler': { node: '>=24.2' },
  '@openelement/router': { node: '>=24.2' },
  '@openelement/create': { node: '>=24.2' },
  '@openelement/ui': { node: '>=24.2' },
};

/** Compiled package side-effect metadata mirrors the source entry behavior. */
const SIDE_EFFECTS: Record<string, false | string[]> = {
  '@openelement/protocol': false,
  '@openelement/element': false,
  '@openelement/compiler': false,
  '@openelement/router': false,
  '@openelement/create': ['./src/cli.js'],
  '@openelement/ui': false,
};

/**
 * The single description source for published metadata (#1412, audit M4-03):
 * the packed `description` is written from here and only here, and the source
 * `packages/<name>/package.json` manifests carry NO description at all. Before
 * M4-03 the protocol/compiler manifests carried a second copy that had already
 * drifted, while the pack-surface parity could only compare the packed tarball
 * against this table (a self-referential "weak tuple"). Now the retained-name
 * set is the table's key set and a source description cannot reappear without
 * failing `tools/release/npm-manifest.test.ts`.
 */
const PACKAGE_DESCRIPTIONS: Record<string, string> = {
  '@openelement/protocol':
    'Cross-system contracts and tiny pure predicates for the OpenElement framework.',
  '@openelement/compiler':
    'Build-time compiler for OpenElement function components. Generates custom elements and server rendering code from JSX and TSX.',
  '@openelement/router':
    'Routing, application runtime, and lifecycle tooling for the OpenElement framework.',
  '@openelement/create': 'Project generator for the OpenElement Web Components framework.',
  '@openelement/element':
    'Runtime and authoring APIs for OpenElement function components and custom elements.',
  '@openelement/ui':
    'Experimental reference Web Components and UI primitives built on the OpenElement runtime.',
};

/**
 * The Custom Elements Manifest (CEM) each package publishes, if any. The
 * tracked file is generated by the owning package's `generate:*` task and
 * drift-gated by its `*:check` task; this table is the one declaration that
 * puts it on the npm facade (written by applyPackageJsonOverrides, asserted by
 * pack-surface and the packed-artifact scan). UI is the only package with a
 * component manifest today.
 */
const PACKAGE_CUSTOM_ELEMENTS: Record<string, string> = {
  '@openelement/ui': 'custom-elements.json',
};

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
 * coordinator writes from. tools/release/pack-surface.ts re-reads the packed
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
  const description = PACKAGE_DESCRIPTIONS[name];
  if (description === undefined) {
    throw new Error(
      `npm-manifest: '${name}' has no PACKAGE_DESCRIPTIONS entry; its packed artifact would ` +
        'carry no description',
    );
  }
  const customElements = PACKAGE_CUSTOM_ELEMENTS[name];
  return {
    description,
    keywords: PACKAGE_KEYWORDS[name],
    homepage: HOMEPAGE,
    engines: ENGINES[name],
    sideEffects: SIDE_EFFECTS[name],
    bin: PACKAGE_BINS[name],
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
 * The `openelement` lifecycle bin (#1633): the packed Router CLI dispatcher
 * (`src/cli/cli.ts`, shebang `#!/usr/bin/env node`), whose `build`/`start`
 * subcommands run the same modules the `./cli/build` and `./cli/start`
 * export subpaths serve. The generated starter's scripts call this bin, so
 * the documented lifecycle never names an installed-tree path. The entry
 * path comes from the pack layer (tools/lib/vp-pack.ts) — the same constant
 * that puts the module in the packed payload, so the manifest can never
 * name a file the pack did not emit.
 */
export const ROUTER_BIN: Record<string, string> = {
  openelement: `./${ROUTER_BIN_ENTRY.replace(/\.ts$/, '.js')}`,
  // The short alias the starter's scripts run (`oe build` / `oe start`,
  // #1633): the same dispatcher entry as the long spelling, mirroring the
  // workspace manifest's two-name bin declaration.
  oe: `./${ROUTER_BIN_ENTRY.replace(/\.ts$/, '.js')}`,
};

/**
 * The npm bins the packed artifacts expose (post-pack manifest mutation
 * below), keyed by package name.
 */
export const PACKAGE_BINS: Record<string, Record<string, string> | undefined> = {
  // The `openelement` lifecycle bin: the generated project's scripts run
  // `oe build` / `oe start` (the short alias) through the `.bin` shim npm
  // materializes at install time, never a path into the installed tree. One
  // dispatcher, two bins, two subcommands; the subcommand bodies are the same
  // modules the `./cli/build` and `./cli/start` export subpaths serve.
  '@openelement/router': ROUTER_BIN,
  '@openelement/create': CREATE_BIN,
};

/**
 * The only `package.json` fields the coordinator may change after the pack.
 * Everything else (name, version, exports, ...) must be byte-identical; the
 * proof is enforced by assertOnlyApprovedManifestChanges at pack time and
 * documented in the internal pack post-processing notes (not published).
 */
export const APPROVED_MANIFEST_MUTATIONS: ReadonlySet<string> = new Set([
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

/** Sorted package-relative path -> SHA-256 for every file under `root`. */
export function hashFileTree(root: string): Promise<Record<string, string>> {
  const manifest: Record<string, string> = {};
  const visit = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const diskPath = `${dir}/${entry.name}`;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        visit(diskPath, path);
      } else if (entry.isFile()) {
        manifest[path] = sha256HexSync(readFileSync(diskPath));
      }
    }
  };
  visit(root, '');
  const sorted: Record<string, string> = {};
  for (const path of Object.keys(manifest).sort()) sorted[path] = manifest[path];
  return Promise.resolve(sorted);
}

/**
 * Post-pack proof for the coordinator's manifest mutations:
 *   1. every file except package/package.json is content-identical;
 *   2. only APPROVED_MANIFEST_MUTATIONS fields changed in the manifest.
 * JS, declarations, source maps, and the exports map can never drift here.
 */
export function assertOnlyApprovedManifestChanges(
  rawManifest: Record<string, string>,
  finalManifest: Record<string, string>,
  rawPackageJson: Record<string, unknown>,
  finalPackageJson: Record<string, unknown>,
): void {
  const rawPaths = Object.keys(rawManifest).sort();
  const finalPaths = Object.keys(finalManifest).sort();
  if (rawPaths.join('\n') !== finalPaths.join('\n')) {
    throw new Error(
      '[npm] repack changed the packed file set (failing closed):\n' +
        `raw: ${rawPaths.join(', ')}\nfinal: ${finalPaths.join(', ')}`,
    );
  }
  for (const path of rawPaths) {
    if (path === 'package/package.json') continue;
    if (rawManifest[path] !== finalManifest[path]) {
      throw new Error(
        `[npm] repack modified '${path}' content (failing closed); ` +
          'only package.json metadata may change after the pack.',
      );
    }
  }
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
