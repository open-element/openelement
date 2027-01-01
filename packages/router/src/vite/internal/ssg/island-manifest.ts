/**
 * island-manifest.ts - Island Upgrade Manifest
 *
 * Generates per-page island manifest JSON files during SSG post-processing.
 * Each manifest lists the islands found on a page with their chunk URLs and strategies.
 */

import { existsSync, readdirSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'pathe';
import type { ComponentLayer } from '../../framework.ts';
import { formatJson, normalizeSeparators } from '@openelement/element/internal/build-utils';
import { isValidTagName } from '@openelement/protocol/island';
import { stableHash } from './ssg-helpers.ts';
import { htmlOutputFiles, readHtmlOutput, writeHtmlOutput } from '../html-files.ts';
import { resolveBuildOutputPath, writeBuildOutputFile } from '../build-output-path.ts';
import {
  hasRuntimePreload,
  insertAfterHead,
  runtimePreloadLinksByRoute,
} from './html-insertion.ts';
import type { IslandDeliveryStrategy } from './delivery.ts';
import { scanRenderedTags } from './rendered-html.ts';
import type { ComponentCallSiteFact, ComponentPropsContractFact } from '@openelement/compiler';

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
  /** ADR-0207 liveness verdict (`live` island). */
  liveness?: 'live' | 'static';
  /** Why the component was classified live/static. */
  reason?: string;
  /** Located trigger that made the component live. */
  triggerLoc?: { readonly file: string; readonly line: number; readonly column: number };
  /** Descriptor root mode (`light`, `shadow-open`, `shadow-closed`). */
  rootMode?: 'light' | 'shadow-open' | 'shadow-closed';
  /** Default hydration strategy (`load`). */
  defaultHydrate?: string;
  /** ADR-0207 §4: effective call-site hydrate strategy for this page (when overridden). */
  hydrate?: string;
  /** The build-default strategy before any call-site override. */
  defaultStrategy?: string;
  /** ADR-0207 §4/§5: live JSX call-site facts that lowered to this island tag. */
  callSites?: readonly ComponentCallSiteFact[];
  /** Call-site hydrate overrides on this page for this island tag. */
  hydrateOverrides?: readonly {
    readonly component: string;
    readonly hydrate: string;
    readonly file: string;
    readonly line: number;
    readonly column: number;
  }[];
  /** ADR-0207 §5: tiered props contract facts for this island. */
  propsContract?: ComponentPropsContractFact;
}

/** One liveness classification fact carried into the island manifest. */
export interface IslandManifestLivenessFact {
  readonly liveness: 'live' | 'static';
  readonly reason: string;
  readonly triggerLoc: { readonly file: string; readonly line: number; readonly column: number };
  readonly rootMode: 'light' | 'shadow-open' | 'shadow-closed';
  readonly defaultHydrate: string;
  readonly file?: string;
  readonly name?: string;
  readonly exportName?: string;
  readonly generatedTag?: string;
  readonly tagName?: string;
  readonly propsContract?: ComponentPropsContractFact;
}

export interface IslandManifestLivenessOptions {
  /** Per-tag liveness facts for island entries. */
  readonly byTag?: Readonly<Record<string, IslandManifestLivenessFact>>;
  /** Every component classification decision of the build. */
  readonly components?: readonly IslandManifestLivenessFact[];
  /** ADR-0207 §4/§5: component call sites keyed by page route path. */
  readonly callSitesByRoute?: Readonly<Record<string, readonly ComponentCallSiteFact[]>>;
  /** ADR-0207 §5: props contract facts keyed by island tag. */
  readonly propsContractByTag?: Readonly<Record<string, ComponentPropsContractFact>>;
}

/** Per-page island manifest */
export interface PageIslandManifest {
  /** Page route (e.g. '/guide/getting-started') */
  route: string;
  /** Islands found on this page */
  islands: IslandManifestEntry[];
  /** Build timestamp (ISO 8601) */
  builtAt: string;
  /** ADR-0207: every component liveness classification in this build. */
  componentLiveness?: readonly IslandManifestLivenessFact[];
}

/** Strategy map type: tagName -> strategy */
export type IslandStrategyMap = Record<string, IslandDeliveryStrategy>;

/** Layer map type: tagName -> layer */
export type IslandLayerMap = Record<string, ComponentLayer>;

/** Extract actual custom-element opening tags from the rendered markup. */
export function extractCustomElementTags(html: string): string[] {
  const tags = new Set<string>();
  scanRenderedTags(html, (name) => {
    if (isValidTagName(name)) tags.add(name);
  });
  return [...tags];
}

/**
 * Output-relative HTML path → site route: 'index.html' → '/',
 * 'about/index.html' → '/about', 'about.html' → '/about'.
 * Island manifests, runtime preload hints, site budget reports and the
 * build plan's `pages[].path` all derive routes from emitted documents
 * through this function. This keeps the root page consistently keyed by '/'.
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
  publicFiles?: readonly string[],
  liveness?: IslandManifestLivenessOptions,
): PageIslandManifest[] {
  const manifests: PageIslandManifest[] = [];
  const pages: Array<{
    file: ReturnType<typeof htmlOutputFiles>[number];
    route: string;
    content: string;
  }> = [];
  const pathsByRoute = new Map<string, string>();

  for (const entry of htmlOutputFiles(htmlDir, publicFiles)) {
    const route = routeFromRelativePath(entry.relativePath);
    const previous = pathsByRoute.get(route);
    if (previous !== undefined) {
      throw new Error(
        `Island manifest route ${JSON.stringify(route)} is shared by ` +
          `${JSON.stringify(previous)} and ${JSON.stringify(entry.relativePath)}`,
      );
    }
    pathsByRoute.set(route, entry.relativePath);
    const html = readHtmlOutput(entry);
    const tags = extractCustomElementTags(html).sort();

    const routeCallSites = liveness?.callSitesByRoute?.[route] ?? [];
    const islands: IslandManifestEntry[] = tags
      .filter((tag) => tag in islandChunkMap)
      .map((tag) => {
        const fact = liveness?.byTag?.[tag];
        const defaultStrategy = strategyMap[tag] || 'idle';
        const tagSites = routeCallSites.filter((site) => site.tag === tag);
        const overrides = tagSites
          .filter((site) => site.hydrateExplicit === true && typeof site.hydrate === 'string')
          .map((site) => ({
            component: String(site.component ?? ''),
            hydrate: String(site.hydrate),
            file: String(site.file ?? ''),
            line: Number(site.line ?? 1),
            column: Number(site.column ?? 1),
          }));
        const uniqueHydrates = [...new Set(overrides.map((override) => override.hydrate))];
        const effectiveStrategy =
          uniqueHydrates.length === 1
            ? (uniqueHydrates[0] as IslandManifestEntry['strategy'])
            : defaultStrategy;
        const propsContract =
          liveness?.propsContractByTag?.[tag] ?? fact?.propsContract ?? undefined;
        return {
          tagName: tag,
          chunkUrl: islandChunkMap[tag],
          strategy: effectiveStrategy,
          layer: layerMap[tag] || 'dsd-static',
          ...(effectiveStrategy === defaultStrategy ? {} : { hydrate: effectiveStrategy }),
          defaultStrategy,
          ...(fact === undefined
            ? {}
            : {
                liveness: fact.liveness,
                reason: fact.reason,
                triggerLoc: fact.triggerLoc,
                rootMode: fact.rootMode,
                defaultHydrate: fact.defaultHydrate,
              }),
          ...(propsContract === undefined ? {} : { propsContract }),
          ...(tagSites.length === 0 ? {} : { callSites: tagSites }),
          ...(overrides.length === 0 ? {} : { hydrateOverrides: overrides }),
        };
      });

    manifests.push({
      route,
      islands,
      builtAt: DETERMINISTIC_MANIFEST_TIMESTAMP,
      ...(liveness?.components === undefined ? {} : { componentLiveness: liveness.components }),
    });
    pages.push({ file: entry, route, content: html });
  }

  // The preload links derive from the manifests just recorded; the page bytes
  // they are inserted into are the SAME read that produced the manifest.
  if (runtimePreloads.size > 0) {
    const linksByRoute = runtimePreloadLinksByRoute(manifests, runtimePreloads);
    for (const page of pages) {
      const links = linksByRoute.get(page.route);
      if (!links || hasRuntimePreload(page.content)) continue;
      writeHtmlOutput(page.file, insertAfterHead(page.content, links));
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
export function resetIslandManifests(outputDir: string, publicFiles: readonly string[] = []): void {
  pruneIslandManifests(outputDir, new Set(publicFiles));
}

function pruneIslandManifests(outputDir: string, current: ReadonlySet<string>): void {
  const manifestDir = resolveBuildOutputPath(outputDir, 'island-manifests', 'directory');
  if (!existsSync(manifestDir)) return;
  let foreignEntries = 0;
  for (const entry of readdirSync(manifestDir, { withFileTypes: true })) {
    if (
      !entry.isFile() ||
      !PAGE_MANIFEST_FILE.test(entry.name) ||
      current.has(`island-manifests/${entry.name}`)
    ) {
      foreignEntries++;
      continue;
    }
    rmSync(join(manifestDir, entry.name), { force: true });
  }
  // A namespace this build did not write is not left behind as an empty
  // directory: the zero-client output contract treats `island-manifests/`
  // itself as a client-delivery artifact, and a host file beside the records
  // keeps its directory.
  if (foreignEntries === 0) rmdirSync(manifestDir);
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
  publicFiles: readonly string[] = [],
): Promise<string[]> {
  const current = new Set(publicFiles);
  const records = await Promise.all(
    manifests.map(async (manifest) => {
      const hash = await stableHash(manifest.route);
      return { path: `island-manifests/page-${hash}.json`, manifest };
    }),
  );
  for (const { path, manifest } of records) {
    if (current.has(path)) {
      if (publicFiles.includes(path)) {
        throw new Error(`Island manifest conflicts with public output at ${path}`);
      }
      throw new Error(
        `Island manifest route ${JSON.stringify(manifest.route)} conflicts with another manifest at ${path}`,
      );
    }
    resolveBuildOutputPath(outputDir, path);
    current.add(path);
  }
  for (const { path, manifest } of records) {
    writeBuildOutputFile(outputDir, path, formatJson(manifest));
  }
  pruneIslandManifests(outputDir, current);
  return records.map(({ path }) => path);
}
