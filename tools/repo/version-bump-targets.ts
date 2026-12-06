/**
 * Version-bump targets: the twelve release-line text points, the tracked generated manifest, the README source lines, the release-line shape predicate, and the pnpm-workspace member stamp enumeration (including the root manifest).
 */
import { parse } from 'semver';
import { join } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import fastGlob from 'fast-glob';
import { readWorkspaceGlobs } from './workspace-tasks.ts';

/** The version a package.json declares, or null when absent/invalid. */
export function readConfigVersion(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/** Packages whose package.json carries the release line version. */
export const PACKAGE_CONFIGS: readonly string[] = [
  'packages/protocol/package.json',
  'packages/element/package.json',
  'packages/compiler/package.json',
  'packages/router/package.json',
  'packages/create/package.json',
  'packages/ui/package.json',
];

/** Resolve a `--packages` name list to PACKAGE_CONFIGS paths (T7 per-package mode). */
export function resolvePackageSubset(names: readonly string[]): string[] {
  const byShort = new Map(PACKAGE_CONFIGS.map((path) => [path.split('/')[1], path] as const));
  const resolved: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    const path = byShort.get(name.replace(/^@openelement\//, ''));
    if (!path) {
      throw new Error(
        `unknown package "${name}" (expected ${[...byShort.keys()].join(', ')}, ` +
          'optionally @openelement/-scoped)',
      );
    }
    if (!resolved.includes(path)) resolved.push(path);
  }
  if (resolved.length === 0) throw new Error('--packages needs at least one package name');
  return resolved;
}

/** The embedded create-CLI version anchor. */
export const VERSION_SOURCE = 'packages/create/src/version.ts';

/** Registry-truth record: `sourceVersion` + `activeTarget` are stamp points. */
export const RELEASE_STATE = 'docs/release/release-state.json';

/** The state-machine source carrying the `ADMITTED_ACTIVE_TARGET` constant. */
export const ADMITTED_TARGET_SOURCE = 'tools/repo/check-release-state-machine.ts';

/** The twin fixture that must move with the constant (same commit, always). */
export const ADMITTED_TWIN_FIXTURE = 'tools/repo/check-release-state-machine.test.ts';

/** Tracked generator output embedding the version; refreshed by generate:all. */
export const GENERATED_MANIFEST = 'packages/ui/src/generated-manifest.json';

/** The root README source-tree sentences, with their bilingual anchors. */
export const README_SOURCE_LINES: readonly { path: string; anchor: string }[] = [
  { path: 'README.md', anchor: 'This checkout previews `' },
  { path: 'README.zh.md', anchor: '当前源码预览的是 `' },
];

/**
 * Workspace members whose package.json already sits in the release-line
 * roster (point 1-4). The member walk below covers every OTHER member, so
 * the two surfaces never produce a double edit for one file.
 */
const RELEASE_LINE_CONFIGS: ReadonlySet<string> = new Set(PACKAGE_CONFIGS);

/** The workspace manifest the member walk enumerates (fail-soft when absent). */
export const WORKSPACE_MANIFEST = 'pnpm-workspace.yaml';

/**
 * The workspace root's own manifest (#1534). It rides the same release train
 * as the members but is named by no `packages:` glob, so the member walk
 * appends it explicitly under the same fail-soft contract (a tree without a
 * root manifest has no root stamp). Since the T7 per-package split the root
 * is private and versionless (no `version` field): the walk reports it as
 * skipped, and a reintroduced root version would be stamped again — the
 * append stays as the tripwire.
 */
export const WORKSPACE_ROOT_CONFIG = 'package.json';

/**
 * True when `version` sits on the release line's shape: same
 * major.minor.patch base as the line and riding a prerelease train. The test
 * fixtures' `0.0.0` is a different base without a prerelease — never
 * eligible, so scaffolding-internal versions stay untouched by the knob.
 * The base compares against the line's CURRENT version, so a future base
 * change still converges members that share the old base onto the new line.
 */
export function isReleaseLineShape(version: string, lineVersion: string): boolean {
  const member = parse(version);
  const line = parse(lineVersion);
  if (member === null || line === null) return false;
  if (member.prerelease.length === 0) return false;
  return member.major === line.major && member.minor === line.minor && member.patch === line.patch;
}

/** How a workspace member's version relates to the stamp target. */
export type MemberStampStatus = 'stamped' | 'current' | 'skipped';

/** One workspace member's disposition in the stamp plan. */
export interface MemberStamp {
  /** Repo-relative package.json path. */
  path: string;
  /** The version the member carries now (null when it declares none). */
  version: string | null;
  status: MemberStampStatus;
  /** Why a member was skipped (absent for stamped/current members). */
  reason?: string;
}

/**
 * Expand the pnpm-workspace.yaml globs to member package.json paths, plus the
 * workspace root's own manifest (#1534 — no glob names it). Mirrors the
 * workspace manifest's documented shape (single-level globs + `!` exclusions)
 * with the same fail-soft contract as the shipped-source scan: a tree without
 * the manifest (a test fixture) has no member stamps; a malformed manifest
 * propagates, because silently stamping zero members on the live tree is
 * exactly the "no straggler" failure this walk exists to prevent.
 */
export async function workspaceMemberConfigPaths(root: string): Promise<string[]> {
  try {
    await stat(join(root, WORKSPACE_MANIFEST));
  } catch {
    return []; // no workspace manifest — nothing to enumerate (fixture trees)
  }
  const globs = await readWorkspaceGlobs(root);
  const matched: string[] = [];
  for (const glob of globs.include) {
    if (glob.includes('*')) {
      matched.push(...(await fastGlob(glob, { cwd: root, onlyDirectories: true, dot: false })));
    } else {
      matched.push(glob); // literal member, unverified — the read below decides
    }
  }
  const excluded = new Set<string>();
  for (const glob of globs.exclude) {
    if (glob.includes('*')) {
      for (const hit of await fastGlob(glob, { cwd: root, onlyDirectories: true, dot: false })) {
        excluded.add(hit);
      }
    } else {
      excluded.add(glob);
    }
  }
  const paths: string[] = [];
  // The root manifest is never a glob hit and never on the published roster,
  // so appending it here cannot double-edit a release-line point.
  try {
    await stat(join(root, WORKSPACE_ROOT_CONFIG));
    paths.push(WORKSPACE_ROOT_CONFIG);
  } catch {
    // no root manifest — nothing to stamp at the workspace root
  }
  for (const member of matched) {
    if (excluded.has(member)) continue;
    const path = `${member.replace(/\/+$/, '')}/package.json`;
    if (RELEASE_LINE_CONFIGS.has(path)) continue; // point 1-4 already owns it
    try {
      await stat(join(root, path));
    } catch {
      continue; // not a manifest-bearing member (pnpm ignores those too)
    }
    paths.push(path);
  }
  return paths.sort();
}

/**
 * Classify every non-release-line workspace member (the workspace root
 * included, #1534) against the stamp target: `stamped` (lags the line on the
 * same train — gets an edit), `current` (already at the target), or
 * `skipped` (a non-release-line version, e.g. a fixture's `0.0.0`, or a
 * manifest without a version field).
 */
export async function workspaceMemberStamps(
  root: string,
  currentVersion: string,
  targetVersion: string,
): Promise<MemberStamp[]> {
  const stamps: MemberStamp[] = [];
  for (const path of await workspaceMemberConfigPaths(root)) {
    const version = readConfigVersion(await readFile(join(root, path), 'utf8'));
    if (version === null) {
      stamps.push({ path, version: null, status: 'skipped', reason: 'declares no version field' });
    } else if (!isReleaseLineShape(version, currentVersion)) {
      stamps.push({
        path,
        version,
        status: 'skipped',
        reason: `not on the release line's shape (${currentVersion} base)`,
      });
    } else if (version === targetVersion) {
      stamps.push({ path, version, status: 'current' });
    } else {
      stamps.push({ path, version, status: 'stamped' });
    }
  }
  return stamps;
}
