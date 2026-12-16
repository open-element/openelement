import { lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, resolve } from 'node:path';
// Doc Kit runs generators concurrently. Keep temporary volume probes out of
// another generator's recursive directory scan.
let checked = Promise.resolve();
export function checkOutput(output, targets = []) {
  const result = checked.then(() => inspectOutput(output, targets));
  checked = result.then(
    () => {},
    () => {},
  );
  return result;
}

// Only follow the user-selected parent. Never traverse links in the output tree.
async function inspectOutput(output, targets) {
  if (!output) throw Error('Oros requires an output directory');
  await mkdir(output, { recursive: true });
  const root = resolve(output);
  if ((await lstat(root)).isSymbolicLink()) throw Error('Oros: linked output directory');
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  // Detect aliases before writes or stale-file removal on insensitive volumes.
  const spelling = new Map();
  const pending = new Set();
  const claim = (name) => {
    const key = name.normalize('NFC').toLowerCase().toUpperCase().normalize('NFC');
    if (spelling.has(key) && spelling.get(key) !== name)
      throw Error(`Oros: conflicting output names ${spelling.get(key)} and ${name}`);
    spelling.set(key, name);
  };
  for (const target of targets) {
    if (target.split('/').some((part) => !part || part === '.' || part === '..'))
      throw Error('Oros: invalid output path ' + target);
    for (let name = target; name !== '.'; name = posix.dirname(name)) {
      claim(name);
      pending.add(name);
    }
  }
  for (const entry of entries) {
    const name = relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/');
    claim(name);
    pending.delete(name);
    if (!entry.isFile() && !entry.isDirectory())
      throw Error('Oros: unsupported output entry ' + entry.name);
  }
  // Let the actual volume catch additional aliases in its own Unicode tables.
  for (const name of pending) {
    try {
      await lstat(join(root, name));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    throw Error('Oros: conflicting output names for ' + name);
  }
  // Names absent from the destination can alias each other too. Test new
  // Unicode spellings together on this volume, before exposing any output.
  if ([...pending].some((name) => /[^\u0020-\u007e]/u.test(name))) {
    const probe = await mkdtemp(join(root, '.oros-probe-'));
    try {
      for (const name of [...pending].sort()) {
        const path = join(probe, name);
        await mkdir(dirname(path), { recursive: true });
        try {
          await mkdir(path);
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
          throw Error('Oros: conflicting output names for ' + name);
        }
      }
    } finally {
      await rm(probe, { recursive: true });
    }
  }
  return entries;
}

export async function emit(output, file, content) {
  if (!output) throw new Error('Oros requires an output directory');
  const name = join(output, file);
  await mkdir(dirname(name), { recursive: true });
  const temporary = name + '.' + crypto.randomUUID();
  await writeFile(temporary, content, { flag: 'wx' });
  try {
    await rename(temporary, name);
  } finally {
    await rm(temporary, { force: true });
  }
}
