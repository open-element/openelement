/**
 * The post-recipe-scan generated-host refresh (BL-7 / #1818).
 *
 * Extracted from `plugin-scanners.ts` so the scanner keeps its file-size
 * ceiling: this pass is a cohesive second phase over the scan results, not a
 * second scanner.
 */

import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { join } from 'pathe';
import { stableModuleId } from '@openelement/compiler';
import type { GeneratedComponentModuleResolver } from '@openelement/compiler';
import type { OpenPluginState } from '../../plugin-config.ts';
import { DEFAULT_ISLANDS_DIR } from '../paths.ts';
import {
  ownsGeneratedLaneKind,
  readGeneratedElementHost,
  resolveGeneratedElementHost,
  type GeneratedElementHostIdentity,
} from './generated-element-host-metadata.ts';
import { phase1GeneratedHostFacts, setPhase1GeneratedHostFacts } from './generated-host-facts.ts';
import type { StoredIslandMeta } from './island-scanner.ts';

/**
 * Re-resolve the scan-side generated-host identities that the SINGLE-module
 * compiler entry could not decide (BL-7 / #1818).
 *
 * The island scan and the declared-tag scan run BEFORE this build's recipe
 * graph (`buildStart` order), so a module that composes an imported function
 * component is refused by the single-module entry (`OEIR_LEAF_UNKNOWN_COMPONENT`)
 * even though the transform admits it through the cross-module entry. The
 * refusals are carried as data (`lane-refused`, `declaredElementHostRefusals`).
 * Once the recipe facts exist, the same compile runs through the cross-module
 * entry — the compiler's own second entry, not a second compiler or a guessed
 * identity — and a proven host producer replaces the conservative refusal.
 *
 * This is what lets a generated PAGE ROOT that composes an imported component
 * be admitted: page classification reads exactly these two carriers
 * (`islandMeta[tag].generatedElementHost` and
 * `declaredElementHostExports`), so the classifier now sees the producer the
 * compiler really emits instead of `light-no-producer`.
 *
 * Byte-identical for the pre-existing shapes: only `lane-refused` rows are
 * recompiled, only a non-refusal answer is recorded, and a host with no recipe
 * facts (no resolver) returns immediately. A refusal the cross-module entry
 * also makes stays exactly as the scan recorded it (the transform remains the
 * authoritative reporter).
 */
export async function refreshGeneratedElementHostIdentities(
  state: OpenPluginState,
  facts: GeneratedComponentModuleResolver | null = state.recipeModuleGraph?.resolve ?? null,
): Promise<void> {
  if (facts === null) return;
  const root = state.viteRoot ?? process.cwd();
  const workspaceRoot = state.workspaceRoot;
  const islandsRoot = join(root, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR);

  const recompile = async (input: {
    readonly file: string;
    readonly moduleId: string;
    readonly filePath: string;
    readonly root: 'light' | 'shadow' | 'closed' | undefined;
    readonly tag: string;
  }): Promise<GeneratedElementHostIdentity | undefined> => {
    let source: string;
    try {
      source = await readFile(input.file, 'utf8');
    } catch {
      // The transform owns the unreadable/deleted module's own diagnostic.
      return undefined;
    }
    const next = resolveGeneratedElementHost({
      source,
      moduleId: input.moduleId,
      filePath: input.filePath,
      root: input.root,
      site: { tag: input.tag },
      componentModules: facts,
    });
    return next.kind === 'lane-refused' ? undefined : next;
  };

  // 1) Local islands: the island scan's carrier (page classification's islands
  //    view, the client island entry's lane fact, the descriptor's re-attach).
  //    The ctx field's declared type predates the carrier; the scan's stored
  //    record is the one that carries `filePath`/`root` (StoredIslandMeta).
  const islandMeta = state.ctx.phase1.islandMeta as Record<string, StoredIslandMeta>;
  for (const [tagName, meta] of Object.entries(islandMeta)) {
    const identity = readGeneratedElementHost(meta);
    if (identity?.kind !== 'lane-refused') continue;
    const filePath = meta.filePath;
    if (filePath === undefined) continue;
    const absoluteModuleId = join(islandsRoot, filePath);
    const moduleId = stableModuleId(absoluteModuleId, root, workspaceRoot);
    const next = await recompile({
      file: absoluteModuleId,
      moduleId,
      filePath,
      root: meta.root === 'closed' ? 'closed' : meta.root === 'shadow' ? 'shadow' : 'light',
      tag: tagName,
    });
    if (next === undefined) continue;
    islandMeta[tagName] = {
      ...meta,
      generatedElementHost: next,
    };
  }

  // 2) Declared components (a page-local generated page root, a convention
  //    layout, any sidecar-declared module): page classification's authored
  //    view resolves through this producer map.
  const previous = phase1GeneratedHostFacts(state.ctx.phase1);
  if (previous.declaredHostRefusals.length === 0) return;
  const identities = new Map(previous.declaredHostIdentities);
  let hostExports: Map<string, string> | undefined;
  for (const refusal of previous.declaredHostRefusals) {
    const next = await recompile({
      file: refusal.file,
      moduleId: refusal.moduleId,
      filePath: refusal.file,
      root: refusal.root,
      tag: refusal.tagName,
    });
    if (next === undefined || !ownsGeneratedLaneKind(next.kind)) continue;
    // The page-classification read: the honest kind (`producer` for a composing
    // shadow page root, `light-producer`/`missing-producer` for the shapes the
    // compiler lane cannot render as a page root).
    identities.set(refusal.moduleId, next);
    if (next.kind !== 'producer') continue;
    hostExports ??= new Map(state.ctx.phase1.declaredElementHostExports);
    hostExports.set(refusal.moduleId, next.ssrHostExport);
  }
  setPhase1GeneratedHostFacts(state.ctx.phase1, {
    ...previous,
    declaredHostIdentities: identities,
  });
  if (hostExports !== undefined) state.ctx.phase1.declaredElementHostExports = hostExports;
}
