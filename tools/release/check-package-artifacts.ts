#!/usr/bin/env node
// esm-boundary:scanner — this file scans for CJS constructs, so it names them.
/**
 * Release gate: verify packed npm artifacts stay ESM-only and keep host APIs
 * out of the runtime-face packages — protocol/element/compiler/router/ui bar
 * Node APIs AND the retired host's API surface, the node-hosted create CLI
 * bars the retired host's API surface only, and every packed module is
 * checked for CJS syntax, undeclared imports, and non-npm registry inputs.
 */

import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { readdirSync, statSync } from 'node:fs';
import { extractTarGz } from '../repo/tarball-inspect.ts';
import { runCommand } from '../lib/process.ts';
import { type PackageInfo, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { assertPackedDryRun } from './packed-dry-run.ts';
import type { PackageScanResult } from './check-package-artifacts-scans.ts';
import { ATTW_VERSION, PUBLINT_VERSION, repoRoot } from './check-package-artifacts-policy.ts';
import {
  cssExportSubpaths,
  findCustomElementsManifestViolations,
  scanExtractedPackage,
} from './check-package-artifacts-scans.ts';

async function extractTarball(tarball: string): Promise<string> {
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-artifact-'));
  // The npm-tarball family has ONE reader (audit S4-09): materialize the
  // shipped member bytes in-process instead of spawning the platform tar.
  await extractTarGz(await readFile(tarball), tmp);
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
  if (argv.length !== 1 || argv[0] !== '--prepacked') {
    throw new Error('Usage: check-package-artifacts.ts --prepacked (run pack:dry-run first)');
  }
  const digest = process.env.OPENELEMENT_PACKED_DRY_RUN_DIGEST;
  if (digest !== undefined) await assertPackedDryRun(repoRoot, digest);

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
