/**
 * The doc-claims AUTHORITIES layer (ADR-0189 split of
 * www/tools/check-doc-claims.ts): read every machine fact the covered prose is
 * checked against — release versions, package exports/scripts, gate
 * definitions, CI jobs, ADR ids, the covered-file list and the page list
 * check:doc-figures owns. Reads the tree, owns no claim rule.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import { CI_QUALIFICATION_JOBS } from '../../tools/repo/ci-qualification.ts';
import { resolveGateArgv } from '../../tools/repo/gate-descriptors.ts';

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
  /** Gate task -> its expanded step list. */
  gateSteps: Map<string, string[]>;
  /** gate:source steps that AutoFlow CI actually runs, with their layer. */
  ciSteps: Map<string, CiStepEvidence>;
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

/** Every workspace manifest that can pin a dependency version. */
export function workspaceManifests(root: string): string[] {
  const manifests = [join(root, 'package.json')];
  for (const group of ['packages', 'tools', 'apps']) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifest = join(dir, entry.name, 'package.json');
      if (existsSync(manifest)) manifests.push(manifest);
    }
  }
  const www = join(root, 'www/package.json');
  if (existsSync(www)) manifests.push(www);
  manifests.push(...walkFiles(join(root, 'tests'), (name) => name === 'package.json'));
  return manifests;
}

const VERSION_IN_RANGE = /\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/g;

/** `@openelement/x` -> `exports` keys, and package name / directory -> scripts. */
function readPackages(root: string): {
  exportsByPackage: Map<string, Set<string>>;
  scriptsByPackage: Map<string, Set<string>>;
  scriptsByDirectory: Map<string, Set<string>>;
} {
  const exportsByPackage = new Map<string, Set<string>>();
  const scriptsByPackage = new Map<string, Set<string>>();
  const scriptsByDirectory = new Map<string, Set<string>>();
  for (const manifest of workspaceManifests(root)) {
    const json = readJson(manifest) as {
      name?: string;
      exports?: Record<string, unknown>;
      scripts?: Record<string, string>;
    };
    const scripts = new Set(Object.keys(json.scripts ?? {}));
    if (typeof json.name === 'string') {
      if (json.exports) exportsByPackage.set(json.name, new Set(Object.keys(json.exports)));
      scriptsByPackage.set(json.name, scripts);
    }
    const directory = relative(root, manifest).replace(/\/package\.json$/, '');
    scriptsByDirectory.set(directory === 'package.json' ? '.' : directory, scripts);
  }
  const rootJson = readJson(join(root, 'package.json')) as { scripts?: Record<string, string> };
  scriptsByPackage.set('root', new Set(Object.keys(rootJson.scripts ?? {})));
  scriptsByDirectory.set('.', new Set(Object.keys(rootJson.scripts ?? {})));
  return { exportsByPackage, scriptsByPackage, scriptsByDirectory };
}

/** The router CLI's subcommands, read from its own usage text. */
export function routerSubcommands(root: string): Set<string> {
  const source = readFileSync(join(root, 'packages/router/src/cli/cli.ts'), 'utf8');
  const start = source.indexOf("'Commands:'");
  const end = source.indexOf("'Options:'", start === -1 ? 0 : start);
  const block = start === -1 ? source : source.slice(start, end === -1 ? undefined : end);
  const found = new Set<string>();
  for (const match of block.matchAll(/' {2}([a-z][a-z0-9-]*)/g)) found.add(match[1]!);
  return found;
}

/** task -> expanded steps, for every gate.ts-driven script in the workspace. */
export function gateDefinitions(root: string): Map<string, string[]> {
  const gates = new Map<string, string[]>();
  const add = (key: string, script: string): void => {
    const tokens = script.split(/\s+/);
    const gateIndex = tokens.findIndex((token) => token.endsWith('gate.ts'));
    if (gateIndex === -1) return;
    // A gate script is either an explicit step list or a descriptor reference
    // (`--descriptor <name> [--phase <phase>]`). The descriptor module owns the
    // real expansion — the same steps gate.ts runs — so the documented counts
    // follow the architecture instead of the literal argv (which for the
    // descriptor form is just the flag and its name).
    const steps = resolveGateArgv(tokens.slice(gateIndex + 1));
    if (steps === undefined) return;
    gates.set(key, steps);
  };
  for (const manifest of workspaceManifests(root)) {
    const json = readJson(manifest) as { name?: string; scripts?: Record<string, string> };
    for (const [name, script] of Object.entries(json.scripts ?? {})) {
      add(name, script);
      if (typeof json.name === 'string') add(`${json.name}#${name}`, script);
    }
  }
  return gates;
}

/**
 * The gate:source steps AutoFlow CI runs, with the step that runs each one and
 * WHICH layer runs it. This map is the authority for every "which run in CI"
 * claim: a step that joins gate:source without joining this map makes the count
 * claims in the docs go red — exactly the reminder its author needs — and a
 * step that joins CI must be recorded here before the docs may say so.
 * `base` = the four fast jobs (lint/test/e2e/pack) on every pull request and
 * push; `full` = the heavy jobs (e2e-full and friends), which run only through
 * a `full_qualification` dispatch (dispatch-only since W4b, 2026-11-12; a main
 * push carries the base layer and is not evidence).
 */
export interface CiStepEvidence {
  layer: 'base' | 'full';
  where: string;
}

export const CI_STEP_EVIDENCE: ReadonlyMap<string, CiStepEvidence> = new Map([
  [
    '@openelement/www#check:theme-init',
    { layer: 'base', where: 'lint job, "Theme-init artifact check (before generate:all)"' },
  ],
  [
    '@openelement/tools-repo#generate:all',
    { layer: 'base', where: 'lint job, "Generate all artifacts"' },
  ],
  [
    '@openelement/tools-repo#typecheck',
    { layer: 'base', where: 'lint job, "Tools typecheck (gate:source)"' },
  ],
  ['@openelement/element#test', { layer: 'base', where: 'test job, "Element tests"' }],
  ['@openelement/router#test', { layer: 'base', where: 'test job, "Router tests"' }],
  [
    '@openelement/tools-repo#lint:markdown',
    { layer: 'base', where: 'lint job, `vp run check` includes lint:markdown' },
  ],
  [
    '@openelement/tools-repo#vp:selector-flags:check',
    { layer: 'base', where: 'lint job, "vp selector flags"' },
  ],
  [
    '@openelement/tools-repo#seams:check',
    { layer: 'base', where: 'lint job, "Seams registry (P8 reader)"' },
  ],
  [
    '@openelement/tools-repo#output-discipline:check',
    { layer: 'base', where: 'lint job, "Governance checks" step' },
  ],
  [
    '@openelement/tools-repo#constitution-parity:check',
    { layer: 'base', where: 'lint job, "Governance checks" step' },
  ],
  [
    '@openelement/tools-repo#docs-index:check',
    { layer: 'base', where: 'lint job, "Governance checks" step' },
  ],
  [
    '@openelement/www#check:content-dates',
    { layer: 'base', where: 'lint job, "Content-date manifest check (gate:source)"' },
  ],
  [
    '@openelement/www#check:doc-claims',
    { layer: 'base', where: 'lint job, "Governance checks" step' },
  ],
  [
    '@openelement/tools-repo#interface:snapshot',
    { layer: 'base', where: 'lint job, "Interface snapshot check"' },
  ],
  [
    '@openelement/element#browser:gate',
    { layer: 'base', where: 'test job, "Element browser gate (chromium)"' },
  ],
  [
    '@openelement/fixture-router-request-time#gate',
    { layer: 'full', where: 'e2e-full fixture-gates leg (full_qualification dispatch)' },
  ],
]);

/**
 * Job ids in one workflow's `jobs:` block, with their instance counts (the
 * product of their inline matrix legs). A line-based read is enough here: the
 * checker needs job NAMES and matrix sizes, and a full YAML parser would be a
 * dependency the repository does not carry.
 */
export function workflowJobInstances(path: string): Map<string, number> {
  const lines = readFileSync(path, 'utf8').split('\n');
  const jobs = new Map<string, number>();
  let inJobs = false;
  let current: string | null = null;
  let matrixLegs = 1;
  const flush = (): void => {
    if (current !== null) jobs.set(current, matrixLegs);
  };
  for (const line of lines) {
    if (/^jobs:\s*$/.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    if (/^\S/.test(line) && line.trim() !== '') {
      flush();
      current = null;
      inJobs = false;
      continue;
    }
    const jobHeader = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (jobHeader) {
      flush();
      current = jobHeader[1]!;
      matrixLegs = 1;
      continue;
    }
    const matrixRow = /^ {8}([a-z][a-z0-9-]*): \[(.*)\]\s*$/.exec(line);
    if (matrixRow && current !== null) {
      const legs = matrixRow[2]!
        .split(',')
        .map((leg) => leg.trim())
        .filter((leg) => leg !== '');
      matrixLegs *= Math.max(legs.length, 1);
    }
  }
  flush();
  return jobs;
}

/** Job ids and their instance counts, read from the AutoFlow CI workflow. */
export function ciJobInstances(root: string): Map<string, number> {
  return workflowJobInstances(join(root, '.github/workflows/autoflow-ci.yml'));
}

/** Every job id declared by any workflow under .github/workflows. */
export function allWorkflowJobs(root: string): Set<string> {
  const jobs = new Set<string>();
  const dir = join(root, '.github/workflows');
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.yml') && !entry.endsWith('.yaml')) continue;
    for (const job of workflowJobInstances(join(dir, entry)).keys()) jobs.add(job);
  }
  return jobs;
}

/**
 * The release train's required qualification job ids. They come from the one
 * shared contract (tools/repo/ci-qualification.ts), which the release workflow
 * consumes and the tools tests re-derive from autoflow-ci.yml; the docs and the
 * publish path therefore cannot be checking different lists.
 */
export function requiredCiJobs(_root: string): string[] {
  return CI_QUALIFICATION_JOBS.map((job) => job.id);
}

export function readAuthorities(root: string = repoRoot): Authorities {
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

  for (const manifest of workspaceManifests(root)) {
    const json = readJson(manifest) as Record<string, unknown>;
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
  const templateManifest = join(root, 'packages/create/templates/package.json.tmpl');
  if (existsSync(templateManifest)) {
    const json = readJson(templateManifest) as Record<string, unknown>;
    for (const field of ['dependencies', 'devDependencies']) {
      for (const range of Object.values((json[field] as Record<string, string>) ?? {})) {
        addVersion(String(range));
      }
    }
  }
  const nodePin = join(root, '.node-version');
  if (existsSync(nodePin)) addVersion(readFileSync(nodePin, 'utf8').trim());
  const nodeFloorSource = join(root, 'packages/create/src/node-version.ts');
  if (existsSync(nodeFloorSource)) {
    const floor = /MINIMUM_NODE_VERSION = '([^']+)'/.exec(readFileSync(nodeFloorSource, 'utf8'));
    if (floor) addVersion(floor[1]!);
  }

  const { exportsByPackage, scriptsByPackage, scriptsByDirectory } = readPackages(root);
  const templateScripts = new Set<string>();
  for (const manifest of [templateManifest, join(root, 'examples/standalone-vite/package.json')]) {
    if (!existsSync(manifest)) continue;
    const json = readJson(manifest) as { scripts?: Record<string, string> };
    for (const name of Object.keys(json.scripts ?? {})) templateScripts.add(name);
  }

  const adrIds = new Set<string>();
  for (const dir of ['docs/adr', 'docs/legacy/adr']) {
    const path = join(root, dir);
    if (!existsSync(path)) continue;
    for (const entry of readdirSync(path)) {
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
    gateSteps: gateDefinitions(root),
    ciSteps: new Map(CI_STEP_EVIDENCE),
    ciJobs: ciJobInstances(root),
    workflowJobs: allWorkflowJobs(root),
    requiredCiJobs: requiredCiJobs(root),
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
/** The page list check:doc-figures owns, read from its own source. */
export function measuredPages(root: string): string[] {
  const source = readFileSync(join(root, 'www/tools/check-doc-figures.ts'), 'utf8');
  const block = /const docs = \[([\s\S]*?)\]/.exec(source);
  if (!block) return [];
  return [...block[1]!.matchAll(/'([^']+)'/g)].map((match) => match[1]!);
}
