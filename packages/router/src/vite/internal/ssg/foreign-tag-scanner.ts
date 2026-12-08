/**
 * foreign-tag-scanner.ts — #979: foreign custom-element tag discovery.
 *
 * The SSR admission plan sees only island declarations on its own; a
 * third-party Web Component consumed in JSX (<sl-button>, <md-switch>, a
 * bare-native element) would never enter the scan. This module statically
 * scans page route and island module sources for custom-element tag usages
 * and reports the tags that are neither local islands, package-manifest
 * islands, nor openElement-authored elements (defineElement/
 * customElements.define within the scanned sources).
 *
 * Visibility only: the discovered tags are recorded in the admission plan as
 * explicit client-only entries. SSR rendering and hydration behavior are
 * unchanged — foreign tags remain an opaque passthrough.
 *
 * Compiler semantic analysis owns TSX/tag meaning; this adapter only reads
 * files and aggregates the returned module facts.
 *
 * DUP-06: ONE analysis per module. The used and defined tag sets are two
 * projections of the SAME semantic analysis, so a module is analyzed once — not
 * once per set — and when the caller owns a scan pass the analysis runs through
 * `sources.analyzeRouterModule` under the module's REAL path, so it shares the
 * pass's frozen facts (and the compiler project's cache) with the route/walk
 * stages that already asked about the same file. The pre-DUP-06 shape asked the
 * module-level analyzer twice per module with a fake file name
 * (`foreign-tag-module.tsx`), which defeated every per-file cache.
 */
import { join } from 'pathe';
import { describeError } from '../../../internal/error-codes.ts';
import type { ModuleScanSources } from '../scan-module-sources.ts';
import { readScannedSource } from '../scan-pass.ts';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';

/** The two custom-element tag projections ONE semantic analysis answers. */
export interface ModuleTagFacts {
  /** openElement-authored definitions this module declares. */
  readonly defined: ReadonlySet<string>;
  /** custom-element JSX references this module makes. */
  readonly used: ReadonlySet<string>;
}

/**
 * The ONE tag-fact analysis of one module.
 *
 * With a scan pass and the module's real path, the analysis is the project's
 * frozen fact set for that (file, source, vocabulary) — the same object the
 * route scanner and the module-graph walks read, so this stage adds no second
 * parse. Without one (a text-only caller, a direct harness) the module-level
 * analyzer answers once for this module, which is still ONE call for both sets.
 */
export function moduleTagFacts(
  source: string,
  file?: string,
  sources?: ModuleScanSources,
): ModuleTagFacts {
  const facts =
    file !== undefined && sources?.analyzeRouterModule !== undefined
      ? sources.analyzeRouterModule(source, file)
      : analyzeModuleSemantics(source, file ?? 'foreign-tag-module.tsx', {
          vocabulary: ROUTER_MODULE_VOCABULARY,
        });
  return {
    defined: new Set(facts.definedCustomElementTags),
    used: new Set(facts.referencedCustomElementTags),
  };
}

/** Extract custom-element tags the compiler semantic core sees as definitions. */
export function collectDefinedTags(source: string): Set<string> {
  return new Set(moduleTagFacts(source).defined);
}

/** Extract compiler-proven custom-element JSX references. */
export function collectUsedTags(source: string): Set<string> {
  return new Set(moduleTagFacts(source).used);
}

/**
 * Discover foreign custom-element tags across the given module sources.
 *
 * A tag is foreign when it is used in JSX but is not in `knownTags` (local
 * islands, package-manifest declarations, route registration tags) and is not
 * defined by any of the scanned sources themselves.
 *
 * Text-only entry (tests, a caller with no paths): one analysis per source, no
 * per-file identity to share, so no scan pass can be used. The file-backed scan
 * below is the production path.
 */
export function discoverForeignTags(sources: string[], knownTags: ReadonlySet<string>): string[] {
  const used = new Set<string>();
  const defined = new Set<string>();
  for (const source of sources) {
    const facts = moduleTagFacts(source);
    for (const tag of facts.used) used.add(tag);
    for (const tag of facts.defined) defined.add(tag);
  }
  const foreign = [...used].filter((tag) => !knownTags.has(tag) && !defined.has(tag));
  return foreign.sort();
}

export interface ScanForeignTagsOptions {
  /** Absolute routes directory; routeFiles are relative to it. */
  routesDir: string;
  /** Absolute islands directory; islandFiles are relative to it. */
  islandsDir: string;
  /** Page route file paths (relative to routesDir). */
  routeFiles: string[];
  /** Island file paths (relative to islandsDir). */
  islandFiles: string[];
  /** Tags the scan must never report: islands, package declarations, route tags. */
  knownTags: ReadonlySet<string>;
  /**
   * The pass-scoped scan sources of the pass that owns this foreign-tag scan
   * (DUP-02). The route/island scans and the module walks of the SAME pass have
   * already read these exact modules through the memo, so the text read here is
   * served from the pass instead of adding a second disk read per module, and
   * each module's tag facts are the pass's ONE analysis (DUP-06) under the
   * module's real path; absent means "read and analyze for yourself" (a direct
   * caller with no pass).
   */
  sources?: ModuleScanSources;
}

/**
 * One module the scan could not read: the per-item degradation record
 * (Tier-2) — the reason travels with the result to the envelope channel
 * (#1612) instead of a debug-only drop. The scan never executes module code.
 */
export interface UnreadableForeignTagModule {
  path: string;
  reason: string;
}

/**
 * The scan result envelope: the discovered foreign tags plus every module
 * that could not be read, each with its reason. A module that vanished
 * between the file listing and its read (the race the file helpers tolerate)
 * is an `unreadable` entry, not a channel failure — one unreadable module
 * must not erase the rest of the scan.
 */
export interface ForeignTagScanResult {
  foreignTags: string[];
  unreadable: UnreadableForeignTagModule[];
}

/**
 * Read page route + island module sources from disk and discover the foreign
 * custom-element tags they consume. Each module is read once and analyzed once
 * (DUP-06); with a scan pass both come from the pass.
 */
export async function scanForeignTags(
  options: ScanForeignTagsOptions,
): Promise<ForeignTagScanResult> {
  const used = new Set<string>();
  const defined = new Set<string>();
  const unreadable: UnreadableForeignTagModule[] = [];
  const readInto = async (dir: string, files: string[]): Promise<void> => {
    for (const file of files) {
      const fullPath = join(dir, file);
      let source: string | undefined;
      try {
        source = await readScannedSource(options.sources, fullPath);
      } catch (err) {
        // A single unreadable module is a per-item degradation (Tier-2): the
        // reason is carried on the result, never swallowed — and never
        // promoted to a channel crash that would erase the whole scan.
        unreadable.push({ path: fullPath, reason: describeError(err) });
        continue;
      }
      if (source === undefined) {
        // ENOENT between listing and read: race-tolerant, but reported.
        unreadable.push({
          path: fullPath,
          reason: 'the module does not exist (vanished after the file listing)',
        });
        continue;
      }
      const facts = moduleTagFacts(source, fullPath, options.sources);
      for (const tag of facts.used) used.add(tag);
      for (const tag of facts.defined) defined.add(tag);
    }
  };
  await readInto(options.routesDir, options.routeFiles);
  await readInto(options.islandsDir, options.islandFiles);
  const foreign = [...used].filter((tag) => !options.knownTags.has(tag) && !defined.has(tag));
  return { foreignTags: foreign.sort(), unreadable };
}
