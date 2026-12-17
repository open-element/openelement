import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { glob as globPaths, readFile, realpath, stat } from 'node:fs/promises';
import { parse } from 'yaml';

export interface WorkspaceTasks {
  /** Canonical repository-relative workspace path (e.g. 'www'). */
  workspace: string;
  /** Package name declared by the workspace manifest, when present. */
  name?: string;
  dir: string;
  tasks: Record<string, string>;
}

interface WorkspaceGlobs {
  include: string[];
  exclude: string[];
}

/**
 * Read the `packages` globs from pnpm-workspace.yaml. Parsing uses the same
 * authoritative YAML grammar pnpm applies to this file; the fail-closed
 * validation on top is ours: a top-level `packages:` list of string globs
 * must exist, because a silently missing membership list would make every
 * downstream consumer miss the same workspaces.
 */
async function readWorkspaceGlobs(repoRoot: string): Promise<WorkspaceGlobs> {
  const rootDir = resolve(repoRoot);
  const shown = relative(rootDir, join(rootDir, 'pnpm-workspace.yaml')) || '.';
  let text: string;
  try {
    text = await readFile(join(rootDir, 'pnpm-workspace.yaml'), 'utf8');
  } catch (cause) {
    throw new Error('pnpm-workspace.yaml is missing or unreadable at the repository root', {
      cause,
    });
  }
  let document: unknown;
  try {
    document = parse(text);
  } catch (cause) {
    throw new Error(`${shown}: not valid YAML`, { cause });
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error(`${shown}: must contain a YAML mapping with a 'packages:' list`);
  }
  const raw = (document as Record<string, unknown>).packages;
  if (raw === undefined) {
    throw new Error(`${shown}: missing a top-level 'packages:' list`);
  }
  if (!Array.isArray(raw)) {
    throw new Error(`${shown}: 'packages:' must be a list of globs`);
  }
  const include: string[] = [];
  const exclude: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new Error(`${shown}: every packages entry must be a non-empty string glob`);
    }
    if (entry.startsWith('!')) exclude.push(entry.slice(1));
    else include.push(entry);
  }
  if (include.length === 0) {
    throw new Error(`${shown}: 'packages:' must list at least one glob`);
  }
  return { include, exclude };
}

async function expandGlob(rootDir: string, glob: string): Promise<string[]> {
  // The workspace manifest stays restricted to the documented shape: plain
  // paths or single-level '*' globs ('**' would sweep unmanaged trees).
  if (!glob.includes('*')) {
    // A literal member is returned unverified: the per-member stat below
    // turns a missing directory into a diagnostic naming that member.
    return [glob];
  }
  const segments = glob.split('/');
  if (glob.includes('**') || segments.filter((part) => part.includes('*')).length !== 1) {
    throw new Error(`workspace glob '${glob}': only single-level '*' globs are supported`);
  }
  const hits: string[] = [];
  for await (const hit of globPaths(glob, { cwd: rootDir })) {
    if ((await stat(join(rootDir, hit))).isDirectory()) hits.push(hit.split(sep).join('/'));
  }
  return hits.sort();
}

/** Read every workspace's script graph from the canonical workspace list.
 *
 * Strict by design: this discovery feeds generate:all AND the generator
 * gate, so a silently skipped workspace would let both miss the same
 * generators. Every malformed shape throws with the offending path and
 * failure category instead of degrading to an empty or partial list.
 */
export async function readWorkspaces(repoRoot: string): Promise<WorkspaceTasks[]> {
  // Callers pass repoRoot from fileURLToPath (trailing slash) or makeTempDir;
  // normalize so the containment check compares like with like.
  const rootDir = resolve(repoRoot);
  const display = (path: string) => relative(rootDir, path) || '.';
  const globs = await readWorkspaceGlobs(rootDir);
  const matched: string[] = [];
  for (const glob of globs.include) matched.push(...(await expandGlob(rootDir, glob)));
  const excluded = new Set<string>();
  for (const glob of globs.exclude) {
    for (const hit of await expandGlob(rootDir, glob)) excluded.add(hit);
  }
  const members: string[] = matched.filter((member) => !excluded.has(member));
  const seen = new Map<string, string>();
  const out: WorkspaceTasks[] = [];
  for (const member of members) {
    if (typeof member !== 'string' || member.trim() === '') {
      throw new Error(
        `pnpm-workspace.yaml: workspace entries must be non-empty strings (got ${JSON.stringify(
          member,
        )})`,
      );
    }
    const dir = resolve(rootDir, member);
    const fromRoot = relative(rootDir, dir);
    if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
      throw new Error(`pnpm-workspace.yaml: workspace '${member}' escapes the repository root`);
    }
    // Duplicate detection runs on the canonical repository-relative identity,
    // so 'alpha', './alpha' and 'foo/../alpha' cannot describe the same
    // workspace twice (raw-string dedupe let them through).
    const identity = fromRoot.split(sep).join('/') || '.';
    // Symlinked members that resolve to the same directory are one workspace.
    // The physical key is registered even when it equals the raw identity:
    // on a canonical filesystem the first member only stores its raw key, and
    // a later alias would then find `real:<target>` unclaimed (the Linux CI
    // failure this test pins).
    let physicalIdentity: string | undefined;
    try {
      physicalIdentity = relative(rootDir, await realpath(dir)) || '.';
    } catch {
      // Missing directories are diagnosed below with a clear message.
    }
    for (const key of physicalIdentity !== undefined
      ? [identity, `real:${physicalIdentity}`]
      : [identity]) {
      const previous = seen.get(key);
      if (previous !== undefined) {
        throw new Error(
          `pnpm-workspace.yaml: duplicate workspace identity '${identity}' (raw entries '${previous}' and '${member}')`,
        );
      }
      seen.set(key, member);
    }
    try {
      if (!(await stat(dir)).isDirectory()) {
        throw new Error('not a directory');
      }
    } catch (cause) {
      throw new Error(`workspace '${member}': directory ${display(dir)} is missing or unreadable`, {
        cause,
      });
    }
    const configPath = join(dir, 'package.json');
    const config = await readConfigObject(configPath, `workspace '${member}'`, rootDir);
    const tasks = config.scripts ?? {};
    if (tasks === null || typeof tasks !== 'object' || Array.isArray(tasks)) {
      throw new Error(`${configPath}: 'scripts' must be an object when present`);
    }
    for (const [name, command] of Object.entries(tasks as Record<string, unknown>)) {
      if (name.trim() === '') {
        throw new Error(`${display(configPath)}: script names must be non-empty`);
      }
      if (typeof command !== 'string') {
        throw new Error(`${display(configPath)}: script '${name}' must map to a string command`);
      }
    }
    out.push({
      workspace: identity,
      name: typeof config.name === 'string' && config.name !== '' ? config.name : undefined,
      dir,
      tasks: tasks as Record<string, string>,
    });
  }
  if (out.length === 0) {
    throw new Error('pnpm-workspace.yaml: the globs matched zero workspace members');
  }
  return out;
}

/** Read a package.json as a JSON object, failing closed with path + category. */
async function readConfigObject(
  path: string,
  label: string,
  repoRoot: string,
): Promise<Record<string, unknown>> {
  const shown = relative(repoRoot, path) || '.';
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (cause) {
    throw new Error(`${label}: ${shown} is missing or unreadable`, { cause });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new Error(`${label}: ${shown} is not valid JSON`, { cause });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label}: ${shown} must contain a JSON object`);
  }
  return parsed as Record<string, unknown>;
}
