/**
 * Tailwind class-candidate channel (alpha15 S lane).
 *
 * The compiler never interprets Tailwind's class grammar: a compiled module's
 * compile-time `class` values are collected as OPAQUE STRINGS by the lowering
 * (static literals, primitive-literal attributes, both branches of an admitted
 * conditional class, `each` item-template literals) and travel to the build
 * layer through this registry — the same one-writer/one-reader shape as the
 * style-edge registry. The build layer hands the list to the OFFICIAL Tailwind
 * compiler as explicit candidates (`@source inline(…)`), which owns candidate
 * syntax, utility generation, theme compilation and optimization.
 *
 * Root scope is part of the fact, because it decides which sheet an engine can
 * use: a light-root component's classes are covered by the document entry's own
 * pipeline when its DOM is the document's DOM ({@linkcode
 * ClassCandidateRegistry.allLight} — the document-sheet input for an engine
 * that generates its own document CSS), while a shadow-root component's
 * classes can only reach its tree through the component stylesheet.
 *
 * The COMPONENT sheet compiles from every admitted candidate
 * ({@linkcode ClassCandidateRegistry.all}), not from the shadow-root subset:
 * a light-root component's DOM does not always end up in the document. The
 * layout convention puts every page inside the layout's shadow template, and a
 * shadow component may render a light-root child, so a document-level class
 * can be rendered inside a shadow tree where only the component sheet reaches
 * it. The sheet is emitted only when a shadow root exists, so an app without
 * one pays nothing for the wider set.
 *
 * OWNERSHIP (defect C): the registry is an explicit object with a lifetime its
 * owner chooses — one per build, one per dev server — instead of a
 * process-global map. Two builds (or two dev servers) in one process therefore
 * cannot inherit each other's facts, and a caller never has to clear shared
 * state another live build owns. Registering a module's CURRENT facts is
 * authoritative: a module that now carries no class token drops its previous
 * facts, so an emptied or edited module cannot leave a stale candidate behind
 * (and a deleted file is forgotten by registering its absence —
 * {@linkcode ClassCandidateRegistry.remove}).
 *
 * The registry only carries FACTS the compiler could prove statically. A
 * `class={this.<field>}` binding contributes nothing — the compiler cannot
 * know its runtime value, and it must not guess. Completeness for such
 * bindings is the author's explicit declaration through Tailwind's own
 * `@source` mechanisms in the app's CSS entry.
 */

interface RegisteredCandidates {
  /** Tokens attributed to a SHADOW root consumer of this module. */
  readonly shadow?: readonly string[];
  /** Tokens attributed to a LIGHT root consumer of this module. */
  readonly light?: readonly string[];
}

/**
 * One owner's class-candidate facts: the build (or dev server) that created it
 * is the only writer, its stylesheet emitter the only reader.
 */
export interface ClassCandidateRegistry {
  /**
   * Register ONE module's statically admitted class candidates. The call is
   * authoritative for that module: an empty list means the module now carries
   * no statically admitted class token, so its previous facts are dropped
   * rather than left to inflate the next stylesheet.
   */
  register(moduleId: string, candidates: readonly string[], options: { shadow: boolean }): void;
  /**
   * Register ONE module's candidates for EACH importing root kind (ADR-0185
   * D-5): a recipe module has no root of its own, so its tokens belong to the
   * sheet scope of every root that imports it — a shadow root reads the
   * component sheet, a light root the document sheet. Calling this is
   * authoritative for the module across BOTH kinds: a kind no longer listed
   * drops its previous tokens, and one module contributes one row per kind
   * (identity dedupe), never a duplicate per consumer.
   */
  registerRootKinds(
    moduleId: string,
    candidates: readonly string[],
    rootKinds: readonly ('light' | 'shadow')[],
  ): void;
  /** Forget one module (a deleted file, a module that left the graph). */
  remove(moduleId: string): void;
  /** The candidates one module contributed, or an empty list. */
  forModule(moduleId: string): readonly string[];
  /** Every candidate registered so far, first-seen ordered and deduplicated. */
  all(): readonly string[];
  /**
   * The SHADOW-root candidates only. The COMPONENT sheet no longer compiles
   * from this view (a light-root class can render inside a shadow tree, so the
   * sheet takes {@linkcode ClassCandidateRegistry.all}); it stays as the
   * shadow-only view of the facts, for a consumer that wants exactly that.
   */
  allShadow(): readonly string[];
  /**
   * The LIGHT-root candidates only — the document sheet's input for an engine
   * that generates its own document CSS (a shadow component's classes are
   * delivered by the component stylesheet and never inflate the document one).
   */
  allLight(): readonly string[];
  /** True when any module contributed candidates. */
  has(): boolean;
}

/** Create one owner's registry (see the lifetime note above). */
export function createClassCandidateRegistry(): ClassCandidateRegistry {
  const byModule = new Map<string, RegisteredCandidates>();
  /** First-seen ordered union over the registered token rows (both root kinds). */
  const union = (include: (entry: RegisteredCandidates) => boolean): readonly string[] => {
    const seen = new Set<string>();
    for (const entry of byModule.values()) {
      if (!include(entry)) continue;
      for (const tokens of [entry.shadow, entry.light]) {
        if (tokens === undefined) continue;
        for (const candidate of tokens) seen.add(candidate);
      }
    }
    return [...seen];
  };
  return {
    register(moduleId, candidates, options) {
      const id = cleanModuleId(moduleId);
      if (candidates.length === 0) {
        byModule.delete(id);
        return;
      }
      byModule.set(id, options.shadow ? { shadow: [...candidates] } : { light: [...candidates] });
    },
    registerRootKinds(moduleId, candidates, rootKinds) {
      const id = cleanModuleId(moduleId);
      const kinds = new Set(rootKinds);
      if (candidates.length === 0 || kinds.size === 0) {
        byModule.delete(id);
        return;
      }
      byModule.set(id, {
        ...(kinds.has('shadow') ? { shadow: [...candidates] } : {}),
        ...(kinds.has('light') ? { light: [...candidates] } : {}),
      });
    },
    remove(moduleId) {
      byModule.delete(cleanModuleId(moduleId));
    },
    forModule(moduleId) {
      const entry = byModule.get(cleanModuleId(moduleId));
      if (entry === undefined) return [];
      const seen = new Set<string>();
      for (const tokens of [entry.shadow, entry.light]) {
        for (const candidate of tokens ?? []) seen.add(candidate);
      }
      return [...seen];
    },
    all() {
      return union(() => true);
    },
    allShadow() {
      return union((entry) => entry.shadow !== undefined);
    },
    allLight() {
      return union((entry) => entry.light !== undefined);
    },
    has() {
      return byModule.size > 0;
    },
  };
}

/**
 * The module-id normalization every lookup shares: query suffixes on the module
 * id (dev-time cache busting) are stripped, so the authored and dev-served
 * spellings answer identically.
 */
function cleanModuleId(moduleId: string): string {
  return moduleId.split('?', 1)[0]!;
}
