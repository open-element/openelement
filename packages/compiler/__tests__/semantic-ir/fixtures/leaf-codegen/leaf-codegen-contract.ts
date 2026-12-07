/**
 * The compiler-private leaf-codegen prototype's result and emission state.
 *
 * Split out of `generate.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import {
  STREAM_FRAME_FORBIDDEN_TAGS,
  STREAM_FRAME_URL_ATTRIBUTES,
} from '@openelement/protocol/stream-frame-policy';
import type { IrDiagnostic } from '../../../../src/internal/compiler/semantic-ir/types.ts';

/**
 * The generated artifact. `body` is executable in a `new Function` scope.
 *
 * `requiredValues` is the host contract for this prototype: resources are not
 * evaluated here (M03 is absent), so the host must supply every top-level
 * binding the artifact reads. `mount` and `update` validate the object and throw
 * `OEIR_LEAF_MISSING_VALUE` / `OEIR_LEAF_INVALID_VALUES` errors at runtime when
 * the contract is broken.
 */
export interface LeafRecipe {
  /** Function declarations without `export`, safe to evaluate directly. */
  readonly body: string;
  /** The same declarations as an ESM module. */
  readonly module: string;
  /** IR ids of dynamic text nodes refreshed by `update`. */
  readonly trackedTextIds: readonly string[];
  /**
   * IR ids of dynamic text nodes evaluated once where they are created: at
   * mount for top-level nodes, at branch build time for nodes inside a
   * condition branch (a rebuilt branch evaluates its snapshots again).
   */
  readonly snapshotTextIds: readonly string[];
  /** Top-level host-value binding names every `mount`/`update` must provide. */
  readonly requiredValues: readonly string[];
}

export interface LeafCodegenResult {
  readonly recipe: LeafRecipe | null;
  readonly diagnostics: readonly IrDiagnostic[];
}

export interface EmitState {
  readonly mountLines: string[];
  readonly renderLines: string[];
  readonly disposeLines: string[];
  /** Multi-line inner function declarations, already indented for mount scope. */
  readonly helpers: string[];
  readonly topLevelVars: string[];
  readonly mountBindings: Set<string>;
  readonly renderBindings: Set<string>;
  /** Every top-level binding name the artifact reads (the host contract). */
  readonly requiredValues: Set<string>;
  readonly trackedTextIds: string[];
  readonly snapshotTextIds: string[];
  readonly diagnostics: IrDiagnostic[];
  /** Shared across branch sub-states so generated variable names stay unique. */
  readonly counter: { value: number };
  /** When set, top-level nodes are collected into this array instead of appended. */
  readonly topLevelSink: string | null;
  /** Branch builders cannot host another condition's selector. */
  readonly allowCondition: boolean;
}

/** The `__oe_` namespace is generated-code-owned; authored names may not enter it. */
export const INTERNAL_IDENTIFIER_PREFIX = '__oe_';
export const TAG_PATTERN: RegExp = /^[a-z][a-z0-9-]*$/;
export const ATTRIBUTE_PATTERN: RegExp = /^[A-Za-z_:][A-Za-z0-9_:.-]*$/;
export const IDENTIFIER_PATTERN: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** Names valid as a `let` binding in strict mode but not in an ESM module. */
export const MODULE_RESERVED_BINDINGS: ReadonlySet<string> = new Set(['await']);
export const URL_ATTRIBUTES: ReadonlySet<string> = new Set(STREAM_FRAME_URL_ATTRIBUTES);
export const FORBIDDEN_TAGS: ReadonlySet<string> = new Set(STREAM_FRAME_FORBIDDEN_TAGS);

export const BINDING_PROBE_CACHE: Map<string, boolean> = new Map<string, boolean>();
