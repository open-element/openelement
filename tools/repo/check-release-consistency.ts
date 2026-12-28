/**
 * check-release-consistency.ts — P6 single-source release stamp check.
 *
 * `docs/release/release-state.json` is the one source of truth for `sourceVersion`.
 * Every tracked version stamp is a projection of it and must not drift: the three
 * retained package manifests (names from `tools/lib/release-roster.ts`), the three
 * workspace-private `packages/*` manifests (compiler/protocol/ui), `CREATE_VERSION`,
 * the private `www`/`tools/repo`/`tools/release` manifests, the
 * generated UI manifest, the `README.md` / `README.zh.md` source-preview lines,
 * the top `CHANGELOG.md` release heading, and release-state identity
 * (`activeTarget === 'v' + sourceVersion`; `maturity` matching the alpha/beta/rc/
 * stable prerelease stage).
 *
 * `www/content/releases.json` is generated from release-state by
 * `tools/release/generate-releases-catalog.ts`; this checker requires that
 * tracked projection to be byte-identical too, so the catalog is never a
 * second hand-maintained ledger.
 *
 * Every mismatch is printed with its file path; exit 0 only when all agree.
 * Usage: node tools/repo/check-release-consistency.ts [--root=<dir>]
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { PRIVATE_PACKAGE_MANIFEST_PATHS, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { renderReleasesCatalog } from '../release/generate-releases-catalog.ts';
import { checkerRootArg, emitSummary } from './checker-io.ts';
import { isMainModule } from '../lib/is-main-module.ts';

export { PRIVATE_PACKAGE_MANIFEST_PATHS };
export const RELEASE_STATE_PATH = 'docs/release/release-state.json';
export const RELEASES_CATALOG_PATH = 'www/content/releases.json';
export const CREATE_VERSION_PATH = 'packages/create/src/version.ts';
export const UI_MANIFEST_PATH = 'packages/ui/src/generated-manifest.json';
export const CHANGELOG_PATH = 'CHANGELOG.md';
export const README_PATHS = ['README.md', 'README.zh.md'] as const;

/** The retained packages' manifests, derived from the one roster. */
export const PACKAGE_MANIFEST_PATHS = RETAINED_PACKAGE_NAMES.map(
  (name) => `packages/${name.replace(/^@openelement\//u, '')}/package.json`,
);

/** Private workspace members that carry the release-line stamp too. */
export const PRIVATE_MANIFEST_PATHS = [
  'www/package.json',
  'tools/repo/package.json',
  'tools/release/package.json',
] as const;

/** Every tracked file this checker reads. */
export const RELEASE_CONSISTENCY_FILES = [
  RELEASE_STATE_PATH,
  ...PACKAGE_MANIFEST_PATHS,
  ...PRIVATE_PACKAGE_MANIFEST_PATHS,
  CREATE_VERSION_PATH,
  ...PRIVATE_MANIFEST_PATHS,
  UI_MANIFEST_PATH,
  ...README_PATHS,
  CHANGELOG_PATH,
  RELEASES_CATALOG_PATH,
] as const;

export type ReleaseConsistencyFiles = Readonly<Record<string, string | undefined>>;

export interface ReleaseConsistencyReport {
  /** The sourceVersion derived from release-state, or null when unreadable. */
  sourceVersion: string | null;
  packageCount: number;
  checkedFiles: number;
  violations: string[];
}

/** `alpha` / `beta` / `rc` from a prerelease version; `stable` without one. */
export function releaseStage(version: string): string {
  return /^\d+\.\d+\.\d+-([0-9A-Za-z]+)/u.exec(version)?.[1] ?? 'stable';
}

function shown(value: unknown): string {
  return value === undefined ? '<missing>' : JSON.stringify(value);
}

function readText(
  files: ReleaseConsistencyFiles,
  path: string,
  violations: string[],
): string | undefined {
  const text = files[path];
  if (text === undefined) {
    violations.push(`${path}: missing required file`);
    return undefined;
  }
  return text;
}

function jsonObject(
  files: ReleaseConsistencyFiles,
  path: string,
  violations: string[],
): Record<string, unknown> | undefined {
  const text = readText(files, path, violations);
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    violations.push(`${path}: must be a JSON object`);
  } catch (error) {
    violations.push(
      `${path}: invalid JSON (${error instanceof Error ? error.message : String(error)})`,
    );
  }
  return undefined;
}

function manifestVersion(
  files: ReleaseConsistencyFiles,
  path: string,
  violations: string[],
): string | undefined {
  const manifest = jsonObject(files, path, violations);
  if (manifest === undefined) return undefined;
  if (typeof manifest.version !== 'string' || manifest.version.trim() === '') {
    violations.push(`${path}: "version" must be a non-empty string`);
    return undefined;
  }
  return manifest.version;
}

function checkVersionStamp(
  path: string,
  actual: string | undefined,
  sourceVersion: string,
  violations: string[],
): void {
  if (actual === undefined || actual === sourceVersion) return;
  violations.push(
    `${path}: version is ${shown(actual)}; expected ${shown(sourceVersion)} ` +
      `(sourceVersion from ${RELEASE_STATE_PATH})`,
  );
}

function checkCreateVersion(
  files: ReleaseConsistencyFiles,
  sourceVersion: string,
  violations: string[],
): void {
  const text = readText(files, CREATE_VERSION_PATH, violations);
  if (text === undefined) return;
  const match = /\bCREATE_VERSION\s*=\s*['"]([^'"]+)['"]/u.exec(text);
  if (!match) {
    violations.push(`${CREATE_VERSION_PATH}: CREATE_VERSION declaration not found`);
    return;
  }
  if (match[1] !== sourceVersion) {
    violations.push(
      `${CREATE_VERSION_PATH}: CREATE_VERSION is ${shown(match[1])}; expected ` +
        `${shown(sourceVersion)} (sourceVersion from ${RELEASE_STATE_PATH})`,
    );
  }
}

/** Find the README line that describes the source checkout's preview version. */
function sourcePreviewLine(
  text: string,
  locale: 'en' | 'zh',
): { line: string; version?: string } | undefined {
  const keyword = locale === 'en' ? /\bpreview/iu : /预览/u;
  const candidates = text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#') && keyword.test(line));
  if (candidates.length === 0) return undefined;
  const hasVersion = (line: string) => /\d+\.\d+\.\d+/u.test(line);
  const hasSource =
    locale === 'en'
      ? (line: string) => /\bsource\b/iu.test(line)
      : (line: string) => line.includes('源码');
  const line =
    candidates.find((candidate) => hasVersion(candidate) && hasSource(candidate)) ??
    candidates.find(hasVersion) ??
    candidates.find(hasSource) ??
    candidates[0]!;
  const backticked = /`([^`]+)`/u.exec(line)?.[1];
  const rawVersion =
    backticked !== undefined && /\d+\.\d+\.\d+/u.test(backticked)
      ? backticked
      : /\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/u.exec(line)?.[0];
  return { line, version: rawVersion?.replace(/^v/u, '') };
}

function checkReadmePreview(
  files: ReleaseConsistencyFiles,
  path: string,
  locale: 'en' | 'zh',
  sourceVersion: string,
  violations: string[],
): void {
  const text = readText(files, path, violations);
  if (text === undefined) return;
  const preview = sourcePreviewLine(text, locale);
  if (preview === undefined) {
    const example =
      locale === 'en'
        ? `This checkout previews \`${sourceVersion}\` from source.`
        : `当前源码预览的是 \`${sourceVersion}\`。`;
    violations.push(
      `${path}: source-preview line not found; add a line naming ${shown(sourceVersion)} ` +
        `(for example ${JSON.stringify(example)})`,
    );
    return;
  }
  if (preview.version !== sourceVersion) {
    violations.push(
      `${path}: source-preview line must name ${shown(sourceVersion)} ` +
        `(found ${JSON.stringify(preview.line)})`,
    );
  }
}

function checkChangelog(
  files: ReleaseConsistencyFiles,
  sourceVersion: string,
  violations: string[],
): void {
  const text = readText(files, CHANGELOG_PATH, violations);
  if (text === undefined) return;
  const topHeading = /^##[ \t]+([^\r\n]+?)[ \t]*$/mu.exec(text)?.[1];
  if (topHeading !== sourceVersion) {
    violations.push(
      `${CHANGELOG_PATH}: top release heading must be "## ${sourceVersion}"; found ` +
        (topHeading === undefined ? 'no "## " heading' : `"## ${topHeading}"`),
    );
  }
}

function checkIdentity(
  state: Record<string, unknown>,
  sourceVersion: string,
  violations: string[],
): void {
  const expectedTarget = `v${sourceVersion}`;
  if (state.activeTarget !== expectedTarget) {
    violations.push(
      `${RELEASE_STATE_PATH}: activeTarget is ${shown(state.activeTarget)}; expected ` +
        `${shown(expectedTarget)} ("v" + sourceVersion ${shown(sourceVersion)})`,
    );
  }
  const stage = releaseStage(sourceVersion);
  if (state.maturity !== stage) {
    violations.push(
      `${RELEASE_STATE_PATH}: maturity is ${shown(state.maturity)}; expected ` +
        `${shown(stage)} for sourceVersion ${shown(sourceVersion)}`,
    );
  }
}

/**
 * Pure check over a repo-relative file map. Missing files and malformed JSON
 * become violations instead of exceptions, so one run reports every mismatch.
 */
export function checkReleaseConsistency(files: ReleaseConsistencyFiles): ReleaseConsistencyReport {
  const violations: string[] = [];
  const checkedFiles = RELEASE_CONSISTENCY_FILES.filter((path) => files[path] !== undefined).length;
  const packageCount = RETAINED_PACKAGE_NAMES.length;
  const state = jsonObject(files, RELEASE_STATE_PATH, violations);
  if (state === undefined) return { sourceVersion: null, packageCount, checkedFiles, violations };

  const rawSourceVersion = state.sourceVersion;
  const sourceVersion =
    typeof rawSourceVersion === 'string' && rawSourceVersion.trim() !== ''
      ? rawSourceVersion
      : null;
  if (sourceVersion === null) {
    violations.push(`${RELEASE_STATE_PATH}: sourceVersion must be a non-empty string`);
    return { sourceVersion, packageCount, checkedFiles, violations };
  }
  for (const path of [
    ...PACKAGE_MANIFEST_PATHS,
    ...PRIVATE_PACKAGE_MANIFEST_PATHS,
    ...PRIVATE_MANIFEST_PATHS,
  ]) {
    checkVersionStamp(path, manifestVersion(files, path, violations), sourceVersion, violations);
  }
  checkVersionStamp(
    UI_MANIFEST_PATH,
    manifestVersion(files, UI_MANIFEST_PATH, violations),
    sourceVersion,
    violations,
  );
  checkCreateVersion(files, sourceVersion, violations);
  checkReadmePreview(files, 'README.md', 'en', sourceVersion, violations);
  checkReadmePreview(files, 'README.zh.md', 'zh', sourceVersion, violations);
  checkChangelog(files, sourceVersion, violations);
  checkIdentity(state, sourceVersion, violations);
  const catalogText = readText(files, RELEASES_CATALOG_PATH, violations);
  if (catalogText !== undefined) {
    try {
      const expectedCatalog = renderReleasesCatalog(state);
      if (catalogText !== expectedCatalog) {
        violations.push(
          `${RELEASES_CATALOG_PATH}: stale generated catalog; run ` +
            '`node tools/release/generate-releases-catalog.ts` (do not hand-edit it separately ' +
            `from ${RELEASE_STATE_PATH})`,
        );
      }
    } catch (error) {
      violations.push(
        `${RELEASES_CATALOG_PATH}: cannot project ${RELEASE_STATE_PATH} ` +
          `(${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }
  return { sourceVersion, packageCount, checkedFiles, violations };
}

/** Read every tracked input under `root`; a missing file is left undefined for the check. */
export async function readReleaseConsistencyInput(
  root: string,
): Promise<Record<string, string | undefined>> {
  const entries = await Promise.all(
    RELEASE_CONSISTENCY_FILES.map(async (path) => {
      try {
        return [path, await readFile(join(root, path), 'utf8')] as const;
      } catch {
        return [path, undefined] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}

if (isMainModule(import.meta)) {
  const root = checkerRootArg(process.argv.slice(2));
  const report = checkReleaseConsistency(await readReleaseConsistencyInput(root));
  if (report.violations.length > 0) {
    console.error('Release consistency check failed:');
    for (const violation of report.violations) console.error(`- ${violation}`);
    process.exit(1);
  }
  emitSummary(
    `release:check: sourceVersion ${report.sourceVersion}; ${report.checkedFiles} files and ` +
      `${report.packageCount} package stamps agree.`,
  );
}
