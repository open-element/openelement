/**
 * One package's pack run: the staged vp pack, its coordinator post-processing, and the git-ref/sha256 helpers needed to bind and receipt the tarball.
 */
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { PackageInfo } from '../lib/package-graph.ts';
import { runWithOutput } from '../lib/process.ts';
import { formatJson } from '@openelement/element/build-utils';
import { buildDeclarationClosure, packageRootDeclarationIo } from '../lib/declaration-closure.ts';
import { writePackedGeneratedElements } from '../lib/packed-generated-elements.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import {
  createDeterministicTarGz,
  readTreeEntries,
  sha256FileHex,
} from '../lib/deterministic-tar.ts';
// The npm-tarball family has ONE reader (audit S4-09); the shipped-archive
// proof reads the final bytes through it instead of re-extracting with tar.
import { tarGzFileManifest } from '../repo/tarball-inspect.ts';
import { synthesizedPackedManifest } from '../lib/vp-pack-entries.ts';
import { assembleVpPackageTree, notIgnoredFiles } from '../lib/vp-pack-tree.ts';
import { buildVpPackageDist } from '../lib/vp-pack.ts';
import {
  assertOnlyApprovedManifestChanges,
  hashFileTree,
  packageBinArchivePaths,
  packedMetadata,
} from './npm-manifest.ts';
import { validRange } from 'semver';
import { applyPackageJsonOverrides, assertNpmOnly } from './npm-manifest-dependencies.ts';
import {
  findAbsoluteFileUrlPayload,
  findRawTypeScriptPayload,
  readPackageSourceManifest,
} from './publish-npm-payload.ts';

export async function packPackage(
  pkg: PackageInfo,
  dependencies: Record<string, string>,
): Promise<string> {
  const out = tarballPath(pkg);
  const sourceManifest = readPackageSourceManifest(pkg.dir);

  const workDir = await mkdtemp(join(tmpdir(), 'pack-'));
  const distDir = `${workDir}/dist`;
  const archiveRoot = `${workDir}/archive`;
  try {
    console.log(`$ oxc-pack ${pkg.name}  # cwd=${pkg.dir}`);
    const packResult = await buildVpPackageDist({
      pkg,
      outDir: distDir,
      dependencies,
      peerDependencies: sourceManifest.peerDependencies ?? {},
    });

    // Assemble the raw package tree: emitted dist under src/, publish-scoped
    // non-module payload files from pkg.dir, and the synthesized manifest that
    // preserves the published exports shape (types+import+default over src/*.js).
    const pkgRoot = `${archiveRoot}/package`;
    mkdirSync(pkgRoot, { recursive: true });
    const manifest = synthesizedPackedManifest(pkg);
    Object.assign(manifest.exports as object, { './agent-docs.json': './agent-docs.json' });
    assembleVpPackageTree({
      pkg,
      sourceDir: pkg.dir,
      distDir,
      outDir: pkgRoot,
      manifest,
      notIgnored: await notIgnoredFiles(pkg.dir),
      publishInclude: sourceManifest.publish?.include ?? [],
      publishExclude: sourceManifest.publish?.exclude ?? [],
    });
    await writePackedGeneratedElements(pkg, pkgRoot);
    const { stageManual } = await import(new URL('../../oros/stage.js', import.meta.url).href);
    await stageManual(pkgRoot, { ...manifest, ...packedMetadata(pkg.name) });
    const pkgJsonPath = `${pkgRoot}/package.json`;
    const rawManifest = await hashFileTree(archiveRoot);
    const rawPackageJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as Record<string, unknown>;
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    const files = Object.keys(rawManifest)
      .filter((path) => path.startsWith('package/'))
      .map((path) => path.slice('package/'.length));
    const rawPayload = findRawTypeScriptPayload(files);
    if (rawPayload.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: raw TypeScript in tarball (fix publish input, never silently strip):\n${rawPayload.join(
          '\n',
        )}`,
      );
    }
    const absoluteUrls = findAbsoluteFileUrlPayload(pkgRoot, files);
    if (absoluteUrls.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: packed modules embed absolute file:// URLs (failing closed):\n${absoluteUrls.join(
          '\n',
        )}`,
      );
    }
    applyPackageJsonOverrides(pkg, pkgJson);
    for (const [name, value] of Object.entries(sourceManifest.peerDependencies ?? {})) {
      // Peer ranges belong to the host contract. Rebuilding them from a
      // dependency version can turn an open minimum into a major-version cap.
      assertNpmOnly(name, value, `${pkg.name} peerDependencies`);
      if (!value.trim() || !validRange(value)) {
        throw new Error(`Invalid npm peer dependency ${name}=${value}`);
      }
    }
    pkgJson.peerDependencies = { ...pkgJson.peerDependencies, ...sourceManifest.peerDependencies };
    pkgJson.peerDependenciesMeta = {
      ...pkgJson.peerDependenciesMeta,
      ...sourceManifest.peerDependenciesMeta,
    };
    pkgJson.dependencies = {
      ...dependencies,
      ...(pkgJson.dependencies ?? {}),
    };
    // Keep the two products independently installable. Route Mode does not
    // install Element; framework consumers opt into Element explicitly.
    // Standalone Element authors likewise install Vite tooling without Router.
    const optionalWorkspacePeers =
      pkg.name === '@openelement/router' ? ['@openelement/element'] : [];
    for (const name of optionalWorkspacePeers) {
      const version = pkgJson.dependencies[name];
      if (version) {
        delete pkgJson.dependencies[name];
        pkgJson.peerDependencies = {
          ...pkgJson.peerDependencies,
          [name]: version,
        };
        pkgJson.peerDependenciesMeta = {
          ...pkgJson.peerDependenciesMeta,
          [name]: { optional: true },
        };
      }
    }
    for (const [name, metadata] of Object.entries(pkgJson.peerDependenciesMeta ?? {})) {
      if ((metadata as { optional?: boolean }).optional) {
        delete pkgJson.dependencies[name];
      }
    }
    // Declaration integrity proof: every public types target exists and the
    // relative declaration edges close inside the package root. Verbatim
    // asset exports (e.g. @openelement/ui's ./theme.css — the C2 @theme
    // source) carry no types by nature; the proof checks the asset file
    // exists instead and keeps them out of the declaration graph.
    const packedExports = (pkgJson.exports ?? {}) as Record<string, unknown>;
    const typeRoots: string[] = [];
    let publicDeclarations = 0;
    for (const [subpath, conditions] of Object.entries(packedExports)) {
      if (subpath === './agent-docs.json' && conditions === subpath) {
        await stat(join(pkgRoot, subpath));
        continue;
      }
      const types = (conditions as { types?: unknown } | null)?.types;
      if (typeof types !== 'string' || !types.startsWith('./')) {
        const defaultTarget = (conditions as { default?: unknown } | null)?.default;
        const isVerbatimAsset =
          typeof defaultTarget === 'string' &&
          defaultTarget.startsWith('./') &&
          !/\.(?:js|mjs|cjs)$/.test(defaultTarget);
        if (!isVerbatimAsset) {
          throw new Error(
            `[npm] ${pkg.name}: export '${subpath}' has no native types condition (failing closed).` +
              `\npacked conditions: ${JSON.stringify(conditions)}`,
          );
        }
        try {
          await stat(`${pkgRoot}/${defaultTarget.slice(2)}`);
        } catch {
          throw new Error(
            `[npm] ${pkg.name}: export '${subpath}' asset file missing at ${defaultTarget} (failing closed).`,
          );
        }
        continue;
      }
      try {
        await stat(`${pkgRoot}/${types.slice(2)}`);
      } catch {
        throw new Error(
          `[npm] ${pkg.name}: export '${subpath}' types file missing at ${types} (failing closed).`,
        );
      }
      typeRoots.push(types.slice(2));
      publicDeclarations++;
    }
    const declarationGraph = buildDeclarationClosure(typeRoots, packageRootDeclarationIo(pkgRoot));
    if (declarationGraph.escaped.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: public declaration edges escape the package root (failing closed):\n${declarationGraph.escaped
          .map((edge) => `${edge.from} -> ${edge.specifier}`)
          .join('\n')}`,
      );
    }
    if (declarationGraph.missing.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: public declarations reference missing declaration files (failing closed):\n${declarationGraph.missing
          .map((edge) => `${edge.from} -> ${edge.specifier}`)
          .join('\n')}`,
      );
    }
    // Per-package pack summary in the evidence contract format: the
    // candidate evidence recorder parses exactly this line out of the
    // publish:npm:dry-run log and requires one per package
    // (tools/repo/candidate-evidence-record.ts). Both zero fields are
    // genuinely zero here — errors and unexpectedWarnings throw above —
    // and knownUpstreamPrivateWarnings is 0 because the deno-pack
    // known-upstream classifier retired with the A1 swap (vp warnings all
    // fail closed). unresolvedExternals trails as log-only context.
    console.log(
      `[npm] ${pkg.name}: pack diagnostics ` +
        `errors=0 unexpectedWarnings=0 knownUpstreamPrivateWarnings=0 ` +
        `publicDeclarations=${publicDeclarations} declarationClosure=${declarationGraph.reached.length} ` +
        `unresolvedExternals=${packResult.externalImports.size}`,
    );
    writeFileSync(pkgJsonPath, formatJson(pkgJson));
    // Repack proof: only approved manifest fields may differ from the raw
    // pack output; every JS/declaration byte is identical.
    const finalManifest = await hashFileTree(archiveRoot);
    assertOnlyApprovedManifestChanges(rawManifest, finalManifest, rawPackageJson, pkgJson);
    const archive = await createDeterministicTarGz(readTreeEntries(archiveRoot), {
      executablePaths: packageBinArchivePaths(pkgJson),
    });
    await writeFile(out, archive);
    // Shipped-archive proof: read the final tarball's member bytes through
    // the npm-tarball reader and confirm every member matches the verified
    // tree (catches any writer defect). `tar` is not a second opinion here:
    // one engine answers what the shipped bytes are.
    const shippedManifest = await tarGzFileManifest(await readFile(out));
    if (JSON.stringify(shippedManifest) !== JSON.stringify(finalManifest)) {
      throw new Error(
        '[npm] final tarball content drifted from the verified package tree (failing closed).',
      );
    }
  } finally {
    await rm(workDir, { recursive: true });
  }

  return out;
}

export async function gitRef(ref: string): Promise<string> {
  const result = await runWithOutput('git', ['rev-parse', ref]);
  if (!result.success) throw new Error(`git rev-parse ${ref} failed: ${result.stderr}`);
  return result.stdout.trim();
}

export async function sha256File(path: string): Promise<string> {
  return `sha256:${await sha256FileHex(path)}`;
}
