import { REACTIVE_KINDS } from '../../semantic-core/scope-resolution-contract.ts';
import { GUARD_FALLTHROUGH } from '../../semantic-core/function-model.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { externalComponentOf } from './emission-context.ts';
import { guardResultName, withGuardLocals } from './guard-local-emission.ts';
import type {
  FunctionModelCondition,
  FunctionModelComponentRef,
  FunctionModelGuardStep,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import {
  declareReads,
  dependencyNames,
  recordFor,
  type Dependency,
} from './emission-dependencies.ts';
import { nextName, push, pushParts } from './emission-text.ts';
import { type EmitState } from './emission-state.ts';

type TestPart = string | { readonly record: LoweredExpressionRecord };

type RegistryArm = readonly [ordinal: number, ref: FunctionModelComponentRef];

interface ConditionTest {
  readonly parts: readonly TestPart[];
  readonly dependencies: readonly Dependency[];
  readonly registryArms?: readonly RegistryArm[];
}

const FIRST_REGISTRY_ARM = GUARD_FALLTHROUGH + 1;

/** The component model also exposes these candidates to all existing graph walks. */
function registryArms(state: EmitState, condition: FunctionModelCondition, tracked: boolean) {
  const firstArmByTarget = new Map<string, number>();
  const arms: RegistryArm[] = [];
  const aliases: string[] = [];
  const externalEntries: string[] = [];
  let ordinal = FIRST_REGISTRY_ARM;
  for (
    let branch: FunctionModelNode | undefined = tracked ? condition.consequent[0] : condition;
    branch !== undefined;
    branch = branch.kind === 'condition' ? branch.alternate?.[0] : undefined
  ) {
    const ref = branch.kind === 'condition' ? branch.consequent[0] : branch;
    if (ref?.kind !== 'component-ref') return null;
    const external = externalComponentOf(state.emission, ref.name);
    const firstArm = external === undefined ? undefined : firstArmByTarget.get(external.identity);
    if (firstArm === undefined) {
      if (external !== undefined) {
        firstArmByTarget.set(external.identity, ordinal);
        externalEntries.push(`${ordinal}: ${external.alias}`);
      }
      arms.push([ordinal, ref]);
    } else {
      aliases.push(`${ordinal}: ${firstArm}`);
    }
    ordinal += 1;
  }
  return { arms, aliases, externalEntries };
}

/** Distinct names can export the same frozen recipe entry from a module. */
function emitEntryIdentitySelector(state: EmitState, entries: readonly string[]): string {
  const targets = nextName(state, 'registryEntries');
  const select = nextName(state, 'canonicalRegistryArm');
  push(state, `const ${targets} = { __proto__: null, ${entries.join(', ')} };`);
  push(state, `function ${select}(arm) {`);
  state.indent += 1;
  push(state, `const entry = ${targets}[arm];`);
  push(state, `if (entry === ${state.helpers.global('undefined')}) return arm;`);
  push(state, `for (let candidate = ${FIRST_REGISTRY_ARM}; candidate < arm; candidate += 1) {`);
  state.indent += 1;
  push(state, `if (${targets}[candidate] === entry) return candidate;`);
  state.indent -= 1;
  push(state, '}');
  push(state, 'return arm;');
  state.indent -= 1;
  push(state, '}');
  return select;
}

/** Emit each candidate builder once in the owning chunk. */
export function emitRegistryDispatch(
  state: EmitState,
  name: string,
  arms: readonly RegistryArm[],
  builderRole: string,
  emit: (builder: string, ref: FunctionModelComponentRef) => void,
): void {
  const entries = arms.map(([ordinal, ref]) => {
    const builder = nextName(state, builderRole);
    emit(builder, ref);
    return `${ordinal}: ${builder}`;
  });
  push(state, `const ${name} = { __proto__: null, ${entries.join(', ')} };`);
}

export function prepareConditionTest(
  state: EmitState,
  condition: FunctionModelCondition,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  track: boolean,
): ConditionTest | null {
  if (condition.guardMatch !== undefined) {
    const { selector, arm } = condition.guardMatch;
    return { parts: [`${guardResultName(selector)}[0] === ${arm}`], dependencies: [] };
  }
  const trackedRegistry = condition.guardSelection?.registryLookup === true;
  if (trackedRegistry || condition.componentCase === 0) {
    const registry = registryArms(state, condition, trackedRegistry);
    const record = recordFor(state, condition.test, records);
    if (registry === null || record === null || !declareReads(state, record)) return null;
    const dependencies = track ? dependencyNames(state, record) : [];
    if (dependencies === null) return null;
    // Both forms use the guard's numbered active arm. The captured form
    // reads the setup local; the tracked form evaluates the authored key.
    const parts: TestPart[] = trackedRegistry
      ? ['((', { record }, `) ?? ${GUARD_FALLTHROUGH})`]
      : ['(((', { record }, `) ?? -1) + ${FIRST_REGISTRY_ARM})`];
    if (registry.aliases.length > 0) {
      const aliasTable = `${nextName(state, 'registryResult')}Aliases`;
      push(state, `const ${aliasTable} = { __proto__: null, ${registry.aliases.join(', ')} };`);
      parts.unshift(`(arm => ${aliasTable}[arm] ?? arm)(`);
      parts.push(')');
    }
    if (registry.externalEntries.length > 1) {
      const select = emitEntryIdentitySelector(state, registry.externalEntries);
      parts.unshift(`${select}(`);
      parts.push(')');
    }
    return { parts, dependencies, registryArms: registry.arms };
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
      if (step.kind === 'break') {
        push(state, 'break;');
        continue;
      }
      if (step.kind === 'block') {
        push(state, '{');
        state.indent += 1;
        if (!emit(step.steps)) return false;
        state.indent -= 1;
        push(state, '}');
        continue;
      }
      const test = recordFor(state, step.test, records);
      if (test === null || !declareReads(state, test) || !reads(test)) return false;
      if (step.kind === 'switch') {
        pushParts(state, ['switch (', { record: test }, ') {'], step.test.span);
        state.indent += 1;
        for (const clause of step.clauses) {
          if (clause.test === null) push(state, 'default:');
          else {
            const label = recordFor(state, clause.test, records);
            if (label === null || !declareReads(state, label) || !reads(label)) return false;
            pushParts(state, ['case (', { record: label }, '):'], clause.test.span);
          }
          state.indent += 1;
          if (!emit(clause.steps)) return false;
          state.indent -= 1;
        }
        state.indent -= 1;
        push(state, '}');
        continue;
      }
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
