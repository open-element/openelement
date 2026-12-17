/** The per-read props record of one component reference (extracted seam). */
import { type EmitState } from './emission-state.ts';
import {
  type SpanLike,
  diag,
  push,
  pushParts,
  readsEntryLocal,
  registerRefresh,
} from './emission-text.ts';
import {
  recordFor,
  declareReads,
  dependencyNames,
  type Dependency,
  emitDependencySubscriptions,
  componentPropAdmitted,
} from './emission-dependencies.ts';
import { IDENTIFIER_PATTERN, INTERNAL_PREFIX } from './emission-names.ts';
import {
  type FunctionModelComponent,
  type FunctionModelAttribute,
  type FunctionModelComponentRef,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { localComponentAcceptsReference } from './structure-claimability.ts';

/** Mount and SSR must agree on what a local child can receive and own. */
export function admitLocalComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  target: FunctionModelComponent,
): boolean {
  const span = node.span;
  if (!localComponentAcceptsReference(target, node)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' does not declare a props parameter, but this reference passes props or children`,
      span,
    );
    return false;
  }
  if (
    target.resources.some((resource) => resource.kind === 'signal' || resource.kind === 'computed')
  ) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' owns signal/computed resources; a child instance cannot resolve host bindings without sharing the parent instance (M06b2/M07 own it)`,
      span,
    );
    return false;
  }
  return true;
}

/** Null is a valid absent value. Undefined signals a diagnosed refusal. */
export function resolveComponentChildren(
  state: EmitState,
  node: FunctionModelComponentRef,
  phase: 'mount' | 'claim' | 'ssr',
  projectsChildren: boolean,
): string | null | undefined {
  const id = node.childrenRecipeId;
  if (id === null && !node.forwardsChildren && projectsChildren) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      `component '<${node.name}>' projects props.children but this reference passes no JSX children; every projection needs a children recipe`,
      node.span,
    );
    return undefined;
  }
  const server = phase === 'ssr';
  const recipe = node.forwardsChildren
    ? server
      ? state.ssrChildrenRenderVar
      : state.childrenRecipeVar
    : id === null
      ? null
      : ((server ? state.ssrRecipeVars : state.recipeVars).get(id) ?? null);
  if (id === null || recipe !== null) return recipe;
  const missing =
    phase === 'claim'
      ? 'claim-time recipe'
      : server
        ? 'emitted SSR render function (it is not reachable from any admitted root)'
        : 'emitted recipe (it is not reachable from any admitted root)';
  diag(
    state,
    'OEIR_LEAF_MISSING_RECIPE',
    `children recipe '${id}' of '<${node.name}>' has no ${missing}`,
    node.span,
  );
  return undefined;
}

const CREATE_SPREAD_PROPS = `${INTERNAL_PREFIX}createSpreadProps`;

function registerChildEntryRefresh(state: EmitState, refresh: string): void {
  if (state.claimEntry === null) registerRefresh(state, refresh);
  else state.claimEntry.refreshes.push(refresh);
}

/** One emitted factory per module for every live spread site. */
export const CREATE_SPREAD_PROPS_HELPER: readonly string[] = [
  `function ${CREATE_SPREAD_PROPS}(initial) {`,
  '  let current = initial;',
  '  const revision = signal(0);',
  // The extensible empty target permits live additions/deletions and key order
  // changes. The ordinary assembled object supplies configurable descriptors.
  '  const props = new Proxy({}, {',
  '    get: (_, key) => current[key],',
  '    has: (_, key) => Reflect.has(current, key),',
  '    ownKeys: () => Reflect.ownKeys(current),',
  '    getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(current, key),',
  '    set: () => false, deleteProperty: () => false, defineProperty: () => false,',
  '    setPrototypeOf: () => false, preventExtensions: () => false,',
  '  });',
  '  return { props, revision, replace(next) { current = next; runUntracked(() => { revision.value += 1; }); } };',
  '}',
  '',
] as const;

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
 * Pass 1 of a component reference: admit each prop DOM channel, or refuse.
 * `key` is list identity, consumed by the enclosing list emitter and never a
 * DOM write or a child prop.
 */
export function admitComponentRefProps(
  state: EmitState,
  node: FunctionModelComponentRef,
): readonly FunctionModelAttribute[] | null {
  const span = node.span;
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
  return admitted;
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
  const span = node.span;
  const admitted = admitComponentRefProps(state, node);
  if (admitted === null) return null;

  // Pass 2: resolve the dynamic prop expressions (prologue reads + the defining
  // scope dependencies the child refreshes through) before emitting the record.
  const memberDependencies = new Map<string, readonly Dependency[]>();
  const id = options?.id ?? state.counter.value++;
  const entryRevision = `${INTERNAL_PREFIX}entryPropRevision${id}`;
  let refreshesWithEntry = false;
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
    if (!options?.server && state.listDepth > 0 && readsEntryLocal(state, record)) {
      refreshesWithEntry = true;
      memberDependencies.set(prop.name, [
        ...dependencies,
        { name: entryRevision, fromProps: false, local: true },
      ]);
    } else {
      memberDependencies.set(prop.name, dependencies);
    }
    resolved.push({ kind: 'dynamic', name: prop.name, record, span: prop.span });
  }
  const propsVar = `${INTERNAL_PREFIX}childProps${id}`;
  if (refreshesWithEntry) {
    const refresh = `${INTERNAL_PREFIX}refreshEntryProps${id}`;
    push(state, `const ${entryRevision} = ${state.helpers.use('signal')}(0);`, span);
    push(
      state,
      `function ${refresh}() { ${state.helpers.use('runUntracked')}(() => { ${entryRevision}.value += 1; }); }`,
      span,
    );
    registerChildEntryRefresh(state, refresh);
  }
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
  const refresh = `${INTERNAL_PREFIX}refreshProps${id}`;
  const retained =
    !server &&
    state.retention?.retainedRefs.has(node) &&
    state.retention.setupBodies.has(node.name);
  const dependencies: Dependency[] = [];
  let refreshesWithEntry = false;
  let lastSpread: LoweredExpressionRecord | null = null;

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
      refreshesWithEntry ||= state.listDepth > 0 && readsEntryLocal(state, record);
    }
    if (operand.kind === 'spread') lastSpread = record;
    const prefix = operand.kind === 'spread' ? '...(' : `[${JSON.stringify(operand.name)}]: (`;
    pushParts(state, [prefix, { record }, '),'], operand.span);
  }
  const copiesChildren = node.forwardsChildren === 'copy';
  if (childrenExpr !== null && !copiesChildren) push(state, `children: ${childrenExpr},`, span);
  state.indent -= 1;
  push(state, '};');
  // Spread operands still evaluate all own getters. Identity, refs and JSX
  // children are framework-owned channels after normal object assembly.
  push(state, `delete ${assembledProps}.key; delete ${assembledProps}.ref;`);
  if (childrenExpr === null || copiesChildren) {
    const diagnostic = `${span.file}:${span.line}:${span.column} - OEIR_LEAF_UNSUPPORTED_CHILDREN: '<${node.name}>' can only receive children from JSX children or the enclosing props recipe`;
    if (copiesChildren && childrenExpr !== null && lastSpread !== null) {
      // The frontend proved the last operand is an unmodified props copy.
      // Preserve its key and rebind the recipe to the current connection.
      pushParts(
        state,
        [
          `if (${state.helpers.global('Object')}.hasOwn(`,
          { record: lastSpread },
          `, "children")) { ${assembledProps}.children = ${childrenExpr}; return ${assembledProps}; }`,
        ],
        span,
      );
    }
    push(
      state,
      `if (${state.helpers.global('Object')}.hasOwn(${assembledProps}, "children")) throw new ${state.helpers.global('Error')}(${JSON.stringify(diagnostic)});`,
      span,
    );
  }
  push(state, `return ${assembledProps};`);
  state.indent -= 1;
  push(state, '}');

  if (dependencies.length === 0 && !retained && !refreshesWithEntry) {
    push(state, `const ${props} = ${assemble}();`, span);
    return { propsExpr: props, hostFields: 'propDeps: []' };
  }

  const untracked = state.helpers.use('runUntracked');
  const initial = `${INTERNAL_PREFIX}initialProps${id}`;
  const held = `${INTERNAL_PREFIX}heldProps${id}`;
  const get = `${INTERNAL_PREFIX}getSpreadProps${id}`;
  push(state, `const ${initial} = ${untracked}(${assemble});`, span);
  state.helpers.needsSpreadProps = true;
  state.helpers.use('signal');
  push(state, `let ${held};`, span);
  push(state, `const ${get} = () => (${held} ??= ${CREATE_SPREAD_PROPS}(${initial}));`, span);
  if (dependencies.length > 0 || refreshesWithEntry) {
    push(state, `function ${refresh}() { ${get}().replace(${untracked}(${assemble})); }`, span);
  }
  if (refreshesWithEntry) registerChildEntryRefresh(state, refresh);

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
