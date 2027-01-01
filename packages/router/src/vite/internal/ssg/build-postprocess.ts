/**
 * build-postprocess.ts - Adapter-agnostic SSG build post-processing.
 *
 * Orchestrates island chunk/strategy/layer map construction. This module has
 * zero Vite dependency and only reads/writes files.
 *
 * Client scripts are not post-processed here: the document renderer embeds
 * the final script tags at render time from the client asset manifest
 * (#1471). The remaining island chunk resolution is
 * identity-driven too — the per-page island manifests read their chunk URLs
 * from the manifest's delivery-tag-keyed record, never from output file
 * names — and fail-closed: an admitted island missing its record fails the
 * build (OE_CLIENT_ASSET_ISLAND_UNMAPPED) before any page manifest is
 * written.
 */

import process from 'node:process';
import { join } from 'pathe';
import type { ComponentLayer } from '../../framework.ts';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { buildError, ClientAssetErrorCode } from '../../../internal/error-codes.ts';
import {
  generateIslandManifests,
  writeIslandManifests,
  type IslandManifestLivenessOptions,
} from './island-manifest.ts';
import { type ClientIslandDeliveryEntry, resolveIslandDeliveryTags } from './delivery.ts';
import { DEFAULT_OUT_DIR } from './../paths.ts';
/** Client delivery facts and output location for the per-page manifests. */
export interface BuildContextView {
  phase3: {
    root: string;
    outDir: string;
  };
  islands: readonly Pick<ClientIslandDeliveryEntry, 'tagName' | 'tags' | 'tagNames' | 'ssr'>[];
  /** The Phase 2 client build's asset manifest (null when no client bundle shipped). */
  clientAssetManifest?: ClientAssetManifest | null;
  /** ADR-0207 liveness facts for the per-page island manifests. */
  liveness?: IslandManifestLivenessOptions;
}

/**
 * Resolve the per-island client chunk URLs from the Phase 2 client asset
 * manifest: delivery tag -> asset URL, identity-keyed.
 * No output file name is ever parsed — a chunk rename or rehash leaves every
 * island identity intact because the manifest was joined on module ids.
 * Fail-closed: with islands admitted (a non-empty tag list), an island the
 * manifest does not record fails the build (`OE_CLIENT_ASSET_ISLAND_UNMAPPED`)
 * instead of warning and shipping a partial manifest — the page would carry an
 * island whose client script never loads. An empty tag list maps to an empty
 * chunk map without consulting the manifest (an island-free build owes no
 * records).
 */
export function islandChunkMapFromAssetManifest(
  manifest: ClientAssetManifest | null | undefined,
  islandTagNames: readonly string[],
): Record<string, string> {
  const chunkMap: Record<string, string> = {};
  for (const tagName of islandTagNames) {
    const asset = manifest?.islands[tagName];
    if (!asset) {
      throw buildError(
        ClientAssetErrorCode.ISLAND_UNMAPPED,
        `Admitted island "${tagName}" has no client asset record in the client asset manifest` +
          `${manifest ? '' : ' (no client asset manifest shipped)'}` +
          ` — the per-page island manifests would silently omit it; ` +
          `the Phase 2 client build must record every admitted island's asset`,
      );
    }
    chunkMap[tagName] = asset.file;
  }
  return chunkMap;
}

/**
 * Generate the per-page island manifests from the client asset manifest.
 * Must only run after Phase 2 (client island build) has completed. The
 * client script tags themselves were already embedded at render time
 * (#1471) — this pass records the identity-driven chunk/strategy/layer
 * manifests and then feeds the one HTML write derived from them (B2/#1544):
 * the runtime preload links for the actual static dependencies of each
 * page's emitted island chunks. Fail-closed: the chunk map is
 * resolved — and any missing island asset thrown — before a single page
 * manifest is generated or written, so the pass either writes the complete
 * manifest set or none of it, never a partial record that silently omits an
 * admitted island. Native-only apps can ship no Element runtime.
 */
export async function postProcessClientIslandBuild(
  ctx: BuildContextView,
  runtimePreloads?: ReadonlyMap<string, readonly string[]>,
  publicFiles?: readonly string[],
): Promise<string[]> {
  const root = ctx.phase3.root || process.cwd();
  const outDir = ctx.phase3.outDir || DEFAULT_OUT_DIR;
  const outputDir = join(root, outDir);

  const layerMap: Record<string, ComponentLayer> = {};
  for (const { tagName, tags, tagNames, ssr } of ctx.islands) {
    for (const tag of resolveIslandDeliveryTags(tagName, tags, tagNames)) {
      layerMap[tag] = ssr === false ? 'pure-island' : 'dsd-interactive';
    }
  }
  const tags = Object.keys(layerMap).toSorted();
  const chunkMap = islandChunkMapFromAssetManifest(ctx.clientAssetManifest, tags);
  const strategyMap = Object.fromEntries(
    Object.entries(ctx.clientAssetManifest?.islands ?? {}).map(([tag, asset]) => [
      tag,
      asset.strategy,
    ]),
  );

  // ONE document read produces the manifests AND the runtime-preload
  // projection (audit S5-04): the page bytes are not re-read for the preload
  // pass. `writeIslandManifests` only writes the manifest records.
  const pageManifests = generateIslandManifests(
    outputDir,
    chunkMap,
    strategyMap,
    layerMap,
    runtimePreloads ?? new Map(),
    publicFiles,
    ctx.liveness,
  );
  return await writeIslandManifests(outputDir, pageManifests, publicFiles);
}
