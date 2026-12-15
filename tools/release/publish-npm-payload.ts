/**
 * Package selection and npm payload checks: the release commands, package selection, stale-tarball cleanup, the raw-TypeScript and absolute-file-URL payload scans, and the source manifest reader the pack path validates against.
 */
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { resolvePackageNames } from '../lib/release-roster.ts';
import type { PackageInfo } from '../lib/package-graph.ts';

export const COMMANDS = new Set(['pack', 'pack:dry-run', 'publish:npm', 'publish:npm:dry-run']);

/** Keep the publish order without rewriting dependencies for a subset. */
export function selectPackages(all: PackageInfo[], names: readonly string[]): PackageInfo[] {
  const shorts = new Map(all.map((pkg) => [pkg.name.replace('@openelement/', ''), pkg]));
  const selected = resolvePackageNames(names, shorts);
  return all.filter((pkg) => selected.has(pkg));
}

export function cleanStaleTarballs(packages: PackageInfo[]): void {
  for (const pkg of packages) {
    for (const entry of readdirSync(pkg.dir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.tgz')) {
        rmSync(`${pkg.dir}/${entry.name}`);
      }
    }
  }
}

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
 * (plain ranges, passed through verbatim) and the npm `files` allowlist
 * (with its `!` exclusions) as the publish include/exclude glob pair.
 */
export function readPackageSourceManifest(dir: string): {
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  publish?: { include: string[]; exclude: string[] };
} {
  const manifest = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8')) as {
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
    ...(manifest.peerDependencies ? { peerDependencies: manifest.peerDependencies } : {}),
    ...(manifest.peerDependenciesMeta
      ? { peerDependenciesMeta: manifest.peerDependenciesMeta }
      : {}),
    publish: { include, exclude },
  };
}
