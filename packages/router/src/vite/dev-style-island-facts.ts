/**
 * The dev channel's island-style fact resolution (extracted from
 * dev-style-components.ts).
 *
 * Which generated islands the dev style channel can carry a style fact for,
 * and which of them need the shared component sheet: the declaration carrier
 * UNIONED with the phase-1 island scan (F16), plus the compiler's own class
 * tokens for a class-only shadow island. These are pure fact queries over the
 * plugin state — they never touch the dev server, so the plugin wiring in
 * dev-style-components.ts can read them without owning the scan knowledge.
 */

import { join, resolve } from 'pathe';
import { readFileSync } from 'node:fs';
import { readComponentDeclaration } from './internal/component-declaration.ts';
import {
  islandStyleDeclarationFor,
  islandStyleDeclarations,
  type IslandStyleDeclaration,
} from './internal/island-style-declarations.ts';
import { DEFAULT_ISLANDS_DIR } from './internal/paths.ts';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
  stableModuleId,
} from '@openelement/compiler';
import type { OpenPluginState } from './plugin-config.ts';

/**
 * One generated island's dev style facts: the declaration carrier's record when
 * the island declares `styles`, otherwise the island scan's identity plus the
 * sidecar root it reads (F16).
 *
 * A SHADOW island whose only styling is TSX utilities declares no `styles` — the
 * carrier only carries DECLARED sheets — so building the DSD link list from the
 * carrier alone dropped the component-sheet link for exactly the host that
 * needs it. The class lane gets the fact from its `__oeUtilityClasses` static;
 * the generated lane's only equivalent is the compiler-proven class tokens, and
 * the island scan is the authoritative inventory of modules to ask.
 */
interface DevIslandStyleFacts {
  /** The island's delivery tag (the DSD map key). */
  readonly tagName: string;
  /** The module's absolute id (`islandStyleDeclarationFor`'s spelling). */
  readonly moduleId: string;
  /** The descriptor root the island declares (the shell's light default when absent). */
  readonly root: 'light' | 'shadow' | 'closed';
  /** The carrier record, when the island declares sheets. */
  readonly declaration?: IslandStyleDeclaration;
}

/**
 * Every generated island the dev channel can carry a style fact for: the
 * declaration carrier UNIONED with the island scan (F16).
 *
 * The union is what makes the class-only shadow island reachable: it has no
 * carrier record, so the carrier alone can never name it. The scan's answer is
 * the same inventory the build's Phase 1 discovery uses — this module adds no
 * second scan, it asks the one scan for the modules it already found.
 */
export function devIslandStyleFacts(root: string, state: OpenPluginState): DevIslandStyleFacts[] {
  const facts: DevIslandStyleFacts[] = islandStyleDeclarations(state.ctx).map((declaration) => ({
    tagName: declaration.tagName,
    moduleId: declaration.moduleId,
    root: declaration.root,
    declaration,
  }));
  const islandsDir = state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR;
  const islandFiles = state.ctx.phase1.islandFiles ?? [];
  const islandTagNames = state.ctx.phase1.islandTagNames ?? [];
  for (const [index, file] of islandFiles.entries()) {
    const tagName = islandTagNames[index];
    if (tagName === undefined) continue;
    const moduleId = join(root, islandsDir, file);
    // The carrier is AUTHORITATIVE for an island it knows: its record carries the
    // scan-resolved root and the validated specifiers, and re-deriving them here
    // would be the second interpretation this channel's design forbids.
    if (islandStyleDeclarationFor(state.ctx, moduleId) !== undefined) continue;
    let source: string;
    try {
      source = readFileSync(moduleId, 'utf8');
    } catch {
      // A deleted island: the registry removal owns that fact (the watcher
      // forgets the module); this list must not invent a sheet for it.
      continue;
    }
    // The path-derived tag is the reader's fallback identity: a generated island
    // carries no `tag` in its sidecar.
    const reading = readComponentDeclaration(source, tagName);
    // `declared` is the generated lane's own admission. `absent` means another
    // lane owns the module; `invalid` is the transform's diagnostic to report.
    if (reading.kind !== 'declared') continue;
    facts.push({ tagName, moduleId, root: reading.declaration.root ?? 'light' });
  }
  // Page-reachable generated sidecars are registered in the SSR entry but are
  // not necessarily under islandsDir. Include their compiler-scanned roots in
  // the same DSD style map so a static shadow layout can declare the shared
  // component sheet and a nested light sidecar can lift any authored sheets.
  for (const component of state.ctx.phase1.staticComponents ?? []) {
    if (component.generatedHostExport === undefined) continue;
    if (facts.some((fact) => fact.tagName === component.tagName)) continue;
    facts.push({
      tagName: component.tagName,
      moduleId: resolve(root, component.modulePath.replace(/^\/+/, '')),
      root: component.root ?? 'light',
    });
  }
  return facts;
}

/** Whether one island's authored source statically admits any class token. */
export function islandSourceHasClassTokens(
  moduleId: string,
  tagName: string,
  state: OpenPluginState,
): boolean {
  try {
    const source = readFileSync(moduleId, 'utf8');
    // The same compile the transform runs: the module's own sidecar is the root
    // fact, so a class-only shadow island's utility channel is emitted exactly as
    // the SSR module was emitted (the `site` fact names the tag only).
    //
    // B5/F5: a module that composes an IMPORTED component is refused by the
    // single-module entry (no host fact ⇒ the legacy unknown-component verdict),
    // and catching that refusal here silently dropped the island's
    // component-sheet link from the first paint. When this dev plugin instance
    // has scanned the recipe graph (the same facts the dev transform compiles
    // with), the compile takes the cross-module entry with the parent-side
    // resolver; with no graph — a scan path that never captured the bundler
    // resolver — the single-module compile keeps the pre-slice behavior.
    //
    // B5r/F1: the resolver takes the compiler's STABLE module id as the importer
    // key (the recipe graph table is built from `stableModuleId`), and the dev
    // transform compiles with exactly that normalized id (`plugin-hmr.ts:75`).
    // This module is known here by its ABSOLUTE path, so the cross-module
    // compile is handed the normalized id; the single-module entry never
    // consults a resolver and keeps its pre-slice id.
    const componentModules = state.recipeModuleGraph?.resolve ?? null;
    const compiled =
      componentModules === null
        ? compileGeneratedElementIfAdmitted(source, moduleId, {
            site: { tag: tagName },
          })
        : compileGeneratedElementCrossModuleIfAdmitted(
            source,
            stableModuleId(moduleId, state.viteRoot, state.workspaceRoot),
            {
              site: { tag: tagName },
              componentModules,
            },
          );
    return compiled !== null && compiled.classCandidates.length > 0;
  } catch {
    return false;
  }
}

/**
 * Whether a generated shadow island needs the shared component sheet at all.
 *
 * The dev DSD's link list must not depend on WHEN the candidate registry was
 * filled: the SSR pass and the transform race, so a link list built before the
 * registration would drop a sheet that exists. The authored module decides, and
 * the sheet endpoint re-compiles from the live registry on every request — so
 * this only answers "does this host need the component sheet?".
 */
export function generatedIslandHasClasses(moduleId: string, state: OpenPluginState): boolean {
  if (state.classCandidates.forModule(moduleId).length > 0) return true;
  const declaration = islandStyleDeclarationFor(state.ctx, moduleId);
  if (declaration === undefined) return false;
  return islandSourceHasClassTokens(declaration.moduleId, declaration.tagName, state);
}
