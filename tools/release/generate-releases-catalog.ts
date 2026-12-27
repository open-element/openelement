/**
 * Derive `www/content/releases.json` from `docs/release/release-state.json`.
 *
 * The release state is the ONE manually curated registry ledger (the owner
 * records npm read-back there after a release). The site catalog is a
 * generated projection of it; do not hand-edit either copy in tandem.
 *
 * `--check` verifies the tracked catalog is byte-identical to the projection
 * (run by `pnpm check` and the release gate). Without `--check` the catalog is
 * written. Usage:
 *
 *   node tools/release/generate-releases-catalog.ts [--check] [--root=<dir>]
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { isMainModule } from '../lib/is-main-module.ts';

export const RELEASE_STATE_PATH = 'docs/release/release-state.json';
export const RELEASES_CATALOG_PATH = 'www/content/releases.json';

export interface ReleasesCatalog {
  verifiedAt: string;
  packages: Record<string, Record<string, string> | null>;
  latest: string;
  commonCompleteVersion: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

/**
 * Project the release state onto the catalog the site consumes. Published
 * package tags are copied as recorded; unpublished packages project to null.
 */
export function catalogFromReleaseState(state: unknown): ReleasesCatalog {
  if (!isRecord(state)) throw new Error(`${RELEASE_STATE_PATH} must contain a JSON object`);
  if (!isRecord(state.registry)) {
    throw new Error(`${RELEASE_STATE_PATH}: registry must be an object`);
  }
  const verifiedAt = stringField(
    state.registry.verifiedAt,
    `${RELEASE_STATE_PATH}: registry.verifiedAt`,
  );
  if (!Array.isArray(state.packages) || state.packages.length === 0) {
    throw new Error(`${RELEASE_STATE_PATH}: packages must be a non-empty array`);
  }
  const packages: Record<string, Record<string, string> | null> = {};
  for (const [index, entry] of state.packages.entries()) {
    if (!isRecord(entry))
      throw new Error(`${RELEASE_STATE_PATH}: packages[${index}] must be an object`);
    const name = stringField(entry.name, `${RELEASE_STATE_PATH}: packages[${index}].name`);
    if (Object.hasOwn(packages, name)) {
      throw new Error(`${RELEASE_STATE_PATH}: duplicate package ${name}`);
    }
    if (entry.status === 'unpublished') {
      packages[name] = null;
      continue;
    }
    if (entry.status !== 'published' || !isRecord(entry.registry)) {
      throw new Error(
        `${RELEASE_STATE_PATH}: ${name} must be status \"published\" with a registry object, or \"unpublished\"`,
      );
    }
    const tags: Record<string, string> = {};
    for (const [tag, version] of Object.entries(entry.registry)) {
      tags[tag] = stringField(version, `${RELEASE_STATE_PATH}: ${name} registry.${tag}`);
    }
    packages[name] = Object.fromEntries(
      Object.entries(tags).sort(([a], [b]) => a.localeCompare(b)),
    );
  }
  const latestPrerelease = state.latestPrerelease;
  if (!isRecord(latestPrerelease)) {
    throw new Error(`${RELEASE_STATE_PATH}: latestPrerelease must be an object`);
  }
  const latest = stringField(
    latestPrerelease.version,
    `${RELEASE_STATE_PATH}: latestPrerelease.version`,
  );
  const published = Object.values(packages).filter(
    (tags): tags is Record<string, string> => tags !== null,
  );
  if (published.length === 0) {
    throw new Error(`${RELEASE_STATE_PATH}: at least one package must be published`);
  }
  for (const [name, tags] of Object.entries(packages)) {
    if (tags !== null && tags.latest !== latest) {
      throw new Error(
        `${RELEASE_STATE_PATH}: ${name} registry.latest (${tags.latest ?? 'missing'}) ` +
          `disagrees with latestPrerelease.version (${latest})`,
      );
    }
  }
  const commonCompleteVersion =
    state.commonCompleteVersion === undefined || state.commonCompleteVersion === null
      ? null
      : stringField(state.commonCompleteVersion, `${RELEASE_STATE_PATH}: commonCompleteVersion`);
  if (commonCompleteVersion !== null) {
    for (const [name, tags] of Object.entries(packages)) {
      if (tags !== null && !Object.values(tags).includes(commonCompleteVersion)) {
        throw new Error(
          `${RELEASE_STATE_PATH}: commonCompleteVersion ${commonCompleteVersion} is absent ` +
            `from ${name}'s registry block`,
        );
      }
    }
  }
  return { verifiedAt, packages, latest, commonCompleteVersion };
}

export function renderReleasesCatalog(state: unknown): string {
  return `${JSON.stringify(catalogFromReleaseState(state), null, 2)}\n`;
}

async function writeCatalog(root: string, check: boolean): Promise<void> {
  const statePath = join(root, RELEASE_STATE_PATH);
  const catalogPath = join(root, RELEASES_CATALOG_PATH);
  const state = JSON.parse(await readFile(statePath, 'utf8')) as unknown;
  const catalog = catalogFromReleaseState(state);
  const rendered = `${JSON.stringify(catalog, null, 2)}\n`;
  if (check) {
    let current: string;
    try {
      current = await readFile(catalogPath, 'utf8');
    } catch {
      throw new Error(
        `${RELEASES_CATALOG_PATH} is missing; run node tools/release/generate-releases-catalog.ts`,
      );
    }
    if (current !== rendered) {
      throw new Error(
        `${RELEASES_CATALOG_PATH} is stale; run node tools/release/generate-releases-catalog.ts ` +
          '(the catalog is generated from docs/release/release-state.json)',
      );
    }
    console.log(
      `releases:catalog: ${RELEASES_CATALOG_PATH} matches ${RELEASE_STATE_PATH} ` +
        `(${Object.keys(catalog.packages).length} packages, latest ${catalog.latest})`,
    );
    return;
  }
  await writeFile(catalogPath, rendered);
  console.log(`releases:catalog: wrote ${RELEASES_CATALOG_PATH} from ${RELEASE_STATE_PATH}`);
}

if (isMainModule(import.meta)) {
  const rootFlag = process.argv.find((token) => token.startsWith('--root='));
  const root =
    rootFlag?.slice('--root='.length) ?? fileURLToPath(new URL('../../', import.meta.url));
  try {
    await writeCatalog(root, process.argv.includes('--check'));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
