import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';

interface ModulePlan {
  files: Map<string, string>;
  managed?: Map<string, number>;
  marker?: string | string[];
}

async function inspect(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Validate all destinations before replacing any module in this stage. */
export async function syncModules(root: string, plan: ModulePlan, check: boolean) {
  const markers = typeof plan.marker === 'string' ? [plan.marker] : (plan.marker ?? []);
  if (markers.some((marker) => !marker.trim())) throw Error('Empty ownership marker');
  const owned = (text: string) => markers.some((marker) => text.startsWith(marker));
  const checked = new Set<string>();
  async function destination(name: string) {
    const path = resolve(root, name);
    const rel = relative(root, path);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel))
      throw Error('Outside project: ' + name);
    let parent = dirname(path);
    while (parent !== root && !checked.has(parent)) {
      const status = await inspect(parent);
      if (status && !status.isDirectory()) throw Error('Invalid module directory: ' + parent);
      checked.add(parent);
      parent = dirname(parent);
    }
    return path;
  }
  const expected = new Map<string, string>();
  const changed = new Map<string, string>();
  for (const [name, content] of plan.files) {
    const path = await destination(name);
    if (expected.has(path)) throw Error('Duplicate module: ' + name);
    expected.set(path, content);
    const status = await inspect(path);
    if (status && !status.isFile()) throw Error('Invalid module: ' + path);
    const previous = status && (await readFile(path, 'utf8'));
    if (markers.length && (!owned(content) || (previous !== undefined && !owned(previous))))
      throw Error('Unowned module: ' + path);
    if (previous !== content) changed.set(path, content);
  }
  const stale = [];
  for (const [dir, depth] of plan.managed ?? []) {
    if (!markers.length) throw Error('Managed directories require an ownership marker');
    const base = await destination(dir);
    const status = await inspect(base);
    if (!status) continue;
    if (!status.isDirectory()) throw Error('Invalid managed directory: ' + dir);
    for (const item of await readdir(base, { recursive: true, withFileTypes: true })) {
      const path = join(item.parentPath, item.name);
      if (
        item.isDirectory() ||
        item.name.startsWith('.') ||
        expected.has(path) ||
        relative(base, path).split(sep).length > depth
      )
        continue;
      if (!item.isFile() || !owned(await readFile(path, 'utf8')))
        throw Error('Unowned module: ' + path);
      stale.push(path);
    }
  }
  if (check && (changed.size || stale.length))
    throw Error('Run oros content to refresh:\n' + [...changed.keys(), ...stale].join('\n'));
  for (const [path, content] of changed) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  for (const path of stale) await rm(path);
}
