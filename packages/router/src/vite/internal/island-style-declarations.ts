/**
 * island-style-declarations.ts — the build-time carrier for the generated-island
 * `styles` declaration (`IslandConfig.styles`, GH issue #1800).
 *
 * WHO WRITES IT: the island scan (`ssg/island-scanner.ts` `scanIslandMeta`) is
 * the ONE producer for LOCAL islands. It already reads every island source for
 * its static sidecar facts and resolves the generated-element lane identity in
 * the same pass; an accepted `styles` list is recorded here with the island's
 * derived tag, the islands directory and the module's absolute path.
 *
 * `registerPackageIslandStyleDeclarations` (same module of the scanner) writes
 * the ADMITTED PACKAGE half in the same shape: a package manifest publishes its
 * generated component's `openElement.root` and `openElement.styles`, the host
 * resolves the package module to the same stable module id, and the record
 * travels the identical plan. One carrier, one reader, one emission state; the
 * only difference is where the declaration was read from.
 *
 * WHO READS IT: the client build's style-edge discovery
 * (`style-assets.ts` `serverRenderedStyleEdgesPlugin`) is the ONE consumer. It
 * turns every record into a registered style edge in the SAME compiler style
 * registry the class lane's authored `.css` imports ride (`registerStyleEdges`
 * with the island's tag as the light-root scope tag), so the sheet travels the
 * existing plan end to end: Vite's CSS pipeline → content-addressed emitted
 * `.css` asset → `StyleAssetRecord` → client asset manifest `styles` field.
 * There is no second style pipeline, no second hash and no second emitter.
 *
 * WHY A CARRIER AND NOT A DIRECT REGISTRATION AT SCAN TIME: the client build
 * clears the compiler's style-edge registry (`clearStyleRequests()`) after the
 * island scan has run, so a scan-time registration would be dropped before the
 * build that owns the emission state even starts. The declaration outlives that
 * reset without a second sidecar read, exactly like the scanned island metadata
 * the build context already carries.
 *
 * ROOT MODE. The record carries the root the compiler resolved for the island
 * (the generated-element host identity): a LIGHT root's sheet is a document
 * resource, while a SHADOW root's sheet is declared INSIDE its DSD template as
 * the canonical marked `<link>` prefix (M09-2e / #1803). The client style-edge
 * registry already distinguishes the two (`RegisteredStyleRequest.scopeTag`):
 * a light edge is wrapped in its island tag's native `@scope`, a shadow edge
 * ships the authored bytes verbatim. One registry, no second pipeline.
 *
 * THE CLIENT-ONLY CASE (2026-11-20). An `ssr: false` / `hydrate: 'only'` island
 * has no server render and no DSD template: the browser creates the root. Its
 * declaration is still admitted (root `shadow`, or `light` for a light root) and
 * the compiler emits a real `.css` module-graph import for the SAME specifiers;
 * the generated shell adopts the resulting sheet object. That is why a
 * `missing-producer` shadow island is admitted when it is client-only — the
 * producer only matters to a server-rendered template.
 *
 * LIFETIME OWNER (audit RK-03/RK-04). The carrier is process-level because a
 * build's later phases and every dev rescan read the records the scan wrote,
 * but it is not ownerless: every session that writes or reads it claims it
 * through `style-registry-lifecycle.ts` at its REAL entry point (the build's
 * `buildStart`, the dev server's `configureServer`) and the dev half releases
 * it in `closeBundle`. A claim drops every record a previous session left
 * behind, so a new build/server can never read a closed session's facts; a
 * scan's own {@linkcode resetIslandStyleDeclarations} stays authoritative for
 * the scan it is about to run. The carrier also never keeps bookkeeping that
 * outlives its records: a writer that needs per-record state (the package-sheet
 * delivery join, `ssg/package-component-styles.ts`) stores it ON the record
 * ({@linkcode StoredIslandStyleDeclaration.packageJoin}), so the reset destroys
 * the writer's state together with the records it describes — never a second
 * process-global layer keyed by a reset generation.
 */

import { realpathSync } from 'node:fs';
import { normalizeSeparators } from '@openelement/element/build-utils';

/**
 * One admitted generated-island style declaration, as the island scan resolved
 * it. The specifiers are already validated (`island-style-specifiers.ts`) and
 * stay in authored order.
 */
export interface IslandStyleDeclaration {
  /** The island's derived delivery tag — also the light-root `@scope` identity. */
  readonly tagName: string;
  /**
   * The compiler-resolved host root (M09-2e / #1803). A light root's sheet is a
   * document resource; a shadow root's sheet is declared inside its DSD
   * template by the canonical marked `<link>` prefix.
   */
  readonly root: 'light' | 'shadow' | 'closed';
  /**
   * The island module's absolute path as the bundler spells it (the importing
   * side of every style edge). Separator-normalized; queries stripped.
   */
  readonly moduleId: string;
  /** The islands-dir-relative source path (`posts/card.tsx`). */
  readonly filePath: string;
  /** The resolved islands directory (absolute, separator-normalized). */
  readonly islandsDir: string;
  /** The authored relative `.css` specifiers, validated, in authored order. */
  readonly specifiers: readonly string[];
  /**
   * The `@scope` identity these sheets are projected under, or `null` for a
   * DOCUMENT-WIDE sheet (P-2b, 2026-11-21).
   *
   * A light-root COMPONENT's rules are scoped to its host tag so they cannot leak
   * past the element. A PAGE has no host element at all — its markup IS the
   * document content — so a page module's declared sheet must be delivered
   * unscoped; scoping it to a tag that never appears would compile rules that
   * match nothing (measured: the base-path page's own `@scope (subpage-home)`
   * block left every rule inert).
   *
   * Absent keeps the tag rule below, so every island record is unchanged.
   */
  readonly scopeTag?: string | null;
}

/**
 * The carrier's STORED record: the declaration shape consumers see, plus the
 * package-sheet delivery join's private payload (audit RK-03).
 *
 * The payload is NOT part of the public declaration shape (`IslandStyleDeclaration`
 * is what the public build context's page-local records are typed as): it exists
 * only inside this internal carrier, is copied with the record and is destroyed
 * by the next reset. That is what lets the join keep its whole re-derivation
 * state here — no process-global `applied` map, and no reset generation to
 * invalidate one. It is written/read ONLY by `ssg/package-component-styles.ts`
 * and must never be projected onto a consumer-facing record.
 */
export interface StoredIslandStyleDeclaration extends IslandStyleDeclaration {
  /**
   * - `authoredSpecifiers`: the scan-authored list the join merged its sheets
   *   onto. Absent on a record the join has not touched; a re-derivation strips
   *   exactly the package half by restoring this list.
   * - `created`: the record exists only because the join created it (no scan
   *   record existed when the join first ran), so a later stop-composing
   *   derivation removes the record instead of leaving an empty declaration.
   */
  readonly packageJoin?: {
    readonly authoredSpecifiers: readonly string[];
    readonly created: boolean;
  };
}

/**
 * The canonical style scope for a generated island declaration.
 *
 * Light-root components use their tag as an `@scope` boundary. Pages opt out
 * explicitly with `scopeTag: null`, while both open and closed shadow roots
 * rely on their root boundary and therefore ship unscoped authored CSS.
 */
export function islandStyleScopeTag(declaration: IslandStyleDeclaration): string | undefined {
  if (
    declaration.root === 'shadow' ||
    declaration.root === 'closed' ||
    declaration.scopeTag === null
  ) {
    return undefined;
  }
  return declaration.scopeTag ?? declaration.tagName;
}

/** moduleId → stored record. Module ids are unique per island module. */
const declarations = new Map<string, StoredIslandStyleDeclaration>();

/**
 * Drop every record. The scan calls it first so the carrier is AUTHORITATIVE
 * for the scan that just ran: an island whose `styles` declaration was removed
 * cannot leave a stale record behind (the same rule the class-candidate
 * registry applies to its own facts). The session lifecycle
 * (`style-registry-lifecycle.ts`) calls it too, on claim and on release, so a
 * new build/dev server never reads a closed session's facts.
 *
 * There is deliberately no reset generation: a writer that must know which
 * records its previous pass described stores that state ON the record
 * ({@linkcode StoredIslandStyleDeclaration.packageJoin}), so a reset destroys it
 * with the record instead of leaving a second process-global layer behind.
 */
export function resetIslandStyleDeclarations(): void {
  declarations.clear();
}

/**
 * Record one accepted declaration (idempotent per module id — rescans replace).
 *
 * The parameter accepts the stored shape too: the package-sheet join updates a
 * record in place and its payload must travel (and die) with that record.
 */
export function registerIslandStyleDeclaration(
  declaration: IslandStyleDeclaration | StoredIslandStyleDeclaration,
): void {
  const moduleId = normalizeModuleId(declaration.moduleId);
  declarations.set(moduleId, { ...declaration, moduleId });
}

/**
 * Drop one record (its module id, separator-normalized).
 *
 * The package-sheet delivery join (`ssg/package-component-styles.ts`) owns
 * records it CREATED for an island that declares no authored sheets; when a
 * re-derivation stops composing the package, the record must leave the carrier
 * with the fact. An island-scan-authored record is never removed this way — a
 * rescan already owns that reset, and a filtered record's remaining authored
 * specifiers are re-registered by the join instead.
 */
export function unregisterIslandStyleDeclaration(moduleId: string): void {
  declarations.delete(normalizeModuleId(moduleId));
}

/** Every record, in registration order (the build consumer's iteration source). */
export function islandStyleDeclarations(): readonly StoredIslandStyleDeclaration[] {
  return [...declarations.values()];
}

/**
 * The declaration for one module the build graph is processing, or undefined.
 *
 * The bundler can spell one file through a different root than the island scan
 * did (a symlinked project root: the scan host's `cwd` spelling versus Vite's
 * resolved root). The lookup therefore falls back to the real path — but only
 * for a candidate whose tail already matches the recorded islands-relative
 * path, so a build with declarations pays no filesystem probe per ordinary
 * module.
 */
export function islandStyleDeclarationFor(
  moduleId: string,
): StoredIslandStyleDeclaration | undefined {
  if (declarations.size === 0) return undefined;
  const normalized = normalizeModuleId(moduleId);
  const direct = declarations.get(normalized);
  if (direct !== undefined) return direct;
  const real = realPathOf(normalized);
  if (real === undefined) return undefined;
  for (const declaration of declarations.values()) {
    if (!normalized.endsWith(`/${declaration.filePath}`)) continue;
    if (realPathOf(declaration.moduleId) === real) return declaration;
  }
  return undefined;
}

/** The one module-id spelling the registry keys on. */
function normalizeModuleId(moduleId: string): string {
  return normalizeSeparators(moduleId.split('?', 1)[0] ?? moduleId);
}

/** The real path of an absolute module id, or undefined when it cannot be read. */
function realPathOf(moduleId: string): string | undefined {
  try {
    return normalizeSeparators(realpathSync(moduleId));
  } catch {
    return undefined;
  }
}
