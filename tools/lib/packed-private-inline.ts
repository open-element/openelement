/**
 * Beta 3 three-package closure (ADR-0205): `@openelement/compiler` and
 * `@openelement/protocol` are workspace-private and inlined into the
 * published `@openelement/element` tarball under `src/_compiler/` and
 * `src/_protocol/`. Element's own modules rewrite their private specifiers
 * to relative paths inside the tarball; Router (which depends on Element)
 * rewrites them to Element's `./internal/_compiler/*` and
 * `./internal/_protocol/*` export patterns, so both packages share ONE
 * copy of every private module (error-class and registry identity hold
 * across the Element/Router boundary). No packed manifest may depend on
 * a private package — `planPackedPublish` fails closed on that.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import type { PackageInfo } from './package-graph.ts';
import { buildVpPackageDist } from './vp-pack.ts';

/** Private package name -> directory it inlines into inside Element. */
export const PRIVATE_INLINE_DIRS: Readonly<Record<string, string>> = {
  '@openelement/protocol': '_protocol',
  '@openelement/compiler': '_compiler',
};

export function isPrivateInlinePackage(name: string): boolean {
  return Object.hasOwn(PRIVATE_INLINE_DIRS, name);
}

/**
 * Export-pattern entries the packed Element manifest carries so Router's
 * rewritten specifiers resolve (types + import over the inlined trees).
 */
export function privateInlineExports(): Record<string, unknown> {
  const exports: Record<string, unknown> = {};
  for (const dir of Object.values(PRIVATE_INLINE_DIRS)) {
    exports[`./internal/${dir}/*`] = {
      types: `./src/${dir}/*.d.ts`,
      import: `./src/${dir}/*.js`,
      default: `./src/${dir}/*.js`,
    };
  }
  return exports;
}

/** Subpath -> inlined module stem (`errors`, `internal/typescript`, …). */
function subpathStems(pkg: PackageInfo): Map<string, string> {
  const stems = new Map<string, string>();
  const map = (pkg.exports ?? {}) as Record<string, unknown>;
  for (const [subpath, target] of Object.entries(map)) {
    if (typeof target !== 'string') continue;
    const stem = target.replace(/^\.\/src\//, '').replace(/\.(?:ts|tsx)$/, '');
    stems.set(subpath === '.' ? '' : subpath.slice(1), stem);
  }
  return stems;
}

const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(@openelement\/(?:protocol|compiler))((?:\/[a-z0-9/_-]+)?)\2/g;

function walkFiles(root: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...walkFiles(`${root}/${entry.name}`, relative));
    else if (entry.isFile()) found.push(relative);
  }
  return found;
}

/**
 * Rewrite private specifiers in every emitted `.js`/`.d.ts` under
 * `pkgRoot/src`. For Element the target is a relative path into the
 * inlined tree (`.js` suffixed so Node ESM resolves the file directly;
 * declaration resolution strips it back to `.d.ts`). For Router the
 * target is Element's internal export pattern, extensionless.
 */
export function rewritePrivateSpecifiers(
  hostName: string,
  pkgRoot: string,
  privatePackages: readonly PackageInfo[],
): void {
  const stemsByPackage = new Map(privatePackages.map((pkg) => [pkg.name, subpathStems(pkg)]));
  const srcRoot = `${pkgRoot}/src`;
  for (const relative of walkFiles(srcRoot)) {
    if (!relative.endsWith('.js') && !relative.endsWith('.d.ts')) continue;
    const path = `${srcRoot}/${relative}`;
    const text = readFileSync(path, 'utf8');
    const rewritten = text.replace(
      SPECIFIER,
      (_match, prefix: string, quote: string, name: string, subpath: string) => {
        const stem = stemsByPackage.get(name)?.get(subpath);
        if (stem === undefined) {
          throw new Error(
            `[pack-inline] ${hostName}: private specifier '${name}${subpath}' in src/${relative} ` +
              'has no export target in the private package (failing closed)',
          );
        }
        const dir = PRIVATE_INLINE_DIRS[name]!;
        if (hostName === '@openelement/element') {
          const fromDir = posix.dirname(`src/${relative}`);
          let target = posix.relative(fromDir, `src/${dir}/${stem}.js`);
          if (!target.startsWith('.')) target = `./${target}`;
          return `${prefix}${quote}${target}${quote}`;
        }
        return `${prefix}${quote}@openelement/element/internal/${dir}/${stem}${quote}`;
      },
    );
    if (rewritten !== text) writeFileSync(path, rewritten);
  }
}

/**
 * Build each private package and copy its emitted tree into Element's
 * `src/_protocol/` / `src/_compiler/`. The private builds keep their own
 * external dependencies (postcss, typescript, …) external; those become
 * Element's packed dependencies through `deriveDependencies`.
 */
export async function embedPrivatePackages(
  pkgRoot: string,
  workDir: string,
  privatePackages: readonly PackageInfo[],
  dependenciesFor: (pkg: PackageInfo) => Record<string, string>,
): Promise<void> {
  for (const pkg of privatePackages) {
    const dir = PRIVATE_INLINE_DIRS[pkg.name]!;
    const distDir = `${workDir}/inline-${dir}`;
    await buildVpPackageDist({
      pkg,
      outDir: distDir,
      dependencies: dependenciesFor(pkg),
      peerDependencies: { vite: '>=8.1.7' },
    });
    for (const relative of walkFiles(distDir)) {
      const to = `${pkgRoot}/src/${dir}/${relative}`;
      mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
      copyFileSync(`${distDir}/${relative}`, to);
    }
  }
}
