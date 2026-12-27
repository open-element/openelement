#!/usr/bin/env node
/**
 * Owner-run npm read-back for the single manual ledger:
 * `docs/release/release-state.json`.
 *
 *   node tools/release/sync-registry-state.ts --check [--root=<dir>]
 *   node tools/release/sync-registry-state.ts --write [--root=<dir>] [--date=YYYY-MM-DD]
 *
 * `--check` compares `npm view <pkg> dist-tags --json` for every published
 * retained package with the ledger's registry blocks and `latestPrerelease`;
 * it reports per-package drift and never writes. `--write` refreshes only the
 * registry blocks, `registry.verifiedAt` and `latestPrerelease` (preserving
 * `sourceVersion`/`activeTarget`/`maturity` and unknown/local fields), then
 * rewrites `www/content/releases.json` through the exported catalog generator.
 * npm is queried read-only; there is no CI registry sync. Run
 * `pnpm run generate:all` afterwards for the remaining site content.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { runWithOutput } from '../lib/node-command.ts';
import {
  RELEASE_STATE_PATH,
  RELEASES_CATALOG_PATH,
  renderReleasesCatalog,
} from './generate-releases-catalog.ts';
import { isMainModule } from '../lib/is-main-module.ts';

export type NpmRunner = (packageName: string) => Promise<string>;
export type RegistryObservations = Readonly<Record<string, unknown>>;
export type RegistryMode = 'check' | 'write';

export interface RegistryCheckResult {
  drifts: string[];
  latest: string;
  verifiedAt: string | null;
  publishedCount: number;
}

export interface RegistrySyncResult extends RegistryCheckResult {
  mode: RegistryMode;
}

export interface RegistrySyncOptions {
  root: string;
  mode: RegistryMode;
  date: string;
  runner: NpmRunner;
}

export interface SyncCliArgs {
  mode: RegistryMode;
  root: string | undefined;
  date: string;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(message);
  return value;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Strict calendar date (YYYY-MM-DD, UTC) used by registry.verifiedAt and --date. */
function assertCalendarDate(value: string): void {
  assert(/^\d{4}-\d{2}-\d{2}$/u.test(value), `date must be YYYY-MM-DD, got '${value}'`);
  const parsed = new Date(`${value}T00:00:00Z`);
  assert(
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value,
    `date is not a real calendar date: '${value}'`,
  );
}

/** Parse the JSON object printed by `npm view <pkg> dist-tags --json`. */
export function parseDistTags(stdout: string, packageName: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    throw new Error(
      `npm view ${packageName} dist-tags returned invalid JSON: ${errorMessage(error)}`,
    );
  }
  // npm 12 may wrap a single result object in a one-element list.
  if (Array.isArray(parsed) && parsed.length === 1) parsed = parsed[0];
  assert(isRecord(parsed), `npm view ${packageName} dist-tags returned a non-object`);
  const tags: Record<string, string> = {};
  for (const [tag, version] of Object.entries(parsed)) {
    assert(
      typeof version === 'string' && version.length > 0,
      `npm view ${packageName} dist-tags.${tag} must be a non-empty version string`,
    );
    tags[tag] = version;
  }
  return Object.fromEntries(Object.entries(tags).sort(([a], [b]) => a.localeCompare(b)));
}

/** Production read-only npm runner; never calls a write/publish/dist-tag command. */
export function createNpmRunner(): NpmRunner {
  return async (packageName) => {
    const result = await runWithOutput('npm', ['view', packageName, 'dist-tags', '--json'], {
      stdin: 'null',
    });
    if (result.success) return result.stdout;
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(`npm view ${packageName} dist-tags failed: ${detail || `exit ${result.code}`}`);
  };
}

function readPackages(state: unknown): Record<string, unknown>[] {
  const doc = record(state, 'release-state must be a JSON object');
  assert(
    Array.isArray(doc.packages) && doc.packages.length > 0,
    'release-state packages must be a non-empty array',
  );
  const names = new Set<string>();
  const entries: Record<string, unknown>[] = [];
  for (const raw of doc.packages) {
    assert(
      isRecord(raw) && typeof raw.name === 'string' && raw.name.length > 0,
      'release-state package entry must have a name',
    );
    assert(!names.has(raw.name), `duplicate release-state package ${raw.name}`);
    names.add(raw.name);
    assert(
      raw.status === 'published' || raw.status === 'unpublished',
      `${raw.name}: status must be published or unpublished`,
    );
    entries.push(raw);
  }
  return entries;
}

interface NormalizedState {
  doc: Record<string, unknown>;
  registry: Record<string, unknown>;
  latestPrerelease: Record<string, unknown>;
  packages: Record<string, unknown>[];
  tagsByName: Record<string, Record<string, string>>;
  publishedNames: string[];
  missingNames: string[];
  latest: string;
}

function normalize(state: unknown, observations: unknown): NormalizedState {
  const doc = record(state, 'release-state must be a JSON object');
  const registry = record(doc.registry, 'release-state registry must be an object');
  const latestPrerelease = record(
    doc.latestPrerelease,
    'release-state latestPrerelease must be an object',
  );
  const entries = readPackages(doc);
  const obs = record(observations, 'npm observations must be an object');
  const tagsByName: Record<string, Record<string, string>> = {};
  const publishedNames: string[] = [];
  const missingNames: string[] = [];
  const packages: Record<string, unknown>[] = [];
  for (const entry of entries) {
    const name = entry.name as string;
    if (entry.status === 'unpublished') {
      missingNames.push(name);
      packages.push({ ...entry });
      continue;
    }
    publishedNames.push(name);
    const rawTags = record(obs[name], `${name}: missing npm dist-tags observation`);
    const tags: Record<string, string> = {};
    for (const [tag, version] of Object.entries(rawTags)) {
      assert(
        typeof version === 'string' && version.length > 0,
        `${name}: npm dist-tags.${tag} must be a non-empty version string`,
      );
      tags[tag] = version;
    }
    assert(
      typeof tags.latest === 'string' && tags.latest.length > 0,
      `${name}: npm serves no latest dist-tag`,
    );
    tagsByName[name] = Object.fromEntries(
      Object.entries(tags).sort(([a], [b]) => a.localeCompare(b)),
    );
    packages.push({ ...entry });
  }
  assert(publishedNames.length > 0, 'release-state must contain at least one published package');
  const latestVersions = [...new Set(publishedNames.map((name) => tagsByName[name]!.latest))];
  assert(
    latestVersions.length === 1,
    `published packages disagree on npm latest: ${latestVersions.sort().join(', ')}`,
  );
  const latest = latestVersions[0]!;
  const common = doc.commonCompleteVersion;
  if (common !== undefined && common !== null) {
    assert(
      typeof common === 'string' && common.length > 0,
      'release-state commonCompleteVersion must be a non-empty string or null',
    );
    for (const name of publishedNames) {
      assert(
        Object.values(tagsByName[name]!).includes(common),
        `${name}: npm dist-tags do not include commonCompleteVersion ${common}`,
      );
    }
  }
  return {
    doc,
    registry,
    latestPrerelease,
    packages,
    tagsByName,
    publishedNames,
    missingNames,
    latest,
  };
}

function formatTags(tags: Record<string, string>): string {
  return Object.entries(tags)
    .map(([tag, version]) => `${tag}=${version}`)
    .join(', ');
}

function sameMembers(value: unknown, expected: readonly string[]): boolean {
  if (!Array.isArray(value) || value.length !== expected.length) return false;
  if (new Set(value).size !== expected.length) return false;
  return expected.every((name) => value.includes(name));
}

/**
 * Pure ledger rewrite from npm dist-tag observations. Only registry blocks,
 * registry.verifiedAt and latestPrerelease change; sourceVersion, activeTarget,
 * maturity, commonCompleteVersion and unknown/local fields are preserved.
 */
export function nextRegistryState(
  state: unknown,
  observations: RegistryObservations,
  date: string,
): Record<string, unknown> {
  assertCalendarDate(date);
  const norm = normalize(state, observations);
  const packages = norm.packages.map((entry) =>
    entry.status === 'published'
      ? { ...entry, registry: { ...norm.tagsByName[entry.name as string]! } }
      : { ...entry },
  );
  return {
    ...norm.doc,
    registry: { ...norm.registry, verifiedAt: date },
    packages,
    latestPrerelease: {
      ...norm.latestPrerelease,
      version: norm.latest,
      distTag: 'latest',
      state: norm.missingNames.length === 0 ? 'complete' : 'partial',
      publishedPackages: [...norm.publishedNames],
      missingPackages: [...norm.missingNames],
      note:
        `Registry read-back on ${date} (tools/release/sync-registry-state.ts): the ` +
        `per-package registry blocks record the dist-tags npm served, and ${norm.latest} ` +
        'is the shared latest version.',
    },
  };
}

/** Compare live dist-tag observations with the ledger; returns per-package/field drift. */
export function checkRegistryState(
  state: unknown,
  observations: RegistryObservations,
): RegistryCheckResult {
  const norm = normalize(state, observations);
  const drifts: string[] = [];
  for (const entry of norm.packages) {
    if (entry.status !== 'published') continue;
    const name = entry.name as string;
    const observed = norm.tagsByName[name]!;
    const recorded = entry.registry;
    if (!isRecord(recorded)) {
      drifts.push(`${name}: registry block is missing; npm serves ${formatTags(observed)}`);
      continue;
    }
    const tags = [...new Set([...Object.keys(recorded), ...Object.keys(observed)])].sort();
    for (const tag of tags) {
      const actual = observed[tag];
      const stored = recorded[tag];
      if (typeof stored !== 'string') {
        drifts.push(
          `${name}: registry.${tag} ${stored === undefined ? 'is missing' : 'is not a string'}; ` +
            `npm serves ${actual ?? 'no such tag'}`,
        );
      } else if (actual === undefined) {
        drifts.push(`${name}: registry.${tag}=${stored} but npm serves no ${tag} tag`);
      } else if (actual !== stored) {
        drifts.push(`${name}: registry.${tag} ${stored} != npm ${actual}`);
      }
    }
  }
  const expectedState = norm.missingNames.length === 0 ? 'complete' : 'partial';
  if (norm.latestPrerelease.version !== norm.latest) {
    drifts.push(
      `latestPrerelease.version ${JSON.stringify(norm.latestPrerelease.version)} != ` +
        `npm shared latest ${norm.latest}`,
    );
  }
  if (norm.latestPrerelease.distTag !== 'latest') {
    drifts.push(
      `latestPrerelease.distTag ${JSON.stringify(norm.latestPrerelease.distTag)} != "latest"`,
    );
  }
  if (norm.latestPrerelease.state !== expectedState) {
    drifts.push(
      `latestPrerelease.state ${JSON.stringify(norm.latestPrerelease.state)} != "${expectedState}"`,
    );
  }
  if (!sameMembers(norm.latestPrerelease.publishedPackages, norm.publishedNames)) {
    drifts.push(
      'latestPrerelease.publishedPackages disagrees with release-state published packages',
    );
  }
  if (!sameMembers(norm.latestPrerelease.missingPackages, norm.missingNames)) {
    drifts.push(
      'latestPrerelease.missingPackages disagrees with release-state unpublished packages',
    );
  }
  const verifiedAt = typeof norm.registry.verifiedAt === 'string' ? norm.registry.verifiedAt : null;
  return { drifts, latest: norm.latest, verifiedAt, publishedCount: norm.publishedNames.length };
}

/** Query only published retained packages (read-only) and parse their dist-tags. */
export async function observeRegistry(
  state: unknown,
  runner: NpmRunner,
): Promise<Record<string, unknown>> {
  const entries = readPackages(state);
  const observations: Record<string, unknown> = {};
  for (const entry of entries) {
    const name = entry.name as string;
    if (entry.status === 'unpublished') {
      observations[name] = null;
      continue;
    }
    observations[name] = parseDistTags(await runner(name), name);
  }
  return observations;
}

/** Read ledger, query npm, then check or write + project the catalog. */
export async function runRegistrySync(options: RegistrySyncOptions): Promise<RegistrySyncResult> {
  const { root, mode, date, runner } = options;
  assertCalendarDate(date);
  const statePath = join(root, RELEASE_STATE_PATH);
  const catalogPath = join(root, RELEASES_CATALOG_PATH);
  let state: unknown;
  try {
    state = JSON.parse(await readFile(statePath, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${RELEASE_STATE_PATH}: ${errorMessage(error)}`);
  }
  const observations = await observeRegistry(state, runner);
  if (mode === 'check') {
    return { mode, ...checkRegistryState(state, observations) };
  }
  const next = nextRegistryState(state, observations, date);
  const catalog = renderReleasesCatalog(next);
  await mkdir(dirname(catalogPath), { recursive: true });
  await writeFile(statePath, `${JSON.stringify(next, null, 2)}\n`);
  await writeFile(catalogPath, catalog);
  const latest = (next.latestPrerelease as Record<string, unknown>).version;
  const packages = next.packages as Array<Record<string, unknown>>;
  return {
    mode,
    drifts: [],
    latest: String(latest),
    verifiedAt: date,
    publishedCount: packages.filter((entry) => entry.status === 'published').length,
  };
}

export function parseSyncArgs(argv: readonly string[]): SyncCliArgs {
  let mode: RegistryMode | undefined;
  let root: string | undefined;
  let date: string | undefined;
  for (const arg of argv) {
    if (arg === '--check' || arg === '--write') {
      assert(mode === undefined, 'pass exactly one of --check or --write');
      mode = arg === '--check' ? 'check' : 'write';
    } else if (arg.startsWith('--root=')) {
      root = arg.slice('--root='.length);
      assert(root.length > 0, '--root must not be empty');
    } else if (arg.startsWith('--date=')) {
      date = arg.slice('--date='.length);
    } else {
      throw new Error(`sync-registry-state: unknown argument '${arg}'`);
    }
  }
  assert(
    mode !== undefined,
    'usage: node tools/release/sync-registry-state.ts --check | --write [--root=<dir>] [--date=YYYY-MM-DD]',
  );
  const stamp = date ?? new Date().toISOString().slice(0, 10);
  assertCalendarDate(stamp);
  return { mode, root, date: stamp };
}

async function main(): Promise<void> {
  const args = parseSyncArgs(process.argv.slice(2));
  const root = args.root ?? fileURLToPath(new URL('../../', import.meta.url));
  const result = await runRegistrySync({
    root,
    mode: args.mode,
    date: args.date,
    runner: createNpmRunner(),
  });
  if (args.mode === 'check') {
    if (result.drifts.length > 0) {
      for (const drift of result.drifts) console.error(`registry drift: ${drift}`);
      console.error(
        `sync-registry-state: ${result.drifts.length} registry drift(s); nothing written.`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(
      `registry check: ${result.publishedCount} published packages match npm dist-tags ` +
        `(latest ${result.latest}); ledger ${RELEASE_STATE_PATH} verifiedAt ${result.verifiedAt ?? 'missing'}`,
    );
    return;
  }
  console.log(
    `registry write: updated ${result.publishedCount} registry blocks; latest ${result.latest}; ` +
      `verifiedAt ${result.verifiedAt}; wrote ${RELEASE_STATE_PATH} and ${RELEASES_CATALOG_PATH}`,
  );
}

if (isMainModule(import.meta)) {
  try {
    await main();
  } catch (error) {
    console.error(`sync-registry-state: ${errorMessage(error)}`);
    process.exitCode = 1;
  }
}
