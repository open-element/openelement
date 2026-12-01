/**
 * Release gate: the packed npm facade (#1412).
 *
 * `vp pack` produces the artifact; tools/release/npm-manifest.ts owns the
 * metadata the coordinator writes into it. This check reads the REAL tarball
 * bytes (run tools/release#pack:dry-run first) and fails closed on five
 * things a consumer would otherwise see:
 *
 *   1. facade metadata (`homepage`, `keywords`, `engines`, `sideEffects`,
 *      `bin`, `customElements`) missing or diverging from packedMetadata();
 *   2. repository-internal references in shipped text — a repo directory path
 *      (`packages/`, `tools/`, `www/`, `apps/`, `tests/`, `benchmarks/`,
 *      `docs/`) or a decision-record citation. The tarball is the only
 *      documentation a consumer can read; a path they cannot open is noise,
 *      and an ADR id is maintainer vocabulary. These are ADVISORY: they are
 *      reported on every run but do not block a PR push. Only the consumer
 *      contracts below (metadata, export subpaths, bin targets, side-effect
 *      truthfulness) are BLOCKING. A prose wording in a JSDoc comment is not
 *      the same class of defect as a package a consumer cannot install; the
 *      #1708 CI run is the evidence — two ADR tokens in a correct comment
 *      stopped the entire pack job, while the local gate scanned a stale
 *      tarball and stayed green. Severity lives on the violation, not on a
 *      per-invocation flag, so the same rule cannot be green in one job and
 *      red in another;
 *   3. a packed export subpath that the shipped README never names;
 *   4. a module-scope write to a well-known global in a package declared
 *      `sideEffects: false`, which would make the tree-shaking claim false;
 *   5. a module-scope install call (`installX(...)`) in a package declared
 *      `sideEffects: false` without naming that module — the install can be
 *      removed along with the bare import that reaches it, without changing
 *      what the artifact looks like. This is the #1425 class: the default
 *      entry's claim-executor install was declared tree-shakeable, so consumer
 *      bundles shipped without it and island hydration threw at runtime.
 *
 * Bytes are parsed in-process with the repository's standards-only tar reader
 * (tools/repo/tarball-inspect.ts), so the check inspects exactly what npm
 * installs and spawns nothing.
 */

import { readFile } from 'node:fs/promises';
import { type PackageInfo, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { parseTarGz } from '../repo/tarball-inspect.ts';
import type { PackSurfaceViolation } from './pack-surface-patterns.ts';
import {
  decodeText,
  findModuleScopeGlobalWrites,
  partitionViolations,
  scanPackedPackage,
} from './pack-surface-scan.ts';

export { findModuleScopeGlobalWrites };

/** Scan the shipped bytes of one packed tarball. */
async function scanTarball(pkg: PackageInfo): Promise<PackSurfaceViolation[]> {
  const tarball = tarballPath(pkg);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(tarball);
  } catch {
    throw new Error(
      `${tarball} is missing — run \`pnpm --dir tools/release run pack:dry-run\` first`,
    );
  }
  const files = new Map<string, string>();
  for (const entry of await parseTarGz(bytes)) {
    if (entry.type !== 'file') continue;
    const text = decodeText(entry.data);
    if (text !== null) files.set(entry.path, text);
  }
  console.log(`[pack-surface] ${pkg.name}: ${files.size} text member(s) scanned`);
  return scanPackedPackage(pkg.name, files);
}

function formatViolation(violation: PackSurfaceViolation): string {
  const line = violation.line ? `:${violation.line}` : '';
  return `  ${violation.packageName}/${violation.path}${line}: ${violation.message}`;
}

async function main(): Promise<void> {
  const packages = releasePublishOrder(await readPackages());
  const violations: PackSurfaceViolation[] = [];
  for (const pkg of packages) {
    violations.push(...(await scanTarball(pkg)));
  }
  const { blocking, advisory } = partitionViolations(violations);

  // Advisory findings stay visible on every run (a stale repo path or an ADR
  // id is still worth fixing) but must not stop a PR. Only a consumer-facing
  // contract violation exits non-zero.
  if (advisory.length > 0) {
    console.warn(`\nPacked facade advisories (#1412, non-blocking, ${advisory.length}):`);
    for (const violation of advisory) console.warn(formatViolation(violation));
  }
  if (blocking.length > 0) {
    console.error('\nPacked facade violations detected (#1412):');
    for (const violation of blocking) console.error(formatViolation(violation));
    process.exit(1);
  }
  console.log(
    `Packed facade check passed (${packages.length} packages: metadata, exports, bin and side-effects verified; ${advisory.length} advisory finding(s)).`,
  );
}

if (import.meta.main) await main();
