#!/usr/bin/env node
// esm-boundary:scanner — this file scans for CJS constructs, so it names them.
/**
 * Release gate: verify packed npm artifacts stay ESM-only and keep host APIs
 * out of the runtime-face packages — protocol/element/compiler/router/ui bar
 * Node APIs AND non-Node host APIs, the node-hosted create CLI
 * bars non-Node host APIs only, and every packed module is
 * checked for CJS syntax, undeclared imports, and non-npm registry inputs.
 */

import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { decodeText, scanPackedPackage, verifyManual } from './pack-surface-scan.ts';
import { extractTarGz, parseTarGz } from '../lib/tarball-inspect.ts';
import { runCommand } from '../lib/node-command.ts';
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

async function verifyTarball(pkg: PackageInfo, surfaceOnly: boolean): Promise<PackageScanResult> {
  const tarball = tarballPath(pkg);
  const bytes = await readFile(tarball);
  const files = new Map<string, string>();
  let unpackedBytes = 0;
  function collect(path: string, data: Uint8Array) {
    unpackedBytes += data.byteLength;
    const text = decodeText(data);
    if (text !== null) files.set(path, text);
  }
  function surface() {
    verifyManual((path) => files.get('package/' + path));
    return scanPackedPackage(pkg.name, files);
  }
  if (surfaceOnly) {
    for (const entry of await parseTarGz(bytes))
      if (entry.type === 'file') collect(entry.path, entry.data);
    return { packageName: pkg.name, violations: surface() };
  }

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

  const temp = await mkdtemp(join(tmpdir(), 'openelement-artifact-'));
  try {
    await extractTarGz(bytes, temp, collect);
    const packageRoot = join(temp, 'package');
    console.log(
      `[artifact-size] ${pkg.name}: packed=${bytes.byteLength}B unpacked=${unpackedBytes}B`,
    );
    const result = scanExtractedPackage(pkg.name, packageRoot);
    result.violations.push(
      ...surface(),
      ...findCustomElementsManifestViolations(
        pkg.name,
        packageRoot,
        join(repoRoot, 'packages', 'ui', 'custom-elements.json'),
      ),
    );
    return result;
  } finally {
    await rm(temp, {
      recursive: true,
    });
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const surfaceOnly = argv[0] === '--surface-only';
  if (argv.length !== 1 || (!surfaceOnly && argv[0] !== '--prepacked')) {
    throw new Error(
      'Usage: check-package-artifacts.ts --prepacked | --surface-only (run pack:dry-run first)',
    );
  }
  const digest = process.env.OPENELEMENT_PACKED_DRY_RUN_DIGEST;
  if (digest !== undefined) await assertPackedDryRun(repoRoot, digest);

  const packages = releasePublishOrder(await readPackages());
  const results: PackageScanResult[] = [];
  for (const pkg of packages) {
    console.log(`\n[artifact] ${pkg.name}`);
    results.push(await verifyTarball(pkg, surfaceOnly));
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

  console.log(
    `\n${surfaceOnly ? 'Pack surface' : 'Package artifact'} checks passed for ${packages.length} packages.`,
  );
}

if (import.meta.main) {
  await main();
}
