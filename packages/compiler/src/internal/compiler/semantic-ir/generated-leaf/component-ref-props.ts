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
  emitDependencySubscriptions,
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
  /** A spread snapshot refresh bound to the mounted/adopted child range. */
  readonly activate?: (scope: string) => void;
  readonly retainedSpread?: {
    readonly entry: string;
    readonly adopt: (record: string) => void;
  };
}

/** Preserve the old union and add a selector for callers that know the field names. */
function childPropHostFields(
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
 * The children value is the caller-owned recipe or SSR renderer. A spread
 * passes the same children channel after assembling the authored operands.
 */
export function emitComponentRefProps(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  hostExpr: string,
  childrenExpr: string | null = null,
  options?: { readonly id?: number; readonly server?: boolean },
): EmittedComponentRefProps | null {
  if (node.spreadProps !== undefined) {
    return emitSpreadProps(
      state,
      node,
      records,
      childrenExpr,
      options?.id ?? state.counter.value++,
      options?.server === true,
    );
  }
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
  const id = options?.id ?? state.counter.value++;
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

/** One normal JSX-initialization evaluation and one replaceable backing record. */
function emitSpreadProps(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  childrenExpr: string | null,
  id: number,
  server: boolean,
): EmittedComponentRefProps | null {
  const span = node.span;
  const props = `${INTERNAL_PREFIX}childProps${id}`;
  const assemble = `${INTERNAL_PREFIX}assembleProps${id}`;
  const current = `${INTERNAL_PREFIX}currentProps${id}`;
  const changed = `${INTERNAL_PREFIX}spreadChanged${id}`;
  const refresh = `${INTERNAL_PREFIX}refreshProps${id}`;
  const retained =
    !server &&
    state.retention?.retainedRefs.has(node) &&
    state.retention.setupBodies.has(node.name);
  const dependencies: Dependency[] = [];

  push(state, `function ${assemble}() {`, span);
  state.indent += 1;
  const assembledProps = `${INTERNAL_PREFIX}spreadSnapshot${id}`;
  push(state, `const ${assembledProps} = {`);
  state.indent += 1;
  for (const operand of node.spreadProps!) {
    if (operand.kind !== 'spread' && operand.name === 'key') continue;
    if (operand.kind !== 'spread' && (operand.name === 'ref' || operand.name === 'children')) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_COMPONENT',
        `'${operand.name}' on '<${node.name}>' requires its own attachment or JSX children channel`,
        operand.span,
      );
      return null;
    }
    if (operand.kind === 'static') {
      push(
        state,
        `[${JSON.stringify(operand.name)}]: ${operand.bare ? 'true' : JSON.stringify(operand.value)},`,
        operand.span,
      );
      continue;
    }
    const record = recordFor(state, operand.expression, records);
    if (record === null || !declareReads(state, record)) return null;
    if (!server) {
      const reads = dependencyNames(state, record);
      if (reads === null) return null;
      dependencies.push(...reads);
    }
    const prefix = operand.kind === 'spread' ? '...(' : `[${JSON.stringify(operand.name)}]: (`;
    pushParts(state, [prefix, { record }, '),'], operand.span);
  }
  if (childrenExpr !== null) push(state, `children: ${childrenExpr},`, span);
  state.indent -= 1;
  push(state, '};');
  // Spread operands still evaluate all own getters. Identity, refs and JSX
  // children are framework-owned channels after normal object assembly.
  push(state, `delete ${assembledProps}.key; delete ${assembledProps}.ref;`);
  if (childrenExpr === null) push(state, `delete ${assembledProps}.children;`);
  push(state, `return ${assembledProps};`);
  state.indent -= 1;
  push(state, '}');

  if (dependencies.length === 0 && !retained) {
    push(state, `const ${props} = ${assemble}();`, span);
    return { propsExpr: props, hostFields: 'propDeps: []' };
  }

  const untracked = state.helpers.use('runUntracked');
  const initial = `${INTERNAL_PREFIX}initialProps${id}`;
  const held = `${INTERNAL_PREFIX}heldProps${id}`;
  const get = `${INTERNAL_PREFIX}getSpreadProps${id}`;
  push(state, `const ${initial} = ${untracked}(${assemble});`, span);
  push(state, `let ${held};`, span);
  push(state, `function ${get}() {`, span);
  state.indent += 1;
  push(state, `if (${held} !== undefined) return ${held};`);
  push(state, `let ${current} = ${initial};`, span);
  push(state, `const ${changed} = ${state.helpers.use('signal')}(0);`, span);
  // The empty target remains extensible. All reported keys/descriptors come
  // from the latest ordinary object, including additions, deletions and order.
  push(state, `const ${props} = new Proxy({}, {`, span);
  state.indent += 1;
  push(state, `get: (_, key) => ${current}[key],`);
  push(state, `has: (_, key) => Reflect.has(${current}, key),`);
  push(state, `ownKeys: () => Reflect.ownKeys(${current}),`);
  push(
    state,
    `getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(${current}, key),`,
  );
  push(state, 'set: () => false, deleteProperty: () => false, defineProperty: () => false,');
  push(state, 'setPrototypeOf: () => false, preventExtensions: () => false,');
  state.indent -= 1;
  push(state, '});');
  push(
    state,
    `return ${held} = { props: ${props}, revision: ${changed}, replace(next) { ${current} = next; ${untracked}(() => { ${changed}.value += 1; }); } };`,
    span,
  );
  state.indent -= 1;
  push(state, '}');
  if (dependencies.length > 0) {
    push(state, `function ${refresh}() { ${get}().replace(${untracked}(${assemble})); }`, span);
  }

  const recordKey = `${INTERNAL_PREFIX}spreadState`;
  return {
    propsExpr: `${get}().props`,
    hostFields: `get propDeps() { return [${get}().revision]; }`,
    ...(dependencies.length > 0
      ? {
          activate: (scope: string) =>
            emitDependencySubscriptions(state, dependencies, refresh, span, {
              scope,
              combineDirect: true,
            }),
        }
      : {}),
    ...(retained
      ? {
          retainedSpread: {
            entry: `${recordKey}: ${get}()`,
            adopt: (record: string) => {
              const previous = `${record}.${recordKey}`;
              push(
                state,
                `if (${held} !== ${previous}) { ${held} = ${previous}; ${held}.replace(${initial}); }`,
                span,
              );
            },
          },
        }
      : {}),
  };
}
