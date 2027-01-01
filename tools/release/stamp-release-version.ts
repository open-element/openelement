/**
 * stamp-release-version.ts — mechanical release-stamp writer (P6 single source).
 * Stamps a target version into the release-state projections: the three retained public package
 * manifests, the two workspace-private `packages/*` manifests, `CREATE_VERSION`, private
 * `www`/`tools/repo`/`tools/release` manifests,
 * `sourceVersion`/`activeTarget`/`maturity`, and README en/zh preview lines. Authored
 * and generated records (CHANGELOG, registry blocks, `releases.json`) are never touched. Dry-run default; `--write` applies changed files; invalid input and
 * missing/duplicate stamps fail closed before any write.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { PRIVATE_PACKAGE_MANIFEST_PATHS, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { assertPublicReleaseVersion, parseLineVersion, prereleaseChannel } from '../lib/version.ts';
import { isMainModule } from '../lib/is-main-module.ts';

export { PRIVATE_PACKAGE_MANIFEST_PATHS };
export const RELEASE_STATE_PATH = 'docs/release/release-state.json';
export const CREATE_VERSION_PATH = 'packages/create/src/version.ts';
export const README_PATHS = { en: 'README.md', zh: 'README.zh.md' } as const;
export const PACKAGE_MANIFEST_PATHS = RETAINED_PACKAGE_NAMES.map(
  (name) => `packages/${name.replace(/^@openelement\//u, '')}/package.json`,
);
export const PRIVATE_MANIFEST_PATHS = [
  'www/package.json',
  'tools/repo/package.json',
  'tools/release/package.json',
] as const;
export const STAMPED_PATHS = [
  RELEASE_STATE_PATH,
  ...PACKAGE_MANIFEST_PATHS,
  ...PRIVATE_PACKAGE_MANIFEST_PATHS,
  CREATE_VERSION_PATH,
  ...PRIVATE_MANIFEST_PATHS,
  README_PATHS.en,
  README_PATHS.zh,
] as const;
export type StampArgs = { version: string; write: boolean; root: string };
export type StampChange = { path: string; field: string; before: string; after: string };
export interface StampResult {
  version: string;
  maturity: string;
  changes: StampChange[];
  written: string[];
}

/** Maturity recorded in release-state for a valid release-line version. */
export function maturityFor(version: string): 'alpha' | 'beta' | 'rc' | 'stable' {
  assertPublicReleaseVersion(version);
  if (parseLineVersion(version).prerelease === undefined) return 'stable';
  const channel = prereleaseChannel(version);
  if (channel !== undefined) return channel;
  throw new Error(
    `Unsupported prerelease channel in ${JSON.stringify(version)}; expected alpha, beta or rc`,
  );
}

/** Parse `<version> [--write] [--root=<dir>]`; dry-run unless `--write` is given. */
export function parseStampArgs(
  argv: readonly string[],
  defaultRoot = fileURLToPath(new URL('../..', import.meta.url)),
): StampArgs {
  const rootArg = argv.find((arg) => arg.startsWith('--root='))?.slice('--root='.length);
  if (rootArg === '') throw new Error('--root requires a directory');
  const unknown = argv.find(
    (arg) => arg.startsWith('-') && arg !== '--write' && !arg.startsWith('--root='),
  );
  if (unknown !== undefined) throw new Error(`unknown option ${unknown}`);
  const positional = argv.filter((arg) => !arg.startsWith('-'));
  if (positional.length !== 1) {
    throw new Error(
      positional.length > 1
        ? `unexpected extra argument ${positional[1]}`
        : 'missing <version>; usage: node tools/release/stamp-release-version.ts <version> [--write] [--root=<dir>]',
    );
  }
  return { version: positional[0]!, write: argv.includes('--write'), root: rootArg ?? defaultRoot };
}

function parseObject(text: string, path: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    throw new Error(`${path}: must be a JSON object`);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${path}: invalid JSON (${error.message})`, { cause: error });
    }
    throw error;
  }
}

/** Rewrite one 2-space JSON file only when a requested field actually changes. */
function updateJson(
  files: Record<string, string>,
  path: string,
  fields: Readonly<Record<string, string>>,
  changes: StampChange[],
): string | undefined {
  const text = files[path]!;
  const state = parseObject(text, path);
  let changed = false;
  for (const [field, after] of Object.entries(fields)) {
    const before = state[field];
    if (typeof before !== 'string' || before.trim() === '') {
      throw new Error(`${path}: missing ${field} stamp`);
    }
    if (before === after) continue;
    changes.push({ path, field, before, after });
    state[field] = after;
    changed = true;
  }
  return changed ? `${JSON.stringify(state, null, 2)}\n` : undefined;
}

function updateCreateVersion(
  files: Record<string, string>,
  version: string,
  changes: StampChange[],
): string | undefined {
  const path = CREATE_VERSION_PATH;
  const text = files[path]!;
  const pattern = /(\bCREATE_VERSION\s*=\s*)(['"])([^'"]+)\2/gu;
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new Error(
      `${path}: ${matches.length === 0 ? 'missing' : `duplicate (${matches.length})`} CREATE_VERSION stamp`,
    );
  }
  const before = matches[0]![3]!;
  if (before === version) return undefined;
  changes.push({ path, field: 'CREATE_VERSION', before, after: version });
  return text.replace(
    pattern,
    (_whole, prefix: string, quote: string) => `${prefix}${quote}${version}${quote}`,
  );
}

function updateReadme(
  files: Record<string, string>,
  path: string,
  locale: 'en' | 'zh',
  version: string,
  changes: StampChange[],
): string | undefined {
  const text = files[path]!;
  const lines = text.split(/\r?\n/u);
  const keyword = locale === 'en' ? /\bpreview/iu : /预览/u;
  const sourceKeyword = locale === 'en' ? /\bsource\b/iu : /源码/u;
  const versionPattern = /\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/gu;
  const hasVersion = (line: string) => [...line.matchAll(versionPattern)].length > 0;
  // A "preview" link elsewhere in the README (for example "Build and preview")
  // is documentation, not the source-preview line. Require a version stamp and
  // narrow to source-preview wording when more than one candidate remains.
  const isPreview = (line: string) =>
    line.trim() !== '' && !line.trim().startsWith('#') && keyword.test(line) && hasVersion(line);
  const candidates = lines.flatMap((line, index) => (isPreview(line) ? [index] : []));
  const sourceCandidates = candidates.filter((index) => sourceKeyword.test(lines[index]!));
  const indexes = sourceCandidates.length > 0 ? sourceCandidates : candidates;
  if (indexes.length !== 1) {
    const kind = indexes.length === 0 ? 'missing' : 'duplicate';
    throw new Error(`${path}: ${kind} source-preview line`);
  }
  const index = indexes[0]!;
  const line = lines[index]!;
  const matches = [...line.matchAll(/\bv?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/gu)];
  if (matches.length !== 1) {
    throw new Error(
      `${path}: source-preview line must contain exactly one version stamp (found ${matches.length})`,
    );
  }
  const match = matches[0]!;
  const before = match[0];
  const after = `${before.startsWith('v') ? 'v' : ''}${version}`;
  if (before === after) return undefined;
  changes.push({ path, field: 'source-preview', before, after });
  lines[index] = line.slice(0, match.index) + after + line.slice(match.index! + before.length);
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

/** Plan and optionally apply one stamp; any invalid input throws before a write. */
export async function stampReleaseVersion(
  root: string,
  version: string,
  options: { write?: boolean } = {},
): Promise<StampResult> {
  const maturity = maturityFor(version);
  const files = Object.fromEntries(
    await Promise.all(
      STAMPED_PATHS.map(async (path) => {
        try {
          return [path, await readFile(join(root, path), 'utf8')] as const;
        } catch (error) {
          const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
          throw new Error(
            `${path}: ${missing ? 'missing required file' : (error as Error).message}`,
            { cause: error },
          );
        }
      }),
    ),
  );
  const changes: StampChange[] = [];
  const updates = new Map<string, string>();
  const add = (path: string, content: string | undefined) => {
    if (content !== undefined) updates.set(path, content);
  };
  for (const path of [
    ...PACKAGE_MANIFEST_PATHS,
    ...PRIVATE_PACKAGE_MANIFEST_PATHS,
    ...PRIVATE_MANIFEST_PATHS,
  ]) {
    add(path, updateJson(files, path, { version }, changes));
  }
  const stateFields = { sourceVersion: version, activeTarget: `v${version}`, maturity };
  add(RELEASE_STATE_PATH, updateJson(files, RELEASE_STATE_PATH, stateFields, changes));
  add(CREATE_VERSION_PATH, updateCreateVersion(files, version, changes));
  add(README_PATHS.en, updateReadme(files, README_PATHS.en, 'en', version, changes));
  add(README_PATHS.zh, updateReadme(files, README_PATHS.zh, 'zh', version, changes));
  const written: string[] = [];
  if (options.write === true) {
    for (const [path, content] of updates) {
      await writeFile(join(root, path), content, 'utf8');
      written.push(path);
    }
  }
  return { version, maturity, changes, written };
}

if (isMainModule(import.meta)) {
  try {
    const { version, write, root } = parseStampArgs(process.argv.slice(2));
    const { maturity, changes } = await stampReleaseVersion(root, version, { write });
    for (const change of changes) {
      console.log(`${change.path}: ${change.field} ${change.before} -> ${change.after}`);
    }
    const files = new Set(changes.map((change) => change.path)).size;
    console.log(
      changes.length === 0
        ? `release stamp: already at ${version} (${maturity}); no changes`
        : `release stamp: ${write ? 'applied' : 'dry-run'} ${changes.length} change(s) in ${files} file(s) for ${version} (${maturity})${write ? '' : '; pass --write to apply'}`,
    );
  } catch (error) {
    console.error(
      `stamp-release-version: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
