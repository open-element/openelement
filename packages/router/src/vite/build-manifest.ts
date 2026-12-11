/**
 * @openelement/router - Build Manifest / Observability
 *
 * Scans build output directories after each phase and reports what was
 * produced:
 *   - Per-chunk raw and gzip sizes, with totals (Phase 2 size receipt)
 *   - Total JS/CSS bundle budgets (Phase 3)
 *   - HTML page counts and compression potential
 *   - headExtras injection size
 *
 * By default, a successful build prints a single summary line with the phase,
 * key counts and budget verdict. Two opt-in modes are available.
 *   - OE_BUILD_MANIFEST_VERBOSE=1 prints the full fixed-width table
 *     (ASCII-only, via console.info, no external dependency).
 *   - `json: true` prints the machine payload — exactly one JSON line of the
 *     BuildManifest object via console.log, never mixed with human status
 *     (the checker-io emitMachinePayload precedent; this is a build CLI, not
 *     a checker, so the payload goes through plain console.log).
 *
 * Called by:
 *   - cli/build-client.ts (after Phase 2: client chunks ready)
 *   - cli/build-ssg.ts    (after Phase 3: HTML + post-process complete)
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { basename, join, resolve } from 'pathe';
import process from 'node:process';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { createLogger } from '@openelement/element';
import { normalizeSeparators } from '@openelement/element/build-utils';
import { DEFAULT_OUT_DIR } from './internal/paths.ts';
import { htmlOutputFiles } from './internal/html-files.ts';

const log = createLogger('build-manifest');

/** File size info for a single artifact */
export interface ArtifactInfo {
  name: string;
  path: string;
  sizeBytes: number;
  sizeKB: string;
  /** gzip -9 bytes; only computed for JS chunks, not HTML pages. */
  gzipBytes?: number;
  gzipKB?: string;
}

/** Full build manifest summary */
export interface BuildManifest {
  phase: 1 | 2 | 3;
  timestamp: string;
  islands: ArtifactInfo[];
  clientEntry: ArtifactInfo | null;
  /**
   * JS chunks that are neither an island chunk nor the client entry: the
   * shared runtime chunks every island page eagerly imports, and dynamically
   * fetched chunks like the search combobox.
   */
  sharedChunks: ArtifactInfo[];
  htmlPages: ArtifactInfo[];
  totalJsBytes: number;
  /** Sum of per-file gzip sizes over every scanned JS chunk. */
  totalJsGzipBytes: number;
  totalHtmlBytes: number;
  headExtrasSize: number;
  /** Budget warnings (files > threshold) */
  warnings: string[];
}

/**
 * The Phase 2 client-output scan a later phase reuses instead of re-reading
 * every emitted chunk (audit S5-04): the client directory is final after
 * Phase 2, so the Phase 3 report consumes the same measurements rather than
 * re-walking and re-gzipping the identical files.
 */
export type ClientScanData = Pick<
  BuildManifest,
  'islands' | 'clientEntry' | 'sharedChunks' | 'totalJsBytes' | 'totalJsGzipBytes'
>;

interface BuildManifestBudget {
  islandKB?: number;
  totalJsKB?: number;
  pageKB?: number;
}

/**
 * Format bytes to human-readable string.
 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 10) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Measure the current SSG and Phase 1 HTML, or discover regular HTML for direct callers.
 */
export function scanSSGOutput(
  root: string,
  outDir: string = DEFAULT_OUT_DIR,
  publicFiles?: readonly string[],
): ArtifactInfo[] {
  const results: ArtifactInfo[] = [];

  for (const entry of htmlOutputFiles(resolve(root, outDir), publicFiles)) {
    const relPath = normalizeSeparators(entry.relativePath);
    try {
      const stat = statSync(entry.absolutePath);
      results.push({
        name: basename(entry.absolutePath),
        path: relPath,
        sizeBytes: stat.size,
        sizeKB: formatSize(stat.size),
      });
    } catch (e) {
      log.warn(`Cannot stat ${relPath}: ${(e as Error).message}`);
    }
  }
  return results;
}

/**
 * gzip -9 size of one file, mirroring the receipt convention the site's
 * doc-figures gate measures with (`gzip -9 -c` over the same chunks). zlib
 * and the CLI gzip differ by a few bytes of header variance; the doc gate's
 * per-row tolerances absorb that class of difference.
 */
function gzipSize(file: string): number {
  return gzipSync(readFileSync(file), { level: 9 }).length;
}

/**
 * The island chunk identity the client build itself joins: the emitted chunk
 * paths that carry an admitted island (its dedicated chunk, a shared chunk it
 * resolves to, the client entry, and the separately emitted activation
 * facade). Derived from the structured client asset manifest — the ONE
 * identity record (#1471) — never from output chunk file names.
 */
export interface IslandChunkIdentity {
  /**
   * Client-relative chunk paths (`islands/<file>`) carrying an admitted
   * island or its activation facade. The client entry is excluded; it is the
   * fixed emitted `<base>client/islands/client.js` bootstrap.
   */
  readonly islandChunkFiles: ReadonlySet<string>;
}

/**
 * The emitted chunk path behind one base-prefixed client asset URL. The asset
 * URL is `<base>client/<chunk>`; the LAST `/client/` occurrence separates the
 * base from the emitted path (a base may itself contain a `client` segment).
 * Returns null for a URL that does not name a client asset.
 */
function clientAssetChunkPath(url: string): string | null {
  const marker = '/client/';
  const index = url.lastIndexOf(marker);
  if (index === -1) return null;
  const path = url.slice(index + marker.length);
  return path === '' ? null : path;
}

/**
 * Derive the island chunk identity from the client asset manifest (the ONE
 * identity source, #1471). An island delivered from the client entry or a
 * shared chunk is not itself a dedicated island chunk, so the entry URL keeps
 * the bootstrap classification and every other island asset path is listed.
 */
export function islandChunkIdentity(
  clientAssets: ClientAssetManifest | null | undefined,
): IslandChunkIdentity | null {
  if (!clientAssets) return null;
  const entryFile = clientAssetChunkPath(clientAssets.entry);
  const islandChunkFiles = new Set<string>();
  for (const asset of Object.values(clientAssets.islands)) {
    for (const url of [asset.file, asset.activation?.file]) {
      if (url === undefined) continue;
      const path = clientAssetChunkPath(url);
      if (path === null || path === entryFile) continue;
      islandChunkFiles.add(path);
    }
  }
  return { islandChunkFiles };
}

/**
 * Scan client build output (dist/client/) for island chunks.
 *
 * Chunk classification is manifest-driven: a chunk is an island chunk exactly
 * when the client asset manifest attributes an admitted island (or its
 * activation facade) to it — see {@linkcode islandChunkIdentity}. Without an
 * identity record (`clientAssets` absent) the report attributes no islands
 * rather than guessing by file name; the build always supplies one (the
 * phase-2 caller passes the manifest it just built, the phase-3 caller the
 * one retained on the build context).
 */
export function scanClientBuild(
  root: string,
  outDir: string = DEFAULT_OUT_DIR,
  clientAssets?: ClientAssetManifest | null,
  clientFiles?: readonly string[],
): {
  islands: ArtifactInfo[];
  clientEntry: ArtifactInfo | null;
  sharedChunks: ArtifactInfo[];
  totalJsBytes: number;
  totalJsGzipBytes: number;
} {
  const clientDir = resolve(root, outDir, 'client');
  const identity = islandChunkIdentity(clientAssets);
  const islands: ArtifactInfo[] = [];
  const sharedChunks: ArtifactInfo[] = [];
  let clientEntry: ArtifactInfo | null = null;
  let totalJsBytes = 0;
  let totalJsGzipBytes = 0;

  // Scan islands/ subdirectory (single pass - avoid redundant directory scans)
  const islandsDir = join(clientDir, 'islands');
  if (existsSync(islandsDir)) {
    const files =
      clientFiles === undefined
        ? readdirSync(islandsDir)
        : clientFiles
            .filter((file) => file.startsWith('islands/'))
            .map((file) => file.slice('islands/'.length));
    for (const file of files) {
      if (!file.endsWith('.js')) continue;
      const fullPath = join(islandsDir, file);
      try {
        const fileStat = statSync(fullPath);
        const gzip = gzipSize(fullPath);
        const info: ArtifactInfo = {
          name: file,
          path: `islands/${file}`,
          sizeBytes: fileStat.size,
          sizeKB: formatSize(fileStat.size),
          gzipBytes: gzip,
          gzipKB: formatSize(gzip),
        };
        if (file === 'client.js') {
          // Client entry: the fixed emitted bootstrap (<base>client/islands/client.js).
          clientEntry = info;
        } else if (identity?.islandChunkFiles.has(info.path) === true) {
          islands.push(info);
        } else {
          sharedChunks.push(info);
        }
        totalJsBytes += fileStat.size;
        totalJsGzipBytes += gzip;
      } catch (e) {
        log.warn(`Cannot stat ${file}: ${(e as Error).message}`);
      }
    }
  }

  return { islands, clientEntry, sharedChunks, totalJsBytes, totalJsGzipBytes };
}

/** One receipt row: name (truncated), raw size, gzip size. */
function printChunkRow(info: ArtifactInfo, displayName: string = info.name): void {
  const name = displayName.length > 30 ? displayName.slice(0, 27) + '...' : displayName;
  console.info(`  ${name.padEnd(26)}   ${info.sizeKB.padEnd(10)}   ${info.gzipKB ?? '-'}`);
}

/**
 * Report the build manifest for one build phase.
 *
 * Default success output is one summary line (phase + key counts + budget
 * verdict). `OE_BUILD_MANIFEST_VERBOSE=1` switches to the full table; the
 * `json` option prints the machine payload as exactly one JSON line and no
 * human output. Returns the manifest object either way.
 */
export function printBuildManifest(options: {
  root: string;
  outDir?: string;
  phase: 2 | 3;
  headExtras?: string;
  budget?: BuildManifestBudget;
  /** Machine payload: one JSON line of the manifest, no human output. */
  json?: boolean;
  /**
   * The Phase 2 client asset manifest (the ONE island identity record). It
   * classifies island chunks; when absent the report attributes none rather
   * than guessing from file names.
   */
  clientAssets?: ClientAssetManifest | null;
  /**
   * A previous phase's client scan. The client output is final after Phase 2,
   * so Phase 3 passes the Phase 2 measurement instead of re-reading and
   * re-gzipping the same chunks.
   */
  clientScan?: ClientScanData;
  /** Client output names reported by the current bundle, relative to its output directory. */
  clientFiles?: readonly string[];
  /** Public output names reported by the current page producers. */
  publicFiles?: readonly string[];
}): BuildManifest {
  const {
    root,
    outDir = DEFAULT_OUT_DIR,
    phase,
    headExtras = '',
    budget = {},
    json = false,
    clientAssets = null,
    clientScan,
    clientFiles,
    publicFiles,
  } = options;
  const timestamp = new Date().toISOString();

  // Gather data
  const clientData = clientScan ?? scanClientBuild(root, outDir, clientAssets, clientFiles);
  const htmlPages = phase === 3 ? scanSSGOutput(root, outDir, publicFiles) : [];
  const headExtrasSize = new TextEncoder().encode(headExtras).length;

  // Budget thresholds
  const ISLAND_BUDGET_KB = budget.islandKB ?? 50; // Warn if single island > 50KB by default.
  const TOTAL_JS_BUDGET_KB = budget.totalJsKB ?? 200; // Warn if total JS > 200KB by default.
  const PAGE_BUDGET_KB = budget.pageKB ?? 200; // Advisory only: single uncompressed HTML page budget.

  const warnings: string[] = [];

  // Check island budgets
  for (const island of clientData.islands) {
    if (island.sizeBytes > ISLAND_BUDGET_KB * 1024) {
      warnings.push(
        `Warning: ${island.name} (${island.sizeKB}) exceeds ${ISLAND_BUDGET_KB} KB budget`,
      );
    }
  }

  // Check total JS budget
  if (clientData.totalJsBytes > TOTAL_JS_BUDGET_KB * 1024) {
    warnings.push(
      `Warning: Total JS (${formatSize(
        clientData.totalJsBytes,
      )}) exceeds ${TOTAL_JS_BUDGET_KB} KB budget`,
    );
  }

  // Check page sizes
  for (const page of htmlPages) {
    if (page.sizeBytes > PAGE_BUDGET_KB * 1024) {
      warnings.push(
        `Warning: ${page.path} (${page.sizeKB}) exceeds advisory ${PAGE_BUDGET_KB} KB HTML budget - consider compression`,
      );
    }
  }

  const manifest: BuildManifest = {
    phase,
    timestamp,
    islands: clientData.islands,
    clientEntry: clientData.clientEntry,
    sharedChunks: clientData.sharedChunks,
    htmlPages,
    totalJsBytes: clientData.totalJsBytes,
    totalJsGzipBytes: clientData.totalJsGzipBytes,
    totalHtmlBytes: htmlPages.reduce((sum, p) => sum + p.sizeBytes, 0),
    headExtrasSize,
    warnings,
  };

  if (json === true) {
    // Machine payload, emitMachinePayload precedent: the one-line JSON
    // document is the data contract; human status never mixes into it.
    console.log(JSON.stringify(manifest));
    return manifest;
  }

  const budgetVerdict =
    warnings.length === 0
      ? `within budget (island ${ISLAND_BUDGET_KB} KB, total JS ${TOTAL_JS_BUDGET_KB} KB, page ${PAGE_BUDGET_KB} KB)`
      : `${warnings.length} budget warning(s) — rerun with OE_BUILD_MANIFEST_VERBOSE=1 for details`;

  if (process.env.OE_BUILD_MANIFEST_VERBOSE !== '1') {
    // Output discipline: the default success output is one summary line —
    // phase, key counts, budget verdict.
    console.info(
      `build manifest: phase ${phase} | islands ${manifest.islands.length} | ` +
        `shared chunks ${manifest.sharedChunks.length} | ` +
        `client entry ${manifest.clientEntry === null ? '0' : '1'} | ` +
        `HTML pages ${manifest.htmlPages.length} | ` +
        `JS ${formatSize(manifest.totalJsBytes)} (gzip ${formatSize(manifest.totalJsGzipBytes)}) | ` +
        `HTML total ${formatSize(manifest.totalHtmlBytes)} | ` +
        `headExtras ${formatSize(manifest.headExtrasSize)} | ${budgetVerdict}`,
    );
    return manifest;
  }

  // Verbose table (OE_BUILD_MANIFEST_VERBOSE=1), ASCII-only output so build
  // logs remain portable.
  console.info('');
  console.info(`== openElement Build Manifest - Phase ${phase} @ ${timestamp.slice(11, 19)} ==`);

  if (manifest.islands.length > 0 || manifest.sharedChunks.length > 0 || manifest.clientEntry) {
    console.info('\n  Client Islands:');
    console.info('  File                         Raw         gzip -9');
    console.info('  --------------------------   ---------   ---------');

    for (const island of manifest.islands) {
      printChunkRow(island);
    }

    if (manifest.clientEntry) {
      printChunkRow(manifest.clientEntry, 'client.js (entry)');
    }

    for (const chunk of manifest.sharedChunks) {
      printChunkRow(chunk);
    }

    console.info('  --------------------------   ---------   ---------');
    console.info(
      `  ${'TOTAL JS'.padEnd(26)}   ${formatSize(manifest.totalJsBytes).padEnd(10)}   ${formatSize(
        manifest.totalJsGzipBytes,
      )}`,
    );
  } else {
    console.info('\n  Client Islands: none - zero client JS');
  }

  if (phase === 3 && manifest.htmlPages.length > 0) {
    console.info(
      `\n  HTML Pages (${manifest.htmlPages.length} files, ${formatSize(
        manifest.totalHtmlBytes,
      )} total):`,
    );

    const maxShow = 15;
    const shown = manifest.htmlPages.slice(0, maxShow);
    for (const page of shown) {
      const displayName = page.path.length > 40 ? page.path.slice(0, 37) + '...' : page.path;
      console.info(`    - ${displayName} (${page.sizeKB})`);
    }
    if (manifest.htmlPages.length > maxShow) {
      console.info(`    ... +${manifest.htmlPages.length - maxShow} more pages`);
    }
  }

  if (manifest.headExtrasSize > 0) {
    console.info(
      `\n  headExtras: ${formatSize(
        manifest.headExtrasSize,
      )} (${manifest.headExtrasSize} bytes injected)`,
    );
  }

  if (warnings.length > 0) {
    console.info('\n  Budget Warnings:');
    for (const w of warnings) {
      console.info(`     ${w}`);
    }
  } else {
    console.info('\n  All artifacts within budget limits');
  }

  console.info('');

  return manifest;
}
