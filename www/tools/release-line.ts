import { parseNpmTagObservation } from '../lib/npm-tag-observation.ts';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import process from 'node:process';

const siteRoot = fileURLToPath(new URL('../', import.meta.url));
const outputs = new Map<string, string>();
const { version: sourceVersion, dependencies } = JSON.parse(
  await readFile(join(siteRoot, 'package.json'), 'utf8'),
);
// Source checkouts document their own declarations. Installed sites receive
// the same module as content because npm archives omit the framework sources.
const reference = join(siteRoot, 'app/data/_generated-reference.ts');
if (dependencies['@openelement/router'].startsWith('workspace:')) {
  const { referenceModule } = await import('../../tools/repo/generate-reference.ts');
  outputs.set(reference, await referenceModule());
} else {
  await readFile(reference);
}
const catalog = JSON.parse(await readFile(join(siteRoot, 'content/releases.json'), 'utf8'));
const releaseState = {
  packages: Object.entries(catalog.packages as Record<string, Record<string, string> | null>).map(
    ([name, registry]) => ({
      name,
      status: registry ? 'published' : 'unpublished',
      registry: registry ?? undefined,
    }),
  ),
  latestPrerelease: { version: catalog.latest },
  registry: { verifiedAt: catalog.verifiedAt },
  commonCompleteVersion: catalog.commonCompleteVersion,
};
const names = releaseState.packages.map(({ name }) => name);
const observationFile = process.env.OPENELEMENT_NPM_OBSERVATION_FILE;
const npmObservation = observationFile
  ? parseNpmTagObservation(await readFile(observationFile, 'utf8'), names)
  : null;
const historicalTags = Object.fromEntries(
  releaseState.packages.map(({ name, registry }) => [
    name,
    { latest: registry?.latest, alpha: registry?.alpha },
  ]),
);
// Schema v4 (#1557): only published packages carry dist-tags; an unpublished
// package has no @alpha tag and cannot vote on the published claim.
const publishedPackages = releaseState.packages.filter((pkg) => pkg.status !== 'unpublished');
const alphaResolutions = publishedPackages.map((pkg) => pkg.registry?.alpha);
// The source line counts as published only when EVERY published package's
// @alpha dist-tag resolves to it — a partial train must still read as
// unpublished.
const sourceLinePublished =
  publishedPackages.length === releaseState.packages.length &&
  alphaResolutions.length > 0 &&
  alphaResolutions.every((v) => v === sourceVersion);
const createEntry = publishedPackages.find((pkg) => pkg.name === '@openelement/create');
const alphaResolvesTo = createEntry?.registry?.alpha ?? 'unknown';

// The one prerelease version every published package serves on `latest`
// (release-state `latestPrerelease`), cross-checked against the per-package
// `latest` blocks: a sentence naming the current 1.0 alpha line must read one
// version, and a partial or stale record must fail the build instead of
// printing a version the registry does not serve.
const latestPrereleaseVersion = releaseState.latestPrerelease?.version;
if (latestPrereleaseVersion === undefined || !latestPrereleaseVersion.includes('-')) {
  throw new Error(
    'generate-release-line: www/content/releases.json carries no ' +
      'latestPrerelease.version — the current alpha line cannot be derived.',
  );
}
const sharedLatest = [...new Set(publishedPackages.map((pkg) => pkg.registry?.latest))];
if (sharedLatest.length !== 1 || sharedLatest[0] !== latestPrereleaseVersion) {
  throw new Error(
    'generate-release-line: release-state per-package `latest` values ' +
      `(${sharedLatest.join(', ') || 'none'}) disagree with latestPrerelease.version ` +
      `(${latestPrereleaseVersion}) — the alpha-line sentence cannot name one version.`,
  );
}

// The shared stable version, when present, must be served by every package.
const commonCompleteVersion = releaseState.commonCompleteVersion ?? null;
if (commonCompleteVersion !== null) {
  if (
    typeof commonCompleteVersion !== 'string' ||
    !/^\d+\.\d+\.\d+$/u.test(commonCompleteVersion)
  ) {
    throw new Error(
      'generate-release-line: www/content/releases.json ' +
        `commonCompleteVersion must be a stable x.y.z or null (got ${JSON.stringify(commonCompleteVersion)}).`,
    );
  }
  for (const pkg of publishedPackages) {
    const versions = Object.values(pkg.registry ?? {}).filter(
      (value): value is string => typeof value === 'string',
    );
    if (!versions.includes(commonCompleteVersion)) {
      throw new Error(
        `generate-release-line: commonCompleteVersion ${commonCompleteVersion} is absent ` +
          `from ${pkg.name}'s registry block — the register cannot name it.`,
      );
    }
  }
}
const publishedLatest = Object.fromEntries(
  publishedPackages.map((pkg) => [pkg.name, `v${pkg.registry!.latest}`]),
);
const unreleasedPackages = releaseState.packages
  .filter((pkg) => pkg.status === 'unpublished')
  .map((pkg) => pkg.name);

// Roadmap publish-state drift guard: app/routes/roadmap.tsx must not
// hand-write an alpha-train publish claim beside
// www/content/releases.json — that status is derived in
// www/app/data/version.ts from the same generated truth, so whichever claim
// contradicts the tracked registry state fails here and turns CI red
// (www#check:content-data) instead of shipping a stale roadmap row.
const roadmapSource = await readFile(join(siteRoot, 'app/routes/roadmap.tsx'), 'utf8');
const contradictingClaims = sourceLinePublished
  ? [/repository baseline/iu, /not yet on npm/iu, /仓库基线——尚未发布到 npm/u]
  : [/published to npm under the @alpha dist-tag/iu, /已通过 @alpha dist-tag 发布到 npm/u];
const roadmapDrift = contradictingClaims.filter((claim) => claim.test(roadmapSource));
if (roadmapDrift.length > 0) {
  console.error(
    'roadmap publish-state drift: app/routes/roadmap.tsx hand-writes an alpha-train ' +
      'publish claim that contradicts www/content/releases.json; the status ' +
      'must stay derived from www/app/data/version.ts.',
  );
  for (const claim of roadmapDrift) console.error(`  ${claim}`);
  process.exit(1);
}

outputs.set(
  join(siteRoot, 'app/data/_generated-release-line.ts'),
  `// GENERATED by www/tools/release-line.ts from
// www/content/releases.json — do not edit by hand. Regenerate with
// \`pnpm --filter @openelement/www run generate:content\` (part of site:build).
export const SOURCE_VERSION = '${sourceVersion}';
export const SOURCE_LINE_PUBLISHED = ${sourceLinePublished};
export const ALPHA_RESOLVES_TO = '${alphaResolvesTo}';
/** release-state packages[] length: the published consumer surface size. */
export const PACKAGE_COUNT = ${releaseState.packages.length};
/** The prerelease recorded for every published package on \`latest\`. */
export const LATEST_PRERELEASE_VERSION = '${latestPrereleaseVersion}';
export const PUBLISHED_LATEST = ${JSON.stringify(publishedLatest)};
export const HISTORICAL_REGISTRY_DATE = ${JSON.stringify(releaseState.registry.verifiedAt)};
export const HISTORICAL_NPM_TAGS = ${JSON.stringify(historicalTags)};
export const NPM_TAG_OBSERVATION = ${JSON.stringify(npmObservation)};
export const UNRELEASED_PACKAGES = ${JSON.stringify(unreleasedPackages)};
export const COMMON_PUBLISHED_VERSION: string | null = ${JSON.stringify(commonCompleteVersion)};
`,
);

export default { files: outputs };
