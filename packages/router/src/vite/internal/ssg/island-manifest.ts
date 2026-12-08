/**
 * island-manifest.ts - Island Upgrade Manifest
 *
 * Generates per-page island manifest JSON files during SSG post-processing.
 * Each manifest lists the islands found on a page with their chunk URLs and strategies.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'pathe';
import type { ComponentLayer } from '../../framework.ts';
import { formatJson, normalizeSeparators } from '@openelement/element/build-utils';
import { isValidTagName } from '@openelement/element/authoring';
import { stableHash } from './ssg-helpers.ts';
import { walkHtmlFileEntries } from '../html-files.ts';
import {
  ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE,
  insertAfterHead,
  runtimePreloadLinksByRoute,
} from './html-insertion.ts';
import type { IslandDeliveryStrategy } from './delivery.ts';
import { visitRenderedTags } from './rendered-html.ts';

/** Stable artifact timestamp; manifests must be byte-identical across builds. */
export const DETERMINISTIC_MANIFEST_TIMESTAMP = '1970-01-01T00:00:00.000Z';

/** Island manifest entry for a single custom element */
export interface IslandManifestEntry {
  /** Custom element tag name (e.g. 'open-theme-toggle') */
  tagName: string;
  /** Client chunk URL relative to site root */
  chunkUrl: string;
  /** Upgrade strategy */
  strategy: IslandDeliveryStrategy;
  /** Component layer */
  layer: ComponentLayer;
}

/** Per-page island manifest */
export interface PageIslandManifest {
  /** Page route (e.g. '/guide/getting-started') */
  route: string;
  /** Islands found on this page */
  islands: IslandManifestEntry[];
  /** Build timestamp (ISO 8601) */
  builtAt: string;
}

/** Strategy map type: tagName -> strategy */
export type IslandStrategyMap = Record<string, IslandDeliveryStrategy>;

/** Layer map type: tagName -> layer */
export type IslandLayerMap = Record<string, ComponentLayer>;

/** Extract actual custom-element opening tags from the rendered markup. */
export function extractCustomElementTags(html: string): string[] {
  const tags = new Set<string>();
  visitRenderedTags(html, ({ name }) => {
    if (isValidTagName(name)) tags.add(name);
  });
  return [...tags];
}

/**
 * Output-relative HTML path → site route: 'index.html' → '/',
 * 'about/index.html' → '/about', 'about.html' → '/about'.
 * The single route derivation for every consumer that keys output files by
 * route: the island manifests and the Element runtime preload projection here,
 * the Site budget report (`www/tools/check-site-budget.ts`) and the build
 * evidence (`router/vite/build-plan.ts` collects `pages[].path` from emitted
 * documents) — audit S5-09 removed both private copies (Site budget round 1;
 * build-plan round 2, where the root page had already drifted to '/index'); a
 * new output-path consumer imports this function instead of re-spelling the
 * rule.
 */
export function routeFromRelativePath(relativePath: string): string {
  const rel = normalizeSeparators(relativePath).replace(/\.html$/, '');
  return rel === 'index' ? '/' : `/${rel.replace(/\/index$/, '')}`;
}

/**
 * Whether a page carries at least one island whose module the client can
 * activate. This is the projection the element-runtime preload lane reads
 * (B2/#1544): an island-bearing page keeps the shared runtime's warm start
 * through one `<link rel="modulepreload">`, and a page with no island — or
 * only `hydrate: 'none'` islands, which never enter the client bundle —
 * gets no preload, so the runtime stays out of its fetch graph. Derived from
 * the manifest entry the build already recorded; never re-derived by
 * scanning output files.
 */
export function pageHasClientIslands(manifest: PageIslandManifest): boolean {
  return manifest.islands.some((island) => island.strategy !== 'none');
}

/**
 * Generate the per-page island manifests from the output documents, reading
 * each HTML file once.
 *
 * The runtime-preload projection (#1544, B2) consumes these manifests and
 * belongs to the same document read: passing `runtimePreloads` here applies
 * the modulepreload links to the same in-memory page bytes instead of a
 * second read/write pass (audit S5-04 — one document read per build phase).
 */
export function generateIslandManifests(
  htmlDir: string,
  islandChunkMap: Record<string, string>,
  strategyMap: IslandStrategyMap = {},
  layerMap: IslandLayerMap = {},
  runtimePreloads: ReadonlyMap<string, readonly string[]> = new Map(),
): PageIslandManifest[] {
  const manifests: PageIslandManifest[] = [];
  const pages: Array<{ absolutePath: string; relativePath: string; content: string }> = [];

  if (!existsSync(htmlDir)) return manifests;

  // #710: single shared walker — deterministic order, dotfiles skipped.
  for (const entry of walkHtmlFileEntries(htmlDir)) {
    const html = readFileSync(entry.absolutePath, 'utf8');
    const tags = extractCustomElementTags(html).sort();

    const islands: IslandManifestEntry[] = tags
      .filter((tag) => tag in islandChunkMap)
      .map((tag) => ({
        tagName: tag,
        chunkUrl: islandChunkMap[tag],
        strategy: strategyMap[tag] || 'idle',
        layer: layerMap[tag] || 'dsd-static',
      }));

    manifests.push({
      route: routeFromRelativePath(entry.relativePath),
      islands,
      builtAt: DETERMINISTIC_MANIFEST_TIMESTAMP,
    });
    pages.push({
      absolutePath: entry.absolutePath,
      relativePath: entry.relativePath,
      content: html,
    });
  }

  // The preload links derive from the manifests just recorded; the page bytes
  // they are inserted into are the SAME read that produced the manifest.
  if (runtimePreloads.size > 0) {
    const linksByRoute = runtimePreloadLinksByRoute(manifests, runtimePreloads);
    for (const page of pages) {
      const links = linksByRoute.get(routeFromRelativePath(page.relativePath));
      if (!links || page.content.includes(ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE)) continue;
      writeFileSync(page.absolutePath, insertAfterHead(page.content, links), 'utf8');
    }
  }

  return manifests;
}

/**
 * The writer's own file-name namespace: `page-<sha256(route)>.json`. Pruning
 * is scoped to it, so a file a host dropped beside the manifests is never
 * deleted; only this writer's records are invalidated.
 */
const PAGE_MANIFEST_FILE = /^page-[0-9a-f]{64}\.json$/;

/**
 * Remove the per-page island manifests a previous build left, scoped to this
 * writer's own `page-<hash>.json` shape (files a host placed beside them are
 * left alone). The SSG render pass calls this at the start of every build:
 * island manifests are derived from the documents that pass rewrites, so a
 * build that ends without the island post-process running — a style-only
 * client build ships no island manifest, and an incomplete Phase 2 skips the
 * pass — must not inherit the previous build's records.
 */
export function resetIslandManifests(outputDir: string): void {
  const manifestDir = join(outputDir, 'island-manifests');
  if (!existsSync(manifestDir)) return;
  let foreignEntries = 0;
  for (const entry of readdirSync(manifestDir, { withFileTypes: true })) {
    if (!entry.isFile() || !PAGE_MANIFEST_FILE.test(entry.name)) {
      foreignEntries++;
      continue;
    }
    rmSync(join(manifestDir, entry.name), { force: true });
  }
  // A namespace this build did not write is not left behind as an empty
  // directory: the zero-client output contract treats `island-manifests/`
  // itself as a client-delivery artifact, and a host file beside the records
  // keeps its directory.
  if (foreignEntries === 0) rmSync(manifestDir, { recursive: true, force: true });
}

/**
 * Write island manifest files to disk.
 * Each page gets its own JSON file at {outDir}/island-manifests/{route-hash}.json
 *
 * Invalidation is symmetric with the page documents (see output-manifest.ts):
 * a manifest for a route the current run no longer renders is stale, so this
 * writer removes records of its own shape that the current set did not
 * rewrite. Writing alone left one file per deleted route behind forever —
 * release payload readers then attributed islands to pages that no longer
 * exist. Files outside the `page-<hash>.json` shape are left untouched.
 */
export async function writeIslandManifests(
  outputDir: string,
  manifests: PageIslandManifest[],
): Promise<string[]> {
  const written: string[] = [];
  const manifestDir = join(outputDir, 'island-manifests');
  mkdirSync(manifestDir, { recursive: true });

  const current = new Set<string>();
  for (const manifest of manifests) {
    const hash = await stableHash(manifest.route);
    const filename = `page-${hash}.json`;
    writeFileSync(join(manifestDir, filename), formatJson(manifest), 'utf8');
    written.push(`island-manifests/${filename}`);
    current.add(filename);
  }
  let otherEntries = 0;
  for (const entry of readdirSync(manifestDir, { withFileTypes: true })) {
    if (!entry.isFile() || !PAGE_MANIFEST_FILE.test(entry.name)) {
      otherEntries++;
      continue;
    }
    if (current.has(entry.name)) continue;
    rmSync(join(manifestDir, entry.name), { force: true });
  }
  // The writer shipped no manifest and owns nothing here: leave no empty
  // namespace behind (a host file beside the records keeps its directory).
  if (current.size === 0 && otherEntries === 0) {
    rmSync(manifestDir, { recursive: true, force: true });
  }
  return written;
}
