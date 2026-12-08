/**
 * Scan-surface discovery of the scanner hub (extracted from plugin-scanners.ts).
 *
 * The CEM auto-detection (custom-elements.json compatibility classification)
 * and the #979 foreign-tag discovery: both fill a ctx.phase1 fact the entry
 * descriptor's admission plan consumes, both fail closed on a whole-channel
 * crash and report per-item degradation
 * through the build-diagnostics envelope.
 */

import { join, resolve } from 'pathe';
import type { RouteEntry } from './framework.ts';
import type { IslandDecl } from '@openelement/protocol/ssg';
import { projectRoot, type OpenPluginState } from './plugin-config.ts';
import type { ModuleScanSources } from './internal/scan-module-sources.ts';
import {
  detectAndClassifyCemPackages,
  type CemDetectionResult,
} from './internal/ssg/cem-scanner.ts';
import { scanForeignTags, type ForeignTagScanResult } from './internal/ssg/foreign-tag-scanner.ts';
import { fileToTagName } from './internal/ssg/route-scanner.ts';
import { resolveIslandDeliveryTags } from './internal/ssg/delivery.ts';
import { DEFAULT_ROUTES_DIR } from './internal/paths.ts';
import {
  buildError,
  describeError,
  errorCause,
  ScanSurfaceErrorCode,
} from '../internal/error-codes.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';
import { createLogger } from '@openelement/element';

const log = createLogger('router-vite');

/**
 * The injectable seam for the CEM detection scan (crash-injection tests and
 * hosts that scan a different tree). The production value is
 * {@linkcode detectAndClassifyCemPackages}.
 */
export type DetectCemPackages = (nodeModulesDir: string) => Promise<CemDetectionResult>;

/**
 * The injectable seam for the foreign-tag source scan (crash-injection
 * tests). The production value is {@linkcode scanForeignTags}.
 */
export type ForeignTagScanner = typeof scanForeignTags;

/**
 * CEM auto-detection - scan node_modules for custom-elements.json without
 * importing or executing any package code, into ctx. Runs BEFORE the entry
 * descriptor is built so the emitted entry and the SSR admission plan share
 * one descriptor instantiation.
 *
 * Two-tier semantics. Tier-1: the whole detection channel crashing (a
 * directory-walk I/O failure) fails the build closed with a coded error — a
 * half-read compatibility surface would silently mis-admit components, and
 * "best-effort" is not a licence for a silently half-empty scan.
 * Tier-2: one unparseable manifest is a per-item
 * degradation — its structured reason rides the envelope channel (#1612) and
 * the scan proceeds without that package's classifications.
 */
export async function scanCemClassificationsInto(
  state: OpenPluginState,
  detect: DetectCemPackages = detectAndClassifyCemPackages,
): Promise<void> {
  // The dependency tree this detection classifies is the PROJECT's: Vite's
  // resolved root is the ONE owner, exactly as the scans that consume the
  // classifications use it. Reading cwd here scanned another tree's packages
  // whenever a host kept a cwd that is not the project root.
  const nodeModulesDir = join(projectRoot(state), 'node_modules');
  let detection: CemDetectionResult;
  try {
    detection = await detect(nodeModulesDir);
  } catch (err) {
    throw buildError(
      ScanSurfaceErrorCode.CEM_DETECTION_UNAVAILABLE,
      'CEM auto-detection failed, so the component compatibility surface cannot be ' +
        `proven: ${describeError(err)}`,
      { cause: errorCause(err) },
    );
  }
  // A skipped manifest leaves its package's capability unproven, so record one
  // synthetic `client-only` per DELIVERED tag (the same tag set
  // `expandIslandDeliveryDecl` hands the plan) unless real classification
  // evidence already exists; `openElement.ssr` is only a candidate signal
  // (ADR-0157), never proof.
  const classifiedTags = new Set(detection.classifications.map((entry) => entry.tagName));
  for (const entry of detection.skipped) {
    const skippedManifest = state.ctx.phase1.packageManifests.find(
      (pkg) => pkg.packageName === entry.packageName,
    );
    const downgradedTags: string[] = [];
    for (const declaration of skippedManifest?.declarations ?? []) {
      if (!declaration.openElement?.module) continue;
      const delivery = declaration as typeof declaration & {
        tags?: readonly string[];
        tagNames?: readonly string[];
      };
      const openElement = declaration.openElement as typeof declaration.openElement & {
        tags?: readonly string[];
        tagNames?: readonly string[];
      };
      const deliveredTags = resolveIslandDeliveryTags(
        declaration.tagName,
        delivery.tags ?? openElement.tags,
        delivery.tagNames ?? openElement.tagNames,
        declaration.tagName,
      );
      for (const tagName of deliveredTags) {
        if (classifiedTags.has(tagName)) continue;
        detection.classifications.push({
          tagName,
          tier: 'client-only',
          reason:
            `CEM manifest unparseable (${entry.reason}); the SSR capability is unproven, ` +
            'downgraded to client-only',
          source: 'package',
          ssr: false,
        });
        classifiedTags.add(tagName);
        downgradedTags.push(tagName);
      }
    }
    const warning = {
      code: ScanSurfaceErrorCode.CEM_MANIFEST_SKIPPED,
      severity: 'warning',
      phase: 'build',
      message:
        `The CEM manifest of package "${entry.packageName}" could not be parsed, so its ` +
        `components are not classified (${entry.reason}). ` +
        (downgradedTags.length > 0
          ? `${downgradedTags.length} delivered tag(s) are downgraded to client-only for this ` +
            "build: the manifest's openElement.ssr flag is a candidate signal, not " +
            'proof, and no classifier ran.'
          : 'No delivered tag was downgraded: the package is not an admitted component package ' +
            'here, or every delivered tag already has real classification evidence.'),
      file: entry.packageName,
      hint:
        downgradedTags.length > 0
          ? "Fix or remove the package's custom-elements.json; the client-only fallback keeps the " +
            'site working but drops server rendering for these components.'
          : "Fix or remove the package's custom-elements.json; existing classifications were " +
            'preserved and no synthetic downgrade was applied.',
    } as const;
    recordBuildDiagnostic(warning);
    log.warn(formatDiagnosticLine(warning));
  }
  state.ctx.phase1.cemClassifications = detection.classifications;
  if (detection.classifications.length > 0) {
    log.info(
      `CEM auto-detection: classified ${detection.classifications.length} component(s) from node_modules`,
    );
  }
}

/**
 * #979: foreign-tag discovery — scan page route and island sources for
 * custom-element tags that are neither local islands, package-manifest
 * islands, nor openElement-authored elements, into ctx, so the admission
 * plan records them explicitly (client-only, visibility only) instead of
 * never seeing them.
 *
 * Two-tier semantics. Tier-1: the whole discovery channel crashing (the
 * known-tag assembly or the compiler-backed discovery pass) fails the build
 * closed with a coded error. A
 * single unreadable module is NOT a channel crash — it is the scan result's
 * own per-item degradation record (Tier-2), surfaced here through the
 * envelope channel (#1612) while the rest of the scan proceeds.
 */
export async function scanForeignTagsInto(
  state: OpenPluginState,
  routes: RouteEntry[],
  islandsRoot: string,
  islandFiles: string[],
  scan: ForeignTagScanner = scanForeignTags,
  /**
   * The pass that owns this scan (DUP-02): route and island modules another
   * stage of the same pass already read are served from its memo, so the
   * foreign-tag scan adds no second disk read per module. Absent: direct reads.
   */
  sources?: ModuleScanSources,
): Promise<void> {
  const knownTags = new Set<string>(state.ctx.phase1.islandTagNames);
  for (const [tagName, meta] of Object.entries(state.ctx.phase1.islandMeta)) {
    const delivery = meta as IslandDecl & {
      tags?: readonly string[];
      tagNames?: readonly string[];
    };
    for (const deliveredTag of resolveIslandDeliveryTags(
      tagName,
      delivery.tags,
      delivery.tagNames,
      tagName,
    ))
      knownTags.add(deliveredTag);
  }
  for (const pkg of state.ctx.phase1.packageManifests) {
    for (const decl of pkg.declarations) {
      const delivery = decl as typeof decl & {
        tags?: readonly string[];
        tagNames?: readonly string[];
      };
      const openElement = decl.openElement as typeof decl.openElement & {
        tags?: readonly string[];
        tagNames?: readonly string[];
      };
      for (const deliveredTag of resolveIslandDeliveryTags(
        decl.tagName,
        delivery.tags ?? openElement?.tags,
        delivery.tagNames ?? openElement?.tagNames,
        decl.tagName,
      ))
        knownTags.add(deliveredTag);
    }
  }
  const pageRoutes = routes.filter((r) => r.type === 'page' && !r.special);
  for (const route of pageRoutes) {
    knownTags.add(fileToTagName(route.filePath));
    if (route.tagName) knownTags.add(route.tagName);
  }
  const layoutConfigs = [
    state.resolvedOptions.layout,
    ...Object.values(state.resolvedOptions.layouts ?? {}),
  ];
  for (const shell of layoutConfigs) {
    if (shell && typeof shell === 'object' && shell.tagName) {
      knownTags.add(shell.tagName);
    }
  }

  let result: ForeignTagScanResult;
  try {
    result = await scan({
      routesDir: resolve(projectRoot(state), state.resolvedOptions.routesDir || DEFAULT_ROUTES_DIR),
      islandsDir: islandsRoot,
      routeFiles: pageRoutes.map((r) => r.filePath),
      islandFiles,
      knownTags,
      ...(sources === undefined ? {} : { sources }),
    });
  } catch (err) {
    throw buildError(
      ScanSurfaceErrorCode.FOREIGN_TAG_SCAN_UNAVAILABLE,
      'The foreign-tag scan failed, so the admission plan cannot record the third-party ' +
        `custom elements this app consumes: ${describeError(err)}`,
      { cause: errorCause(err) },
    );
  }
  state.ctx.phase1.foreignTags = result.foreignTags;
  for (const entry of result.unreadable) {
    const warning = {
      code: ScanSurfaceErrorCode.FOREIGN_TAG_MODULE_UNREADABLE,
      severity: 'warning',
      phase: 'build',
      message:
        `The foreign-tag scan could not read module ${entry.path}, so tags used only ` +
        `there are not recorded (${entry.reason}).`,
      file: entry.path,
      hint: 'Restore the module (or remove it) so the admission plan sees its tags.',
    } as const;
    recordBuildDiagnostic(warning);
    log.warn(formatDiagnosticLine(warning));
  }
  if (result.foreignTags.length > 0) {
    log.info(`Foreign WC tags consumed in JSX: ${result.foreignTags.join(', ')}`);
  }
}
