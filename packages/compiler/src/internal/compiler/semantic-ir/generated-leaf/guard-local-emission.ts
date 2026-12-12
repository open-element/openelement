import type { FunctionModelBranchLocal } from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import {
  declareReads,
  diag,
  IDENTIFIER_PATTERN,
  INTERNAL_PREFIX,
  pushParts,
  recordFor,
  type EmitState,
} from './emission.ts';

export function guardResultName(selector: number): string {
  return selector < 0
    ? `${INTERNAL_PREFIX}registryResult${-selector}`
    : `${INTERNAL_PREFIX}guardResult${selector}`;
}

/** Emit lexical declarations only in the selected arm's generated body. */
export function withGuardLocals<T>(
  state: EmitState,
  locals: readonly FunctionModelBranchLocal[] | undefined,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  emit: () => T,
): T {
  if (locals === undefined) return emit();
  const enclosing = state.guardLocals;
  const shadowsMath = state.claimShadowsMath;
  state.claimShadowsMath =
    shadowsMath === true || locals.some(({ binding }) => binding.name === 'Math');
  state.guardLocals = new Set([
    ...(enclosing ?? []),
    ...locals.map((local) => bindingKey(local.binding)),
  ]);
  try {
    for (const local of locals) {
      const name = local.binding.name;
      state.helpers.registerBinding(name);
      if (!IDENTIFIER_PATTERN.test(name) || name.startsWith(INTERNAL_PREFIX)) {
        diag(
          state,
          'OEIR_LEAF_INVALID_BINDING',
          `binding '${name}' is not a usable identifier`,
          local.initializer.span,
        );
        continue;
      }
      if (local.guardCapture !== undefined) {
        const { selector, index } = local.guardCapture;
        pushParts(
          state,
          [`const ${name} = ${guardResultName(selector)}[${index + 1}];`],
          local.span,
        );
        continue;
      }
      const record = recordFor(state, local.initializer, records);
      if (record !== null && declareReads(state, record)) {
        const keyword = local.assignments === undefined ? 'const' : 'let';
        pushParts(state, [`${keyword} ${name} = (`, { record }, ');'], local.span);
        for (const assignment of local.assignments ?? []) {
          const write = recordFor(state, assignment, records);
          if (write !== null && declareReads(state, write)) {
            pushParts(state, [{ record: write }, ';'], assignment.span);
          }
        }
      }
    }
    return emit();
  } finally {
    state.guardLocals = enclosing;
    state.claimShadowsMath = shadowsMath;
  }
}
