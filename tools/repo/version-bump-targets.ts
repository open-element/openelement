/**
 * Version-bump targets: the eleven release-line text points, the tracked generated manifest, the README source lines, the release-line shape predicate, and the pnpm-workspace member stamp enumeration (including the root manifest).
 */
import { parse } from 'semver';
import { join } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { OROS_DIR, PACKAGE_CONFIGS, readConfigVersion } from '../lib/release-roster.ts';
import { readWorkspaces } from './workspace-tasks.ts';

/** The embedded create-CLI version anchor. */
export const VERSION_SOURCE = 'packages/create/src/version.ts';

/** Registry-truth record: `sourceVersion` + `activeTarget` are stamp points. */
export const RELEASE_STATE = 'docs/release/release-state.json';

/** The ONE owner of the admitted-train value (`ADMITTED_ACTIVE_TARGET`). */
export const ADMITTED_TARGET_SOURCE = 'tools/repo/check-release-state-machine.ts';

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
const WORKSPACE_MANIFEST = 'pnpm-workspace.yaml';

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
type MemberStampStatus = 'stamped' | 'current' | 'skipped';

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

// Standalone fixtures have no workspace file. A broken workspace must fail
// before the release plan can stamp only a subset of the intended members.
export async function workspaceMemberConfigPaths(root: string): Promise<string[]> {
  async function present(path: string) {
    try {
      await stat(join(root, path));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }
  if (!(await present(WORKSPACE_MANIFEST))) return [];
  const paths = (await readWorkspaces(root))
    .filter(({ workspace }) => workspace !== OROS_DIR && workspace !== '.')
    .map(({ workspace }) => workspace + '/package.json')
    .filter((path) => !RELEASE_LINE_CONFIGS.has(path));
  if (await present(WORKSPACE_ROOT_CONFIG)) paths.push(WORKSPACE_ROOT_CONFIG);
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
