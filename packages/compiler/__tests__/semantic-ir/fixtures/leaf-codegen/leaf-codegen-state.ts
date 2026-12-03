/**
 * The prototype emitter's state helpers: diagnostic shaping, generated-variable
 * allocation, statement appends and the required-binding probe.
 *
 * Split out of `generate.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type { IrDiagnostic, IrSpan } from '../../../../src/internal/compiler/semantic-ir/types.ts';
import {
  BINDING_PROBE_CACHE,
  IDENTIFIER_PATTERN,
  INTERNAL_IDENTIFIER_PREFIX,
  MODULE_RESERVED_BINDINGS,
} from './leaf-codegen-contract.ts';
import type { EmitState } from './leaf-codegen-contract.ts';

export function error(code: string, message: string, span: IrSpan): IrDiagnostic {
  return { severity: 'error', code, message, span, origin: 'ir-object' };
}

export function nextVar(state: EmitState, prefix: string): string {
  return `${prefix}${state.counter.value++}`;
}

/** Top-level nodes are appended to their parent, or collected by a branch builder. */
export function appendStmt(
  state: EmitState,
  parentVar: string,
  variable: string,
  topLevel: boolean,
): string {
  return topLevel && state.topLevelSink !== null
    ? `${state.topLevelSink}.push(${variable});`
    : `${parentVar}.appendChild(${variable});`;
}

/** Whether `name` can be a `let` binding in strict-mode JavaScript. */
export function isStrictBindingName(name: string): boolean {
  const cached = BINDING_PROBE_CACHE.get(name);
  if (cached !== undefined) return cached;
  let valid = true;
  try {
    // Compilation only: `new Function` parses the body and never runs it.
    new Function(`"use strict"; let ${name} = 1;`);
  } catch {
    valid = false;
  }
  BINDING_PROBE_CACHE.set(name, valid);
  return valid;
}

/**
 * Check one host-value binding name. Authored names are destructured verbatim
 * (this prototype has no expression rewriting), so a name must be a valid
 * strict-mode binding that cannot collide with the generated `__oe_` namespace.
 */
export function collectBindings(
  reads: readonly { readonly name: string }[],
  target: Set<string>,
  span: IrSpan,
  state: EmitState,
): void {
  for (const read of reads) {
    const name = read.name;
    if (name.startsWith(INTERNAL_IDENTIFIER_PREFIX)) {
      state.diagnostics.push(
        error(
          'OEIR_LEAF_RESERVED_BINDING',
          `expression reads '${name}', which collides with the generated artifact's reserved ` +
            `'${INTERNAL_IDENTIFIER_PREFIX}' identifier namespace; rename the binding`,
          span,
        ),
      );
      continue;
    }
    if (!IDENTIFIER_PATTERN.test(name) || MODULE_RESERVED_BINDINGS.has(name)) {
      state.diagnostics.push(
        error(
          'OEIR_LEAF_INVALID_BINDING',
          `expression reads '${name}', which is not a valid JavaScript binding name for the ` +
            'generated artifact; rename the binding',
          span,
        ),
      );
      continue;
    }
    if (!isStrictBindingName(name)) {
      state.diagnostics.push(
        error(
          'OEIR_LEAF_INVALID_BINDING',
          `expression reads '${name}', which is not a valid strict-mode JavaScript binding name ` +
            '(reserved word or restricted identifier); rename the binding',
          span,
        ),
      );
      continue;
    }
    target.add(name);
    state.requiredValues.add(name);
  }
}

export function destructuring(bindings: ReadonlySet<string>): string[] {
  if (bindings.size === 0) return [];
  return [`const { ${[...bindings].sort().join(', ')} } = __oe_current;`];
}
