import { readFile, writeFile } from 'node:fs/promises';

export async function readIfPresent(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

// Unchanged generated modules must not trigger another Router reload.
export async function syncModules(task: string, outputs: Map<string, string>) {
  const check = process.argv.includes('--check');
  const changed = [];
  for (const [path, content] of outputs) {
    const existing = await readIfPresent(path);
    if (existing === content) continue;
    changed.push(`${path} is ${existing === undefined ? 'missing' : 'stale'}`);
    if (!check) await writeFile(path, content);
  }
  if (check && changed.length)
    throw Error(
      `site ${task} drift: regenerate with pnpm --filter @openelement/www run generate:${task}\n${changed.join('\n')}`,
    );
  console.log(`Site ${task}: ${outputs.size} checked, ${changed.length} updated.`);
  return changed.length;
}
