/** The per-read props record of one component reference (extracted seam). */
import {
  type EmitState,
  type SpanLike,
  diag,
  push,
  recordFor,
  declareReads,
  dependencyNames,
  type Dependency,
  pushParts,
  componentPropAdmitted,
  IDENTIFIER_PATTERN,
  INTERNAL_PREFIX,
} from './emission.ts';
import {
  type FunctionModelAttribute,
  type FunctionModelComponentRef,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type IrSpan } from '../types.ts';

/** One emitted component-reference props record. */
export interface EmittedComponentRefProps {
  /** The `__oe_childProps<n>` variable, or `{}` for a prop-less reference. */
  readonly propsExpr: string;
  /** Dependency fields for the generated child host literal. */
  readonly hostFields: string;
}

/** Preserve the old union and add a selector for callers that know the field names. */
export function childPropHostFields(
  state: EmitState,
  host: string,
  memberDependencies: ReadonlyMap<string, readonly Dependency[]>,
): string {
  const direct = new Set<string>();
  let readsParentProps = false;
  const rows: string[] = [];
  for (const [name, dependencies] of memberDependencies) {
    const sources: string[] = [];
    let parent: readonly string[] | null = [];
    for (const dependency of dependencies) {
      if (dependency.fromProps) {
        readsParentProps = true;
        parent = dependency.propKeys ?? null;
      } else {
        direct.add(dependency.name);
        sources.push(dependency.name);
      }
    }
    if (sources.length > 0 || parent === null || parent.length > 0) {
      rows.push(`[${JSON.stringify(name)}, [${sources.join(', ')}], ${JSON.stringify(parent)}]`);
    }
  }
  const coarse = [...direct];
  if (readsParentProps) coarse.push(`...${host}.propDeps`);
  state.usesPropSelector = true;
  const selector = `, propDepsFor: ${host}.propDepsFor?.child([${rows.join(', ')}])`;
  return `propDeps: [${coarse.join(', ')}]${selector}`;
}

/**
 * Emit the per-read props record of one component reference.
 *
 * This helper is the module-local call site's exact shape, extracted for the
 * cross-module call sites so both sides pass the child the same object: a fresh
 * `{ get name() { return <lowered record>; } }` record built at the reference,
 * never a cached value. The returned dependency fields describe the defining-scope sources
 * the child instance refreshes its prop-dependent slots through
 * (`host.propDeps`); it is empty for a static-only reference.
 *
 * The optional `childrenExpr` is the CROSS-MODULE children channel (A18-06):
 * the module-local emitters build their own children-aware record, while the
 * cross-module call sites pass the caller-owned recipe (mount/claim) or its SSR
 * renderer, so both sides hand the child the same `props.children` slot the
 * module-local path hands a same-module child.
 */
export function emitComponentRefProps(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  hostExpr: string,
  childrenExpr: string | null = null,
): EmittedComponentRefProps | null {
  const span: IrSpan = node.span;
  // Pass 1: admit the prop DOM channels. `key` is list identity, consumed by the
  // enclosing list emitter and never a DOM write or a child prop.
  let refused = false;
  const admitted: FunctionModelAttribute[] = [];
  for (const attribute of node.props) {
    if (attribute.name === 'key') continue;
    if (attribute.name === 'children') {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_COMPONENT',
        `'children' on component '<${node.name}>' must be authored as JSX children, not a prop value: it is the recipe projection channel (JSX value model §4.4)`,
        span,
      );
      refused = true;
      continue;
    }
    if (!componentPropAdmitted(state, attribute, node.name, span)) {
      refused = true;
      continue;
    }
    admitted.push(attribute);
  }
  if (refused) return null;

  // Pass 2: resolve the dynamic prop expressions (prologue reads + the defining
  // scope dependencies the child refreshes through) before emitting the record.
  const memberDependencies = new Map<string, readonly Dependency[]>();
  const resolved: Array<
    | { readonly kind: 'static'; readonly name: string; readonly value: string }
    | {
        readonly kind: 'dynamic';
        readonly name: string;
        readonly record: LoweredExpressionRecord;
        readonly span: SpanLike;
      }
  > = [];
  for (const prop of admitted) {
    if (prop.kind === 'static') {
      resolved.push(prop);
      continue;
    }
    const record = recordFor(state, prop.expression, records);
    if (record === null || !declareReads(state, record)) return null;
    const dependencies = dependencyNames(state, record);
    if (dependencies === null) return null;
    memberDependencies.set(prop.name, dependencies);
    resolved.push({ kind: 'dynamic', name: prop.name, record, span: prop.span });
  }
  const id = state.counter.value++;
  const propsVar = `${INTERNAL_PREFIX}childProps${id}`;
  if (resolved.length > 0 || childrenExpr !== null) {
    push(state, `const ${propsVar} = {`, span);
    state.indent += 1;
    if (childrenExpr !== null) push(state, `children: ${childrenExpr},`, span);
    for (const prop of resolved) {
      const key = IDENTIFIER_PATTERN.test(prop.name) ? prop.name : JSON.stringify(prop.name);
      if (prop.kind === 'static') {
        push(state, `${key}: ${JSON.stringify(prop.value)},`);
        continue;
      }
      pushParts(state, [`get ${key}() { return (`, { record: prop.record }, '); },'], prop.span);
    }
    state.indent -= 1;
    push(state, '};');
  }
  return {
    propsExpr: resolved.length > 0 || childrenExpr !== null ? propsVar : '{}',
    hostFields: childPropHostFields(state, hostExpr, memberDependencies),
  };
}
