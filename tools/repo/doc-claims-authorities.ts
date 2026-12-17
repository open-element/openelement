/**
 * The doc-claims AUTHORITIES layer (ADR-0189 split of
 * tools/repo/check-doc-claims.ts): read every machine fact the covered prose is
 * checked against — release versions, package exports/scripts, CI jobs, ADR ids, the covered-file list and the page list
 * check:doc-figures owns. Reads the tree, owns no claim rule.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import { parse } from 'yaml';
import { readWorkspaces } from './workspace-tasks.ts';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { CI_QUALIFICATION_JOBS } from '../lib/ci-qualification.ts';
export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
// ─────────────────────────────────────────────────────────────────────────────
// Authorities
// ─────────────────────────────────────────────────────────────────────────────

export interface Authorities {
  /** Versions a covered file may name: tree manifests, dep pins, registry truth. */
  versions: Set<string>;
  /** `@openelement/x` -> its `exports` keys (`./foo`). */
  exportsByPackage: Map<string, Set<string>>;
  /** package name (or `root`) -> script names. */
  scriptsByPackage: Map<string, Set<string>>;
  /** workspace-relative directory -> script names, for `pnpm --dir <dir> run`. */
  scriptsByDirectory: Map<string, Set<string>>;
  /** The scaffold template's scripts: the generated project's own command set. */
  templateScripts: Set<string>;
  /** Router bin subcommands (`dev`, `build`, `start`, `version`). */
  cliSubcommands: Set<string>;
  /** CI job id -> job instances (matrix legs), from the AutoFlow CI workflow. */
  ciJobs: Map<string, number>;
  /** Every job id any workflow in .github/workflows declares. */
  workflowJobs: Set<string>;
  /** The required qualification job ids the release train demands. */
  requiredCiJobs: string[];
  /** Published package names, from release-state.json. */
  publishedPackages: string[];
  /** ADR ids, four digits, from docs/adr/ADR-*.md. */
  adrIds: Set<string>;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function walkFiles(dir: string, match: (name: string) => boolean, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.'))
      continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(path, match, out);
    else if (entry.isFile() && match(entry.name)) out.push(path);
  }
  return out;
}

const VERSION_IN_RANGE = /\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/g;

/** The router CLI's subcommands, read from its own usage text. */
function routerSubcommands(root: string): Set<string> {
  const source = readFileSync(join(root, 'packages/router/src/cli/cli.ts'), 'utf8');
  const start = source.indexOf("'Commands:'");
  const end = source.indexOf("'Options:'", start === -1 ? 0 : start);
  const block = start === -1 ? source : source.slice(start, end === -1 ? undefined : end);
  const found = new Set<string>();
  for (const match of block.matchAll(/' {2}([a-z][a-z0-9-]*)/g)) found.add(match[1]!);
  return found;
}

function workflowJobsAt(root: string) {
  const ciJobs = new Map<string, number>();
  const workflowJobs = new Set<string>();
  const dir = join(root, '.github/workflows');
  for (const file of globSync('*.{yml,yaml}', { cwd: dir })) {
    const { jobs } = parse(readFileSync(join(dir, file), 'utf8'));
    for (const id of Object.keys(jobs)) {
      workflowJobs.add(id);
      if (file !== 'autoflow-ci.yml') continue;
      let count = 1;
      for (const [axis, values] of Object.entries(jobs[id].strategy?.matrix ?? {})) {
        if (axis === 'include' || axis === 'exclude' || !Array.isArray(values) || !values.length)
          throw new Error('Expected a nonempty static CI matrix axis for ' + id + '.' + axis);
        count *= values.length;
      }
      ciJobs.set(id, count);
    }
  }
  if (!ciJobs.size) throw new Error('No CI jobs found in autoflow-ci.yml');
  return { ciJobs, workflowJobs };
}

export async function readAuthorities(root: string = repoRoot): Promise<Authorities> {
  const release = readJson(join(root, 'docs/release/release-state.json')) as {
    sourceVersion: string;
    activeTarget: string;
    packages: Array<{ name: string; registry?: Record<string, string> }>;
    latestPrerelease?: { version?: string };
  };
  const versions = new Set<string>();
  const addVersion = (value: string): void => {
    for (const match of value.matchAll(VERSION_IN_RANGE)) versions.add(match[0]);
  };
  addVersion(release.sourceVersion);
  addVersion(release.activeTarget);
  const publishedPackages: string[] = [];
  for (const pkg of release.packages) {
    publishedPackages.push(pkg.name);
    for (const distTag of Object.values(pkg.registry ?? {})) addVersion(distTag);
  }
  if (release.latestPrerelease?.version) addVersion(release.latestPrerelease.version);

  const templates = globSync('packages/create/templates/**/package.json.tmpl', { cwd: root }).map(
    (file) => join(root, file),
  );
  const exportsByPackage = new Map<string, Set<string>>();
  const scriptsByPackage = new Map<string, Set<string>>();
  const scriptsByDirectory = new Map<string, Set<string>>();
  const members = await readWorkspaces(root);
  const manifests = new Set([
    join(root, 'package.json'),
    ...members.map((w) => join(w.dir, 'package.json')),
    ...walkFiles(join(root, 'tests'), (name) => name === 'package.json'),
  ]);
  for (const manifest of [...manifests, ...templates]) {
    const json = readJson(manifest) as Record<string, unknown>;
    if (manifests.has(manifest)) {
      const scripts = new Set(Object.keys(json.scripts ?? {}));
      const dir =
        relative(root, manifest)
          .replaceAll('\\', '/')
          .replace(/(^|\/)package\.json$/, '') || '.';
      scriptsByDirectory.set(dir, scripts);
      if (dir === '.') scriptsByPackage.set('root', scripts);
      if (typeof json.name === 'string') {
        scriptsByPackage.set(json.name, scripts);
        if (json.exports) exportsByPackage.set(json.name, new Set(Object.keys(json.exports)));
      }
    }
    addVersion(String(json.version ?? ''));
    for (const field of [
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'optionalDependencies',
    ]) {
      for (const range of Object.values((json[field] as Record<string, string>) ?? {})) {
        addVersion(String(range));
      }
    }
    addVersion(String(json.packageManager ?? ''));
  }
  for (const pin of Object.values(DEV_SERVER_DEPENDENCY_OVERRIDES)) addVersion(pin);
  const nodePin = join(root, '.node-version');
  if (existsSync(nodePin)) addVersion(readFileSync(nodePin, 'utf8').trim());
  const nodeFloorSource = join(root, 'packages/create/src/node-version.ts');
  if (existsSync(nodeFloorSource)) {
    const floor = /MINIMUM_NODE_VERSION = '([^']+)'/.exec(readFileSync(nodeFloorSource, 'utf8'));
    if (floor) addVersion(floor[1]!);
  }

  const templateScripts = new Set<string>();
  for (const manifest of [...templates, join(root, 'examples/standalone-vite/package.json')]) {
    if (!existsSync(manifest)) continue;
    const json = readJson(manifest) as { scripts?: Record<string, string> };
    for (const name of Object.keys(json.scripts ?? {})) templateScripts.add(name);
  }

  const adrIds = new Set<string>();
  const adrDir = join(root, 'docs/adr');
  if (existsSync(adrDir)) {
    for (const entry of readdirSync(adrDir)) {
      const match = /^ADR-(\d{4})/.exec(entry);
      if (match) adrIds.add(match[1]!);
    }
  }

  return {
    versions,
    exportsByPackage,
    scriptsByPackage,
    scriptsByDirectory,
    templateScripts,
    cliSubcommands: routerSubcommands(root),
    ...workflowJobsAt(root),
    requiredCiJobs: CI_QUALIFICATION_JOBS.map((job) => job.id),
    publishedPackages,
    adrIds,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Coverage
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The covered corpus. Derived, not hand-listed: a new guide article, package
 * README or maintainer page joins the coverage the moment it exists.
 */
export function coveredFiles(root: string = repoRoot): string[] {
  const files: string[] = [];
  for (const name of ['README.md', 'README.zh.md', 'CONTRIBUTING.md']) {
    if (existsSync(join(root, name))) files.push(name);
  }
  const packages = join(root, 'packages');
  for (const entry of readdirSync(packages, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const readme = `packages/${entry.name}/README.md`;
    if (existsSync(join(root, readme))) files.push(readme);
  }
  // The two public contract docs that left the retired maintainer tree are
  // hand-listed: they live outside the guide, README and package trees.
  for (const name of ['docs/agent-contract.md', 'docs/architecture/shim-inventory.md']) {
    if (existsSync(join(root, name))) files.push(name);
  }
  for (const path of walkFiles(join(root, 'www/content'), (name) => name.endsWith('.md'))) {
    files.push(relative(root, path));
  }
  return files.sort();
}

// Compare public names across packages so a move between packages is not a removal.
export function retiredSymbols(root: string) {
  const path = 'docs/release/public-interface-snapshot.json';
  const retired = new Set([
    'toRootCss',
    'defineHtmlPage',
    'HtmlPageRender',
    'HtmlPageModule',
    'OpenElementHtmlPageDescriptor',
  ]);
  interface SnapshotLike {
    packages: Array<{ declarations?: Record<string, { publicSymbols?: string[] }> }>;
  }

  function symbolNames(snapshot: SnapshotLike): Set<string> {
    const names = new Set<string>();
    for (const pkg of snapshot.packages) {
      for (const declaration of Object.values(pkg.declarations ?? {})) {
        for (const symbol of declaration.publicSymbols ?? []) names.add(symbol.split('=')[0]);
      }
    }
    return names;
  }

  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 16 * 1024 * 1024,
    });
  let base: SnapshotLike | undefined;
  try {
    for (const tag of git('tag', '--list', 'v*', '--sort=-creatordate').trim().split('\n')) {
      if (!tag) continue;
      try {
        base = JSON.parse(git('show', tag + ':' + path));
        break;
      } catch {
        continue;
      }
    }
  } catch {
    /* A source archive has no Git history. */
  }
  if (!base)
    console.warn('No tagged release snapshot reachable. Checking explicitly retired names only.');
  else {
    const current = symbolNames(readJson(join(root, path)) as SnapshotLike);
    for (const name of symbolNames(base)) {
      if (/^[A-Za-z][A-Za-z0-9]{5,}$/.test(name) && /[A-Z]/.test(name) && !current.has(name))
        retired.add(name);
    }
  }
  return retired;
}

// Restrict historical name checks to current teaching material and examples.
export function currentApiFiles(root: string) {
  const files = new Set([
    'docs/agent-contract.md',
    ...globSync('packages/*/README.md', { cwd: root }).map((f) => f.replaceAll('\\', '/')),
  ]);
  for (const dir of [
    'www/content/docs/guide',
    'www/content/docs/architecture',
    'www/app',
    'www/lib',
    'packages/ui',
    'docs/architecture',
    'docs/integrations',
    'packages/create/templates',
  ]) {
    const absolute = join(root, dir);
    if (!existsSync(absolute)) throw new Error('Missing API check directory ' + dir);
    for (const path of walkFiles(absolute, (name) => /\.(mdx?|tsx?|tmpl)$/.test(name))) {
      const file = relative(root, path).replaceAll('\\', '/');
      if (!file.startsWith('www/app/data/_generated-')) files.add(file);
    }
  }
  return files;
}
