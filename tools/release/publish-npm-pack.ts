/**
 * One package's pack run: the staged vp pack, its coordinator post-processing, and the git-ref/sha256 helpers needed to bind and receipt the tarball.
 */
import { join, posix } from 'node:path';
import { tmpdir } from 'node:os';
import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import ts from 'typescript';
import { type PackageInfo, tarballPath } from '../lib/package-graph.ts';
import { runWithOutput } from '../lib/node-command.ts';
import { formatJson } from '@openelement/element/internal/build-utils';
import { buildDeclarationClosure, packageRootDeclarationIo } from '../lib/declaration-closure.ts';
import { writePackedGeneratedElements } from '../lib/packed-generated-elements.ts';
import { parseTypeScript } from '../lib/typescript-ast.ts';
import {
  createDeterministicTarGz,
  readTreeEntries,
  sha256FileHex,
  sha256HexSync,
} from '../lib/deterministic-tar.ts';
// The npm-tarball family has ONE reader (audit S4-09); the shipped-archive
// proof reads the final bytes through it instead of re-extracting with tar.
import { tarGzFileManifest } from '../lib/tarball-inspect.ts';
import { PACKAGED_MANUAL_EXPORT } from '../lib/release-roster.ts';
import { synthesizedPackedManifest } from '../lib/vp-pack-entries.ts';
import { assembleVpPackageTree, notIgnoredFiles, buildVpPackageDist } from '../lib/vp-pack.ts';
import {
  assertOnlyApprovedManifestChanges,
  packageBinArchivePaths,
  packedMetadata,
} from './npm-manifest.ts';
import { validRange } from 'semver';
import { applyPackageJsonOverrides, assertNpmOnly } from './npm-manifest-dependencies.ts';
import {
  embedPrivatePackages,
  isPrivateInlinePackage,
  privateInlineExports,
  rewritePrivateSpecifiers,
} from '../lib/packed-private-inline.ts';
/**
 * Fail-closed raw-TypeScript guard: npm consumers must receive emitted
 * JavaScript and declarations only. Every known unimported source (element
 * provenance markers) is excluded from the pack input by the `!` entries of
 * the package's `files` allowlist — `readPackageSourceManifest` derives the
 * pack include/exclude pair from `files`, and package.json `publish` has no
 * consumer (M4-02) — so any `.ts`/`.tsx` surviving in the extracted tarball is
 * a pack-input regression: packPackage throws instead of silently deleting it.
 * Create templates use the `.tmpl` suffix so they remain payload data.
 */
export function findRawTypeScriptPayload(files: readonly string[]): string[] {
  return files.filter(
    (path) => (path.endsWith('.ts') || path.endsWith('.tsx')) && !path.endsWith('.d.ts'),
  );
}

/**
 * Fail-closed guard: packed JavaScript must not embed an inline source map
 * whose `sources` are absolute `file:///` URLs — non-portable,
 * identity-leaking, and non-reproducible. The vp recipe emits no source maps
 * at all; this scan proves nothing reintroduces them. The URLs are
 * base64-encoded inside the data URL, so each map is decoded before scanning;
 * an undecodable map is itself a defect.
 */
export function findAbsoluteFileUrlPayload(
  packageRoot: string,
  files: readonly string[],
): string[] {
  const sourceMapDataUrl = /sourceMappingURL=data:[^,]*;base64,([A-Za-z0-9+/=]+)/g;
  const hasMachineSourceUrl = (content: string): boolean => {
    for (const match of content.matchAll(sourceMapDataUrl)) {
      let decoded: string;
      try {
        decoded = atob(match[1]);
      } catch {
        return true;
      }
      try {
        const map = JSON.parse(decoded) as { sources?: unknown };
        if (
          Array.isArray(map.sources) &&
          map.sources.some((source) => typeof source === 'string' && source.startsWith('file:///'))
        ) {
          return true;
        }
      } catch {
        return true;
      }
    }
    return false;
  };
  return files.filter(
    (path) =>
      /\.(?:js|mjs|cjs)$/.test(path) &&
      hasMachineSourceUrl(readFileSync(`${packageRoot}/${path}`, 'utf8')),
  );
}

/**
 * The publish-relevant slice of a package's package.json: `peerDependencies`
 * (plain ranges, passed through verbatim), `dependencies` (explicit runtime
 * dependencies, which take precedence over optional-peer metadata) and the
 * npm `files` allowlist (with its `!` exclusions) as the publish
 * include/exclude glob pair.
 */
export function readPackageSourceManifest(dir: string): {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  publish: { include: string[]; exclude: string[] };
} {
  const manifest = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    files?: string[];
  };
  const include: string[] = [];
  const exclude: string[] = [];
  for (const entry of manifest.files ?? []) {
    if (entry.startsWith('!')) exclude.push(entry.slice(1));
    else include.push(entry);
  }
  return {
    ...(manifest.dependencies ? { dependencies: manifest.dependencies } : {}),
    ...(manifest.peerDependencies ? { peerDependencies: manifest.peerDependencies } : {}),
    ...(manifest.peerDependenciesMeta
      ? { peerDependenciesMeta: manifest.peerDependenciesMeta }
      : {}),
    publish: { include, exclude },
  };
}

/**
 * Materialize the packed `dependencies` from the source-derived map.
 *
 * Only peers the SOURCE manifest explicitly declares optional are pruned from
 * dependencies, and only when the source manifest does not ALSO declare that
 * package as an explicit runtime dependency. An explicit dependency is the
 * stronger statement: it means the package is required at runtime, so
 * optional-peer metadata must not silently remove it from the installed graph.
 * A workspace runtime dependency is never downgraded to an optional peer here
 * either: ADR-0205 keeps Router's runtime import of `@openelement/element` as
 * a hard dependency, so a standalone `npm install @openelement/router`
 * installs Element instead of failing on its first `@openelement/element`
 * import. Router's build/dev-only `vite` import is declared as an optional
 * peer and therefore stays out of `dependencies`.
 */
export function applyPackedDependencyPolicy(
  pkgJson: Record<string, unknown>,
  dependencies: Record<string, string>,
  sourceManifest: {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
    peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  },
): void {
  pkgJson.peerDependencies = {
    ...((pkgJson.peerDependencies ?? {}) as Record<string, string>),
    ...(sourceManifest.peerDependencies ?? {}),
  };
  pkgJson.peerDependenciesMeta = {
    ...((pkgJson.peerDependenciesMeta ?? {}) as Record<string, { optional?: boolean }>),
    ...(sourceManifest.peerDependenciesMeta ?? {}),
  };
  const packedDependencies: Record<string, string> = {
    ...dependencies,
    ...((pkgJson.dependencies ?? {}) as Record<string, string>),
  };
  const explicitRuntimeDependencies = new Set(Object.keys(sourceManifest.dependencies ?? {}));
  for (const [name, metadata] of Object.entries(
    pkgJson.peerDependenciesMeta as Record<string, { optional?: boolean }>,
  )) {
    if (metadata.optional && !explicitRuntimeDependencies.has(name)) {
      delete packedDependencies[name];
    }
  }
  pkgJson.dependencies = packedDependencies;
}

/**
 * Optional peers of Element's inlined Compiler capability live at these
 * lazy-adapter paths inside the packed `_compiler` tree.
 */
const OPTIONAL_PEER_ADAPTERS: Readonly<Record<string, string>> = {
  typescript: 'internal/optional-typescript.js',
  postcss: 'internal/postcss.js',
};

/** Adapter modules are the lazy-loading boundary and must not rewrite themselves. */
const OPTIONAL_PEER_RUNTIME_FILES = new Set([
  '_compiler/internal/typescript.js',
  '_compiler/internal/optional-typescript.js',
  '_compiler/internal/postcss.js',
]);

function walkJavaScriptFiles(root: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      found.push(...walkJavaScriptFiles(`${root}/${entry.name}`, relative));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      found.push(relative);
    }
  }
  return found;
}

/**
 * B4-12/ADR-0207 closure: the inlined Compiler tree ships with `typescript`
 * and `postcss` as optional peers of Element, not hard runtime dependencies.
 * Every emitted compiler module that imports one of those peers directly is
 * routed through Element's lazy adapter module, so importing a build-time
 * entry (or the pure runtime package) never triggers eager resolution of an
 * absent optional peer; the adapter fails closed with an actionable error
 * only when a build operation actually needs the compiler API.
 */
export function rewriteOptionalPeerRuntimeImports(pkgRoot: string): number {
  const srcRoot = `${pkgRoot}/src`;
  let rewrittenFiles = 0;
  for (const relative of walkJavaScriptFiles(srcRoot)) {
    if (OPTIONAL_PEER_RUNTIME_FILES.has(relative)) continue;
    const path = `${srcRoot}/${relative}`;
    const text = readFileSync(path, 'utf8');
    if (!text.includes('typescript') && !text.includes('postcss')) continue;
    const source = parseTypeScript(text, relative);
    const edits: Array<{ readonly start: number; readonly end: number; readonly value: string }> =
      [];
    const addEdit = (specifier: string, node: ts.Expression): void => {
      if (!ts.isStringLiteralLike(node) || !Object.hasOwn(OPTIONAL_PEER_ADAPTERS, specifier)) {
        return;
      }
      const adapter = `_compiler/${OPTIONAL_PEER_ADAPTERS[specifier]}`;
      const target = posix.relative(posix.dirname(relative), adapter);
      const rewritten = target.startsWith('.') ? target : `./${target}`;
      edits.push({
        start: node.getStart(source),
        end: node.end,
        value: JSON.stringify(rewritten),
      });
    };
    const visit = (node: ts.Node): void => {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier !== undefined &&
        ts.isStringLiteralLike(node.moduleSpecifier)
      ) {
        addEdit(node.moduleSpecifier.text, node.moduleSpecifier);
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] !== undefined &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        addEdit(node.arguments[0].text, node.arguments[0]);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (edits.length === 0) continue;
    let rewritten = text;
    for (const edit of edits.sort((left, right) => right.start - left.start)) {
      rewritten = rewritten.slice(0, edit.start) + edit.value + rewritten.slice(edit.end);
    }
    if (rewritten !== text) {
      writeFileSync(path, rewritten);
      rewrittenFiles += 1;
    }
  }
  // The packed `internal/typescript` entry stays declaration-compatible with
  // its source (consumers type `ts.Node` etc. through it) while its runtime
  // implementation delegates to the lazy adapter when TypeScript is optional.
  const typescriptEntry = `${srcRoot}/_compiler/internal/typescript.js`;
  let fd: number | undefined;
  try {
    fd = openSync(typescriptEntry, 'r+');
    ftruncateSync(fd, 0);
    writeFileSync(fd, 'export { default } from "./optional-typescript.js";\n');
    rewrittenFiles += 1;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return rewrittenFiles;
}

export async function packPackage(
  pkg: PackageInfo,
  dependencies: Record<string, string>,
  allPackages: readonly PackageInfo[] = [],
  dependencyMap: ReadonlyMap<string, Record<string, string>> = new Map(),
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
    // Bin-only packages carry no library exports; the installed manual still
    // needs its own export entry, so create the map before injecting it.
    const manifestExports = (manifest.exports ??= {}) as Record<string, unknown>;
    manifestExports[PACKAGED_MANUAL_EXPORT] = PACKAGED_MANUAL_EXPORT;
    if (pkg.name === '@openelement/element') {
      Object.assign(manifestExports, privateInlineExports());
    }
    assembleVpPackageTree({
      pkg,
      sourceDir: pkg.dir,
      distDir,
      outDir: pkgRoot,
      manifest,
      notIgnored: await notIgnoredFiles(pkg.dir),
      publishInclude: sourceManifest.publish.include,
      publishExclude: sourceManifest.publish.exclude,
    });
    // Beta 3 closure: inline compiler/protocol into Element and rewrite
    // private specifiers in Element/Router payloads (ADR-0205).
    const privatePackages = allPackages.filter((candidate) =>
      isPrivateInlinePackage(candidate.name),
    );
    if (pkg.name === '@openelement/element') {
      await embedPrivatePackages(
        pkgRoot,
        workDir,
        privatePackages,
        (privatePkg) => dependencyMap.get(privatePkg.name) ?? {},
      );
    }
    if (pkg.name === '@openelement/element' || pkg.name === '@openelement/router') {
      rewritePrivateSpecifiers(pkg.name, pkgRoot, privatePackages);
    }
    if (pkg.name === '@openelement/element') {
      rewriteOptionalPeerRuntimeImports(pkgRoot);
    }
    await writePackedGeneratedElements(pkg, pkgRoot);
    if (pkg.name === '@openelement/create') {
      await cp(
        new URL('../../oros/src/starter.js', import.meta.url),
        join(pkgRoot, 'templates/oros/starter.js'),
      );
      await cp(
        new URL('../../oros/src/starter-templates', import.meta.url),
        join(pkgRoot, 'templates/oros/starter-templates'),
        { recursive: true },
      );
    }
    const { stageManual } = await import(
      new URL('../../oros/scripts/stage.js', import.meta.url).href
    );
    await stageManual(pkgRoot, { ...manifest, ...packedMetadata(pkg.name) });
    // Freeze the input once. Only the approved manifest is replaced in memory.
    const entries = readTreeEntries(archiveRoot);
    const metadata = entries.find((entry) => entry.path === 'package/package.json');
    if (!metadata) throw Error('Packed package.json missing');
    const pkgJson = JSON.parse(Buffer.from(metadata.data).toString('utf8'));
    const rawPackageJson = structuredClone(pkgJson) as Record<string, unknown>;
    const files = entries
      .map((entry) => entry.path)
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
    // ADR-0205: Router imports @openelement/element at runtime, so packed
    // Router keeps Element as a hard dependency. Router's build/dev-only
    // `vite` is an optional peer, so the source-declared optional peers
    // (vite, lit, @lit-labs/ssr, @tailwindcss/vite, ...) are pruned from
    // dependencies.
    applyPackedDependencyPolicy(pkgJson, dependencies, sourceManifest);
    // Declaration integrity proof: every public types target exists and the
    // relative declaration edges close inside the package root. Verbatim
    // asset exports (e.g. a package's ./theme.css — the C2 @theme
    // source) carry no types by nature; the proof checks the asset file
    // exists instead and keeps them out of the declaration graph.
    const packedExports = (pkgJson.exports ?? {}) as Record<string, unknown>;
    const typeRoots: string[] = [];
    let publicDeclarations = 0;
    for (const [subpath, conditions] of Object.entries(packedExports)) {
      if (subpath === PACKAGED_MANUAL_EXPORT && conditions === subpath) {
        await stat(join(pkgRoot, subpath));
        continue;
      }
      // Inlined private trees ship behind export patterns; their
      // declarations are verified through the relative edges of the
      // public roots that reach them, not as pattern roots themselves.
      if (subpath.includes('*')) continue;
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
    // (candidate evidence metadata). Errors and warnings fail
    // closed above. unresolvedExternals is diagnostic only.
    console.log(
      `[npm] ${pkg.name}: pack diagnostics ` +
        `errors=0 unexpectedWarnings=0 knownUpstreamPrivateWarnings=0 ` +
        `publicDeclarations=${publicDeclarations} declarationClosure=${declarationGraph.reached.length} ` +
        `unresolvedExternals=${packResult.externalImports.size}`,
    );
    assertOnlyApprovedManifestChanges(rawPackageJson, pkgJson);
    metadata.data = Buffer.from(formatJson(pkgJson));
    const finalManifest = Object.fromEntries(
      entries.map(({ path, data }) => [path, sha256HexSync(data)]),
    );
    const archive = await createDeterministicTarGz(entries, {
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
