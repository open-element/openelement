import { isAbsolute, relative, resolve } from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import { globSync, readFileSync } from 'node:fs';
import { parseDocument, visit, isScalar } from 'yaml';
import { parseVpRunForm, vpRunSpecifier } from './vp-run-form.ts';
import type { Stats } from 'node:fs';
import process from 'node:process';
import { emitSummary } from './checker-io.ts';
import { readWorkspaces, type WorkspaceTasks } from './workspace-tasks.ts';

const NODE_MODULES_DIR = 'node_modules';

export interface WorkspaceMember {
  /** The member's package name, e.g. `@openelement/router`. */
  name: string;
  /** Member directory relative to the repository root. */
  dir: string;
}

export interface NodeModulesEntry {
  /** The path under node_modules that matches the member name, e.g. `@scope/name`. */
  path: string;
  kind: 'missing' | 'symlink' | 'directory' | 'file';
  /** For `symlink`: the resolved target, or undefined when the link dangles. */
  target?: string;
}

/** True when `child` is `parent` itself or lives inside it. */
function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Pure decision function: given the workspace members and what node_modules
 * actually holds for each name, return one message per shadowing entry.
 */
export function findWorkspaceShadowFailures(
  members: readonly WorkspaceMember[],
  entries: readonly NodeModulesEntry[],
): string[] {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const failures: string[] = [];
  for (const member of members) {
    const entry = byPath.get(member.name);
    if (!entry || entry.kind === 'missing') continue;
    if (entry.kind !== 'symlink') {
      failures.push(
        `${NODE_MODULES_DIR}/${member.name} is a real ${entry.kind}, not a link to ` +
          `${member.dir} — a packed copy shadows the workspace source. ` +
          `Remove it: rm -rf ${NODE_MODULES_DIR}/${member.name}`,
      );
      continue;
    }
    if (entry.target === undefined) {
      failures.push(
        `${NODE_MODULES_DIR}/${member.name} is a dangling symlink (expected ${member.dir})`,
      );
      continue;
    }
    if (!isInside(member.dir, entry.target)) {
      failures.push(
        `${NODE_MODULES_DIR}/${member.name} links to ${entry.target}, outside the ` +
          `workspace member ${member.dir}`,
      );
    }
  }
  return failures;
}

/**
 * Read the workspace member list via the canonical discovery
 * (workspace-tasks.ts owns workspace parsing); members without a declared
 * package name are not node_modules residents and are skipped here.
 */
function workspaceMembers(workspaces: WorkspaceTasks[]): WorkspaceMember[] {
  return workspaces
    .filter((workspace) => workspace.name !== undefined)
    .map((workspace) => ({ name: workspace.name!, dir: workspace.workspace }));
}

/** Inspect what node_modules holds for one member name. */
async function readNodeModulesEntry(name: string, root = '.'): Promise<NodeModulesEntry> {
  const path = resolve(root, NODE_MODULES_DIR, name);
  let stats: Stats;
  try {
    stats = await lstat(path);
  } catch (error) {
    // node:fs signals "path does not exist" with ENOENT.
    if ((error as { code?: string }).code === 'ENOENT') return { path: name, kind: 'missing' };
    throw error;
  }
  if (!stats.isSymbolicLink()) {
    return { path: name, kind: stats.isDirectory() ? 'directory' : 'file' };
  }
  let target: string | undefined;
  try {
    const resolved = await realpath(path);
    // Report workspace-relative paths so the message is stable across checkouts.
    target = relative(resolve(root), resolved) || '.';
  } catch {
    target = undefined;
  }
  return { path: name, kind: 'symlink', target };
}

function splitInvocations(line: string): string[][] {
  const invocations: string[][] = [];
  let tokens: string[] = [];
  let token = '';
  let quote: '"' | "'" | undefined;
  const pushToken = (): void => {
    if (token !== '') tokens.push(token);
    token = '';
  };
  const pushInvocation = (): void => {
    pushToken();
    if (tokens.length > 0) invocations.push(tokens);
    tokens = [];
  };
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      else token += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && token === '') {
      // A `#` that starts a token is a shell comment; inside a token it is the
      // package/task separator (`@scope/pkg#task`).
      break;
    }
    if (ch === ' ' || ch === '\t') {
      pushToken();
      continue;
    }
    if (ch === ';' || ch === '&' || ch === '|') {
      pushInvocation();
      continue;
    }
    token += ch;
  }
  pushInvocation();
  return invocations;
}

// A successful vp exit can mean no package matched. Validate literal tasks
// against the same manifests we use to check workspace links.
export function checkSelectors(
  command: string,
  tasks: Map<string, Record<string, string>>,
): string[] {
  const failures: string[] = [];
  for (const line of command.replace(/\\\r?\n/g, ' ').split('\n')) {
    for (const tokens of splitInvocations(line)) {
      const i = tokens.findIndex(
        (t, i) => /(?:^|[\\/])vp(?:\.(?:cmd|exe|ps1))?$/i.test(t) && tokens[i + 1] === 'run',
      );
      if (i < 0) continue;
      const form = parseVpRunForm(tokens.slice(i + 2));
      const pkg = form.filter,
        task = form.positionals[0];
      if (vpRunSpecifier(form)) failures.push('use --filter instead of pkg#task');
      else if (form.filterRequested) {
        if (!pkg || !task || !form.failIfNoMatch)
          failures.push('expected --fail-if-no-match --filter <package> <task>');
        else if (
          !pkg.includes('$') &&
          !task.includes('$') &&
          !Object.hasOwn(tasks.get(pkg) ?? {}, task)
        )
          failures.push('unknown workspace task ' + pkg + '#' + task);
      }
    }
  }
  return failures;
}

async function checkWorkspace() {
  const workspaces = await readWorkspaces('.');
  const members = workspaceMembers(workspaces);
  const entries = await Promise.all(members.map(({ name }) => readNodeModulesEntry(name)));
  const failures = findWorkspaceShadowFailures(members, entries);
  const root = JSON.parse(readFileSync('package.json', 'utf8'));
  const tasks = new Map<string, Record<string, string>>([[root.name, root.scripts]]);
  for (const w of workspaces) if (w.name) tasks.set(w.name, w.tasks);
  function check(file: string, command: string) {
    for (const issue of checkSelectors(command, tasks)) failures.push(file + ' — ' + issue);
  }
  for (const [name, scripts] of tasks)
    for (const [key, command] of Object.entries(scripts)) check(name + '#' + key, command);
  for (const file of globSync(['.githooks/*', '.github/**/*.yml', '.github/**/*.yaml'])) {
    const text = readFileSync(file, 'utf8');
    if (file.startsWith('.githooks')) {
      check(file, text);
      continue;
    }
    const doc = parseDocument(text);
    if (doc.errors.length) throw doc.errors[0];
    visit(doc, {
      Pair(_, pair) {
        if (isScalar(pair.key) && pair.key.value === 'run' && isScalar(pair.value))
          check(file, String(pair.value.value));
      },
    });
  }
  return failures;
}
if (import.meta.main) {
  const failures = await checkWorkspace();
  if (failures.length > 0) {
    console.error('Workspace check failed:');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  emitSummary('Workspace links and selectors check passed.');
}
