import { readFileSync } from 'node:fs';

/** One entry of Vite's client build manifest (`dist/client/.vite/manifest.json`). */
export interface ClientManifestEntry {
  file: string;
  name?: string;
  src?: string;
  isEntry?: boolean;
  imports?: readonly string[];
  dynamicImports?: readonly string[];
  css?: readonly string[];
  assets?: readonly string[];
}

export type ClientManifest = Readonly<Record<string, ClientManifestEntry>>;

const FRAMEWORK_ENTRIES = new Set(['oe-island-loader', 'oe-form-enhance', 'client-theme']);
const BASE = '/sub';

/** Read the clean-slate Vite client manifest emitted by `oe build`. */
export function clientManifest(): ClientManifest {
  const path = new URL('../dist/client/.vite/manifest.json', import.meta.url);
  return JSON.parse(readFileSync(path, 'utf8')) as ClientManifest;
}

/** Find one named entry in the Vite client manifest. */
export function entryNamed(name: string): ClientManifestEntry {
  for (const entry of Object.values(clientManifest())) {
    if (entry.name === name && entry.isEntry === true) return entry;
  }
  throw new Error(`Missing client entry '${name}' in dist/client/.vite/manifest.json`);
}

/** The manifest entry for one live island tag. */
export function islandEntry(tag: string): ClientManifestEntry {
  return entryNamed(tag);
}

/** The island chunk file, relative to `dist/` (e.g. `assets/foo.js`). */
export function islandFile(tag: string): string {
  return islandEntry(tag).file;
}

/** The base-prefixed public URL the document registry points at. */
export function islandUrl(tag: string): string {
  return `${BASE}/client/${islandFile(tag)}`;
}

/** The base-prefixed loader script URL. */
export function loaderUrl(): string {
  return `${BASE}/client/${entryNamed('oe-island-loader').file}`;
}

/** Playwright route glob matching one island chunk under the base path. */
export function islandPattern(tag: string): string {
  return `**/client/${islandFile(tag)}`;
}

/** All live island tags in the build (framework entries excluded). */
export function islandTags(): string[] {
  return Object.values(clientManifest())
    .filter((entry) => entry.isEntry === true && entry.name && !FRAMEWORK_ENTRIES.has(entry.name))
    .map((entry) => entry.name!)
    .sort();
}
