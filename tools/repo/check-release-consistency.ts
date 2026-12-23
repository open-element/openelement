/**
 * check-release-consistency.ts — P6 single-source release version and ledger check.
 *
 * `docs/release/release-state.json` is the one source of truth for the release
 * line (`sourceVersion`). Every other version stamp in the repository is a
 * projection of it and must not drift:
 *
 *   - the six retained package manifests (`packages/{protocol,element,compiler,
 *     router,create,ui}/package.json`), `packages/create/src/version.ts`
 *     (`CREATE_VERSION`), the private workspace members (`www`, `tools/repo`,
 *     `tools/release`) and the generated UI manifest;
 *   - `README.md` / `README.zh.md` source-preview lines and the top
 *     `CHANGELOG.md` release heading;
 *   - release-state identity (`activeTarget === 'v' + sourceVersion`, and
 *     `maturity` matching the prerelease stage: alpha/beta/rc/stable);
 *   - registry/catalog coherence: `docs/release/release-state.json` and
 *     `www/content/releases.json` record the same per-package `latest`/`alpha`
 *     read-back, and top-level `latest` equals `latestPrerelease.version` and
 *     every published package's `latest`.
 *
 * The current pre-publish shape is allowed: a prepared sourceVersion (for
 * example `1.0.0-beta.1`) need not be on npm yet; the registry/catalog pair
 * still has to agree with itself and name one shared `latest`. After publish,
 * the same rules pass with `latest` and `latestPrerelease.version` advanced to
 * the new sourceVersion.
 *
 * Every mismatch is printed with its file path; exit 0 only when the whole
 * release line is consistent.
 *
 * Usage: node tools/repo/check-release-consistency.ts [--root=<dir>]
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { checkerRootArg, emitSummary } from './checker-io.ts';

export const RELEASE_STATE_PATH = 'docs/release/release-state.json';
export const RELEASES_CATALOG_PATH = 'www/content/releases.json';
export const CREATE_VERSION_PATH = 'packages/create/src/version.ts';
export const UI_MANIFEST_PATH = 'packages/ui/src/generated-manifest.json';
export const CHANGELOG_PATH = 'CHANGELOG.md';

/** The six retained packages and the manifests that carry their version stamp. */
export const RETAINED_PACKAGE_MANIFESTS = {
  '@openelement/protocol': 'packages/protocol/package.json',
  '@openelement/element': 'packages/element/package.json',
  '@openelement/compiler': 'packages/compiler/package.json',
  '@openelement/router': 'packages/router/package.json',
  '@openelement/create': 'packages/create/package.json',
  '@openelement/ui': 'packages/ui/package.json',
} as const;

export const RETAINED_PACKAGE_NAMES = Object.keys(RETAINED_PACKAGE_MANIFESTS);

/** Private workspace members whose manifest carries the same release line. */
export const PRIVATE_MANIFESTS = [
  'www/package.json',
  'tools/repo/package.json',
  'tools/release/package.json',
] as const;

export const README_PATHS = ['README.md', 'README.zh.md'] as const;

/** Every tracked file this checker reads. */
export const RELEASE_CONSISTENCY_FILES = [
  RELEASE_STATE_PATH,
  RELEASES_CATALOG_PATH,
  ...Object.values(RETAINED_PACKAGE_MANIFESTS),
  CREATE_VERSION_PATH,
  ...PRIVATE_MANIFESTS,
  UI_MANIFEST_PATH,
  ...README_PATHS,
  CHANGELOG_PATH,
] as const;

export type ReleaseConsistencyFiles = Readonly<Record<string, string | undefined>>;

export interface ReleaseConsistencyReport {
  /** The sourceVersion derived from release-state, or null when unreadable. */
  sourceVersion: string | null;
  packageCount: number;
  checkedFiles: number;
  violations: string[];
}

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u;

/** `alpha` / `beta` / `rc` from a prerelease version; `stable` without one. */
export function releaseStage(version: string): string {
  const match = /^\d+\.\d+\.\d+-([0-9A-Za-z]+)/u.exec(version);
  return match?.[1] ?? 'stable';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shown(value: unknown): string {
  return value === undefined ? '<missing>' : JSON.stringify(value);
}

function parseJsonFile(
  files: ReleaseConsistencyFiles,
  path: string,
  violations: string[],
): unknown {
  const text = files[path];
  if (text === undefined) {
    violations.push(`${path}: missing required file`);
    return undefined;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    violations.push(
      `${path}: invalid JSON (${error instanceof Error ? error.message : String(error)})`,
    );
    return undefined;
  }
}

function readTextFile(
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

function manifestVersion(
  files: ReleaseConsistencyFiles,
  path: string,
  violations: string[],
): string | undefined {
  const parsed = parseJsonFile(files, path, violations);
  if (parsed === undefined) return undefined;
  if (!isRecord(parsed)) {
    violations.push(`${path}: must be a JSON object`);
    return undefined;
  }
  if (typeof parsed.version !== 'string' || parsed.version.trim() === '') {
    violations.push(`${path}: "version" must be a non-empty string`);
    return undefined;
  }
  return parsed.version;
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
  const text = readTextFile(files, CREATE_VERSION_PATH, violations);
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
  const text = readTextFile(files, path, violations);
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
  const text = readTextFile(files, CHANGELOG_PATH, violations);
  if (text === undefined) return;
  const topHeading = /^##[ \t]+([^\r\n]+?)[ \t]*$/mu.exec(text)?.[1];
  if (topHeading !== sourceVersion) {
    violations.push(
      `${CHANGELOG_PATH}: top release heading must be "## ${sourceVersion}"; found ` +
        (topHeading === undefined ? 'no "## " heading' : `"## ${topHeading}"`),
    );
  }
}

function checkReleaseStateIdentity(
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

function checkRegistryCatalog(
  state: Record<string, unknown>,
  catalog: unknown,
  violations: string[],
): void {
  if (catalog === undefined) return;
  if (!isRecord(catalog)) {
    violations.push(`${RELEASES_CATALOG_PATH}: must be a JSON object`);
    return;
  }
  const catalogPackages = catalog.packages;
  if (!isRecord(catalogPackages)) {
    violations.push(`${RELEASES_CATALOG_PATH}: "packages" must be an object keyed by package name`);
    return;
  }

  const byName = new Map<string, Record<string, unknown>>();
  if (!Array.isArray(state.packages)) {
    violations.push(`${RELEASE_STATE_PATH}: "packages" must be an array`);
  } else {
    for (const [index, entry] of state.packages.entries()) {
      if (!isRecord(entry) || typeof entry.name !== 'string') {
        violations.push(
          `${RELEASE_STATE_PATH}: packages[${index}] must be an object with a string name`,
        );
        continue;
      }
      if (byName.has(entry.name)) {
        violations.push(`${RELEASE_STATE_PATH}: duplicate package entry ${entry.name}`);
        continue;
      }
      byName.set(entry.name, entry);
    }
  }
  for (const name of RETAINED_PACKAGE_NAMES) {
    if (!byName.has(name)) {
      violations.push(`${RELEASE_STATE_PATH}: packages[] is missing ${name}`);
    }
  }
  for (const name of byName.keys()) {
    if (!RETAINED_PACKAGE_NAMES.includes(name)) {
      violations.push(`${RELEASE_STATE_PATH}: packages[] has unexpected ${name}`);
    }
  }
  for (const name of byName.keys()) {
    if (!(name in catalogPackages)) {
      violations.push(`${RELEASES_CATALOG_PATH}: packages is missing ${name}`);
    }
  }
  for (const name of Object.keys(catalogPackages)) {
    if (!byName.has(name)) {
      violations.push(
        `${RELEASES_CATALOG_PATH}: packages has unexpected ${name} ` +
          `(not in ${RELEASE_STATE_PATH})`,
      );
    }
  }

  const latestPrerelease = isRecord(state.latestPrerelease) ? state.latestPrerelease : undefined;
  const prereleaseVersion =
    typeof latestPrerelease?.version === 'string' && latestPrerelease.version !== ''
      ? latestPrerelease.version
      : undefined;
  if (prereleaseVersion === undefined) {
    violations.push(`${RELEASE_STATE_PATH}: latestPrerelease.version must be a non-empty string`);
  }
  const catalogLatest =
    typeof catalog.latest === 'string' && catalog.latest !== '' ? catalog.latest : undefined;
  if (catalogLatest === undefined) {
    violations.push(`${RELEASES_CATALOG_PATH}: top-level "latest" must be a non-empty string`);
  }
  if (prereleaseVersion !== undefined && catalogLatest !== undefined) {
    if (catalogLatest !== prereleaseVersion) {
      violations.push(
        `${RELEASES_CATALOG_PATH}: top-level latest ${shown(catalogLatest)} must equal ` +
          `${RELEASE_STATE_PATH} latestPrerelease.version ${shown(prereleaseVersion)}`,
      );
    }
  }

  for (const [name, entry] of byName) {
    const status = entry.status;
    const stateTags = isRecord(entry.registry) ? entry.registry : undefined;
    const catalogEntry = catalogPackages[name];
    if (status === 'unpublished') {
      if (catalogEntry !== null) {
        violations.push(
          `${RELEASES_CATALOG_PATH}: packages[${JSON.stringify(name)}] must be null for an ` +
            'unpublished package',
        );
      }
      continue;
    }
    if (status !== 'published') {
      violations.push(
        `${RELEASE_STATE_PATH}: ${name} status is ${shown(status)}; expected "published" or ` +
          '"unpublished"',
      );
      continue;
    }
    if (stateTags === undefined) {
      violations.push(`${RELEASE_STATE_PATH}: ${name} is published but has no registry block`);
    }
    const catalogTags = isRecord(catalogEntry) ? catalogEntry : undefined;
    if (catalogTags === undefined) {
      violations.push(
        `${RELEASES_CATALOG_PATH}: packages[${JSON.stringify(name)}] must be an object for a ` +
          'published package',
      );
    }
    for (const tag of ['latest', 'alpha'] as const) {
      const stateValue =
        stateTags !== undefined && typeof stateTags[tag] === 'string' && stateTags[tag] !== ''
          ? stateTags[tag]
          : undefined;
      const catalogValue =
        catalogTags !== undefined && typeof catalogTags[tag] === 'string' && catalogTags[tag] !== ''
          ? catalogTags[tag]
          : undefined;
      if (stateValue === undefined) {
        violations.push(`${RELEASE_STATE_PATH}: ${name} registry.${tag} must be a version string`);
      }
      if (catalogValue === undefined) {
        violations.push(
          `${RELEASES_CATALOG_PATH}: packages[${JSON.stringify(name)}].${tag} must be a version ` +
            'string',
        );
      }
      if (stateValue !== undefined && catalogValue !== undefined && stateValue !== catalogValue) {
        violations.push(
          `${RELEASES_CATALOG_PATH}: ${name} ${tag} ${shown(catalogValue)} disagrees with ` +
            `${RELEASE_STATE_PATH} registry.${tag} ${shown(stateValue)}`,
        );
      }
    }
    const stateLatest =
      stateTags !== undefined && typeof stateTags.latest === 'string' && stateTags.latest !== ''
        ? stateTags.latest
        : undefined;
    const catalogPackageLatest =
      catalogTags !== undefined &&
      typeof catalogTags.latest === 'string' &&
      catalogTags.latest !== ''
        ? catalogTags.latest
        : undefined;
    if (
      catalogPackageLatest !== undefined &&
      catalogLatest !== undefined &&
      catalogPackageLatest !== catalogLatest
    ) {
      violations.push(
        `${RELEASES_CATALOG_PATH}: ${name} latest ${shown(catalogPackageLatest)} must equal ` +
          `top-level latest ${shown(catalogLatest)}`,
      );
    }
    if (
      stateLatest !== undefined &&
      prereleaseVersion !== undefined &&
      stateLatest !== prereleaseVersion
    ) {
      violations.push(
        `${RELEASE_STATE_PATH}: ${name} registry.latest ${shown(stateLatest)} must equal ` +
          `latestPrerelease.version ${shown(prereleaseVersion)}`,
      );
    }
  }
}

/**
 * Pure check over a repo-relative file map. Missing files and malformed JSON
 * become violations instead of exceptions, so one run reports every mismatch.
 */
export function checkReleaseConsistency(files: ReleaseConsistencyFiles): ReleaseConsistencyReport {
  const violations: string[] = [];
  const checkedFiles = RELEASE_CONSISTENCY_FILES.filter((path) => files[path] !== undefined).length;
  const base = { packageCount: RETAINED_PACKAGE_NAMES.length, checkedFiles, violations };

  const releaseState = parseJsonFile(files, RELEASE_STATE_PATH, violations);
  if (releaseState === undefined) return { ...base, sourceVersion: null };
  if (!isRecord(releaseState)) {
    violations.push(`${RELEASE_STATE_PATH}: must be a JSON object`);
    return { ...base, sourceVersion: null };
  }
  const rawSourceVersion = releaseState.sourceVersion;
  const sourceVersion =
    typeof rawSourceVersion === 'string' && rawSourceVersion.trim() !== ''
      ? rawSourceVersion
      : null;
  if (sourceVersion === null) {
    violations.push(`${RELEASE_STATE_PATH}: sourceVersion must be a non-empty string`);
  } else if (!VERSION_RE.test(sourceVersion)) {
    violations.push(
      `${RELEASE_STATE_PATH}: sourceVersion ${shown(sourceVersion)} is not a valid ` +
        'x.y.z[-prerelease] version',
    );
  }

  const catalog = parseJsonFile(files, RELEASES_CATALOG_PATH, violations);
  if (sourceVersion !== null) {
    for (const path of Object.values(RETAINED_PACKAGE_MANIFESTS)) {
      checkVersionStamp(path, manifestVersion(files, path, violations), sourceVersion, violations);
    }
    checkCreateVersion(files, sourceVersion, violations);
    for (const path of PRIVATE_MANIFESTS) {
      checkVersionStamp(path, manifestVersion(files, path, violations), sourceVersion, violations);
    }
    checkVersionStamp(
      UI_MANIFEST_PATH,
      manifestVersion(files, UI_MANIFEST_PATH, violations),
      sourceVersion,
      violations,
    );
    checkReadmePreview(files, 'README.md', 'en', sourceVersion, violations);
    checkReadmePreview(files, 'README.zh.md', 'zh', sourceVersion, violations);
    checkChangelog(files, sourceVersion, violations);
    checkReleaseStateIdentity(releaseState, sourceVersion, violations);
  }
  checkRegistryCatalog(releaseState, catalog, violations);
  return { ...base, sourceVersion };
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

if (import.meta.main) {
  const root = checkerRootArg(process.argv.slice(2));
  const report = checkReleaseConsistency(await readReleaseConsistencyInput(root));
  if (report.violations.length > 0) {
    console.error('Release consistency check failed:');
    for (const violation of report.violations) console.error(`- ${violation}`);
    process.exit(1);
  }
  emitSummary(
    `release:check: sourceVersion ${report.sourceVersion}; ${report.checkedFiles} files, ` +
      `${report.packageCount} package versions and the registry/catalog ledger agree.`,
  );
}
