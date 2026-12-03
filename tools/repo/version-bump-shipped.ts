/**
 * Shipped-source scan and bump plan contract: the shipped source roots and allowlist, the historical release-name finding, the plan/edit/stamp-point types and the release-line version validation.
 */
import { parse } from 'semver';
import { join, relative } from 'node:path';
import { readFile, readdir, stat } from 'node:fs/promises';
import type { MemberStamp } from './version-bump-targets.ts';

/** The published packages' source trees scanned for historical release names. */
export const SHIPPED_SOURCE_ROOTS: readonly string[] = [
  'packages/protocol/src',
  'packages/element/src',
  'packages/compiler/src',
  'packages/router/src',
  'packages/create/src',
  'packages/ui/src',
];

/**
 * Paths exempt from the shipped-source scan: release history belongs in
 * docs, changelogs, site content, fixtures and lock files — never in what
 * consumers import.
 */
export const SHIPPED_SCAN_ALLOWLIST: readonly string[] = [
  'docs/',
  'CHANGELOG.md',
  'www/content/',
  '**/__fixtures__/**',
  'pnpm-lock.yaml',
];

/** Historical release-name lines that must not reappear in shipped source. */
const HISTORICAL_RELEASE_NAME = /(^|[^0-9.])v?0\.(23|40|42|44)([^0-9]|$)/u;

/** One historical release-name occurrence in shipped source. */
export interface HistoricalVersionFinding {
  /** Repo-relative path. */
  path: string;
  /** 1-based line number. */
  line: number;
  /** The trimmed offending line. */
  text: string;
}

/** Minimal glob match: `**` spans path segments, `*` stays within one. */
export function shippedScanAllowlisted(pattern: string, path: string): boolean {
  let body = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  body = body.split('**').join('\u0000');
  body = body.split('*').join('[^/]*');
  body = body.split('\u0000').join('.*');
  // A trailing '/' means "everything under this directory".
  if (body.endsWith('/')) body += '.*';
  return new RegExp('^' + body + '$').test(path);
}

/**
 * Scan the shipped package sources for historical release names. A finding
 * means a retired release train leaked back into what consumers receive;
 * allowlisted paths are skipped.
 */
export async function historicalReleaseNameFindings(
  root: string,
): Promise<HistoricalVersionFinding[]> {
  const findings: HistoricalVersionFinding[] = [];
  for (const shippedRoot of SHIPPED_SOURCE_ROOTS) {
    const walkRoot = join(root, shippedRoot);
    try {
      await stat(walkRoot);
    } catch {
      continue; // root absent — nothing to scan
    }
    // Pre-order recursive scan; directory entries are skipped the way the
    // former files-only walker never yielded them. Findings sort by path
    // below, so enumeration order is not load-bearing.
    const entries = await readdir(walkRoot, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      const entryPath = join(entry.parentPath, entry.name);
      const path = relative(root, entryPath);
      if (SHIPPED_SCAN_ALLOWLIST.some((pattern) => shippedScanAllowlisted(pattern, path))) {
        continue;
      }
      const lines = (await readFile(entryPath, 'utf8')).split('\n');
      for (let index = 0; index < lines.length; index++) {
        if (HISTORICAL_RELEASE_NAME.test(lines[index])) {
          findings.push({ path, line: index + 1, text: lines[index].trim() });
        }
      }
    }
  }
  return findings.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line);
}

/** Which of the stamp points an edit belongs to. */
export type StampPoint =
  | 'package-config'
  | 'workspace-member'
  | 'create-anchor'
  | 'release-state'
  | 'admitted-target'
  | 'admitted-twin'
  | 'readme-line';

/** One pending text edit. */
export interface VersionEdit {
  /** Repo-relative path. */
  path: string;
  /** Which stamp point this edit belongs to. */
  point: StampPoint;
  before: string;
  after: string;
}

/** Preview of one generated output the write step refreshes via generate:all. */
export interface GeneratedOutputPreview {
  /** Repo-relative path. */
  path: string;
  /** The version the generated output carries now (null when unreadable). */
  version: string | null;
}

export interface VersionBumpPlan {
  /** Version the tree carries now (from the release-line anchor, PACKAGE_CONFIGS[0]). */
  currentVersion: string;
  targetVersion: string;
  /** Text-point edits (the twelve release-line points + lagging member stamps). */
  edits: VersionEdit[];
  /**
   * Every non-release-line workspace member's disposition, stamped or not —
   * the dry-run audit surface for the no-straggler rule.
   */
  members: MemberStamp[];
  /** Generated outputs refreshed through the generate:all face on --write. */
  generated: GeneratedOutputPreview[];
}

/** Validate the requested release version. Returns an error message or null. */
export function validateVersion(version: string): string | null {
  if (parse(version) === null) {
    return `"${version}" is not a valid semver version (expected e.g. 1.0.0-alpha.4).`;
  }
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    return `"${version}" must be a concrete version, not a range (e.g. 1.0.0-alpha.4).`;
  }
  return null;
}
