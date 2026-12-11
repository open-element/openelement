/**
 * In-process npm payload packer (P5 staging-sandbox retirement).
 *
 * Uses the workspace's pinned `vite-plus` (`vite/pack` / `tsdown` + Rolldown +
 * Oxc native `isolatedDeclarations` `.d.ts` generator) directly in-process in
 * Node — zero ephemeral `npm install` sandbox, zero copied staging workspaces,
 * zero CLI child processes, and zero ANSI log-scraping.
 *
 * External resolution is enforced fail-closed by a Rolldown `resolveId` guard
 * plugin (`openelement:fail-closed-externals`):
 *   - relative, absolute, `#`-subpath, and virtual ids resolve inside the
 *     package source tree;
 *   - Node built-ins (`node:*` / `isBuiltin`) and bare specifiers whose package
 *     base is declared in the published `dependencies`, `peerDependencies`, or
 *     the package's own self-name stay external;
 *   - any other bare specifier (even if installed in the monorepo's root
 *     `node_modules`, e.g. `vitest`) throws immediately, naming the specifier
 *     and importing module.
 */
import { realpathSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { pathToFileURL } from 'node:url';
import type { PackageInfo } from './package-graph.ts';
import { createPromiseCache } from './promise-cache.ts';
import {
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  exportsMap,
  isAmbientDeclarationTarget,
  isAssetExportTarget,
  synthesizedPackedManifest,
  vpPackEntries,
} from './vp-pack-entries.ts';

export {
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  exportsMap,
  isAmbientDeclarationTarget,
  isAssetExportTarget,
  synthesizedPackedManifest,
  vpPackEntries,
};

interface TsdownLogger {
  level: string;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  warnOnce: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  success: (...args: unknown[]) => void;
}

type TsdownBuild = (options: Record<string, unknown>) => Promise<unknown>;

/**
 * The one process-wide load of the pinned `vite/pack` build function. The
 * cache primitive drops a REJECTED attempt (S4-11): a transient import error
 * fails the current pack but does not brick every later pack in the process.
 */
const loadTsdownBuild = createPromiseCache<TsdownBuild>(() => {
  const req = createRequire(import.meta.resolve('vite-plus/package.json'));
  const entry = req.resolve('vite/pack');
  return import(pathToFileURL(entry).href).then((mod: { build: TsdownBuild }) => mod.build);
});

/** Extract `<scope>/<pkg>` or `<pkg>` from a bare module specifier. */
export function barePackageName(specifier: string): string {
  return specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : (specifier.split('/')[0] ?? specifier);
}

export interface BuildVpPackageDistOptions {
  readonly pkg: PackageInfo;
  readonly outDir: string;
  /** Published runtime dependencies derived for `pkg`. */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Declared peerDependencies from `pkg`'s source `package.json`. */
  readonly peerDependencies?: Readonly<Record<string, string>>;
  /** Optional entry override (defaults to `vpPackEntries(pkg)`). */
  readonly entries?: readonly string[];
}

export interface VpPackBuildResult {
  readonly externalImports: ReadonlySet<string>;
}

/**
 * Compile one workspace package's TypeScript modules and Oxc `.d.ts`
 * declarations in-process into `outDir`, failing closed on warnings, errors,
 * or undeclared external imports.
 */
export async function buildVpPackageDist(
  options: BuildVpPackageDistOptions,
): Promise<VpPackBuildResult> {
  const { pkg, outDir, dependencies = {}, peerDependencies = {} } = options;
  const entries = options.entries ? [...options.entries] : vpPackEntries(pkg);
  const build = await loadTsdownBuild();

  const allowedBases = new Set<string>([
    pkg.name,
    ...Object.keys(dependencies),
    ...Object.keys(peerDependencies),
  ]);
  const externalImports = new Set<string>();
  const unexpectedWarnings: string[] = [];
  const errors: string[] = [];

  const formatLogArgs = (args: readonly unknown[]): string =>
    args
      .map((item) => (typeof item === 'string' ? item : String(item)))
      .join(' ')
      .trim();

  const customLogger: TsdownLogger = {
    level: 'warn',
    info: () => undefined,
    success: () => undefined,
    warn: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) unexpectedWarnings.push(msg);
    },
    warnOnce: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) unexpectedWarnings.push(msg);
    },
    error: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) errors.push(msg);
    },
  };

  const realCwd = realpathSync(pkg.dir);

  await build({
    cwd: realCwd,
    config: false,
    outDir,
    clean: false,
    logLevel: 'warn',
    customLogger,
    entry: entries,
    dts: { generator: 'oxc' },
    treeshake: false,
    unbundle: true,
    fixedExtension: false,
    deps: {
      neverBundle: [/\.json$/, /\.css$/],
      onlyBundle: false,
    },
    plugins: [
      {
        name: 'openelement:fail-closed-externals',
        resolveId(source: string, importer?: string) {
          if (!importer) return null;
          if (
            source.startsWith('.') ||
            source.startsWith('/') ||
            source.startsWith('\0') ||
            source.startsWith('#')
          ) {
            return null;
          }
          if (
            isBuiltin(source) ||
            allowedBases.has(source) ||
            allowedBases.has(barePackageName(source))
          ) {
            externalImports.add(source);
            return { id: source, external: true };
          }
          throw new Error(
            `[vp-pack] ${pkg.name}: could not allow undeclared external specifier '${source}' ` +
              `imported from '${importer}' (not in published dependencies, peerDependencies, or node:* builtins)`,
          );
        },
      },
    ],
  });

  if (errors.length > 0) {
    throw new Error(`[vp-pack] ${pkg.name}: pack errors (failing closed):\n${errors.join('\n')}`);
  }
  if (unexpectedWarnings.length > 0) {
    throw new Error(
      `[vp-pack] ${pkg.name}: unexpected pack warnings (failing closed):\n${unexpectedWarnings.join('\n')}`,
    );
  }

  return { externalImports };
}
