/**
 * The generated-element emitter's small text-stage primitives: the diagnostic
 * shape, the conservative identifier-occurrence and `<Name>__ssr` probes, the
 * descriptor-root spelling and the refused-module result.
 *
 * Split out of `emit.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import ts from 'typescript';
import type { RootMode } from '@openelement/protocol/part-program';
import type { GeneratedLeafModule } from '../generated-leaf/generate.ts';
import type { IrDiagnostic } from '../types.ts';
import type { GeneratedElementModule } from './emit-contract.ts';

export const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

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
 * A conservative whole-token occurrence test: `ProfileElement` must not hide
 * inside `ProfileElementExtra`, but a same-token occurrence in a string or
 * comment is still a fail-closed collision. JavaScript module scope is the
 * only question; text conservatism is the safe direction.
 */
export function identifierOccurs(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`).test(text);
}

/**
 * Does the leaf artifact export `<Name>__ssr`?
 *
 * The leaf generator emits `export function <Name>__ssr(…)` for every component
 * inside its producer slice and no `__ssr` export at all for a shape outside it
 * (its documented "no partial producer" rule: a condition, list, component
 * reference or insertion site yields no producer). The M09-2a host wrapper
 * calls that export, so it must be appended only when the declaration is there;
 * referencing an absent symbol would turn a compile-time fact into a runtime
 * `ReferenceError`. The check reads the leaf text this emitter itself produced,
 * not author input.
 */
export function exportsSsrFunction(leafText: string, componentName: string): boolean {
  const escaped = componentName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`export function ${escaped}__ssr\\s*\\(`).test(leafText);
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

/** The parser check the leaf generator applies to its own artifact. */
export function parsesAsModule(text: string): boolean {
  const source = ts.createSourceFile(
    'generated-element.js',
    text,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  const parseDiagnostics = (source as unknown as { parseDiagnostics?: readonly unknown[] })
    .parseDiagnostics;
  return (parseDiagnostics ?? []).length === 0;
}

export function emptyResult(
  leaf: GeneratedLeafModule,
  diagnostics: readonly IrDiagnostic[],
): GeneratedElementModule {
  return {
    module: null,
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
