/**
 * package-component-styles.ts — the delivery join for PRECOMPILED component
 * package sheets (A18-04 I3; ADR-0186 D-5).
 *
 * WHAT. A precompiled component package declares its sheets in
 * `componentManifest.components[].styles` (`./styles/leaf.css`, package
 * relative). I2 resolves and existence-checks every declared sheet while the
 * recipe scan validates the package; this module is the DELIVERY half: for
 * every local island whose import closure reaches such a package component, the
 * declared sheets are registered in the build-time island style declaration
 * carrier (`island-style-declarations.ts`) exactly like a local island's
 * authored `openElement.styles` list.
 *
 * WHY THAT IS THE WHOLE DELIVERY. The carrier is the ONE producer of the style
 * pipeline's edges (`style-assets.ts` `registerDeclaredIslandStyleEdges` turns
 * each record into the SAME Vite-CSS-processed, content-addressed `.css` asset,
 * client asset manifest entry and per-island URL a local island's sheet gets).
 * The root kind the record carries is the existing scope decision
 * (`islandStyleScopeTag`): a LIGHT root's sheet is projected under native
 * `@scope (<tag>)` and declared by the document `<link>` sink; a SHADOW root's
 * sheet ships its authored bytes verbatim and is declared by the DSD marked
 * `<link>` prefix. No second emitter, hash, manifest or resolver is introduced.
 *
 * ATTRIBUTION. A package component has no root of its own (ADR-0185 D-5 /
 * ADR-0186 D-5), so a declared sheet belongs to the sheet scope of every island
 * that reaches it — directly, or through the local recipe modules the island
 * composes. The recipe scan records that per-island attribution
 * (`RecipeModuleGraphScan.packageSheetsByIsland`); this module turns it into
 * carrier records. The relative specifier is the SAME form the carrier's
 * authored lists use: the sheet file relative to the consuming island module's
 * directory. The style pipeline resolves specifiers lexically against that
 * directory, so the emitted asset names the exact file I2 validated — never a
 * second copy and never a package-root convention.
 *
 * ROOT KINDS. Every carrier the shipped style path owns is reused: a LIGHT
 * root's sheet is the document `<link>` (a client-only light island renders its
 * content into the document, so the static link still reaches it); a
 * SERVER-RENDERED SHADOW root declares its DSD marked `<link>`; and a
 * CLIENT-ONLY SHADOW root — which has no template and no server render — gets
 * the sheet as a real module-graph import the compiler emits from the same host
 * fact and the shell adopts into the root it creates (the already-shipped
 * client-only style-adoption path). The one shape with no carrier left is a
 * SERVER-RENDERED shadow COMPOSITE: it has no compiler-proven DSD host producer
 * (the island scan predates the recipe facts), so no template can declare the
 * link — a coded `OE_ISLAND_STYLE_SHADOW_UNWIRED` refusal, never silence.
 *
 * RE-DERIVATION. The join is idempotent and authoritative: a re-derivation
 * (dev rescan/refresh) replaces a previous join's specifiers instead of
 * appending them again, and a record the join CREATED leaves the carrier when
 * its island no longer composes a package sheet. Records the island scan
 * authored keep their authored specifiers untouched.
 *
 * The bookkeeping that decides "created by the join" only describes the records
 * of the derivation it ran in. The island scan's authoritative reset
 * (`resetIslandStyleDeclarations`) wipes every record, so the join drops its
 * bookkeeping whenever that reset ran since its last pass: otherwise a record
 * the scan re-authored after the reset would inherit the previous derivation's
 * "created" flag and a later stop-composing pass would unregister the AUTHORED
 * declaration (A18-04 I3 verifier finding F1; `island-style-declarations.ts`
 * owns the generation this module reads).
 */

import { dirname, relative } from 'node:path';
import { registerStyleEdges } from '@openelement/compiler';
import { normalizeSeparators } from '@openelement/element/build-utils';
import { buildError, IslandErrorCode } from '../../../internal/error-codes.ts';
import { reportScanFatal } from '../build-diagnostics.ts';
import {
  islandStyleDeclarationFor,
  islandStyleDeclarationGeneration,
  islandStyleScopeTag,
  registerIslandStyleDeclaration,
  unregisterIslandStyleDeclaration,
} from '../island-style-declarations.ts';
import type { PackageComponentSheet } from '../package-component-module.ts';
import type { RecipeModuleGraphScan } from '../recipe-module-graph.ts';

/** One local island the join can attach a composed package's sheets to. */
export interface PackageComponentStyleTarget {
  /** The island's primary delivery tag (the carrier record's `@scope` identity). */
  readonly tagName: string;
  /** The island module's absolute file (the carrier record's module id anchor). */
  readonly moduleId: string;
  /** The compiler's stable module id for {@linkcode moduleId} (the scan's key). */
  readonly stableModuleId: string;
  /** The islands-dir-relative source path (diagnostics only). */
  readonly filePath: string;
  /** The descriptor root the island delivers on. */
  readonly root: 'light' | 'shadow' | 'closed';
  /** True for an `ssr: false` / `hydrate: 'only'` island (no server render). */
  readonly clientOnly: boolean;
}

/** Inputs for {@link applyPackageComponentStyleDeclarations}. */
export interface PackageComponentStyleJoinInput {
  /** The recipe scan's per-island sheet attribution. */
  readonly scan: Pick<RecipeModuleGraphScan, 'packageSheetsByIsland'>;
  /** The local islands this build/dev server delivers. */
  readonly islands: readonly PackageComponentStyleTarget[];
  /** The resolved islands directory (a created record's `islandsDir`). */
  readonly islandsDir: string;
}

/** One previous join, so a re-derivation can replace (or drop) it. */
interface AppliedJoin {
  /** True when the carrier record exists only because of this join. */
  readonly created: boolean;
  /** The package-sheet specifiers this join added to the record. */
  readonly specifiers: readonly string[];
}

const applied = new Map<string, AppliedJoin>();

/**
 * The carrier reset generation {@linkcode applied} was recorded against. The
 * island scan resets the carrier before every rescan; a generation change means
 * the records the map describes were wiped and re-authored by the scan, so the
 * map must be forgotten (see the module doc's RE-DERIVATION note).
 */
let appliedGeneration = -1;

/**
 * Register every composed package component's declared sheets as style
 * declarations of the island(s) that reach it. Throws the coded shadow-carrier
 * refusal for a shape no existing carrier can honour.
 */
export function applyPackageComponentStyleDeclarations(
  input: PackageComponentStyleJoinInput,
): void {
  const generation = islandStyleDeclarationGeneration();
  if (generation !== appliedGeneration) {
    applied.clear();
    appliedGeneration = generation;
  }
  const next = new Map<
    string,
    { readonly target: PackageComponentStyleTarget; readonly specifiers: readonly string[] }
  >();
  for (const island of input.islands) {
    const sheets = input.scan.packageSheetsByIsland.get(island.stableModuleId);
    if (sheets === undefined || sheets.length === 0) continue;
    // A SERVER-RENDERED shadow composite has no compiler-proven host producer
    // (the island scan runs before the recipe facts exist), so no DSD template
    // can carry the marked link — the sheet would be silently lost. The
    // client-only shadow shape is deliverable (the compiler-emitted import the
    // shell adopts); this one is the coded refusal in the existing family.
    if (!island.clientOnly && (island.root === 'shadow' || island.root === 'closed')) {
      throw reportScanFatal(
        buildError(
          IslandErrorCode.STYLE_SHADOW_UNWIRED,
          `Island "${island.filePath}" (<${island.tagName}>) composes a precompiled component ` +
            'package that declares a stylesheet on a SERVER-RENDERED shadow root. A composing ' +
            'shadow island has no compiler-proven DSD host producer (the island scan predates ' +
            'the recipe facts), so no template can declare the canonical style link and the ' +
            'sheet would be silently lost. Render the island client-only (ssr: false — the ' +
            'compiler-emitted import is adopted by the shadow root), change the root to ' +
            "'light' (the document link reaches it), or remove the package's declared styles.",
        ),
      );
    }
    const moduleId = normalizeSeparators(island.moduleId);
    next.set(moduleId, {
      target: { ...island, moduleId },
      specifiers: packageSheetSpecifiers(moduleId, sheets),
    });
  }

  // Drop joins whose island no longer composes a declared package sheet: a
  // record this join created leaves the carrier with the fact; an authored
  // record is re-registered with its authored list only (the island scan owns
  // that reset on a rescan, this is the re-derivation path).
  for (const [moduleId, previous] of [...applied]) {
    if (next.has(moduleId)) continue;
    applied.delete(moduleId);
    if (previous.created) {
      unregisterIslandStyleDeclaration(moduleId);
      continue;
    }
    const existing = islandStyleDeclarationFor(moduleId);
    if (existing === undefined) continue;
    const remaining = existing.specifiers.filter(
      (specifier) => !previous.specifiers.includes(specifier),
    );
    if (remaining.length === existing.specifiers.length) continue;
    if (remaining.length === 0) {
      // An authored record always keeps its authored sheets; an empty remainder
      // means the record was created elsewhere (a package declaration re-read);
      // leaving it is the safe, non-destructive answer.
      continue;
    }
    registerIslandStyleDeclaration({ ...existing, specifiers: remaining });
  }

  for (const [moduleId, entry] of next) {
    const previous = applied.get(moduleId);
    const existing = islandStyleDeclarationFor(moduleId);
    // The base is the island scan's authored list: specifiers this join added
    // last time (still present) are replaced by the new set, never duplicated.
    const authored = (existing?.specifiers ?? []).filter(
      (specifier) => !(previous?.specifiers.includes(specifier) ?? false),
    );
    const specifiers = [...authored];
    for (const specifier of entry.specifiers) {
      if (specifiers.includes(specifier)) continue;
      specifiers.push(specifier);
    }
    const record = {
      tagName: existing?.tagName ?? entry.target.tagName,
      root: existing?.root ?? entry.target.root,
      moduleId,
      filePath: existing?.filePath ?? entry.target.filePath,
      islandsDir: normalizeSeparators(existing?.islandsDir ?? input.islandsDir),
      specifiers,
      ...(existing?.scopeTag === undefined ? {} : { scopeTag: existing.scopeTag }),
    };
    registerIslandStyleDeclaration(record);
    // Register the edges with the carrier write. The build's discovery pass
    // re-registers the same keys idempotently; registering HERE as well is what
    // makes the dev channel's transform-time intercept see the edge before any
    // island module (and its emitted package-sheet import) is transformed.
    registerStyleEdges(record.moduleId, record.specifiers, islandStyleScopeTag(record));
    applied.set(moduleId, {
      created: previous?.created ?? existing === undefined,
      specifiers: entry.specifiers,
    });
  }
}

/** Drop every join record (build-scoped reset helper for tests/hosts). */
export function resetPackageComponentStyleDeclarations(): void {
  applied.clear();
  appliedGeneration = islandStyleDeclarationGeneration();
}

/**
 * The carrier specifiers for one island's declared package sheets: each sheet
 * file relative to the consuming island module's directory, in the POSIX form
 * the style registry resolves lexically (`styleRequestFile`). A package sheet
 * outside the island's directory tree needs parent segments, which the registry
 * resolves against the directory — the same derivation an authored
 * `../theme.css` list takes.
 */
export function packageSheetSpecifiers(
  islandModuleId: string,
  sheets: readonly PackageComponentSheet[],
): string[] {
  const islandDir = dirname(islandModuleId);
  const specifiers: string[] = [];
  for (const sheet of sheets) {
    // `resolvePath` produced a NATIVE absolute path; the registry and the
    // carrier use POSIX spellings on every platform.
    const relativePath = normalizeSeparators(relative(islandDir, normalizeSeparators(sheet.file)));
    const specifier = relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
    if (specifier === './' || specifier === '.') continue;
    if (!specifiers.includes(specifier)) specifiers.push(specifier);
  }
  return specifiers;
}
