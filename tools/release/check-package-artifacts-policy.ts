// esm-boundary:scanner — this file scans for CJS constructs, so it names them.
/**
 * Packed-artifact policy: the pinned publint/attw versions, the runtime-free/node-free package sets, the runtime-surface and host-tooling allowlists, the CJS/node/retired-host patterns, the forbidden legacy paths and the publish-surface contract pairs.
 */
import { resolve } from 'node:path';
import { RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';

export const PUBLINT_VERSION = '0.3.21';
export const ATTW_VERSION = '0.18.4';

export const repoRoot = resolve(import.meta.dirname!, '../..');

/**
 * The node-hosted packages. `@openelement/create` is the only retained
 * package whose packed artifact owns a Node host process (the CLI); its
 * artifact bars the retired host's API surface (unlike the runtime-free
 * packages below, which also bar `node:*` / process / Buffer). This is a
 * CLASSIFICATION, not a second roster: every other retained package is
 * runtime-free by the derived partition underneath (audit S4-07).
 */
export const NODE_FREE_PACKAGES = new Set(['@openelement/create']);

/**
 * Runtime-free retained packages: every retained package except the explicit
 * node-hosted classification above. The compiler belongs here too: it ships
 * no `node:*` import, process/Buffer use, or retired host API — only the
 * `typescript` compiler API (a plain JS dependency) and type-only vite
 * imports — so it scans under the same strict policy instead of skipping host
 * checks entirely (M-T4). New retained packages default to the STRICT
 * runtime-free scan, so an artifact carrying `node:*`/process/Buffer fails
 * closed until it is deliberately classified as node-hosted.
 */
export const RUNTIME_FREE_PACKAGES = new Set(
  RETAINED_PACKAGE_NAMES.filter((name) => !NODE_FREE_PACKAGES.has(name)),
);

/**
 * The runtime face of @openelement/router — packed paths loaded at REQUEST
 * time by the generated entries — checked BEFORE the host-tooling allowlist
 * below, so a broad tooling-tree entry can never re-open them to host APIs.
 *
 * The judgment, read off packages/router/package.json `exports` and
 * src/vite/internal/server-runtime/mod.ts. The runtime face
 * (request-time, host-API-free) is:
 *   `.`                 -> src/index.ts
 *   `./http`            -> src/http.ts
 *   `./router`          -> src/router.ts
 *   `./router/client`   -> src/router-client.ts
 *   `./document`        -> src/document.ts
 *   `./server-runtime`  -> src/vite/internal/server-runtime/mod.ts
 * The remaining four are build host tooling (host/dev processes):
 *   `./vite` -> src/vite/index.ts, `./nitro-mount` -> src/nitro-mount.ts,
 *   `./cli/build` -> src/cli/build.ts, `./cli/start` -> src/cli/start.ts.
 *
 * The seven src-root runtime modules sit outside every allowlist tree, but
 * `./server-runtime` points INTO src/vite/, so two internal trees are part of
 * the request-time graph even though their parent tree is host tooling:
 *   - src/vite/internal/server-runtime/: the ./server-runtime target itself
 *     (mod.ts re-exports the whole tree; entry-descriptor.ts emits
 *     `@openelement/router/server-runtime` as the entries' only request-time
 *     import). The former src/vite/internal/protocol/ vocabulary moved to the
 *     @openelement/protocol package (#1557) and is scanned under that
 *     package's own runtime-free claim.
 */
export const RUNTIME_SURFACE_PATHS: Record<string, RegExp> = {
  '@openelement/router': /^src\/vite\/internal\/server-runtime\//,
};

/**
 * Host-side tooling trees inside runtime-free packages: the packed artifacts
 * ship src/** transpiled, so the Router lifecycle tooling (Vite orchestration,
 * build/start CLI, Nitro mount) would otherwise trip the host-API scan. These
 * paths are reachable only through the @openelement/router/vite, /cli/* and
 * /nitro-mount subpaths (plus the node-host server seam the start CLI boots),
 * and RUNTIME_SURFACE_PATHS above takes precedence over this allowlist; every
 * other packed file stays fail-closed.
 */
export const HOST_TOOLING_PATH_ALLOWLIST: Record<string, RegExp> = {
  // node-http is the node-host server seam (start CLI + static serving); it
  // runs only when a consumer boots the server on node, never in the browser
  // runtime, so it is host tooling like the vite/cli trees.
  '@openelement/router': /^src\/(?:vite\/|cli\/|nitro-mount\.|internal\/node-http\.)/,
  // The component-package producer (ADR-0187) is a Node-only build tool
  // reachable only through the `./package` subpath: it reads the library's
  // files, runs the TypeScript declaration program and stages the publish
  // directory, so it needs node:fs/node:path/node:module. Every other packed
  // compiler module stays under the runtime-free scan.
  // Package identity (DUP-09): the ONE package.json ancestry walker is a
  // Node-only build helper exposed as `./internal/package-identity`; it needs
  // node:fs/node:path. Every other packed compiler module stays under the
  // runtime-free scan.
  '@openelement/compiler':
    /^src\/internal\/(?:compiler\/component-package-build\/|package-identity\.)/,
};

/*
 * npm is the only public registry (ADR-0161). This scan shares the policy with
 * the pack-time manifest projection (tools/release/npm-manifest.ts,
 * findNonNpmRegistrySpecifier / findNonNpmRegistryInput): packed first-party
 * modules carry no bare `@std/*` specifier, and no packed manifest may declare
 * a non-npm NAME or VALUE in any dependency section. The shared predicate is
 * the single definition, so a spelling accepted at pack time cannot fail here
 * for a different reason (or the reverse).
 */

export const RUNTIME_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
export const CJS_PATTERNS: Array<[RegExp, string]> = [
  [/\brequire\s*\(/, 'CommonJS require()'],
  [/\bmodule\.exports\b/, 'CommonJS module.exports'],
  [/\bexports\./, 'CommonJS exports.*'],
  [/\b__dirname\b/, 'CommonJS __dirname'],
  [/\b__filename\b/, 'CommonJS __filename'],
];

const NODE_PATTERNS: Array<[RegExp, string]> = [
  [/(?:^|['"])node:[^'"]+/, 'node:* import'],
  [/\bprocess\b/, 'Node process global'],
  [/\bBuffer\b/, 'Node Buffer global'],
  [/\bsetImmediate\b/, 'Node setImmediate global'],
  [/\bclearImmediate\b/, 'Node clearImmediate global'],
];

export const RETIRED_HOST_PATTERNS: Array<[RegExp, string]> = [
  [/\bDeno\.[A-Za-z_]/, 'retired host API'],
];

export const HOST_PATTERNS: Array<[RegExp, string]> = [...NODE_PATTERNS, ...RETIRED_HOST_PATTERNS];

// #1273: dead v0.43 renderer/binding/hydration residue must not silently
// reappear in PUBLISHED artifacts (the packages ship src/**, so a removed
// module that comes back would go straight to npm). Paths are relative to
// the extracted package root.
export const FORBIDDEN_LEGACY_PATHS: Record<string, ReadonlyArray<string>> = {
  '@openelement/element': [
    // Legacy ElementDefinition / runtime-renderer typing (VNode model).
    'src/types.ts',
    // Legacy renderer DOM helpers with no consumer in the compiled model.
    'src/internal/core/dom-utils.ts',
    'src/internal/core/dsd-shadow-root.ts',
  ],
  // The legacy typing contracts moved to the protocol package with the split
  // (#1557); the residue ban follows the files.
  '@openelement/protocol': ['src/vnode.ts', 'src/prop.ts'],
};

// Marker strings of the removed v0.43 marker-hydration channel, scanned in
// comment-stripped packed sources. This rule extends the historical built-
// artifact absence contract to the published src/** payload.
export const FORBIDDEN_LEGACY_SOURCE_PATTERNS: Record<string, ReadonlyArray<[RegExp, string]>> = {
  '@openelement/element': [
    [/\bDATA_SSR_PROPS\b/u, 'dead data-ssr-props channel export (#836, removed in 0.44)'],
    [/['"]data-(?:eid|signal)(?:-[^'"]*)?['"]/u, 'legacy marker-based hydration attribute'],
    [/['"]oe-(?:branch|for-item):/u, 'legacy branch/list hydration comment marker'],
  ],
};

export const SOURCE_SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
// Text surfaces that could carry a retired inline third-party redistribution
// (#1504): code, declarations, docs, notices, styles, manifests.
export const UPSTREAM_RESIDUE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.json',
  '.md',
  '.txt',
]);
export const UPSTREAM_RESIDUE_MARKERS = [/open[-_]?props/i, /argyle/i];
export const MODULE_SCAN_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.d.ts']);

/**
 * Publish-surface text scan (#1633, owner ruling 2026-10-09): three classes of
 * defect a consumer would otherwise read straight off the shipped artifact —
 * the installed-tree command form, template scripts that name a file path, and
 * a file that asserts both sides of one contract. Each class is scanned in
 * every shipped text file (the READMEs and the create templates are the
 * publish surface a consumer copies commands out of), so the gate fails on the
 * artifact rather than on a maintainer remembering the rule.
 */
export const PUBLISH_SURFACE_EXTENSIONS = new Set([
  '.md',
  '.tmpl',
  '.json',
  '.txt',
  '.css',
  '.html',
  '.js',
  '.mjs',
  '.cjs',
]);

/**
 * The retired command form: `node node_modules/...` reaches into the installed
 * tree instead of running the package's declared bin. A consumer copying it
 * depends on an internal layout that no version contract covers.
 */
export const BARE_NODE_MODULES_PATTERN = /\bnode\s+[\w./\\-]*node_modules[\\/]/;

/**
 * Mutually exclusive contract terms, per shipped file. A file that asserts
 * both sides of one pair contradicts itself and cannot both be true; the
 * reader has no way to tell which half the artifact means. The table is the
 * general rule — entries are added with the artifact that pairs them.
 */
export const EXCLUSIVE_CONTRACT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['no Tailwind', 'Tailwind-ON'],
];
