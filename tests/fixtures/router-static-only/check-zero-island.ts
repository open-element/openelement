import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { isMainModule } from '../../../tools/lib/is-main-module.ts';

// This fixture has no live islands, authored browser scripts, or enhanced forms.
const requiredPages = [
  'index.html',
  'about/index.html',
  'docs/nested-page/index.html',
  'guarded/index.html',
];
const scriptTag = /<script(?=[\t\n\f\r />])/i;
const linkTags = /<link(?=[\t\n\f\r />])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
const clientLink = /\bmodulepreload\b|\b(?:client|island-manifests)\/|\.[cm]?js(?=[?#\s"'>])/i;
const frameworkEntries = new Set(['oe-island-loader', 'oe-form-enhance']);

interface ViteManifestEntry {
  file: string;
  name?: string;
  isEntry?: boolean;
  css?: readonly string[];
}

export function assertZeroIslandOutput(dist: string): void {
  // New clean-slate builds emit the public tree to `dist-public/`; accept a
  // legacy `dist/` argument only when the caller points at the public tree.
  const htmlPages = new Set<string>();
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const outputPath = relative(dist, path).split(sep).join('/');
    if (entry.isDirectory()) continue;
    if (!entry.name.endsWith('.html')) continue;

    htmlPages.add(outputPath);
    const html = readFileSync(path, 'utf8');
    if (scriptTag.test(html)) {
      throw new Error(`Zero-island document dist/${outputPath} contains a script tag`);
    }
    for (const [link] of html.matchAll(linkTags)) {
      if (clientLink.test(link)) {
        throw new Error(`Zero-island document dist/${outputPath} references a client asset`);
      }
    }
  }

  for (const page of requiredPages) {
    if (!htmlPages.has(page)) throw new Error(`Zero-island build is missing dist/${page}`);
  }

  // Every prerendered route's island manifest must record zero islands.
  const islandManifestDir = join(dist, 'island-manifests');
  const manifests = readdirSync(islandManifestDir).filter((name) => name.endsWith('.json'));
  if (manifests.length === 0) throw new Error('Zero-island build emitted no route manifests');
  for (const name of manifests) {
    const record = JSON.parse(readFileSync(join(islandManifestDir, name), 'utf8')) as {
      route?: string;
      islands?: unknown[];
    };
    if (!Array.isArray(record.islands) || record.islands.length > 0) {
      throw new Error(`Zero-island route manifest ${name} declares islands`);
    }
  }
}

/**
 * Assert the Vite client graph carries only the framework loader entries and
 * no per-component island entry or CSS asset.
 */
export function assertZeroIslandClientGraph(dist: string): void {
  const clientDir = join(dist, 'client');
  const manifestPath = join(clientDir, '.vite/manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<
    string,
    ViteManifestEntry
  >;
  const allowedFiles = new Set<string>();
  for (const [key, entry] of Object.entries(manifest)) {
    if (!key.startsWith('virtual:oe:') || !entry.name || !frameworkEntries.has(entry.name)) {
      throw new Error(
        `Zero-island client graph contains unexpected entry ${key} (${entry.name ?? 'unnamed'})`,
      );
    }
    allowedFiles.add(entry.file);
    if ((entry.css ?? []).length > 0) {
      throw new Error(`Zero-island client entry ${key} emitted CSS`);
    }
  }
  const assetsDir = join(clientDir, 'assets');
  for (const name of readdirSync(assetsDir)) {
    if (!allowedFiles.has(`assets/${name}`)) {
      throw new Error(`Zero-island client assets contain unexpected file assets/${name}`);
    }
  }
}

if (isMainModule(import.meta)) {
  const distPublic = join(import.meta.dirname, 'dist-public');
  const distRoot = join(import.meta.dirname, 'dist');
  assertZeroIslandOutput(distPublic);
  assertZeroIslandClientGraph(distRoot);
  console.log(
    'zero-island output: no island manifests entries, island chunks, or script references',
  );
}
