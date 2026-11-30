#!/usr/bin/env node
// esm-boundary:scanner — this file scans for CJS constructs, so it names them.
/**
 * Release gate: verify packed npm artifacts stay ESM-only and keep host APIs
 * out of the runtime-face packages — protocol/element/compiler/router/ui bar
 * Node APIs AND the retired host's API surface, the node-hosted create CLI
 * bars the retired host's API surface only, and every packed module is
 * checked for CJS syntax, undeclared imports, and non-npm registry inputs.
 */

import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { stripComments } from '../lib/text.ts';
import { runCommand } from '../lib/process.ts';
import { type PackageInfo, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';
import { findNonNpmRegistryInput, findNonNpmRegistrySpecifier } from './npm-manifest.ts';

const PUBLINT_VERSION = '0.3.21';
const ATTW_VERSION = '0.18.4';

const repoRoot = resolve(import.meta.dirname!, '../..');

const RUNTIME_FREE_PACKAGES = new Set([
  '@openelement/protocol',
  '@openelement/element',
  // The compiler ships no node:* import, process/Buffer use, or retired host
  // API — only the `typescript` compiler API (a plain JS dependency) and
  // type-only vite imports — so it scans under the same strict policy as the
  // runtime packages instead of skipping host checks entirely (M-T4).
  '@openelement/compiler',
  '@openelement/router',
  '@openelement/ui',
]);

/**
 * The node-hosted create CLI: its packed artifact bars the retired host's API
 * surface (unlike the runtime-free packages above, which also bar `node:*` /
 * process / Buffer).
 */
const NODE_FREE_PACKAGES = new Set(['@openelement/create']);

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
const RUNTIME_SURFACE_PATHS: Record<string, RegExp> = {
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
const HOST_TOOLING_PATH_ALLOWLIST: Record<string, RegExp> = {
  // node-http is the node-host server seam (start CLI + static serving); it
  // runs only when a consumer boots the server on node, never in the browser
  // runtime, so it is host tooling like the vite/cli trees.
  '@openelement/router': /^src\/(?:vite\/|cli\/|nitro-mount\.|internal\/node-http\.)/,
  // The component-package producer (ADR-0187) is a Node-only build tool
  // reachable only through the `./package` subpath: it reads the library's
  // files, runs the TypeScript declaration program and stages the publish
  // directory, so it needs node:fs/node:path/node:module. Every other packed
  // compiler module stays under the runtime-free scan.
  '@openelement/compiler': /^src\/internal\/compiler\/component-package-build\//,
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

const RUNTIME_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const CJS_PATTERNS: Array<[RegExp, string]> = [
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

const RETIRED_HOST_PATTERNS: Array<[RegExp, string]> = [[/\bDeno\.[A-Za-z_]/, 'retired host API']];

const HOST_PATTERNS: Array<[RegExp, string]> = [...NODE_PATTERNS, ...RETIRED_HOST_PATTERNS];

// #1273: dead v0.43 renderer/binding/hydration residue must not silently
// reappear in PUBLISHED artifacts (the packages ship src/**, so a removed
// module that comes back would go straight to npm). Paths are relative to
// the extracted package root.
const FORBIDDEN_LEGACY_PATHS: Record<string, ReadonlyArray<string>> = {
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
const FORBIDDEN_LEGACY_SOURCE_PATTERNS: Record<string, ReadonlyArray<[RegExp, string]>> = {
  '@openelement/element': [
    [/\bDATA_SSR_PROPS\b/u, 'dead data-ssr-props channel export (#836, removed in 0.44)'],
    [/['"]data-(?:eid|signal)(?:-[^'"]*)?['"]/u, 'legacy marker-based hydration attribute'],
    [/['"]oe-(?:branch|for-item):/u, 'legacy branch/list hydration comment marker'],
  ],
};

const SOURCE_SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']);
// Text surfaces that could carry a retired inline third-party redistribution
// (#1504): code, declarations, docs, notices, styles, manifests.
const UPSTREAM_RESIDUE_EXTENSIONS = new Set([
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
const UPSTREAM_RESIDUE_MARKERS = [/open[-_]?props/i, /argyle/i];
const MODULE_SCAN_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.d.ts']);

/**
 * Publish-surface text scan (#1633, owner ruling 2026-10-09): three classes of
 * defect a consumer would otherwise read straight off the shipped artifact —
 * the installed-tree command form, template scripts that name a file path, and
 * a file that asserts both sides of one contract. Each class is scanned in
 * every shipped text file (the READMEs and the create templates are the
 * publish surface a consumer copies commands out of), so the gate fails on the
 * artifact rather than on a maintainer remembering the rule.
 */
const PUBLISH_SURFACE_EXTENSIONS = new Set([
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
const BARE_NODE_MODULES_PATTERN = /\bnode\s+[\w./\\-]*node_modules[\\/]/;

/**
 * Mutually exclusive contract terms, per shipped file. A file that asserts
 * both sides of one pair contradicts itself and cannot both be true; the
 * reader has no way to tell which half the artifact means. The table is the
 * general rule — entries are added with the artifact that pairs them.
 */
const EXCLUSIVE_CONTRACT_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['no Tailwind', 'Tailwind-ON'],
];

/** A script token that names a file path rather than a resolvable command. */
function isScriptPathToken(token: string): boolean {
  if (token.startsWith('-')) return false;
  if (token.includes('/') || token.includes('\\')) return true;
  return /\.(?:[cm]?[jt]sx?)$/.test(token);
}

/**
 * Publish-surface violations in one shipped text file. `relative` is
 * package-relative so the reported path is the artifact's own path.
 */
export function findPublishSurfaceViolations(
  packageName: string,
  relative: string,
  text: string,
): ArtifactViolation[] {
  const violations: ArtifactViolation[] = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    if (BARE_NODE_MODULES_PATTERN.test(lines[index])) {
      violations.push({
        path: `${packageName}/${relative}`,
        line: index + 1,
        message:
          'installed-tree command form (`node node_modules/...`) must not ship: run the ' +
          "package's declared bin instead",
      });
    }
  }
  for (const [left, right] of EXCLUSIVE_CONTRACT_PAIRS) {
    if (text.includes(left) && text.includes(right)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: `file asserts both '${left}' and '${right}', which cannot both hold`,
      });
    }
  }
  if (relative.endsWith('package.json.tmpl')) {
    violations.push(...findTemplateScriptViolations(packageName, relative, text));
  }
  return violations;
}

/**
 * Script values a shipped template manifest may carry: a bare command name
 * (npm resolves it through the consumer's `node_modules/.bin` at run time)
 * with optional flags, or Node's built-in test runner (`node --test`). Any
 * value naming a file path is a facade leak — the path is not a versioned
 * contract, and the installed tree's layout is not the consumer's to depend
 * on.
 */
export function findTemplateScriptViolations(
  packageName: string,
  relative: string,
  text: string,
): ArtifactViolation[] {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(text) as { scripts?: unknown }).scripts;
  } catch {
    return [
      {
        path: `${packageName}/${relative}`,
        message: 'template manifest is not valid JSON; script values cannot be checked',
      },
    ];
  }
  if (!scripts || typeof scripts !== 'object') return [];
  const violations: ArtifactViolation[] = [];
  for (const [name, value] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    const pathToken = value.split(/\s+/).find((token) => isScriptPathToken(token));
    if (pathToken !== undefined) {
      violations.push({
        path: `${packageName}/${relative}`,
        message:
          `script '${name}' names a file path ('${pathToken}'); template scripts must be bare ` +
          'commands (resolved through node_modules/.bin) or the `node --test` form',
      });
    }
  }
  return violations;
}

function isRawTypeScript(relative: string): boolean {
  return (relative.endsWith('.ts') || relative.endsWith('.tsx')) && !relative.endsWith('.d.ts');
}

export interface ArtifactViolation {
  path: string;
  message: string;
  line?: number;
}

export interface PackageScanResult {
  packageName: string;
  violations: ArtifactViolation[];
}

function extension(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx === -1 ? '' : path.slice(idx);
}

function isModuleScanPath(path: string): boolean {
  return MODULE_SCAN_EXTENSIONS.has(extension(path)) || path.endsWith('.d.ts');
}

/**
 * The published Custom Elements Manifest (CEM) contract for @openelement/ui:
 * the tarball must contain `custom-elements.json` and its bytes must equal the
 * tracked source-of-truth file (`packages/ui/custom-elements.json`), whose
 * drift gate is `@openelement/ui#ui-cem:check`. The packed copy is what a
 * consumer actually reads, so a tarball built from a stale file (or packaged
 * without the file's `files` entry) fails here rather than on npm.
 */
export function findCustomElementsManifestViolations(
  packageName: string,
  packageRoot: string,
  expectedManifestPath: string,
): ArtifactViolation[] {
  if (packageName !== '@openelement/ui') return [];
  const relative = 'custom-elements.json';
  const packedPath = join(packageRoot, relative);
  if (!existsSync(packedPath)) {
    return [
      {
        path: `${packageName}/${relative}`,
        message:
          `required Custom Elements Manifest is missing from the packed tarball; keep ` +
          `'${relative}' in packages/ui/package.json files and re-run pack:dry-run`,
      },
    ];
  }
  const expected = readFileSync(expectedManifestPath);
  const packed = readFileSync(packedPath);
  if (!packed.equals(expected)) {
    return [
      {
        path: `${packageName}/${relative}`,
        message:
          'packed Custom Elements Manifest is stale (bytes differ from ' +
          `'${expectedManifestPath}'); run pnpm --filter @openelement/ui run generate:ui-cem and ` +
          're-run pack:dry-run',
      },
    ];
  }
  return [];
}

function dependencyName(specifier: string): string | null {
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('node:') ||
    specifier.startsWith('data:') ||
    specifier.startsWith('file:') ||
    specifier.startsWith('http:') ||
    specifier.startsWith('https:')
  )
    return null;
  const bare = specifier.startsWith('npm:') ? specifier.slice('npm:'.length) : specifier;
  if (bare.startsWith('@'))
    return bare
      .split('/')
      .slice(0, 2)
      .join('/')
      .replace(/@[^/]*$/u, '');
  return bare.split('/')[0].split('@')[0];
}

function manifestImportViolations(
  packageName: string,
  packageRoot: string,
  packageJson: Record<string, unknown>,
): ArtifactViolation[] {
  const declared = new Set<string>([
    packageName,
    ...Object.keys((packageJson.dependencies as Record<string, string>) ?? {}),
    ...Object.keys((packageJson.peerDependencies as Record<string, string>) ?? {}),
    ...Object.keys((packageJson.optionalDependencies as Record<string, string>) ?? {}),
  ]);
  const violations: ArtifactViolation[] = [];
  for (const entry of readdirSync(packageRoot, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const entryPath = `${entry.parentPath}/${entry.name}`;
    const relative = entryPath.slice(packageRoot.length + 1);
    // Prune installed dependency trees inside the extracted package.
    if (relative.split('/').includes('node_modules')) continue;
    if (!isModuleScanPath(relative)) continue;
    const source = readFileSync(entryPath, 'utf8');
    for (const { value, line } of extractStaticModuleSpecifiers(source, relative)) {
      const specifierForm = findNonNpmRegistrySpecifier(value);
      if (specifierForm !== null) {
        violations.push({
          path: `${packageName}/${relative}`,
          line,
          message:
            `non-npm registry specifier '${value}' (form '${specifierForm}') is forbidden; ` +
            'npm is the only public registry',
        });
        continue;
      }
      const name = dependencyName(value);
      if (!name || declared.has(name)) continue;
      violations.push({
        path: `${packageName}/${relative}`,
        line,
        message: `external import '${value}' is absent from package dependencies or peers`,
      });
    }
  }
  return violations;
}

function pushPackageJsonViolations(
  packageName: string,
  packageJsonPath: string,
  violations: ArtifactViolation[],
): Record<string, unknown> {
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8')) as Record<string, unknown>;
  if (packageJson.type !== 'module') {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json must declare "type": "module"',
    });
  }

  if (typeof packageJson.main === 'string' && packageJson.main.endsWith('.cjs')) {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json main must not point at a CommonJS entry',
    });
  }

  if (!packageJson.exports) {
    violations.push({
      path: `${packageName}/package.json`,
      message: 'package.json must expose an exports map',
    });
  }
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies'] as const) {
    for (const [key, value] of Object.entries(
      (packageJson[section] as Record<string, string>) ?? {},
    )) {
      const input = findNonNpmRegistryInput(key, value);
      if (input === null) continue;
      const detail =
        input.field === 'name'
          ? `name '${key}' has the non-npm registry name form '${input.form}'`
          : `'${key}' declares '${String(value)}' with the non-npm registry value form '${input.form}'`;
      violations.push({
        path: `${packageName}/package.json`,
        message: `non-npm registry dependency in ${section}: ${detail}; npm is the only public registry`,
      });
    }
  }
  return packageJson;
}

type HostPolicy = 'runtime-free' | 'retired-host-free' | 'none';

/**
 * Runtime-free packages: the request-time runtime face always scans strict,
 * confirmed host tooling scans with no host patterns, and everything else
 * stays fail-closed strict. No retained package resolves to 'none' outside
 * the router host-tooling allowlist below: create's packed CLI bars the
 * retired host API only.
 */
function hostPolicyFor(packageName: string, relative: string): HostPolicy {
  if (!RUNTIME_FREE_PACKAGES.has(packageName)) {
    return NODE_FREE_PACKAGES.has(packageName) ? 'retired-host-free' : 'none';
  }
  if (RUNTIME_SURFACE_PATHS[packageName]?.test(relative)) return 'runtime-free';
  if (HOST_TOOLING_PATH_ALLOWLIST[packageName]?.test(relative)) return 'none';
  return 'runtime-free';
}

function scanRuntimeFile(
  root: string,
  path: string,
  packageName: string,
  hostPolicy: HostPolicy,
): ArtifactViolation[] {
  const violations: ArtifactViolation[] = [];
  const relative = path.slice(root.length + 1);

  if (extension(relative) === '.cjs') {
    violations.push({
      path: `${packageName}/${relative}`,
      message: 'CommonJS .cjs artifact is not allowed',
    });
  }

  const text = readFileSync(path, 'utf8');
  const firstCodeLine = text.split('\n').find((l) => l.trim() !== '') ?? '';
  const hostScanAllowed = !firstCodeLine.trim().startsWith('// retired-host-api-free:ignore');
  const lines = stripComments(text).split('\n');
  const hostPatterns =
    hostPolicy === 'runtime-free'
      ? HOST_PATTERNS
      : hostPolicy === 'retired-host-free'
        ? RETIRED_HOST_PATTERNS
        : [];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];

    for (const [pattern, message] of CJS_PATTERNS) {
      if (pattern.test(line)) {
        violations.push({
          path: `${packageName}/${relative}`,
          message,
          line: index + 1,
        });
      }
    }

    if (hostScanAllowed) {
      for (const [pattern, message] of hostPatterns) {
        if (pattern.test(line)) {
          violations.push({
            path: `${packageName}/${relative}`,
            message,
            line: index + 1,
          });
        }
      }
    }
  }

  return violations;
}

export function scanExtractedPackage(packageName: string, packageRoot: string): PackageScanResult {
  const violations: ArtifactViolation[] = [];
  const packageJson = pushPackageJsonViolations(
    packageName,
    `${packageRoot}/package.json`,
    violations,
  );
  violations.push(...manifestImportViolations(packageName, packageRoot, packageJson));

  const forbiddenPaths = FORBIDDEN_LEGACY_PATHS[packageName] ?? [];
  const forbiddenSourcePatterns = FORBIDDEN_LEGACY_SOURCE_PATTERNS[packageName] ?? [];
  const files = new Set<string>();
  for (const entry of readdirSync(packageRoot, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const entryPath = `${entry.parentPath}/${entry.name}`;
    const relative = entryPath.slice(packageRoot.length + 1);
    if (relative.split('/').includes('node_modules')) continue;
    files.add(relative);
    if (isRawTypeScript(relative)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message:
          'raw TypeScript source must not be published; emit JavaScript and declarations only',
      });
    }
    if (forbiddenPaths.includes(relative)) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: 'dead v0.43 residue must not be published (#1273)',
      });
    }
    if (PUBLISH_SURFACE_EXTENSIONS.has(extension(entryPath))) {
      violations.push(
        ...findPublishSurfaceViolations(packageName, relative, readFileSync(entryPath, 'utf8')),
      );
    }
    if (forbiddenSourcePatterns.length > 0 && SOURCE_SCAN_EXTENSIONS.has(extension(entryPath))) {
      const text = stripComments(readFileSync(entryPath, 'utf8'));
      for (const [pattern, message] of forbiddenSourcePatterns) {
        if (pattern.test(text)) {
          violations.push({ path: `${packageName}/${relative}`, message });
        }
      }
    }
    if (
      packageName === '@openelement/router' &&
      relative
        .split('/')
        .some(
          (segment) =>
            segment === '__tests__' || segment === '__fixtures__' || segment === 'fixtures',
        )
    ) {
      violations.push({
        path: `${packageName}/${relative}`,
        message: 'internal test and fixture files must not be published',
      });
    }
    if (!RUNTIME_EXTENSIONS.has(extension(entryPath))) continue;
    violations.push(
      ...scanRuntimeFile(packageRoot, entryPath, packageName, hostPolicyFor(packageName, relative)),
    );
  }

  if (packageName === '@openelement/router') {
    for (const required of ['package.json', 'README.md', 'LICENSE']) {
      if (!files.has(required)) {
        violations.push({
          path: `${packageName}/${required}`,
          message: 'required package metadata is missing',
        });
      }
    }
  }

  // @openelement/ui retired its inline Open Props redistribution (#1504): no
  // upstream declarations or notices may ship. Fail closed on the upstream
  // markers themselves, not on a file list, so any re-entry path (sources,
  // docs, notices, manifest) is caught.
  if (packageName === '@openelement/ui') {
    for (const relative of files) {
      if (!UPSTREAM_RESIDUE_EXTENSIONS.has(extension(relative))) continue;
      const text = readFileSync(`${packageRoot}/${relative}`, 'utf8');
      for (const marker of UPSTREAM_RESIDUE_MARKERS) {
        if (marker.test(text)) {
          violations.push({
            path: `${packageName}/${relative}`,
            message: `retired third-party redistribution marker ${marker} must not ship (#1504)`,
          });
        }
      }
    }
  }

  // Every object-form export that serves JavaScript must serve a matching
  // declaration file: publint/attw catch most of this, but an explicit
  // violation names the subpath instead of burying it in tool output.
  // Pure-CSS asset subpaths (#1518) serve no JavaScript — they ship verbatim
  // for consumer Tailwind @theme builds and carry no types by nature, the
  // same carve-out the pack proof applies (publish-npm.ts). Only .css is
  // exempt; every JS-serving subpath still needs its declarations. This
  // stayed masked while attw threw on the same subpath before the scan ran.
  const exports = (packageJson.exports ?? {}) as Record<string, unknown>;
  const cssSubpaths = new Set(cssExportSubpaths(exports));
  for (const [subpath, conditions] of Object.entries(exports)) {
    if (cssSubpaths.has(subpath)) continue;
    if (!conditions || typeof conditions !== 'object') continue;
    const cond = conditions as Record<string, unknown>;
    const jsTarget = cond.import ?? cond.default;
    if (typeof jsTarget !== 'string') continue;
    const typesTarget = cond.types;
    if (typeof typesTarget !== 'string' || !typesTarget.endsWith('.d.ts')) {
      violations.push({
        path: `${packageName}/package.json`,
        message: `export '${subpath}' must expose a types condition`,
      });
      continue;
    }
    if (!files.has(typesTarget.replace(/^\.\//, ''))) {
      violations.push({
        path: `${packageName}/package.json`,
        message: `export '${subpath}' types target '${typesTarget}' is missing from the tarball`,
      });
    }
  }

  return { packageName, violations };
}

/**
 * Export subpaths whose target is a pure stylesheet (`.css`). The target is
 * either the plain string form or the condition object's `default` fallback —
 * the same discriminator the pack synthesizer uses for verbatim assets
 * (tools/lib/vp-pack.ts isAssetExportTarget) and the manifest proof uses
 * (publish-npm.ts).
 *
 * Why these sit outside attw's domain (#1518): attw resolves every exports
 * subpath as a TypeScript/JavaScript module, and a `.css` target is neither —
 * TypeScript resolution fails under every resolution mode by construction
 * (`./theme.css` reported "Resolution failed" on node16 AND bundler), with
 * nothing to type-check since the file ships verbatim for consumer Tailwind
 * `@theme` builds. Constraint: ONLY `.css` targets are exempt. Every other
 * subpath — JS modules, JSON, anything else — stays under the full check; a
 * non-CSS asset must not borrow this exclusion to hide a real resolution bug.
 */
export function cssExportSubpaths(exports: unknown): string[] {
  if (!exports || typeof exports !== 'object') return [];
  const subpaths: string[] = [];
  for (const [subpath, target] of Object.entries(exports as Record<string, unknown>)) {
    const resolved =
      typeof target === 'string' ? target : (target as Record<string, unknown>)?.default;
    if (typeof resolved === 'string' && resolved.endsWith('.css')) subpaths.push(subpath);
  }
  return subpaths;
}

async function extractTarball(tarball: string): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-artifact-'));
  await runCommand('tar', ['-xzf', tarball, '-C', tmp], undefined);
  return `${tmp}/package`;
}

async function verifyTarball(pkg: PackageInfo): Promise<PackageScanResult> {
  const tarball = tarballPath(pkg);
  await stat(tarball);

  // publint/ATTW are pure-JS verifiers, run through npx at their pinned
  // versions.
  await runCommand('npx', ['--yes', `publint@${PUBLINT_VERSION}`, 'run', tarball, '--strict']);
  // Pure-CSS export subpaths are exempted from attw (cssExportSubpaths above).
  // The flag must trail the tarball positional: --exclude-entrypoints is a
  // commander variadic option that greedily consumes every following argument,
  // so placing it first would swallow the tarball and default the file to ".".
  // Packages without a CSS subpath get the original command shape unchanged.
  await runCommand('npx', [
    '--yes',
    `@arethetypeswrong/cli@${ATTW_VERSION}`,
    '--profile',
    'esm-only',
    tarball,
    ...cssExportSubpaths(pkg.exports).flatMap((subpath) => ['--exclude-entrypoints', subpath]),
  ]);

  const packageRoot = await extractTarball(tarball);
  try {
    let unpackedBytes = 0;
    for (const entry of readdirSync(packageRoot, { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      unpackedBytes += statSync(`${entry.parentPath}/${entry.name}`).size;
    }
    const packedBytes = (await stat(tarball)).size;
    console.log(`[artifact-size] ${pkg.name}: packed=${packedBytes}B unpacked=${unpackedBytes}B`);
    const result = scanExtractedPackage(pkg.name, packageRoot);
    result.violations.push(
      ...findCustomElementsManifestViolations(
        pkg.name,
        packageRoot,
        join(repoRoot, 'packages', 'ui', 'custom-elements.json'),
      ),
    );
    return result;
  } finally {
    await rm(dirname(packageRoot), {
      recursive: true,
    });
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const prepacked = argv.length === 1 && argv[0] === '--prepacked';
  if (argv.length > 0 && !prepacked) {
    throw new Error('Usage: check-package-artifacts.ts [--prepacked]');
  }
  if (!prepacked) {
    await runCommand('pnpm', ['--dir', 'tools/release', 'run', 'pack:dry-run']);
  }

  const packages = releasePublishOrder(await readPackages());
  const results: PackageScanResult[] = [];
  for (const pkg of packages) {
    console.log(`\n[artifact] ${pkg.name}`);
    results.push(await verifyTarball(pkg));
  }

  const violations = results.flatMap((result) => result.violations);
  if (violations.length > 0) {
    console.error('\nPackage artifact violations detected:');
    for (const violation of violations) {
      const line = violation.line ? `:${violation.line}` : '';
      console.error(`  ${violation.path}${line}: ${violation.message}`);
    }
    process.exit(1);
  }

  console.log(`\nPackage artifact checks passed for ${packages.length} packages.`);
}

if (import.meta.main) {
  await main();
}
