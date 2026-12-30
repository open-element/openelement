/**
 * Deliver stylesheets from precompiled component packages.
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
 * pipeline's edges (`style-declared-edges.ts` `registerDeclaredIslandStyleEdges` turns
 * each record into the SAME Vite-CSS-processed, content-addressed `.css` asset,
 * client asset manifest entry and per-island URL a local island's sheet gets).
 * The root kind the record carries is the existing scope decision
 * (`islandStyleScopeTag`): a LIGHT root's sheet is projected under native
 * `@scope (<tag>)` and declared by the document `<link>` sink; a SHADOW root's
 * sheet ships its authored bytes verbatim and is declared by the DSD marked
 * `<link>` prefix. No second emitter, hash, manifest or resolver is introduced.
 *
 * A package component has no root of its own. Its declared sheets belong
 * to the stylesheet scope of every island that reaches it directly or through
 * a local recipe module. The recipe scan records that per-island attribution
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
 * client-only style-adoption path). A SERVER-RENDERED shadow root without a
 * proven DSD host producer is refused with `OE_ISLAND_STYLE_SHADOW_UNWIRED`.
 *
 * RE-DERIVATION. The join is idempotent and authoritative: a re-derivation
 * (dev rescan/refresh) replaces a previous join's specifiers instead of
 * appending them again, and a record the join CREATED leaves the carrier when
 * its island no longer composes a package sheet. Records the island scan
 * authored keep their authored specifiers untouched — including a specifier the
 * join also registered (the authored list is stored verbatim, never recovered by
 * subtracting the package list).
 *
 * SINGLE-STATE RULE (audit RK-03). The join keeps NO process-global bookkeeping
 * of its own: the only fact it needs — which specifiers the scan authored and
 * whether the join created the record — travels ON the carrier record
 * (`StoredIslandStyleDeclaration.packageJoin`). The record is the one object the
 * island scan's authoritative reset destroys, so the join's state is destroyed
 * together with the records it describes. That replaces the previous
 * `applied` Map + reset-generation layer, which could only be invalidated by a
 * second global variable and was shared by every live session in the process
 * (A18-04 I3 verifier finding F1 — a scan-re-authored record must not inherit a
 * previous derivation's "created" flag; here it structurally cannot, because a
 * scan-registered record carries no `packageJoin`).
 */

import { dirname, relative } from 'node:path';
import { registerStyleEdges } from '../style-requests.ts';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import { buildError, IslandErrorCode } from '../../../internal/error-codes.ts';
import {
  islandStyleDeclarationFor,
  islandStyleDeclarations,
  islandStyleScopeTag,
  registerIslandStyleDeclaration,
  unregisterIslandStyleDeclaration,
  type StoredIslandStyleDeclaration,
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
  /** True when the resolved SSR host can deliver the canonical DSD links. */
  readonly dsdProducer?: boolean;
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

/**
 * Register every composed package component's declared sheets as style
 * declarations of the island(s) that reach it. Throws the coded shadow-carrier
 * refusal for a shape no existing carrier can honour.
 *
 * The join reads and writes only the carrier: the previous derivation's
 * contribution is the `packageJoin` payload of the record itself, so this
 * function is a pure function of (carrier + scan) and holds no state of its
 * own (see the module doc's SINGLE-STATE RULE).
 */
export function applyPackageComponentStyleDeclarations(
  styleContext: object,
  input: PackageComponentStyleJoinInput,
): void {
  const next = new Map<
    string,
    { readonly target: PackageComponentStyleTarget; readonly specifiers: readonly string[] }
  >();
  for (const island of input.islands) {
    const sheets = input.scan.packageSheetsByIsland.get(island.stableModuleId);
    if (sheets === undefined || sheets.length === 0) continue;
    if (!island.clientOnly && island.root !== 'light' && island.dsdProducer !== true) {
      throw buildError(
        IslandErrorCode.STYLE_SHADOW_UNWIRED,
        `Island "${island.filePath}" (<${island.tagName}>) composes a precompiled component ` +
          'package that declares a stylesheet on a SERVER-RENDERED shadow root. The resolved ' +
          'island has no DSD host producer available to declare the canonical style link and the ' +
          'sheet would be silently lost. Render the island client-only (ssr: false — the ' +
          'compiler-emitted import is adopted by the shadow root), change the root to ' +
          "'light' (the document link reaches it), or remove the package's declared styles.",
      );
    }
    const moduleId = normalizeSeparators(island.moduleId);
    next.set(moduleId, {
      target: { ...island, moduleId },
      specifiers: packageSheetSpecifiers(moduleId, sheets),
    });
  }

  // Drop joins whose island no longer composes a declared package sheet: a
  // record this join created leaves the carrier with the fact; a record with an
  // authored list is re-registered with exactly that authored list (the payload
  // the record itself carries, so a shared authored/package specifier survives).
  for (const record of islandStyleDeclarations(styleContext)) {
    if (record.packageJoin === undefined) continue;
    if (next.has(record.moduleId)) continue;
    const authored = record.packageJoin.authoredSpecifiers;
    if (record.packageJoin.created && authored.length === 0) {
      unregisterIslandStyleDeclaration(styleContext, record.moduleId);
      continue;
    }
    if (authored.length === 0) {
      // A record the join did not create and that authored no sheets: leaving it
      // is the safe, non-destructive answer — the join never owned it.
      continue;
    }
    const { packageJoin: _joined, ...rest } = record;
    registerIslandStyleDeclaration(styleContext, { ...rest, specifiers: [...authored] });
  }

  for (const [moduleId, entry] of next) {
    const existing = islandStyleDeclarationFor(styleContext, moduleId);
    // The base is the island scan's authored list. When the join already touched
    // the record that list is the payload it stored; a record without the
    // payload is authored by definition (the scan registered it).
    const authored = existing?.packageJoin?.authoredSpecifiers ?? existing?.specifiers ?? [];
    const specifiers = [...authored];
    for (const specifier of entry.specifiers) {
      if (specifiers.includes(specifier)) continue;
      specifiers.push(specifier);
    }
    const record: StoredIslandStyleDeclaration = {
      tagName: existing?.tagName ?? entry.target.tagName,
      root: existing?.root ?? entry.target.root,
      moduleId,
      filePath: existing?.filePath ?? entry.target.filePath,
      islandsDir: normalizeSeparators(existing?.islandsDir ?? input.islandsDir),
      specifiers,
      ...(existing?.scopeTag === undefined ? {} : { scopeTag: existing.scopeTag }),
      packageJoin: {
        authoredSpecifiers: [...authored],
        // A record the scan registered carries no `packageJoin`, so a
        // scan-re-authored record can never inherit a previous derivation's
        // "created" flag: the reset destroyed the old record with its payload.
        created: existing === undefined ? true : (existing.packageJoin?.created ?? false),
      },
    };
    registerIslandStyleDeclaration(styleContext, record);
    // Register the edges with the carrier write. The build's discovery pass
    // re-registers the same keys idempotently; registering HERE as well is what
    // makes the dev channel's transform-time intercept see the edge before any
    // island module (and its emitted package-sheet import) is transformed.
    registerStyleEdges(
      styleContext,
      record.moduleId,
      record.specifiers,
      islandStyleScopeTag(record),
    );
  }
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
