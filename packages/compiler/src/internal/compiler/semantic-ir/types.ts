/** Diagnostic records shared by the generated-element and generated-leaf emitters. */
import type { SourceSpan } from '../semantic-core/scope-resolution-contract.ts';

/**
 * Where a diagnostic can be located.
 *
 * - `source`    — points at an authored expression or node; a reader can jump there.
 * - `ir-object` — points at an IR object whose span is the best available anchor.
 * - `module`    — no single authored site exists (missing component, syntax
 *                 failure, module-wide invariant); use the module fallback span
 *                 without presenting it as a source location.
 */
export type IrDiagnosticOrigin = 'source' | 'ir-object' | 'module';

/** A diagnostic produced by a generator. */
export interface IrDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly span: SourceSpan;
  readonly origin: IrDiagnosticOrigin;
  /** The why behind the diagnostic, when a producer separates it from the fix. */
  readonly reason?: string;
  /** The actionable fix, when the producer can name one. */
  readonly fix?: string;
  /** Structured source location matching the span. */
  readonly loc?: { readonly file: string; readonly line: number; readonly column: number };
}
