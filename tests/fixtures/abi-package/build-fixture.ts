/**
 * C2 staging: build the fixture component package `@acme/leaf-kit` from its
 * AUTHORED sources with the supported producer entry
 * (`@openelement/compiler/package`, ADR-0187), then pack its tarball.
 *
 * The fixture no longer hand-stages anything: `build-fixture.ts` is a thin
 * wrapper around the producer (`buildComponentPackage`) plus the `npm pack` step
 * the producer deliberately does not own. The authored input is
 * `leaf-kit/package.json` (the `exports` map IS the identity rule) +
 * `leaf-kit/src/*.tsx` (typed props, side-effect `.css` imports) +
 * `leaf-kit/tsconfig.json` (declaration emit).
 *
 * Published form (what the tarball contains):
 *
 *   package.json          generated exports ./leaf, ./badge, ./manifest,
 *                         ./leaf.css, ./badge.css, ./styles/*.css;
 *                         files: dist, styles; exact element/protocol peers
 *   dist/leaf.js          the compiled recipe module (content-only, frozen entry)
 *   dist/leaf.d.ts        the EMITTED declarations (no hand-written file)
 *   dist/manifest.js      COMPILED JS exporting `componentManifest`
 *   dist/manifest.d.ts    the manifest declaration
 *   styles/leaf.css       the declared sheet (must ship; the host resolves it)
 *
 * No `.tsx` ships in the tarball. The producer's own staged-tree guard and the
 * shipped consumer validator run before this wrapper sees the directory.
 */

import { spawnCommandSync } from '../../../tools/repo/node-command.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildComponentPackage } from '../../../packages/compiler/src/package.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const LEAF_KIT_DIR = join(FIXTURE_DIR, 'leaf-kit');
const PACKAGE_NAME = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';

export interface StagedFixturePackage {
  readonly packageRoot: string;
  readonly tarball: string;
  readonly tarballSha256: string;
  readonly tarballFiles: readonly string[];
  readonly manifest: {
    readonly schemaVersion: number;
    readonly abiVersion: number;
    readonly packageName: string;
    readonly packageVersion: string;
    readonly runtime: { readonly package: string; readonly version: string };
    readonly components: ReadonlyArray<{
      readonly module: string;
      readonly export: string;
      readonly entry: string;
      readonly phases: readonly string[];
      readonly source: string;
      readonly styles: readonly string[];
      readonly classCandidates: readonly string[];
    }>;
  };
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function tarballFiles(tarball: string): string[] {
  // Cross-platform subprocesses: on Windows npm/tar are .cmd/.exe shims that a
  // raw CreateProcess spawn cannot always resolve, so both go through the
  // repo's win32-aware helper (the Windows ABI gate failed with
  // `spawnSync npm ENOENT` from the raw spawns this replaces).
  const tar = spawnCommandSync('tar', { args: ['-tzf', tarball], stdin: 'null' });
  const listing = new TextDecoder().decode(tar.stdout);
  // Windows tar emits CRLF; a bare '\n' split leaves a trailing '\r' on every
  // entry, so `dist/leaf.js\r` never matches the expected `dist/leaf.js` and
  // the Windows ABI gate failed with 'the fixture tarball misses dist/leaf.js'.
  return listing
    .split(/\r?\n/)
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^package\//, ''))
    .filter((line) => !line.endsWith('/'));
}

/**
 * Stage the fixture package under `outputDir` and pack its tarball there.
 * Deterministic outputs for one author input: the metadata rows are produced by
 * the producer from the compiler's own return values, never hand-typed here.
 */
export function buildFixturePackage(outputDir: string): StagedFixturePackage {
  const packageRoot = join(outputDir, 'leaf-kit');
  rmSync(packageRoot, { recursive: true, force: true });
  const built = buildComponentPackage({ root: LEAF_KIT_DIR, outDir: packageRoot });
  if (
    built.packageJson['name'] !== PACKAGE_NAME ||
    built.packageJson['version'] !== PACKAGE_VERSION
  ) {
    throw new Error(
      `the producer generated ${String(built.packageJson['name'])}@${String(built.packageJson['version'])}, ` +
        `expected ${PACKAGE_NAME}@${PACKAGE_VERSION}`,
    );
  }
  const npmPack = spawnCommandSync('npm', {
    args: ['pack', '--pack-destination', outputDir],
    cwd: packageRoot,
    stdin: 'null',
    timeoutMs: 5 * 60_000,
  });
  if (!npmPack.success) {
    const decoder = new TextDecoder();
    throw new Error(
      `npm pack failed (${npmPack.code}):
${decoder.decode(npmPack.stdout)}
${decoder.decode(npmPack.stderr)}`,
    );
  }
  const tarball = join(
    outputDir,
    `${PACKAGE_NAME.replace('@', '').replace('/', '-')}-${PACKAGE_VERSION}.tgz`,
  );
  const files = tarballFiles(tarball);
  if (
    files.some((file) => file.endsWith('.tsx') || (file.endsWith('.ts') && !file.endsWith('.d.ts')))
  ) {
    throw new Error(`the fixture tarball ships raw TypeScript: ${files.join(', ')}`);
  }
  for (const required of [
    'dist/leaf.js',
    'dist/leaf.d.ts',
    'dist/badge.js',
    'dist/badge.d.ts',
    'dist/manifest.js',
    'dist/manifest.d.ts',
    'styles/leaf.css',
    'styles/badge.css',
    'styles/z-base.css',
    'package.json',
  ]) {
    if (!files.includes(required)) throw new Error(`the fixture tarball misses ${required}`);
  }
  const manifest = built.componentManifest;
  return {
    packageRoot,
    tarball,
    tarballSha256: sha256(tarball),
    tarballFiles: files,
    manifest: {
      schemaVersion: manifest.schemaVersion,
      abiVersion: manifest.abiVersion,
      packageName: manifest.packageName,
      packageVersion: manifest.packageVersion,
      runtime: { package: manifest.runtime.package, version: manifest.runtime.version },
      components: manifest.components.map((row) => ({
        module: row.module,
        export: row.export,
        entry: row.entry,
        phases: [...row.phases],
        source: row.source ?? '',
        styles: [...(row.styles ?? [])],
        classCandidates: [...(row.classCandidates ?? [])],
      })),
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outputDir = resolve(process.argv[2] ?? join(FIXTURE_DIR, '.staged'));
  mkdirSync(outputDir, { recursive: true });
  const staged = buildFixturePackage(outputDir);
  console.log(
    `PASS fixture package — ${staged.manifest.components.length} component rows, ` +
      `${staged.tarballFiles.length} tarball entries, sha256 ${staged.tarballSha256}`,
  );
  console.log(staged.tarball);
}
