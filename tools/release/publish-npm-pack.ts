/**
 * One package's pack run: the staged vp pack, its coordinator post-processing, and the git-ref/sha256 helpers needed to bind and receipt the tarball.
 */
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { PackageInfo } from '../lib/package-graph.ts';
import { runCommand, runWithOutput } from '../lib/process.ts';
import { formatJson } from '@openelement/element/build-utils';
import { buildDeclarationClosure, packageRootDeclarationIo } from '../lib/declaration-closure.ts';
import { writePackedGeneratedElements } from '../lib/packed-generated-elements.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import {
  createDeterministicTarGz,
  readTreeEntries,
  sha256FileHex,
} from '../lib/deterministic-tar.ts';
import { synthesizedPackedManifest } from '../lib/vp-pack-entries.ts';
import { classifyVpPackLog, notIgnoredFiles, type StagingLock } from '../lib/vp-pack-manifests.ts';
import {
  assembleVpPackageTree,
  prepareVpStagingFiles,
  selectVpStagedPackage,
  type VpSharedStagingWorkspace,
} from '../lib/vp-pack-tree.ts';
import { installVpStagingWorkspace, runVpPack } from '../lib/vp-pack.ts';
import {
  assertOnlyApprovedManifestChanges,
  hashFileTree,
  packageBinArchivePaths,
} from './npm-manifest.ts';
import {
  applyPackageJsonOverrides,
  assertNpmOnly,
  parseNpmSpec,
  publishRange,
} from './npm-manifest-dependencies.ts';
import {
  findAbsoluteFileUrlPayload,
  findRawTypeScriptPayload,
  readPackageSourceManifest,
} from './publish-npm-payload.ts';

export async function packPackage(
  pkg: PackageInfo,
  dependencies: Record<string, string>,
  dependencyMap: ReadonlyMap<string, Record<string, string>>,
  allPackages: PackageInfo[],
  stagingLock: StagingLock,
  sharedStaging?: Pick<VpSharedStagingWorkspace, 'stagingRoot' | 'lock'>,
): Promise<string> {
  const out = tarballPath(pkg);
  const sourceManifest = readPackageSourceManifest(pkg.dir);

  // The staged workspace mirrors the pnpm workspace 1:1: every package is
  // staged and symlinked under node_modules/@openelement/, so cross-package
  // declaration emit resolves types from source exactly like the real
  // workspace, and the shared install carries the union of every member's
  // derived dependencies (the dts generator needs e.g. typescript even when
  // the package being packed does not declare it). The @openelement-scoped
  // registry fork (url-pattern-list) resolves through the install.
  const members = allPackages;
  const staged = sharedStaging
    ? selectVpStagedPackage(sharedStaging, pkg)
    : await prepareVpStagingFiles({
        pkg,
        members,
        dependencyMap,
        lock: stagingLock,
      });
  try {
    if (!sharedStaging) {
      await installVpStagingWorkspace(staged, members);
    }
    console.log(`$ vp pack  # cwd=${staged.packDir}`);
    const vpOutput = await runVpPack(staged);
    // Declared specifiers (deps, peers, the package itself) may stay external
    // unresolved — including their deep subpaths (e.g. `lit/static-html.js`
    // under the declared peer `lit`); anything else failing to resolve is a
    // payload regression.
    const allowedUnresolved = new Set([
      pkg.name,
      ...Object.keys(dependencies),
      ...Object.keys(sourceManifest.peerDependencies ?? {}),
    ]);
    const allowedUnresolvedBase = (specifier: string): boolean => {
      if (allowedUnresolved.has(specifier)) return true;
      const base = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : specifier.split('/')[0];
      return allowedUnresolved.has(base);
    };
    const summary = classifyVpPackLog(vpOutput, {
      has: (specifier: string) => allowedUnresolvedBase(specifier),
    });
    if (summary.errors.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: vp pack errors (repo-fixable, failing closed):\n${summary.errors.join(
          '\n',
        )}`,
      );
    }
    if (summary.disallowedUnresolved.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: vp pack could not resolve specifiers the published manifest ` +
          `does not declare (failing closed):\n${summary.disallowedUnresolved.join('\n')}`,
      );
    }
    if (summary.unexpectedWarnings.length > 0) {
      throw new Error(
        `[npm] ${pkg.name}: vp pack unexpected warnings (repo-fixable, failing closed):\n${summary.unexpectedWarnings.join(
          '\n',
        )}`,
      );
    }

    const tmp = await mkdtemp(join(tmpdir(), 'pack-'));
    const tarEnv = { COPYFILE_DISABLE: '1' };
    try {
      // Assemble the raw package tree: vp dist under src/, publish-scoped
      // non-module payload files, and the synthesized manifest that preserves
      // the published exports shape (types+import+default over src/*.js).
      const pkgRoot = `${tmp}/package`;
      mkdirSync(pkgRoot);
      assembleVpPackageTree({
        pkg,
        stagedPackDir: staged.packDir,
        distDir: staged.distDir,
        outDir: pkgRoot,
        manifest: synthesizedPackedManifest(pkg),
        notIgnored: await notIgnoredFiles(pkg.dir),
        publishInclude: sourceManifest.publish?.include ?? [],
        publishExclude: sourceManifest.publish?.exclude ?? [],
      });
      await writePackedGeneratedElements(pkg, pkgRoot);
      const pkgJsonPath = `${pkgRoot}/package.json`;
      const rawManifest = await hashFileTree(tmp);
      const rawPackageJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as Record<
        string,
        unknown
      >;
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
      const rawPayload = findRawTypeScriptPayload(pkgRoot);
      if (rawPayload.length > 0) {
        throw new Error(
          `[npm] ${pkg.name}: raw TypeScript in tarball (fix publish input, never silently strip):\n${rawPayload.join(
            '\n',
          )}`,
        );
      }
      const absoluteUrls = findAbsoluteFileUrlPayload(pkgRoot);
      if (absoluteUrls.length > 0) {
        throw new Error(
          `[npm] ${pkg.name}: packed modules embed absolute file:// URLs (failing closed):\n${absoluteUrls.join(
            '\n',
          )}`,
        );
      }
      applyPackageJsonOverrides(pkg, pkgJson);
      for (const [name, value] of Object.entries(sourceManifest.peerDependencies ?? {})) {
        // The shared npm-only policy validates the peer PAIR (name and range)
        // before the parser sees the synthesized specifier, so a peer whose
        // name or range carries a non-npm spelling reports that half instead
        // of a generic parse failure.
        assertNpmOnly(name, value, `${pkg.name} peerDependencies`);
        // Plain package.json ranges; validated and normalized through the
        // same parser the published derivation uses.
        const parsed = parseNpmSpec(`npm:${name}@${value}`, `${pkg.name} peer dependency`);
        if (!parsed) {
          throw new Error(`Invalid npm peer dependency ${name}=${value}`);
        }
        pkgJson.peerDependencies = {
          ...pkgJson.peerDependencies,
          [name]: publishRange(parsed),
        };
      }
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
      const declarationGraph = buildDeclarationClosure(
        typeRoots,
        packageRootDeclarationIo(pkgRoot),
      );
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
          `unresolvedExternals=${summary.unresolvedImports.length}`,
      );
      writeFileSync(pkgJsonPath, formatJson(pkgJson));
      // Repack proof: only approved manifest fields may differ from the raw
      // pack output; every JS/declaration byte is identical.
      const finalManifest = await hashFileTree(tmp);
      assertOnlyApprovedManifestChanges(rawManifest, finalManifest, rawPackageJson, pkgJson);
      const archive = await createDeterministicTarGz(readTreeEntries(tmp), {
        executablePaths: packageBinArchivePaths(pkgJson),
      });
      await writeFile(out, archive);
      // Shipped-archive proof: re-extract the final tarball and confirm every
      // member matches the verified tree (catches any writer defect).
      const verifyDir = await mkdtemp(join(tmpdir(), 'pack-verify-'));
      try {
        await runCommand('tar', ['-xzf', out, '-C', verifyDir], { env: tarEnv });
        const shippedManifest = await hashFileTree(verifyDir);
        if (JSON.stringify(shippedManifest) !== JSON.stringify(finalManifest)) {
          throw new Error(
            '[npm] final tarball content drifted from the verified package tree (failing closed).',
          );
        }
      } finally {
        await rm(verifyDir, { recursive: true });
      }
    } finally {
      await rm(tmp, { recursive: true });
    }
  } finally {
    await staged.cleanup();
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
