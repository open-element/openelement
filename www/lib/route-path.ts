import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

// Navigation and the sitemap consume the same static page catalog.
export async function siteRoutes(dir: string) {
  const routes = new Map<string, string>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/[.]tsx?$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const parts = relative(dir, file)
      .replace(/[.]tsx?$/, '')
      .split(sep);
    if (parts.some((part) => part.startsWith('[')))
      throw Error('Unenumerated dynamic route: ' + file);
    const path = '/' + parts.filter((part) => part !== 'index').join('/');
    if (routes.has(path)) throw Error('Duplicate route: ' + path);
    routes.set(path, file);
  }
  return routes;
}
