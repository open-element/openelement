import { join, resolve } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { parse } from 'yaml';
import { relativePathWithin } from '../lib/relative-path-within.ts';
import { runWithOutput } from '../lib/node-command.ts';

export interface WorkspaceTasks {
  workspace: string;
  name?: string;
  dir: string;
  tasks: Record<string, string>;
}

/** pnpm owns membership, including exclusions. Literal members must not silently
 * disappear from release stamping when a manifest is missing or aliased. */
export async function readWorkspaces(repoRoot: string): Promise<WorkspaceTasks[]> {
  const root = await realpath(repoRoot);
  const patterns: unknown = parse(
    await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'),
  )?.packages;
  if (!Array.isArray(patterns) || !patterns.length)
    throw Error('pnpm-workspace.yaml: expected packages list');
  const required = new Map<string, string>();
  for (const pattern of patterns) {
    if (typeof pattern !== 'string' || !pattern.trim()) throw Error('Invalid workspace pattern');
    if (relativePathWithin(root, resolve(root, pattern.replace(/^!/, ''))) === undefined)
      throw Error(`workspace '${pattern}' escapes the repository root`);
    if (/^[!]|[*?{[\]]/.test(pattern)) continue;
    const dir = resolve(root, pattern);
    const physical = await realpath(dir).catch(() => dir);
    if (required.has(physical)) throw Error('duplicate workspace identity: ' + pattern);
    required.set(physical, pattern);
  }
  const result = await runWithOutput('pnpm', ['-r', 'list', '--depth', '-1', '--json'], {
    cwd: root,
  });
  if (!result.success)
    throw Error('pnpm workspace discovery failed: ' + result.stderr + result.stdout);
  const projects: { path: string; name?: string }[] = JSON.parse(result.stdout);
  const members: WorkspaceTasks[] = [];
  const seen = new Set<string>();
  for (const { path: dir, name } of projects) {
    const workspace = relativePathWithin(root, dir);
    if (workspace === '') continue;
    const physical = await realpath(dir);
    if (!workspace || !relativePathWithin(root, physical))
      throw Error('Workspace outside repository: ' + dir);
    if (seen.has(physical)) throw Error('duplicate workspace identity: ' + workspace);
    seen.add(physical);
    required.delete(physical);
    const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    const { scripts: tasks = {} } = manifest;
    if (
      Array.isArray(manifest) ||
      !tasks ||
      typeof tasks !== 'object' ||
      Array.isArray(tasks) ||
      Object.entries(tasks).some(([key, value]) => !key.trim() || typeof value !== 'string')
    )
      throw Error(workspace + '/package.json: expected an object with valid scripts');
    members.push({ workspace, name, dir, tasks });
  }
  if (required.size) throw Error('Missing workspace members: ' + [...required.values()].join(', '));
  if (!members.length) throw Error('No pnpm workspace members');
  return members;
}
