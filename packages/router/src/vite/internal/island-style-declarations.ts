/** Generated island style declarations scoped to one build or dev context. */

import { realpathSync } from 'node:fs';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import { normalizeModuleId } from './module-id.ts';
import { buildStyles } from './build-styles.ts';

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

/** Replace the declarations when scanning this context's island sources. */
export function resetIslandStyleDeclarations(context: object): void {
  buildStyles(context).declarations.clear();
}

/**
 * Record one accepted declaration (idempotent per module id — rescans replace).
 *
 * The parameter accepts the stored shape too: the package-sheet join updates a
 * record in place and its payload must travel (and die) with that record.
 */
export function registerIslandStyleDeclaration(
  context: object,
  declaration: IslandStyleDeclaration | StoredIslandStyleDeclaration,
): void {
  const moduleId = normalizeModuleId(declaration.moduleId);
  buildStyles(context).declarations.set(moduleId, { ...declaration, moduleId });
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
export function unregisterIslandStyleDeclaration(context: object, moduleId: string): void {
  buildStyles(context).declarations.delete(normalizeModuleId(moduleId));
}

/** Every record, in registration order (the build consumer's iteration source). */
export function islandStyleDeclarations(context: object): readonly StoredIslandStyleDeclaration[] {
  return [...buildStyles(context).declarations.values()];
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
  context: object,
  moduleId: string,
): StoredIslandStyleDeclaration | undefined {
  const { declarations } = buildStyles(context);
  if (declarations.size === 0) return undefined;
  const normalized = normalizeModuleId(moduleId);
  const direct = declarations.get(normalized);
  if (direct !== undefined) return direct;
  let real: string | undefined;
  let realResolved = false;
  for (const declaration of declarations.values()) {
    if (!normalized.endsWith(`/${declaration.filePath}`)) continue;
    if (!realResolved) {
      real = realPathOf(normalized);
      realResolved = true;
      if (real === undefined) return undefined;
    }
    if (realPathOf(declaration.moduleId) === real) return declaration;
  }
  return undefined;
}

/** The real path of an absolute module id, or undefined when it cannot be read. */
function realPathOf(moduleId: string): string | undefined {
  try {
    return normalizeSeparators(realpathSync(moduleId));
  } catch {
    return undefined;
  }
}
