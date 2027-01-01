/**
 * The generated leaf module's contract: the emission result and the preamble
 * shape the caller may supply.
 *
 * Split out of `generate.ts` (S4-02 file-size lane): the interfaces were the
 * bulk of that module's non-emission text, and every consumer imports them as
 * types anyway. `generate.ts` re-exports this surface unchanged, so no caller
 * changed. The facts carried here are the leaf generator's return-only build
 * metadata: `phases` / `ownIdentifierTokens` are produced by the SAME
 * per-emission decisions that write the declarations, so a downstream stage
 * reads them instead of scanning or post-processing the emitted bytes.
 */

import type { CompiledElementSourceMap, EmissionSegment } from '../../semantic-core/source-map.ts';
import type { IrDiagnostic } from '../types.ts';
import type { ExpressionPlacement } from './emission-state.ts';

/**
 * The phase entry points one component's emission actually wrote. `null` means
 * that phase has no declaration for the component (an unclaimable component
 * emits no claim, and `omitSsr` suppresses the producer).
 */
export interface EmittedLeafPhases {
  readonly mount: string | null;
  readonly claim: string | null;
  readonly ssr: string | null;
}

export interface GeneratedLeafModule {
  /** Emitted ESM module; `null` when any diagnostic was emitted (fail closed). */
  readonly module: string | null;
  /**
   * End-to-end Source Map v3 for the emitted module (M05b). `null` unless the
   * caller supplies the authored source text (required for `sourcesContent`).
   */
  readonly sourceMap: CompiledElementSourceMap | null;
  /** Placement ledger for every lowered expression in the emitted module. */
  readonly placements: readonly ExpressionPlacement[];
  /**
   * T3 / 16b-LC-1: the module-local ROOT setup factory name the generator
   * actually emitted (`__oe_rootInstance`), or null when no factory exists.
   * It is produced by the SAME root-setup decision that writes the declaration,
   * so the generated-element emitter appends the descriptor's `createInstance`
   * row from this fact instead of scanning the emitted text (no second
   * authority, no regex re-derivation). Return-only build metadata: it never
   * changes the module bytes, and a hostless leaf always reports null.
   */
  readonly rootInstanceFactory: string | null;
  /** Host runtime support required by the emitted recipes and their setup. */
  readonly hostFeatures: {
    readonly context: boolean;
    readonly states: boolean;
    /** ADR-0207 §3: any component declares `useFormInternals()`. */
    readonly formInternals: boolean;
    readonly ledger: boolean;
    readonly rootClaim: boolean;
  } | null;
  /** Host `bindings` names the module reads (signals/computeds/functions). */
  readonly requiredBindings: readonly string[];
  /** Host `props` names the module reads. */
  readonly requiredProps: readonly string[];
  /** True when the module subscribes to `host.propsChanged` (tracked props). */
  readonly requiresPropsChanged: boolean;
  readonly diagnostics: readonly IrDiagnostic[];
  /**
   * The module's admitted STATIC class tokens (deletion prerequisite P-1): the
   * component stylesheet's candidate set. Empty when every class channel is
   * dynamic or the module declares none, which is the pre-P-1 answer for the
   * generated lane and stays byte-neutral.
   */
  readonly classCandidates: readonly string[];
  /**
   * S4-02/S4-03: the phase entry points this emission actually wrote, per
   * component name. Produced by the SAME per-component decisions that wrote the
   * declarations, so a lane that appends call sites or frozen entries checks a
   * fact instead of scanning the emitted text (the retired
   * `.includes('function <Name>__mount(')` / `exportsSsrFunction` probes).
   * Empty on a refused module. Return-only build metadata: it never changes the
   * module bytes.
   */
  readonly phases: ReadonlyMap<string, EmittedLeafPhases>;
  /**
   * S4-02: the identifier lexemes of this module's OWN emitted text, with the
   * caller-injected `ssrPropsSource` expression subtracted (that expression is
   * the caller's compiler-owned source, not a name this generation introduced).
   * A downstream stage checks module-scope name collisions by set membership
   * instead of scanning the text and then subtracting the source it injected —
   * the retired post-emit `replaceAll`. Empty on a refused module. Return-only
   * build metadata: it never changes the module bytes.
   */
  readonly ownIdentifierTokens: ReadonlySet<string>;
}

/** Source Vite will finish lowering as ordinary TypeScript in the same ESM. */
export interface LeafModulePreamble {
  readonly text: string;
  readonly lineCount: number;
  readonly segments: readonly EmissionSegment[];
  readonly retainedFunctions: ReadonlySet<string>;
  readonly runtimeBindings: ReadonlyMap<string, unknown>;
  /** Aliases already bound at their authored ESM positions. */
  readonly recipeImports?: ReadonlySet<string>;
}
