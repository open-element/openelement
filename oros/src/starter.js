// Both archives include this module. Neither CLI needs the other installed.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const templates = fileURLToPath(new URL('./starter-templates/', import.meta.url));

function readTemplates(directory, root = directory) {
  const files = {};
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) Object.assign(files, readTemplates(path, root));
    else files[relative(root, path).split(sep).join('/')] = readFileSync(path, 'utf8');
  }
  return files;
}

export function starter(name = 'Counter') {
  return Object.fromEntries(
    Object.entries(readTemplates(templates)).map(([path, content]) => [
      path,
      content.replaceAll('{{name}}', name),
    ]),
  );
}
