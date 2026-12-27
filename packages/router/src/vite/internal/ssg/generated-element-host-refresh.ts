/**
 * The post-recipe-scan generated-host refresh (BL-7 / #1818).
 */

import { join } from 'pathe';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import { stableModuleId } from '@openelement/compiler';
import type { GeneratedComponentModuleResolver } from '@openelement/compiler';
import { projectRoot } from '../project-root.ts';
import type { OpenPluginState } from '../../plugin-config.ts';
import { DEFAULT_ISLANDS_DIR } from '../paths.ts';
import { buildError, IslandErrorCode } from '../../../internal/error-codes.ts';
import {
  readGeneratedElementHost,
  resolveGeneratedElementHost,
  type GeneratedElementHostIdentity,
} from './generated-element-host-metadata.ts';
import { phase1GeneratedHostFacts, setPhase1GeneratedHostFacts } from './generated-host-facts.ts';
import type { StoredIslandMeta } from './island-scanner.ts';
import { admitIslandStyles } from './island-style-admission.ts';
import type { ModuleScanSources } from '../scan-module-sources.ts';
import { readScannedSource } from '../scan-pass.ts';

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
 * Only the original refusal rows are recompiled. Record the compiler's new
 * answer, including a refusal with a more specific diagnostic after resolving
 * component imports. A host without recipe facts returns immediately.
 */
export async function refreshGeneratedElementHostIdentities(
  state: OpenPluginState,
  facts: GeneratedComponentModuleResolver | null = state.recipeModuleGraph?.resolve ?? null,
  /**
   * The pass that owns the rescan this refresh runs in (DUP-02). Every module it
   * recompiles (an island, a page-local component) was already read by the scan
   * stages of the SAME pass, so the source comes from the pass's memo instead of
   * a second disk read; absent means direct reads.
   */
  sources?: ModuleScanSources,
): Promise<void> {
  const root = projectRoot(state);
  const workspaceRoot = state.workspaceRoot;
  const islandsRoot = join(root, state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR);
  const islandMeta = state.ctx.phase1.islandMeta as Record<string, StoredIslandMeta>;

  const finalizeDeferredIslandChecks = (
    tagName: string,
    meta: StoredIslandMeta,
    identity: GeneratedElementHostIdentity,
    absoluteModuleId: string,
  ): StoredIslandMeta => {
    let nextMeta = meta;
    if (nextMeta.pendingScopedElementsCheck === true) {
      if (identity.kind !== 'producer') {
        throw buildError(
          IslandErrorCode.TAGS,
          `${nextMeta.filePath ?? tagName}: scopedElements requires a generated shadow owner`,
        );
      }
      const { pendingScopedElementsCheck: _settledScoped, ...rest } = nextMeta;
      nextMeta = rest;
    }
    if (nextMeta.pendingShadowStyles === undefined || nextMeta.filePath === undefined) {
      return nextMeta;
    }
    const admitted = admitIslandStyles(state.ctx, {
      filePath: nextMeta.filePath,
      tagName,
      islandsDir: islandsRoot,
      absoluteModuleId: normalizeSeparators(absoluteModuleId),
      identity,
      styles: nextMeta.pendingShadowStyles,
      clientOnly: nextMeta.ssr === false,
      root: nextMeta.root,
    });
    const { pendingShadowStyles: _settled, ...rest } = nextMeta;
    return admitted.length === 0 ? rest : { ...rest, styles: admitted };
  };

  if (facts === null) {
    for (const [tagName, meta] of Object.entries(islandMeta)) {
      if (
        (meta.pendingShadowStyles === undefined && meta.pendingScopedElementsCheck !== true) ||
        meta.filePath === undefined
      ) {
        continue;
      }
      const identity = readGeneratedElementHost(meta);
      if (identity === undefined) continue;
      islandMeta[tagName] = finalizeDeferredIslandChecks(
        tagName,
        meta,
        identity,
        join(islandsRoot, meta.filePath),
      );
    }
    return;
  }

  const recompile = async (input: {
    readonly file: string;
    readonly moduleId: string;
    readonly filePath: string;
    readonly root: 'light' | 'shadow' | 'closed' | undefined;
    readonly tag: string;
  }): Promise<GeneratedElementHostIdentity | undefined> => {
    let source: string | undefined;
    try {
      source = await readScannedSource(sources, input.file);
    } catch {
      // The transform owns the unreadable/deleted module's own diagnostic.
      return undefined;
    }
    if (source === undefined) return undefined;
    const projectCompiler = state.compilerProject?.compileGeneratedElement;
    return resolveGeneratedElementHost({
      source,
      project:
        projectCompiler === undefined ? undefined : { file: input.file, compile: projectCompiler },
      moduleId: input.moduleId,
      filePath: input.filePath,
      root: input.root,
      site: { tag: input.tag },
      componentModules: facts,
    });
  };

  // 1) Local islands: the island scan's carrier (page classification's islands
  //    view, the client island entry's lane fact, the descriptor's re-attach).
  //    The ctx field's declared type predates the carrier; the scan's stored
  //    record is the one that carries `filePath`/`root` (StoredIslandMeta).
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
    const resolvedIdentity = next ?? identity;
    const updated: StoredIslandMeta = {
      ...meta,
      generatedElementHost: resolvedIdentity,
    };
    islandMeta[tagName] = finalizeDeferredIslandChecks(
      tagName,
      updated,
      resolvedIdentity,
      absoluteModuleId,
    );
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
    if (next === undefined) continue;
    identities.set(refusal.moduleId, next);
    const existing = state.ctx.phase1.declaredElementHostExports?.get(refusal.moduleId);
    if (next.kind === 'producer') {
      hostExports ??= new Map(state.ctx.phase1.declaredElementHostExports);
      hostExports.set(refusal.moduleId, next.ssrHostExport);
    } else if (existing !== undefined) {
      hostExports ??= new Map(state.ctx.phase1.declaredElementHostExports);
      hostExports.delete(refusal.moduleId);
    }
  }
  setPhase1GeneratedHostFacts(state.ctx.phase1, {
    ...previous,
    declaredHostIdentities: identities,
  });
  if (hostExports !== undefined) state.ctx.phase1.declaredElementHostExports = hostExports;
}
