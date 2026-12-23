import type {
  FunctionModelAttribute,
  FunctionModelElement,
} from '../../semantic-core/function-model.ts';
import type {
  FunctionExpressionRef,
  FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { dependencyNames, recordFor, type Dependency } from './emission-dependencies.ts';
import type { EmitState } from './emission-state.ts';
import { nextName, push } from './emission-text.ts';

// These IDL values are serialized as child content, never a value attribute.
export function formValue(node: FunctionModelElement): FunctionModelAttribute | undefined {
  if (node.tag === 'select' || node.tag === 'textarea')
    return node.attributes.find((attr) => attr.name.toLowerCase() === 'value');
}

// The selected model can stay constant while the set of matching options
// changes. Use the same dependency selectors as the option writers.
export function optionDependencies(
  state: EmitState,
  node: FunctionModelElement,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): Dependency[] {
  const dependencies: Dependency[] = [];
  function add(expression: FunctionExpressionRef) {
    const record = recordFor(state, expression, records);
    if (record) dependencies.push(...(dependencyNames(state, record) ?? []));
  }
  function visit(child: FunctionModelNode) {
    if (child.kind === 'list') {
      // The mapped collection can change the option set, while expressions in
      // the template can change the value or label of an option that stays.
      add(child.items);
      child.template.forEach(visit);
      return;
    }
    if (child.kind === 'condition') {
      add(child.test);
      child.consequent.forEach(visit);
      child.alternate?.forEach(visit);
      return;
    }
    if (child.kind === 'fragment' || (child.kind === 'element' && child.tag === 'optgroup')) {
      child.children.forEach(visit);
      return;
    }
    if (child.kind !== 'element' || child.tag !== 'option') return;
    const value = child.attributes.find((attr) => attr.name.toLowerCase() === 'value');
    if (value?.kind === 'dynamic') add(value.expression);
    if (!value)
      for (const label of child.children) if (label.kind === 'dynamic-text') add(label.expression);
  }
  const multiple = node.attributes.find((attr) => attr.name.toLowerCase() === 'multiple');
  if (multiple?.kind === 'dynamic') add(multiple.expression);
  node.children.forEach(visit);
  return dependencies;
}

// Install after children exist. On claim compare against the parsed reset
// defaults so an edit made before upgrade survives an unchanged model.
export function emitFormSetter(
  state: EmitState,
  node: FunctionModelElement,
  el: string,
  claim: boolean,
): string {
  const set = nextName(state, 'setFormValue');
  const first = nextName(state, 'first');
  const previous = nextName(state, 'previous');
  push(state, `let ${first} = true, ${previous};`, node.span);
  push(state, `function ${set}(value) {`);
  state.indent++;
  if (node.tag === 'textarea') {
    push(
      state,
      `const text = ${state.helpers.use('displayValue')}(value).replace(/\\r\\n?/g, "\\n");`,
    );
    push(state, `if (!${first} && text === ${previous}) return;`);
    if (claim) {
      push(state, `if (!${first} || ${el}.defaultValue !== text) ${el}.value = text;`);
    } else {
      push(state, `if (${first}) ${el}.defaultValue = text; else ${el}.value = text;`);
    }
    push(state, `${previous} = text;`);
  } else {
    // The caller can replace or mutate an array. Compare the resolved
    // selection, so a refresh only overwrites a draft on a semantic change.
    push(state, 'const selection = { selected: false };');
    push(state, `const options = [...${el}.options];`);
    push(
      state,
      `const selected = new ${state.helpers.global('Set')}(options.filter(option => ${state.helpers.use('selectOptionSelected')}(value, option.value, ${el}.multiple, selection)));`,
    );
    push(
      state,
      `if (!${first} && selected.size === ${previous}.size && [...selected].every(option => ${previous}.has(option))) return;`,
    );
    if (claim) {
      push(
        state,
        `if (!${first} || options.some(option => option.defaultSelected !== selected.has(option))) {`,
      );
      push(state, '  options.forEach(option => { option.selected = selected.has(option); });');
      push(state, '}');
    } else {
      push(
        state,
        `options.forEach(option => { if (${first}) option.defaultSelected = selected.has(option); else option.selected = selected.has(option); });`,
      );
    }
    push(state, `${previous} = selected;`);
  }
  push(state, `${first} = false;`);
  state.indent--;
  push(state, '}');
  return set;
}
