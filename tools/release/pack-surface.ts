/**
 * Release gate for the packed npm facade (#1412). It inspects the actual
 * archive for metadata parity, bin targets, documented exports and honest
 * side-effect declarations.
 */
import { readFile } from 'node:fs/promises';
import { type PackageInfo, readPackages, releasePublishOrder } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { parseTarGz } from '../repo/tarball-inspect.ts';
import {
  type PackSurfaceViolation,
  decodeText,
  scanPackedPackage,
  verifyManual,
} from './pack-surface-scan.ts';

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
  verifyManual((path) => files.get('package/' + path));
  return scanPackedPackage(pkg.name, files);
}

async function main(): Promise<void> {
  const packages = releasePublishOrder(await readPackages());
  const violations: PackSurfaceViolation[] = [];
  for (const pkg of packages) {
    violations.push(...(await scanTarball(pkg)));
  }
  if (violations.length > 0) {
    console.error('\nPacked facade violations detected (#1412):');
    for (const { packageName, path, message } of violations) {
      console.error(`  ${packageName}/${path}: ${message}`);
    }
    process.exit(1);
  }
  console.log(
    `Packed facade check passed (${packages.length} packages: metadata, exports, bin and side-effects verified).`,
  );
}

if (import.meta.main) await main();
