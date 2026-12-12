/**
 * The lowered-expression dependency machinery: record resolution, read
 * declaration, dependency naming and subscription emission.
 *
 * Split out of `emission.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import { PROPS_RECORD_NAME } from '../../semantic-core/props-parameter.ts';
import type {
  FunctionExpressionRef,
  FunctionModelAttribute,
} from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { BindingId, ResolvedRead } from '../../semantic-core/scope-resolution.ts';
import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import type { EmitState } from './emission-state.ts';
import {
  ATTRIBUTE_PATTERN,
  ERROR_REPORT_PROPERTY,
  IDENTIFIER_PATTERN,
  INTERNAL_PREFIX,
  MOUNT_HOST,
  RECIPE_REFERENCE_CALLEE,
} from './emission-names.ts';
import { type SpanLike, diag, nextName, push } from './emission-text.ts';
import { moduleUsesErrorBoundary } from './emission-features.ts';
import { COMPONENT_PROP_ATTRIBUTE_CHANNELS } from './attribute-channels.ts';

export const PROP_WRITE_BINDING: string = `${INTERNAL_PREFIX}bindPropWrites`;

/** Shared by client phases. The legacy branch keeps the original subscription order. */
export const PROP_WRITE_BINDING_HELPER: readonly string[] = [
  `function ${PROP_WRITE_BINDING}(host, scope, fields, refresh, orderedSources) {`,
  '  const channel = host.propDepsFor;',
  '  if (channel !== undefined) {',
  '    const sources = fields === null ? host.propDeps : channel.select(fields);',
  '    channel.bind(scope, orderedSources === undefined ? sources : [...sources, ...orderedSources.flatMap((source) => source === null ? [] : [source[0]])], refresh);',
  '    return;',
  '  }',
  '  for (const source of orderedSources ?? [null]) {',
  '    if (source === null) {',
  '      for (const propDep of host.propDeps) bindSignalWrites(scope, propDep, "props", refresh);',
  '    } else bindSignalWrites(scope, source[0], source[1], refresh);',
  '  }',
  '}',
  '',
] as const;

export function recordFor(
  state: EmitState,
  ref: FunctionExpressionRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): LoweredExpressionRecord | null {
  const record = records.get(ref.id);
  if (record === undefined) {
    diag(state, 'OEIR_LEAF_MISSING_EXPRESSION', `expression ${ref.id} is not in the registry`, {
      file: '',
      start: 0,
      end: 0,
      line: 1,
      column: 1,
    });
    return null;
  }
  // M06b1a-2 boundary: only a direct component-local JSX initializer becomes a
  // reusable recipe. A JSX value lowered inside an arbitrary expression keeps
  // its `__oe_recipe_ref(...)` placeholder, which has no generated definition
  // and no insertion site; emitting it would produce a module that cannot run.
  if (record.lowered.includes(RECIPE_REFERENCE_CALLEE)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_RECIPE',
      'a JSX value inside an expression lowers to a recipe reference, but this slice only ' +
        'admits direct component-local JSX initializers (`const x = <div/>;` + `{x}`); ' +
        'move the JSX to a direct initializer or keep it as a JSX child',
      ref.span,
    );
    return null;
  }
  return record;
}

/** Mount, claim and SSR read the same required values before evaluating the body. */
export function emitHostBindings(state: EmitState, prologue: string[]): void {
  if (state.requiredBindings.size === 0) return;
  prologue.push(
    `  const ${INTERNAL_PREFIX}requireBinding = (name) => { const value = ${MOUNT_HOST}.bindings[name]; if (value === ${state.helpers.global('undefined')}) throw new ${state.helpers.global('Error')}("OEIR_LEAF_MISSING_VALUE: " + name); return value; };`,
  );
  for (const binding of [...state.requiredBindings].sort()) {
    prologue.push(
      `  const ${binding} = ${INTERNAL_PREFIX}requireBinding(${JSON.stringify(binding)});`,
    );
  }
}

/** Declare the host bindings an expression reads (prologue) and validate names. */
export function declareReads(
  state: EmitState,
  record: LoweredExpressionRecord,
  /**
   * Names the ENCLOSING retained setup factory declares as sibling locals
   * (the root's `signal`/`computed` resources). A read of one is a
   * closure capture there, not a host-binding demand: the factory creates the
   * value before the hook closures are recorded, and mount/claim demand the same
   * name through the bindings record in their own `declareReads` calls. An empty
   * set (every non-root component) changes no behaviour.
   */
  localCaptures?: ReadonlySet<string>,
): boolean {
  for (const read of record.reads) {
    if (state.guardLocals?.has(bindingKey(read.binding))) continue;
    if (state.emission.imports.retainedFunctions?.has(bindingKey(read.binding))) continue;
    if (localCaptures?.has(read.name) || localCaptures?.has(read.binding.name)) continue;
    // The enclosing list-entry mapper shadows every same-named outer binding,
    // including `props`. Check the entry binding before the component-props
    // branch: a legal `items.map((props) => …)` read is entry-local, never a
    // component props read.
    if (state.entryNames.has(read.name) || state.entryNames.has(read.binding.name)) {
      continue;
    }
    if (isPropsRead(read, state.propsName)) {
      if (state.propsName === null) {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_PROPS',
          'the leaf slice needs a named props parameter',
          record.authoredSpan,
        );
        return false;
      }
      state.requiredProps.add(state.propsName);
      continue;
    }
    if (state.localResources.has(read.name) || state.hostBindings.has(read.name)) {
      continue;
    }
    // A reusable JSX value is a recipe, not a readable value: it only appears
    // as a `{name}` JSX child (an insertion site), never inside an expression.
    // The enclosing-builder check above wins first, so a list mapper parameter
    // shadowing the component-local name stays an entry read.
    if (state.recipeNames.has(read.name)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_RECIPE',
        `'${read.name}' is a reusable JSX value; it can only be projected with {${read.name}} in JSX child position, not read as an expression value`,
        record.authoredSpan,
      );
      return false;
    }
    if (!IDENTIFIER_PATTERN.test(read.name) || read.name.startsWith(INTERNAL_PREFIX)) {
      diag(
        state,
        'OEIR_LEAF_INVALID_BINDING',
        `binding '${read.name}' is not a usable identifier`,
        record.authoredSpan,
      );
      return false;
    }
    // A read of a STATIC MODULE IMPORT is a direct reference: the generated
    // module re-emits the import at the same graph position, so the value needs
    // no host binding and no shell channel. The resource checks below stay
    // first: a component-local declaration shadows the import.
    const { byLocal, used } = state.emission.imports;
    if (byLocal.has(read.name)) {
      if (!used.has(read.name)) used.set(read.name, read.span);
      continue;
    }
    const resource = state.component.resources.find((candidate) => candidate.name === read.name);
    if (resource !== undefined && resource.kind === 'ref') {
      // `16b-REF`: the handle is a component-local compiler-owned value, so a
      // read of it is a closure capture (never a host binding). Reading it in a
      // TRACKED slot is a different question: `current` is not a reactive
      // source, so the frontend admits the handle only in a `ref` attribute
      // expression and the read never reaches a refresh subscription.
      state.localResources.add(read.name);
      continue;
    }
    if (resource !== undefined && resource.kind === 'context') {
      // `16b-CTX`: the consumer is a component-local compiler-owned Signal. A
      // read of the DECLARATION (the signal object) is a closure capture; a
      // tracked slot reads `.value` through the ordinary signal protocol, and
      // `dependencyNames` turns that into the lane's standard subscription.
      state.localResources.add(read.name);
      continue;
    }
    if (resource !== undefined && resource.kind !== 'local') {
      state.hostBindings.add(read.name);
      state.requiredBindings.add(read.name);
      continue;
    }
    if (resource !== undefined && resource.kind === 'local') {
      state.localResources.add(read.name);
      continue;
    }
    // Builtin/global reads (undefined, Math, ...) are referenced directly; every
    // other name must come from the host binding record.
    if (
      read.value === 'plain' &&
      read.binding.name === read.name &&
      read.binding.scope.path === 'global'
    ) {
      continue;
    }
    state.hostBindings.add(read.name);
    state.requiredBindings.add(read.name);
  }
  return true;
}

/**
 * Whether one read is a read of the component's props record: the NAMED props
 * parameter, or one member of a DESTRUCTURED parameter (A18-06 / #1820: such a
 * read resolves to `propMember` and lowers to `props.<member>`, so it must
 * refresh through the host `propsChanged`/`propDeps` channels exactly like a
 * named-record read rather than become a host binding).
 *
 * The named branch reads the AUTHORED parameter name (`state.propsName` /
 * `component.propsParam`) rather than the literal record spelling: the grammar
 * admits any identifier as the named props parameter, and classifying by the
 * literal made every read of a parameter not spelled `props` a host-binding
 * demand — which emits `const <name> = __oe_requireBinding("<name>")` beside
 * the mount prologue's `const <name> = __oe_props` and produces an invalid
 * module. A parameter spelled `props` keeps exactly today's classification.
 *
 * `null` (a component with no named props record) falls back to the
 * compiler-owned record name, which is what keeps `declareReads`'s
 * `OEIR_LEAF_UNSUPPORTED_PROPS` refusal reachable: a read of a binding named
 * like the compiler-owned record is a props read with no parameter to alias.
 */
export function isPropsRead(
  read:
    | ResolvedRead
    | { readonly name: string; readonly binding: BindingId; readonly propMember?: string },
  propsName: string | null,
): boolean {
  if (read.propMember !== undefined) return true;
  const record = propsName ?? PROPS_RECORD_NAME;
  return read.name === record || read.binding.name === record;
}

export interface Dependency {
  readonly name: string;
  /** Props reads resolve through the host selector and legacy channel. */
  readonly fromProps: boolean;
  /** Known members, or null for an access to the whole props record. */
  readonly propKeys?: readonly string[] | null;
  /**
   * `16b-CTX`: a read of a component-local compiler-owned Signal (a `useContext`
   * consumer). It needs a real write subscription like any other dependency but
   * NO host-binding declaration — the retained setup factory already emitted the
   * `const`. Without this the consumer would be misreported as an unbound host
   * binding and the module would be refused.
   */
  readonly local: boolean;
}

export function dependencyNames(
  state: EmitState,
  record: LoweredExpressionRecord,
  includeKeyProps = false,
): readonly Dependency[] | null {
  const byKey = new Map(record.reads.map((read) => [bindingKey(read.binding), read]));
  const names: Dependency[] = [];
  let propKeys: Set<string> | null = new Set<string>();
  // A prop-driven list used to re-read every key on any prop write. Preserve
  // the key's outer props reads when narrowing that already-live list.
  const ids = includeKeyProps
    ? record.reads
        .filter((read) => isPropsRead(read, state.propsName))
        .map(({ binding }) => binding)
    : record.dependencies;
  for (const id of ids) {
    const read = byKey.get(bindingKey(id));
    if (read === undefined) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_BINDING',
        `tracked expression ${record.id} has a dependency outside its reads`,
        record.authoredSpan,
      );
      return null;
    }
    // A read bound by the enclosing mapper parameter is entry-local: the entry
    // `update(next)` re-binds the parameter, so it is not a host/props
    // subscription (B2: `props` as a mapper name must not become fromProps).
    if (state.entryNames.has(read.name) || state.entryNames.has(read.binding.name)) {
      continue;
    }
    const fromProps = isPropsRead(read, state.propsName);
    // `16b-CTX`: a consumer is a component-local setup value, so it is neither a
    // props read nor a host binding. It still refreshes through the ordinary
    // `bindSignalWrites` subscription below — the signal protocol is the same
    // one every other dependency uses.
    //
    // ADR-0183 D-4, SSR only: the element-root producer CREATES the root's own
    // `signal`/`computed` resources (`elementRootBinding`, set by
    // `emitDynamicSsrFunction`). A dependency on one is a closure capture over
    // that local, never a host-binding demand — demanding it would emit
    // `const x = __oe_requireBinding("x")` next to the local
    // `const x = signal(...)` and produce an invalid module. The retained mount
    // and claim bodies never set this flag: they alias the retained
    // `createInstance` record and legitimately demand the same name through the
    // bindings record.
    //
    // A18-06 increment B extends the SAME rule to a cross-module recipe child:
    // its own resources are created inside its own mount/claim/SSR phase
    // (`projectionOwnState`), so a tracked slot's read is a closure capture
    // over the emitted local and subscribes to it through the projection scope
    // the parent owns. The child therefore owns its subscriptions without a
    // setup record any consumer could retain.
    const elementRootLocal =
      (state.elementRootBinding === true || state.projectionOwnState === true) &&
      state.localResources.has(read.name);
    const local =
      elementRootLocal ||
      state.component.resources.some(
        (resource) => resource.kind === 'context' && resource.name === read.name,
      );
    if (local) {
      // Already a declared local (the setup factory emitted it); nothing to add.
    } else if (fromProps) {
      // Per-read props refresh: the leaf contract supplies a `propsChanged`
      // signal (the M04 tracked-props record's version channel analogue). The
      // per-read getter semantics are M06's contract; the leaf slice only
      // proves the refresh plumbing.
      state.requiresPropsChanged = true;
    } else if (!state.hostBindings.has(read.name)) {
      state.hostBindings.add(read.name);
      state.requiredBindings.add(read.name);
    }
    if (fromProps) {
      if (!names.some((entry) => entry.fromProps)) {
        // Both this slot and merged subscription groups deduplicate by name.
        // The emitted record is distinct from an authored signal named props.
        names.push({ name: state.propsName ?? PROPS_RECORD_NAME, fromProps: true, local });
      }
      const fields = read.propMember === undefined ? read.propMembers : [read.propMember];
      if (fields == null) propKeys = null;
      else for (const field of fields) propKeys?.add(field);
    } else if (!names.some((entry) => entry.name === read.name)) {
      names.push({ name: read.name, fromProps: false, local });
    }
  }
  const propsIndex = names.findIndex((entry) => entry.fromProps);
  if (propsIndex !== -1) {
    names[propsIndex] = {
      ...names[propsIndex]!,
      propKeys: propKeys === null ? null : [...propKeys],
    };
  }
  return names;
}

/**
 * Subscribe one generated refresh closure to the signals a slot's expression
 * reads. Props reads refresh through the mount host's `propDeps` (the defining
 * scope's signals: `host.propsChanged` for a root instance, the parent bindings
 * behind the passed prop expressions for a component-reference instance); every
 * other read binds its named host binding directly.
 */
export function emitDependencySubscriptions(
  state: EmitState,
  dependencies: readonly Dependency[],
  refreshVar: string,
  anchor: SpanLike,
  options?: {
    /**
     * Condition refreshes interpret their first argument as `force`. The signal
     * subscription callback receives the signal VALUE (`bindSignalWrites` calls
     * `fn(value)`), and the generated element root's `propsChanged` channel is a
     * monotonically increasing number: passing it through would make every
     * props write look like an explicit force and rebuild the branch even when
     * the condition test is unchanged. Subscribe through `() => refresh()` for
     * condition collectors; entry/list collectors keep their explicit
     * `refresh(true)` calls.
     */
    readonly ignoreSignalValue?: boolean;
    readonly scope?: string;
    /** A spread refresh rebuilds one snapshot for a batch of direct writes. */
    readonly combineDirect?: boolean;
  },
): void {
  if (dependencies.length === 0) return;
  const scope = options?.scope ?? state.scopeVar;
  const handler = options?.ignoreSignalValue === true ? `() => ${refreshVar}()` : refreshVar;
  // `16b-EB`: a module that registers an `onError` handler submits its refresh
  // closures through the executor's existing `guardUpdate` (the ONE
  // update-phase isolation contract: a throw is reported to the sink and never
  // rethrown, so the subscription stays live for the next write). The sink is
  // the shell's compiler-private reporter, read off the host record HERE, at
  // subscribe time, so a refresh registered before the handler still reaches it
  // (the reporter re-reads the live list at dispatch time).
  //
  // A module WITHOUT the intrinsic keeps the exact two-name call: `bindSignalWrites`
  // is handed the bare refresh, which is byte-identical to the pre-`16b-EB`
  // output and allocates no wrapper. The predicate reads the SAME module-wide
  // fact that forwards the sink through the host literals, so a new emission
  // site cannot forget the guard.
  const guarded = moduleUsesErrorBoundary(state)
    ? `${state.helpers.use('guardUpdate')}(${handler}, ${state.hostVar}.${ERROR_REPORT_PROPERTY})`
    : handler;
  const propKeys = new Set<string>();
  const ordered = new Map<string, Dependency>();
  let readsProps = false;
  let readsWholeRecord = false;
  for (const dependency of dependencies) {
    if (!ordered.has(dependency.name)) ordered.set(dependency.name, dependency);
    if (dependency.fromProps) {
      readsProps = true;
      if (dependency.propKeys == null) readsWholeRecord = true;
      else for (const key of dependency.propKeys) propKeys.add(key);
    }
  }
  if (readsProps) {
    state.usesPropSelector = true;
    state.helpers.needsPropWriteBinding = true;
    const fields = readsWholeRecord ? 'null' : JSON.stringify([...propKeys]);
    // A null source marks the props subscription's slot in the legacy order.
    const direct =
      ordered.size === 1
        ? ''
        : `, [${[...ordered.values()]
            .map(({ name, fromProps }) =>
              fromProps ? 'null' : `[${name}, ${JSON.stringify(name)}]`,
            )
            .join(', ')}]`;
    push(
      state,
      `${PROP_WRITE_BINDING}(${state.hostVar}, ${scope}, ${fields}, ${guarded}${direct});`,
      anchor,
    );
    return;
  }
  if (options?.combineDirect && ordered.size > 1) {
    const group = nextName(state, 'spreadSources');
    const reads = [...ordered.keys()].map((name) => `${name}.value`);
    push(
      state,
      `const ${group} = ${state.helpers.use('computed')}(() => [${reads.join(', ')}]);`,
      anchor,
    );
    push(
      state,
      `${state.helpers.use('bindSignalWrites')}(${scope}, ${group}, "component spread", ${guarded});`,
      anchor,
    );
    return;
  }
  for (const { name } of ordered.values()) {
    push(
      state,
      `${state.helpers.use('bindSignalWrites')}(${scope}, ${name}, ${JSON.stringify(name)}, ${guarded});`,
      anchor,
    );
  }
}

/** Validate one prop of a component reference; `key` is consumed before this. */
export function componentPropAdmitted(
  state: EmitState,
  attribute: FunctionModelAttribute,
  componentName: string,
  span: SourceSpan,
): boolean {
  if (attribute.kind === 'static') {
    if (!ATTRIBUTE_PATTERN.test(attribute.name)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
        `prop name '${attribute.name}' on component '<${componentName}>' is invalid`,
        span,
      );
      return false;
    }
    return true;
  }
  if (!COMPONENT_PROP_ATTRIBUTE_CHANNELS.has(attribute.channel)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
      `prop channel '${attribute.channel}' on component '<${componentName}>' is outside the M06b1 slice (class/style/innerHTML/event/ref stay refused)`,
      span,
    );
    return false;
  }
  return true;
}
