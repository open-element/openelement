/**
 * browser-entry-graph-artifact.ts — the M10-P1 browser-entry module-graph
 * artifact contract and its ONE evaluator.
 *
 * - **The artifact schema** (`schemaVersion: 2`). The writer
 *    (`browser-entry-graph.ts`, mounted in the router client build) writes one
 *    deterministic, machine-path-free document under
 *    `<clientOutDir>/.vite/oe-browser-entry-graph.json`; this module owns the
 *    shape, the id normalization rule, and the serializer so the writer and
 *    the checker cannot drift.
 *
 * - **The evaluator** (`evaluateBrowserEntryGraphArtifact`). The checker
 *    verifies the schema and graph structure, recomputes the report-only
 *    diagnostics, and derives the Hono-absence verdict from the emitted facts.
 *    Missing, unsupported, malformed, incomplete or self-inconsistent
 *    evidence yields `UNPROVEN` (exit 2).
 *
 * Hard boundaries (deliberate):
 *
 * - **No `vite` import.** The standalone graph checker uses only Node builtins
 *   so it can run without the router's Vite plugin types.
 * - **No public surface.** This file is internal build plumbing; it adds no
 *   package export, no error code, and no release gate.
 * - **No embedded app-completeness claim.** The evaluator judges the
 *   artifacts it is given. Which production apps are covered is a claim of
 *   the evidence record (owner/review), not of this module; there is no
 *   hard-coded app list, no baseline, and no `--all`.
 * - **Report, never fail the build.** The writer only reads the emitted
 *   bundle. The checker separately enforces the Hono-absence verdict.
 * - **The artifact is trusted build output, not authenticated JSON.** The
 *   checker's recomputation catches writer bugs, truncated/partial captures,
 *   structural forgery of the chunk table, and non-canonical spellings that
 *   would otherwise change an exact-identity result by accident. It cannot
 *   authenticate provenance: an actor who can write the artifact can write a
 *   coherent MET document (or replace `dist/` wholesale), and no amount of
 *   self-consistency checking detects that. Trust in the artifact comes from
 *   the build/CI pipeline that produced it (commit, clean tree, exact command,
 *   artifact sha256 recorded in the evidence record), never from this schema.
 *   We do not pretend the checker verifies authenticity.
 * - **Virtual ids are decoded, never published opaque.** The bundler's `\0`
 *   namespace can embed machine paths (the style-asset graph id is
 *   base64url of an absolute sheet path). A known encoded scheme is decoded
 *   and re-anchored on the same workspace/package identity rule; an unknown or
 *   undecodable virtual id makes the capture INCOMPLETE instead of shipping an
 *   opaque id that may leak a machine path.
 *
 * @module ./browser-entry-graph-artifact.ts
 */

import { evaluateBrowserEntryGraphStructure } from './browser-entry-graph-artifact-evaluate.ts';
import { parseArtifact } from './browser-entry-graph-artifact-parse.ts';
import { deriveModuleReport } from './browser-entry-graph-artifact-summary.ts';
import {
  STYLE_ASSET_VIRTUAL_MODULE_PREFIX,
  type BrowserEntryGraphCore,
  type BrowserEntryGraphEvaluation,
  type BrowserEntryGraphViolation,
} from './browser-entry-graph-artifact-schema.ts';

export {
  AUTHORING_RELATIVE_MODULES,
  BROWSER_ENTRY_GRAPH_ARTIFACT_FILE,
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_PRODUCER,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
  EXECUTOR_SUPPORT_RELATIVE_MODULES,
  GENERATED_ELEMENT_RELATIVE_PREFIX,
  LEAF_SURFACE_RELATIVE_MODULES,
  SERVER_PRIVATE_RELATIVE_MODULES,
  STYLE_ASSET_VIRTUAL_MODULE_PREFIX,
} from './browser-entry-graph-artifact-schema.ts';
export type {
  BrowserEntryGraphApp,
  BrowserEntryGraphArtifact,
  BrowserEntryGraphChunk,
  BrowserEntryGraphCore,
  BrowserEntryGraphDiagnostics,
  BrowserEntryGraphElement,
  BrowserEntryGraphEntry,
  BrowserEntryGraphEvaluation,
  BrowserEntryGraphIncompleteArtifact,
  BrowserEntryGraphIsland,
  BrowserEntryGraphModule,
  BrowserEntryGraphModuleCategory,
  BrowserEntryGraphProducer,
  BrowserEntryGraphUnprovenReason,
  BrowserEntryGraphVerdict,
  BrowserEntryGraphViolation,
} from './browser-entry-graph-artifact-schema.ts';
export {
  classifyBrowserEntryGraphModule,
  isBrowserEntryGraphAppRoot,
  isNormalizedBrowserEntryGraphModuleId,
  isNormalizedBrowserEntryGraphRelativePath,
  isNormalizedBrowserEntryGraphVirtualModuleId,
  normalizeBrowserEntryGraphModuleId,
} from './browser-entry-graph-artifact-identity.ts';
export {
  deriveBrowserEntryGraphDiagnostics,
  serializeBrowserEntryGraphArtifact,
} from './browser-entry-graph-artifact-summary.ts';

/* ────────────────────────────────────────────────────────────────────────── */
/* The Hono-absence predicate (the browser dependency graph must not         */
/* introduce Hono) — derived at EVALUATION time, never stored                */
/* ────────────────────────────────────────────────────────────────────────── */

/** The one package the browser dependency graph must never load. */
const HONO_PACKAGE_NAME = 'hono';

/**
 * The path payload of a module id that CAN denote an installed package: the id
 * itself, or the decoded file payload of the style-asset virtual id (the only
 * `\0` scheme whose body is a placeable path). Every other virtual id is
 * plugin-namespaced and names no package, so it can never be the `hono`
 * package.
 */
function honoCandidatePath(moduleId: string): string | null {
  if (!moduleId.startsWith('\0')) return moduleId;
  if (!moduleId.startsWith(STYLE_ASSET_VIRTUAL_MODULE_PREFIX)) return null;
  const body = moduleId.slice(STYLE_ASSET_VIRTUAL_MODULE_PREFIX.length);
  if (!body.startsWith('file:')) return null;
  const key = body.slice('file:'.length);
  const separator = key.indexOf('\0');
  const filePath = separator === -1 ? key : key.slice(0, separator);
  return filePath === '' ? null : filePath;
}

/**
 * The package a normalized module id belongs to, or `null` when the id names no
 * installed package.
 *
 * Two spellings can name one, and only these two — everything else is a
 * workspace-relative path or a virtual id:
 *
 * - `pkg:<name>` / `pkg:<name>/<path>` (the nearest-manifest spelling);
 * - a path with a `node_modules` SEGMENT, taking the LAST one, so a nested
 *   install and the pnpm virtual store (`node_modules/.pnpm/hono@4.13.16/
 *   node_modules/hono/…`) both resolve to the real package.
 *
 * The name is read as a package NAME (one segment, or two for a scoped
 * `@scope/name`), never by substring: `@hono/vite-dev-server`,
 * `some-hono-helper` and `src/hono-adapter.ts` are all
 * different owners of the letters `hono`.
 */
function owningPackageOf(path: string): string | null {
  if (path.startsWith('pkg:')) {
    const segments = path.slice('pkg:'.length).split('/');
    const head = segments[0];
    if (head === undefined || head === '') return null;
    return head.startsWith('@') ? `${head}/${segments[1] ?? ''}` : head;
  }
  const segments = path.split('/');
  let lastNodeModules = -1;
  for (let index = segments.length - 1; index >= 0; index--) {
    if (segments[index] === 'node_modules') {
      lastNodeModules = index;
      break;
    }
  }
  if (lastNodeModules === -1) return null;
  const head = segments[lastNodeModules + 1];
  if (head === undefined || head === '') return null;
  return head.startsWith('@') ? `${head}/${segments[lastNodeModules + 2] ?? ''}` : head;
}

/**
 * Does this normalized artifact module id denote a module OF THE `hono`
 * PACKAGE? Exact package identity only — never a substring, never a suffix,
 * never `@hono/*`.
 */
export function isHonoBrowserEntryGraphModuleId(moduleId: unknown): boolean {
  if (typeof moduleId !== 'string' || moduleId === '') return false;
  const path = honoCandidatePath(moduleId);
  if (path === null) return false;
  return owningPackageOf(path) === HONO_PACKAGE_NAME;
}

/** The Hono modules used for the verdict and the parsed-only report. */
export interface BrowserEntryGraphHonoReport {
  /** Hono modules RENDERED into a chunk the browser can reach (gating). */
  loadedViolations: BrowserEntryGraphViolation[];
  /** Hono modules the build parsed but rendered into no reachable chunk. */
  parsedOnlyResidues: string[];
}

/**
 * Recompute the Hono predicate from a structurally valid core, using the same
 * reachability and "rendered" rules as the diagnostics (`renderedLength > 0` in
 * a chunk reachable from the entry or an island activation root over
 * `imports`, `dynamicImports` AND `implicitlyLoadedBefore` edges).
 */
export function deriveBrowserEntryGraphHonoReport(
  core: BrowserEntryGraphCore,
): BrowserEntryGraphHonoReport {
  const { loadedViolations, parsedOnlyResidues } = deriveModuleReport(
    core,
    isHonoBrowserEntryGraphModuleId,
  );
  return { loadedViolations, parsedOnlyResidues };
}

/**
 * Verify the graph before evaluating Hono reachability. A valid graph with
 * reachable rendered Hono is VIOLATED (exit 1). Parsed-only Hono modules are
 * listed in the report and do not affect the verdict.
 */
export function evaluateBrowserEntryGraphArtifact(value: unknown): BrowserEntryGraphEvaluation {
  const parsed = parseArtifact(value);
  if (!parsed.ok) return parsed.evaluation;
  const evaluation = evaluateBrowserEntryGraphStructure(parsed.artifact);
  if (evaluation.verdict === 'UNPROVEN') return evaluation;
  const hono = deriveBrowserEntryGraphHonoReport(parsed.artifact);
  return {
    ...evaluation,
    verdict: hono.loadedViolations.length > 0 ? 'VIOLATED' : evaluation.verdict,
    honoViolations: hono.loadedViolations,
    parsedOnlyHonoResidues: hono.parsedOnlyResidues,
  };
}
