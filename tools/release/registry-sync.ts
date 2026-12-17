/**
 * Registry-truth sync: post-publish `npm view` reads written back into
 * docs/release/release-state.json (and its www projection).
 *
 * Why this exists (the alpha.12 E404/E400 legacy): `publish:npm` uploads the
 * tarballs and verifies them read-only, but the tracked registry block was
 * updated by hand afterwards — alpha.12 shipped while the block still named
 * alpha.11, so the site advertised a version the registry no longer served
 * until a human noticed. The publish train now ends with one read-through:
 * re-read every published package's dist-tags and version list, rewrite the
 * tracked block to what the registry actually answers, and project that truth
 * into the site's display constants. A query or a write failing turns the
 * train red.
 *
 * Contract:
 *   - read-only against npm (`npm view <pkg> dist-tags versions --json`);
 *     it never publishes or moves a tag.
 *   - the sync writes docs/release/release-state.json's registry sections
 *     and refreshes the site's ignored release-line module through its
 *     content generator. The checked-in site consumes this projection.
 *   - `commonCompleteVersion` (the stable intersection, needs full version
 *     sets and a release-admission decision) stays owned by
 *     the maintainer and is verified by registry-drift:check.
 *
 * What the sync does NOT do: commit or push. The Release workflow uploads the
 * updated release state as a `registry-release-state` artifact and a
 * maintainer lands it through the ordinary pull-request path (the main-branch ruleset has no
 * machine bypass, and the release job holds no push identity). Until that PR
 * lands, `tools/release/registry-drift-check.ts` fails a build whose
 * displayed version values no longer match the live registry — it runs in the
 * release train (`gate:release`), and it is what a maintainer runs before
 * publishing. See the internal release procedure (not published).
 *
 * The release train verifies candidate bytes and reconciles the selected
 * package tags before calling this writer. Its read-back fails if npm now
 * serves any unexpected tag, including a change to an unselected package.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compare } from 'semver';
import { spawnCommand } from '../lib/node-command.ts';
import { npmPublishTag, tryParseLineVersion } from '../lib/version.ts';
import { registryTagDifferences } from './publish-npm-tags.ts';
import { fileURLToPath } from 'node:url';

export const RELEASE_STATE_PATH = 'docs/release/release-state.json';
/** Refresh _generated-release-line.ts. */
export const SITE_CONTENT_GENERATOR = 'generate:content';

/** One package's registry record in release-state.json (schema v4). */
export interface ReleaseStatePackageEntry {
  name: string;
  status: 'published' | 'unpublished';
  registry?: Record<string, string>;
}

/** The release-state fields the sync reads and rewrites. */
export interface ReleaseStateDocument {
  schemaVersion: number;
  sourceVersion: string;
  commonCompleteVersion: string | null;
  packages: ReleaseStatePackageEntry[];
  latestPrerelease: {
    version: string;
    distTag: string;
    state: 'complete' | 'partial';
    publishedPackages: string[];
    missingPackages: string[];
    note?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/** What the registry answers for one package, read-only. */
export interface RegistryEvidence {
  /** npm's dist-tags object, verbatim. */
  distTags: Record<string, string>;
  /** npm's version list, verbatim. */
  versions: string[];
}

/** Read-only evidence surface: one package name in, registry answers out. */
export type RegistryEvidenceQuery = (packageName: string) => Promise<RegistryEvidence>;

function decode(value: Uint8Array): string {
  return new TextDecoder().decode(value);
}

/** Read both registry facts from a single npm view response. */
export async function npmRegistryEvidence(packageName: string): Promise<RegistryEvidence> {
  const result = await spawnCommand('npm', {
    args: ['view', packageName, 'dist-tags', 'versions', '--json', '--prefer-online'],
    stdin: 'null',
    stdout: 'piped',
    stderr: 'piped',
  });
  if (!result.success) {
    throw new Error(
      `npm view ${packageName} dist-tags versions failed: ${decode(result.stderr).trim()}`,
    );
  }
  let answer: unknown;
  try {
    answer = JSON.parse(decode(result.stdout));
  } catch (error) {
    throw new Error(
      `npm view ${packageName} dist-tags versions returned invalid JSON: ${String(error)}`,
    );
  }
  // npm 12 wraps a single multi-field record in a result list.
  if (Array.isArray(answer) && answer.length === 1) answer = answer[0];
  if (
    typeof answer !== 'object' ||
    answer === null ||
    !('dist-tags' in answer) ||
    !('versions' in answer)
  ) {
    throw new Error(`npm view ${packageName} must return both dist-tags and versions`);
  }
  const distTagsRaw = answer['dist-tags'];
  if (typeof distTagsRaw !== 'object' || distTagsRaw === null || Array.isArray(distTagsRaw)) {
    throw new Error(`npm view ${packageName} dist-tags returned a non-object`);
  }
  const distTags: Record<string, string> = {};
  for (const [tag, version] of Object.entries(distTagsRaw as Record<string, unknown>)) {
    if (typeof version !== 'string') {
      throw new Error(`npm view ${packageName} dist-tags.${tag} is not a string`);
    }
    distTags[tag] = version;
  }
  const versions = typeof answer.versions === 'string' ? [answer.versions] : answer.versions;
  if (!Array.isArray(versions) || versions.some((version) => typeof version !== 'string')) {
    throw new Error(`npm view ${packageName} versions must contain version strings`);
  }
  return { distTags, versions };
}

/** ISO calendar date (UTC) — the shape `registry.verifiedAt` has always used. */
export function calendarDateStamp(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** The method string every tracked registry block carries. */
export const REGISTRY_METHOD = 'read-only npm view versions + dist-tags';

/**
 * The dist-tag the source line publishes onto: the channel tag for a pre-1.0
 * prerelease, `latest` for the 1.0 prerelease line (owner ruling 2026-10-07)
 * and for stable lines. Shares the publisher's own rule (`npmPublishTag`) so
 * the tag the record is read from can never drift from the tag the publish act
 * wrote — with one caveat worth knowing: on the 1.0 line that is `latest`, and
 * the `alpha` alias beside it is written by the release workflow AFTER the
 * publish step (the alias re-point is best-effort and owned by the internal
 * release procedure, not published), so a read-back taken inside the publish
 * step records the alias as it still stands and the workflow re-reads the
 * registry after the re-point. Both reads go through this function; only the
 * moment differs.
 */
export function registryLineTag(version: string): string {
  const parsed = tryParseLineVersion(version);
  if (!parsed) throw new Error(`registryLineTag: not a line version: ${version}`);
  return parsed.prerelease === undefined ? 'latest' : npmPublishTag(version);
}

/** Compare two line versions (strict parse; both must be real line versions). */
function byLineVersionDescending(a: string, b: string): number {
  return compare(b, a);
}

/** `major.minor.patch` of a line version — the identity a release line shares. */
function sourceLineBase(version: string): string {
  const parsed = tryParseLineVersion(version);
  if (!parsed) throw new Error(`sourceLineBase: not a line version: ${version}`);
  return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

/**
 * Rewrite one release-state document from live registry answers. Pure (the
 * caller owns I/O), so the drift tests run it without a network.
 *
 * Rules:
 *   - an unpublished package keeps its absence: no registry object is
 *     manufactured (the schema's P6 rule); it still joins `missingPackages`,
 *     because the offline check requires `publishedPackages ∪ missingPackages`
 *     to partition the WHOLE package set — a train that has not published
 *     every package is not a complete one;
 *   - a published package's registry object becomes exactly the dist-tags the
 *     registry serves (a tag the registry no longer serves disappears); a
 *     published package with no `latest` tag fails closed, since the offline
 *     check requires it;
 *   - `latestPrerelease` is recomputed from the same answers: the newest version
 *     of the source line the published packages serve on the line tag (a stable
 *     source line lands on its own release; the field name predates the stable
 *     cut but the value it carries is the line the registry is serving), the
 *     partition of published/missing packages, and `state`.
 */
export function rewriteRegistryBlock(
  document: ReleaseStateDocument,
  evidenceByName: Readonly<Record<string, RegistryEvidence>>,
  verifiedAt: string,
): ReleaseStateDocument {
  const packages = document.packages.map((entry) => {
    if (entry.status === 'unpublished') return { ...entry };
    const evidence = evidenceByName[entry.name];
    if (!evidence) {
      throw new Error(`rewriteRegistryBlock: no registry evidence for ${entry.name}`);
    }
    if (!evidence.distTags.latest) {
      throw new Error(`rewriteRegistryBlock: ${entry.name} serves no latest dist-tag`);
    }
    return { ...entry, registry: { ...evidence.distTags } };
  });

  const publishedNames = packages
    .filter((entry) => entry.status === 'published')
    .map((entry) => entry.name);
  const unpublishedNames = packages
    .filter((entry) => entry.status === 'unpublished')
    .map((entry) => entry.name);
  const lineTag = registryLineTag(document.sourceVersion);
  const lineBase = sourceLineBase(document.sourceVersion);
  // The newest version OF THE SOURCE LINE the published packages serve on the
  // line tag is the version the release line is serving; packages that do not
  // carry it (and packages that have never published) are the "missing" set.
  // Filtering by line base keeps a package still serving the previous line on
  // some other tag from voting this line's version in.
  const servingVersions = publishedNames
    .map((name) => evidenceByName[name]?.distTags[lineTag])
    .filter((version): version is string => typeof version === 'string')
    .filter((version) => sourceLineBase(version) === lineBase);
  if (servingVersions.length === 0) {
    throw new Error(
      `rewriteRegistryBlock: no published package serves ${lineBase}.x on ${lineTag} ` +
        `(source line ${document.sourceVersion})`,
    );
  }
  const lineVersion = [...servingVersions].sort(byLineVersionDescending)[0]!;
  const publishedPackages = publishedNames.filter((name) =>
    (evidenceByName[name]?.versions ?? []).includes(lineVersion),
  );
  const missingPackages = [
    ...publishedNames.filter((name) => !publishedPackages.includes(name)),
    ...unpublishedNames,
  ];

  const registry = (document.registry ?? {}) as Record<string, unknown>;
  return {
    ...document,
    registry: { ...registry, verifiedAt, method: REGISTRY_METHOD },
    packages,
    latestPrerelease: {
      ...document.latestPrerelease,
      version: lineVersion,
      distTag: lineTag,
      state: missingPackages.length === 0 ? 'complete' : 'partial',
      publishedPackages,
      missingPackages,
      // The prose note is rewritten with the values: a hand-written sentence
      // about an older read-back is exactly the stale-copy class this sync
      // exists to end.
      note:
        `Registry read-back on ${verifiedAt} (tools/release/registry-sync.ts): the ` +
        `per-package registry blocks record the dist-tags npm served, and ` +
        `${lineVersion} is the newest version of the ${lineBase} line served on ${lineTag}.`,
    },
  };
}

export interface RegistrySyncResult {
  verifiedAt: string;
  /** The prerelease line the registry currently serves. */
  latestPrerelease: string;
  /** Per published package: the `latest` dist-tag version. */
  latest: Record<string, string>;
}

/**
 * The sync step of the publish train: read the tracked release-state, query
 * the live registry for every published package, rewrite the block, and
 * refresh the generated release-line module
 * through the site's own generator. Fails closed on any query or write error.
 */
export async function syncRegistryState(options: {
  root: string;
  query?: RegistryEvidenceQuery;
  expectedPublished?: ReadonlyMap<string, { version: string; tags: readonly string[] }>;
  now?: () => Date;
  /** Skip the site-content regeneration (tests, pure-write callers). */
  regenerate?: boolean;
  runGenerator?: (script: string) => Promise<void>;
  log?: (message: string) => void;
}): Promise<RegistrySyncResult> {
  const readPath = (relative: string): string => join(options.root, relative);
  const document = JSON.parse(
    await readFile(readPath(RELEASE_STATE_PATH), 'utf8'),
  ) as ReleaseStateDocument;
  const query = options.query ?? npmRegistryEvidence;
  const evidenceByName: Record<string, RegistryEvidence> = {};
  const packages: ReleaseStatePackageEntry[] = [];
  for (const entry of document.packages) {
    const release = options.expectedPublished?.get(entry.name);
    if (entry.status === 'unpublished' && !release) {
      packages.push(entry);
      continue;
    }
    const evidence = await query(entry.name);
    if (options.expectedPublished) {
      const expected = { ...entry.registry };
      if (release) {
        if (!evidence.versions.includes(release.version)) {
          throw new Error(
            `registry sync: ${entry.name}@${release.version} disappeared before read-back`,
          );
        }
        for (const tag of release.tags) expected[tag] = release.version;
      }
      const [changed] = registryTagDifferences(expected, evidence.distTags);
      if (changed !== undefined) {
        throw new Error(
          `registry sync: ${entry.name} has unexpected dist-tag ${changed} (${evidence.distTags[changed] ?? 'absent'}, expected ${expected[changed] ?? 'absent'})`,
        );
      }
    }
    evidenceByName[entry.name] = evidence;
    packages.push({ ...entry, status: 'published' });
  }
  const verifiedAt = calendarDateStamp(options.now?.() ?? new Date());
  const synced = rewriteRegistryBlock({ ...document, packages }, evidenceByName, verifiedAt);
  await writeFile(readPath(RELEASE_STATE_PATH), `${JSON.stringify(synced, null, 2)}\n`);

  if (options.regenerate !== false) {
    const catalog = {
      verifiedAt,
      packages: Object.fromEntries(
        synced.packages.map((entry) => [entry.name, entry.registry ?? null]),
      ),
      latest: synced.latestPrerelease.version,
      commonCompleteVersion: synced.commonCompleteVersion,
    };
    await mkdir(readPath('www/content'), { recursive: true });
    await writeFile(readPath('www/content/releases.json'), JSON.stringify(catalog, null, 2) + '\n');
    const runGenerator =
      options.runGenerator ??
      (async (script: string) => {
        const result = await spawnCommand('pnpm', {
          args: ['--dir', 'www', 'run', script],
          cwd: options.root,
          stdin: 'null',
          stdout: 'piped',
          stderr: 'piped',
        });
        if (!result.success) {
          throw new Error(
            `registry sync: ${script} failed: ${decode(result.stderr).trim() || `exit ${result.code}`}`,
          );
        }
      });
    await runGenerator(SITE_CONTENT_GENERATOR);
  }

  const latest: Record<string, string> = {};
  for (const entry of synced.packages) {
    if (entry.status === 'published') latest[entry.name] = entry.registry!.latest!;
  }
  options.log?.(
    `[registry-sync] registry block synced (verified ${verifiedAt}): ` +
      `${Object.entries(latest)
        .map(([name, version]) => `${name.replace('@openelement/', '')}=${version}`)
        .join(' ')}; latestPrerelease ${synced.latestPrerelease.version} ` +
      `(${synced.latestPrerelease.state}, tag ${synced.latestPrerelease.distTag})`,
  );
  return {
    verifiedAt,
    latestPrerelease: synced.latestPrerelease.version,
    latest,
  };
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  await syncRegistryState({ root, log: console.log });
}
