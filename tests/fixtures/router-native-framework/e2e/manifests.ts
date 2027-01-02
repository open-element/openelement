/** Build-artifact readers for the clean-slate Vite single-graph output. */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ClientManifestEntry {
  file: string;
  name?: string;
  src?: string;
  isEntry?: boolean;
  imports?: readonly string[];
  dynamicImports?: readonly string[];
  css?: readonly string[];
}

export type ClientManifest = Record<string, ClientManifestEntry>;

export interface IslandManifestRecord {
  route: string;
  islands: Array<{ tagName: string; chunkUrl: string; strategy: string }>;
}

const fixtureRoot = fileURLToPath(new URL('..', import.meta.url));

export function fixturePath(...segments: string[]): string {
  return path.join(fixtureRoot, ...segments);
}

export async function readClientManifest(): Promise<ClientManifest> {
  const raw = await readFile(fixturePath('dist/client/.vite/manifest.json'), 'utf8');
  return JSON.parse(raw) as ClientManifest;
}

export async function readIslandManifest(route: string): Promise<IslandManifestRecord | null> {
  const dir = fixturePath('dist-public/island-manifests');
  const files = await readdir(dir).catch(() => []);
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const record = JSON.parse(await readFile(path.join(dir, file), 'utf8')) as IslandManifestRecord;
    if (record.route === route) return record;
  }
  return null;
}

export function entryKeyByName(manifest: ClientManifest, name: string): string {
  const found = Object.entries(manifest).find(
    ([, entry]) => entry.name === name && entry.isEntry === true,
  );
  if (!found) throw new Error(`Missing client manifest entry: ${name}`);
  return found[0];
}

export function entryByName(manifest: ClientManifest, name: string): ClientManifestEntry {
  return manifest[entryKeyByName(manifest, name)]!;
}

/** Manifest key for any entry or shared chunk carrying `name`. */
export function chunkKeyByName(manifest: ClientManifest, name: string): string {
  const found = Object.entries(manifest).find(([, entry]) => entry.name === name);
  if (!found) throw new Error(`Missing client manifest chunk: ${name}`);
  return found[0];
}

export function publicClientUrl(file: string): string {
  return '/client/' + file;
}

/** Static module closure (manifest keys and emitted files) rooted at entry names. */
export function staticClosure(
  manifest: ClientManifest,
  entryNames: readonly string[],
): { keys: Set<string>; files: Set<string> } {
  const keys = new Set<string>();
  const files = new Set<string>();
  const pending = entryNames.map((name) => entryKeyByName(manifest, name));
  while (pending.length > 0) {
    const key = pending.pop()!;
    if (keys.has(key)) continue;
    const entry = manifest[key];
    if (!entry) throw new Error(`Manifest key missing: ${key}`);
    keys.add(key);
    files.add(entry.file);
    for (const imported of entry.imports ?? []) pending.push(imported);
  }
  return { keys, files };
}

/** Public `/client/...` script URLs for a static closure. */
export function closureUrls(manifest: ClientManifest, entryNames: readonly string[]): Set<string> {
  return new Set(
    [...staticClosure(manifest, entryNames).files].map((file) => publicClientUrl(file)),
  );
}
