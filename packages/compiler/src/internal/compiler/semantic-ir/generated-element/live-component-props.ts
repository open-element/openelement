/**
 * ADR-0207 §4/§5 — live component JSX call-site lowering in the generated
 * element and recipe lanes.
 *
 * - Callback props on component references use the in-memory `property` channel
 *   (callbacks/objects/Signals are admitted on the live-to-live boundary).
 * - A reserved call-site `hydrate` attribute on an imported live component is
 *   validated against load/idle/visible/only and removed from the child's props
 *   so it never leaks to the component.
 */
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../semantic-core/compiler-diagnostics.ts';
import {
  COMPONENT_JSX_DIAGNOSTIC,
  isIslandHydrateStrategy,
} from '../../semantic-core/component-jsx.ts';
import type {
  FunctionModelAttribute,
  FunctionModelComponent,
  FunctionModelModule,
  FunctionModelNode,
} from '../../semantic-core/function-model.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';

function hydrateDiagnostic(
  span: SourceSpan,
  reason: string,
  fix: string,
): ElementCompilerDiagnostic {
  return {
    code: COMPONENT_JSX_DIAGNOSTIC.HYDRATE_INVALID,
    message: `${reason}; fix: ${fix}`,
    file: span.file,
    line: span.line,
    character: span.column,
    start: span.start,
    end: span.end,
    reason,
    fix,
    loc: { file: span.file, line: span.line, column: span.column },
  };
}

function attrValue(
  attribute: FunctionModelAttribute,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): { value: string | null; invalidText: string } {
  if (attribute.kind === 'static') {
    return { value: attribute.value, invalidText: JSON.stringify(attribute.value) };
  }
  const record = records.get(attribute.expression.id);
  if (record === undefined) return { value: null, invalidText: 'a dynamic expression' };
  const trimmed = record.lowered.trim();
  const literal =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1)
      : trimmed.startsWith('`') && trimmed.endsWith('`')
        ? trimmed.slice(1, -1)
        : null;
  return { value: literal, invalidText: trimmed };
}

function rewriteAttribute(attribute: FunctionModelAttribute): FunctionModelAttribute {
  if (
    attribute.kind === 'dynamic' &&
    attribute.channel === 'event' &&
    /^on[A-Z]/.test(attribute.name)
  ) {
    return { ...attribute, channel: 'property' };
  }
  return attribute;
}

function rewriteNode(
  node: FunctionModelNode,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  external: ReadonlySet<string>,
): FunctionModelNode {
  if (node.kind === 'component-ref') {
    const props: FunctionModelAttribute[] = [];
    for (const attribute of node.props) {
      if (attribute.name === 'hydrate' && external.has(node.name)) {
        const { value, invalidText } = attrValue(attribute, records);
        if (value === null || !isIslandHydrateStrategy(value)) {
          const reason =
            `the call-site hydrate prop on <${node.name}> must be one of "load", "idle", ` +
            `"visible" or "only", got ${value === null ? invalidText : JSON.stringify(value)}`;
          const fix =
            'write a static literal (`hydrate="load" | "idle" | "visible" | "only"`) or remove the attribute to use the island default';
          throw new CompiledElementError([hydrateDiagnostic(attribute.span, reason, fix)]);
        }
        continue;
      }
      props.push(rewriteAttribute(attribute));
    }
    const spreadProps = node.spreadProps?.map((operand) =>
      operand.kind === 'spread' ? operand : rewriteAttribute(operand),
    );
    return {
      ...node,
      props,
      ...(spreadProps === undefined ? {} : { spreadProps }),
    };
  }
  if (node.kind === 'element' || node.kind === 'fragment') {
    return {
      ...node,
      children: node.children.map((child) => rewriteNode(child, records, external)),
    };
  }
  if (node.kind === 'condition') {
    return {
      ...node,
      consequent: node.consequent.map((child) => rewriteNode(child, records, external)),
      alternate:
        node.alternate === null
          ? null
          : node.alternate.map((child) => rewriteNode(child, records, external)),
    };
  }
  if (node.kind === 'list') {
    return {
      ...node,
      template: node.template.map((child) => rewriteNode(child, records, external)),
    };
  }
  return node;
}

function rewriteComponent(
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  external: ReadonlySet<string>,
): FunctionModelComponent {
  const roots = component.roots.map((node) => rewriteNode(node, records, external));
  const recipes = component.recipes.map((recipe) => ({
    ...recipe,
    target:
      recipe.target.kind === 'fragment'
        ? ({
            ...recipe.target,
            children: recipe.target.children.map((child) => rewriteNode(child, records, external)),
          } as typeof recipe.target)
        : (rewriteNode(recipe.target, records, external) as typeof recipe.target),
  }));
  return { ...component, roots, recipes };
}

/**
 * Rewrite one module model for live-component call-site props. Returns the
 * identical object when nothing changed (byte identity for non-composing
 * modules).
 */
export function rewriteLiveComponentCallProps(
  module: FunctionModelModule,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): FunctionModelModule {
  const localNames = new Set(module.components.map((component) => component.name));
  const external = new Set<string>();
  for (const component of module.components) {
    const collect = (nodes: readonly FunctionModelNode[]): void => {
      for (const node of nodes) {
        if (node.kind === 'component-ref') {
          if (!localNames.has(node.name)) external.add(node.name);
          continue;
        }
        if (node.kind === 'element' || node.kind === 'fragment') collect(node.children);
        else if (node.kind === 'condition') {
          collect(node.consequent);
          if (node.alternate !== null) collect(node.alternate);
        } else if (node.kind === 'list') collect(node.template);
      }
    };
    collect(component.roots);
    for (const recipe of component.recipes) {
      if (recipe.target.kind === 'fragment') collect(recipe.target.children);
      else collect([recipe.target]);
    }
  }
  if (external.size === 0) {
    // Still rewrite local callback props for the live-to-live boundary.
    const changedLocal = module.components.map((component) =>
      rewriteComponent(component, records, external),
    );
    const anyLocal = changedLocal.some(
      (component, index) => component !== module.components[index],
    );
    return anyLocal ? { ...module, components: changedLocal } : module;
  }
  const components = module.components.map((component) =>
    rewriteComponent(component, records, external),
  );
  const changed = components.some((component, index) => component !== module.components[index]);
  return changed ? { ...module, components } : module;
}
