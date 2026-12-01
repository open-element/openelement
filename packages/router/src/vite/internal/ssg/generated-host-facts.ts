/**
 * The phase-1 generated-host facts that are internal to the build pipeline.
 *
 * `OpenElementBuildContext` is a PUBLIC type (the released interface snapshot
 * pins `phase1`), so the build-only bookkeeping the generated-host re-resolution
 * needs does not widen it. The facts ride this module-scoped WeakMap keyed by
 * the context's `phase1` object instead: one writer (the plugin scanner in
 * `plugin-scanners.ts`) and the readers that classify/serialize pages (the dev
 * descriptor, the SSG descriptor, and the client build's classification
 * context) — all within one build context instance, so the facts live exactly as
 * long as the run that produced them and two live builds in one process never
 * share them.
 *
 * WHY THESE FACTS EXIST: the island/declared-tag scans run before a Vite host's
 * cross-module recipe scan, so a module composing an imported component is
 * conservatively recorded as a `lane-refused` generated host. Once the recipe
 * facts exist, `refreshGeneratedElementHostIdentities` re-resolves those rows
 * through the compiler's cross-module entry. Page classification needs the full
 * identity (`producer` / `missing-producer` / `light-producer` /
 * `light-no-producer`) to refuse a generated page root with the honest reason;
 * the producer-name map alone cannot express the no-producer kinds.
 */

import type {
  DeclaredElementHostRefusal,
  GeneratedElementHostIdentity,
} from './generated-element-host-metadata.ts';

/** The build-only generated-host facts one phase-1 scan owns. */
export interface Phase1GeneratedHostFacts {
  /** Declared components' full identities, keyed by stable module id. */
  readonly declaredHostIdentities: ReadonlyMap<string, GeneratedElementHostIdentity>;
  /** Declared components whose scan-side resolution is a conservative refusal. */
  readonly declaredHostRefusals: readonly DeclaredElementHostRefusal[];
}

const EMPTY: Phase1GeneratedHostFacts = {
  declaredHostIdentities: new Map(),
  declaredHostRefusals: [],
};

const factsByPhase1 = new WeakMap<object, Phase1GeneratedHostFacts>();

/** Replace the facts one phase-1 scan produced (the scan owns the authority). */
export function setPhase1GeneratedHostFacts(phase1: object, facts: Phase1GeneratedHostFacts): void {
  factsByPhase1.set(phase1, facts);
}

/** The facts this phase-1 object currently holds (empty before the scan runs). */
export function phase1GeneratedHostFacts(phase1: object): Phase1GeneratedHostFacts {
  return factsByPhase1.get(phase1) ?? EMPTY;
}
