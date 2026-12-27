#!/usr/bin/env node
/**
 * Release gate: verify packed npm tarballs are ESM-only, declare their
 * metadata and entries correctly, keep host APIs out of runtime packages, and
 * pass the upstream publint + arethetypeswrong checks at replayed versions.
 */
import { resolve } from 'node:path';
import { decodeText, scanPackedPackage, verifyManual } from './pack-surface-scan.ts';
import { runCommand } from '../lib/node-command.ts';
import {
  type PackageInfo,
  readPackages,
  releasePublishOrder,
  tarballPath,
} from '../lib/package-graph.ts';
import { assertPackedDryRun, readPackedArchive } from './publish-npm-candidate.ts';
import { isMainModule } from '../lib/is-main-module.ts';

const repoRoot = resolve(import.meta.dirname!, '../..');
const PUBLINT_VERSION = '0.3.21';
const ATTW_VERSION = '0.18.4';

/** Pure-CSS export subpaths are not JS modules, so attw cannot resolve them. */
function cssExportSubpaths(exports: unknown): string[] {
  if (!exports || typeof exports !== 'object') return [];
  const subpaths: string[] = [];
  for (const [subpath, target] of Object.entries(exports as Record<string, unknown>)) {
    const resolved =
      typeof target === 'string' ? target : (target as Record<string, unknown>)?.default;
    if (typeof resolved === 'string' && resolved.endsWith('.css')) subpaths.push(subpath);
  }
  return subpaths;
}

async function verifyTarball(pkg: PackageInfo, surfaceOnly: boolean) {
  const tarball = tarballPath(pkg);
  const { members, packedBytes } = await readPackedArchive(pkg);
  const files = new Map<string, string>();
  let unpackedBytes = 0;
  for (const [path, data] of members) {
    unpackedBytes += data.byteLength;
    const text = decodeText(data);
    if (text !== null) files.set('package/' + path, text);
  }
  verifyManual((path) => files.get('package/' + path));
  const violations = scanPackedPackage(pkg.name, files);
  if (surfaceOnly) return { packageName: pkg.name, violations };

  await runCommand('npx', ['--yes', `publint@${PUBLINT_VERSION}`, 'run', tarball, '--strict']);
  await runCommand('npx', [
    '--yes',
    `@arethetypeswrong/cli@${ATTW_VERSION}`,
    '--profile',
    'esm-only',
    tarball,
    ...cssExportSubpaths(pkg.exports).flatMap((subpath) => ['--exclude-entrypoints', subpath]),
  ]);
  console.log(`[artifact-size] ${pkg.name}: packed=${packedBytes}B unpacked=${unpackedBytes}B`);
  return { packageName: pkg.name, violations };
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
  const results = [];
  for (const pkg of packages) {
    console.log(`\n[artifact] ${pkg.name}`);
    results.push(await verifyTarball(pkg, surfaceOnly));
  }

  const violations = results.flatMap((result) => result.violations);
  if (violations.length > 0) {
    console.error('\nPackage artifact violations detected:');
    for (const violation of violations) {
      console.error(`  ${violation.path}: ${violation.message}`);
    }
    process.exit(1);
  }
  console.log(
    `\n${surfaceOnly ? 'Pack surface' : 'Package artifact'} checks passed for ${packages.length} packages.`,
  );
}

if (isMainModule(import.meta)) await main();
