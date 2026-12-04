import { REACTIVE_KINDS } from '../../semantic-core/scope-resolution-contract.ts';
import { GUARD_FALLTHROUGH } from '../../semantic-core/function-model.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { externalComponentOf } from './emission-context.ts';
import { guardResultName, withGuardLocals } from './guard-local-emission.ts';
import type {
  FunctionModelCondition,
  FunctionModelGuardStep,
} from '../../semantic-core/function-frontend.ts';
import {
  declareReads,
  dependencyNames,
  recordFor,
  push,
  pushParts,
  type Dependency,
  type EmitState,
} from './emission.ts';

type TestPart = string | { readonly record: LoweredExpressionRecord };

function registryAliases(state: EmitState, condition: FunctionModelCondition): string[] {
  const firstArmByTarget = new Map<string, number>();
  const aliases: string[] = [];
  let arm = GUARD_FALLTHROUGH + 1;
  for (
    let branch = condition.consequent[0];
    branch !== undefined;
    branch = branch.kind === 'condition' ? branch.alternate?.[0] : undefined
  ) {
    const ref = branch.kind === 'condition' ? branch.consequent[0] : branch;
    if (ref?.kind === 'component-ref') {
      const target = externalComponentOf(state.component, ref.name);
      if (target !== undefined) {
        const firstArm = firstArmByTarget.get(target.identity);
        if (firstArm === undefined) firstArmByTarget.set(target.identity, arm);
        else aliases.push(`${arm}: ${firstArm}`);
      }
    }
    arm += 1;
  }
  return aliases;
}

export function prepareConditionTest(
  state: EmitState,
  condition: FunctionModelCondition,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  track: boolean,
): { parts: readonly TestPart[]; dependencies: readonly Dependency[] } | null {
  if (condition.guardMatch !== undefined) {
    const { selector, arm } = condition.guardMatch;
    return { parts: [`${guardResultName(selector)}[0] === ${arm}`], dependencies: [] };
  }
  if (condition.guardSelection?.registryLookup === true) {
    const record = recordFor(state, condition.test, records);
    if (record === null || !declareReads(state, record)) return null;
    const dependencies = track ? dependencyNames(state, record) : [];
    if (dependencies === null) return null;
    const result = guardResultName(condition.guardSelection.selector);
    push(state, `let ${result};`);
    const aliases = registryAliases(state, condition);
    const aliasTable = `${result}Aliases`;
    if (aliases.length > 0) {
      push(state, `const ${aliasTable} = { __proto__: null, ${aliases.join(', ')} };`);
    }
    const select =
      aliases.length === 0
        ? ')[0]'
        : `, ${result}[0] = ${aliasTable}[${result}[0]] ?? ${result}[0])`;
    return {
      parts: [`(${result} = [(`, { record }, `) ?? ${GUARD_FALLTHROUGH}]${select}`],
      dependencies,
    };
  }
  if (condition.guardSelection !== undefined) {
    return prepareGuardSelection(state, condition.guardSelection, records, track);
  }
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
  if (condition.componentCase !== undefined) parts.push(` === ${condition.componentCase}`);
  return { parts, dependencies };
}

function prepareGuardSelection(
  state: EmitState,
  selection: NonNullable<FunctionModelCondition['guardSelection']>,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  track: boolean,
): { parts: readonly TestPart[]; dependencies: readonly Dependency[] } | null {
  const result = guardResultName(selection.selector);
  const choose = `${result}Choose`;
  const dependencies: Dependency[] = [];
  const reads = (record: LoweredExpressionRecord, fromGuardLocal = false): boolean => {
    if (!track) return true;
    const found = dependencyNames(
      state,
      fromGuardLocal
        ? {
            ...record,
            dependencies: record.reads
              .filter(({ value }) => REACTIVE_KINDS.has(value))
              .map(({ binding }) => binding),
          }
        : record,
    );
    if (found === null) return false;
    dependencies.push(...found);
    return true;
  };

  function emit(steps: readonly FunctionModelGuardStep[], start = 0): boolean {
    for (let index = start; index < steps.length; index += 1) {
      const step = steps[index]!;
      if (step.kind === 'locals') {
        return withGuardLocals(state, step.locals, records, () => {
          for (const local of step.locals) {
            const record = recordFor(state, local.initializer, records);
            if (record === null || !reads(record, true)) return false;
          }
          return emit(steps, index + 1);
        });
      }
      if (step.kind === 'select') {
        push(
          state,
          `return [${[step.arm, ...step.captures.map((binding) => binding.name)].join(', ')}];`,
        );
        continue;
      }
      const test = recordFor(state, step.test, records);
      if (test === null || !declareReads(state, test) || !reads(test)) return false;
      pushParts(state, ['if (', { record: test }, ') {'], step.test.span);
      state.indent += 1;
      if (!emit(step.then)) return false;
      state.indent -= 1;
      if (step.otherwise.length > 0) {
        push(state, '} else {');
        state.indent += 1;
        if (!emit(step.otherwise)) return false;
        state.indent -= 1;
      }
      push(state, '}');
    }
    return true;
  }

  push(state, `let ${result};`);
  push(state, `function ${choose}() {`);
  state.indent += 1;
  if (!emit(selection.steps)) return null;
  // Every fallthrough reaches the same false arm, even if it ran declarations
  // and nested tests before reaching this return.
  push(state, `return [${GUARD_FALLTHROUGH}];`);
  state.indent -= 1;
  push(state, '}');
  return { parts: [`(${result} = ${choose}())[0]`], dependencies };
}
