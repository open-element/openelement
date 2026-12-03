import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { FunctionModelCondition } from '../../semantic-core/function-frontend.ts';
import {
  declareReads,
  dependencyNames,
  recordFor,
  type Dependency,
  type EmitState,
} from './emission.ts';

type TestPart = string | { readonly record: LoweredExpressionRecord };

export function prepareConditionTest(
  state: EmitState,
  condition: FunctionModelCondition,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  track: boolean,
): { parts: readonly TestPart[]; dependencies: readonly Dependency[] } | null {
  const parts: TestPart[] = [];
  const dependencies: Dependency[] = [];
  for (const test of [condition.test, ...(condition.andTests ?? [])]) {
    const record = recordFor(state, test, records);
    if (record === null || !declareReads(state, record)) return null;
    if (track) {
      const reads = dependencyNames(state, record);
      if (reads === null) return null;
      dependencies.push(...reads);
    }
    if (parts.length > 0) parts.push(') && (');
    parts.push({ record });
  }
  return { parts, dependencies };
}
