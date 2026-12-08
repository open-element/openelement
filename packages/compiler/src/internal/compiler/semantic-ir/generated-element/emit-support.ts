/**
 * The generated-element emitter's small text-stage primitives: the diagnostic
 * shape, the descriptor-root spelling and the refused-module result. Name
 * conflicts and phase presence are structured leaf facts now (S4-02/S4-03), so
 * this module keeps no text probe.
 *
 * Split out of `emit.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type { RootMode } from '@openelement/protocol/part-program';
import type { GeneratedLeafModule } from '../generated-leaf/generate.ts';
import type { IrDiagnostic } from '../types.ts';
import type { GeneratedElementModule } from './emit-contract.ts';

export const IDENTIFIER: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function moduleDiagnostic(file: string, code: string, message: string): IrDiagnostic {
  return {
    severity: 'error',
    code,
    message,
    span: { file, start: 0, end: 0, line: 1, column: 1 },
    origin: 'module',
  };
}

/**
 * The descriptor root's DSD wire spelling, or null for a root that has no host
 * template. `light` (and an absent root, which the shell defaults to `light`)
 * produces no template, so no host wrapper is appended and the light tail stays
 * byte-identical. `D-closed` keeps `shadow-closed` unauthorable, but the
 * mapping is total so a future closed spelling cannot silently fall through to
 * an open template.
 */
export function hostTemplateRoot(root: RootMode | undefined): 'open' | 'closed' | null {
  switch (root) {
    case 'shadow-open':
      return 'open';
    case 'shadow-closed':
      return 'closed';
    case 'light':
    case undefined:
      return null;
  }
}

export function emptyResult(
  leaf: GeneratedLeafModule,
  diagnostics: readonly IrDiagnostic[],
): GeneratedElementModule {
  return {
    module: null,
    phases: leaf.phases,
    ownIdentifierTokens: leaf.ownIdentifierTokens,
    sourceMap: leaf.sourceMap,
    placements: leaf.placements,
    // A refusal returns no module: keep the "non-null exactly when an emitted
    // module carries the factory" invariant rather than echoing leaf metadata.
    rootInstanceFactory: null,
    hostFeatures: null,
    requiredBindings: leaf.requiredBindings,
    requiredProps: leaf.requiredProps,
    requiresPropsChanged: leaf.requiresPropsChanged,
    // A refused module contributes no candidates: the stylesheet must not
    // compile utilities for markup that never shipped.
    classCandidates: [],
    diagnostics,
    leaf: null,
    tail: null,
    ssrHostExport: null,
    lightSsr: false,
  };
}
