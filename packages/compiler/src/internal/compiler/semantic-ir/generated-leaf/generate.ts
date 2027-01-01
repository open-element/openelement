/** Coordinate code generation for a validated function-component module. */

import { CREATE_SPREAD_PROPS_HELPER } from './component-ref-props.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { parsesGeneratedModule } from '../../semantic-core/parse-module.ts';
import {
  type CompiledElementSourceMap,
  type EmissionSegment,
  SourceMapSegmentBuilder,
} from '../../semantic-core/source-map.ts';
import { type IrDiagnostic } from '../types.ts';
import {
  type FunctionModelModule,
  type FunctionModelImport,
} from '../../semantic-core/function-frontend.ts';
import { type ExpressionPlacement } from './emission-state.ts';
import {
  type ExternalComponentTarget,
  type LeafEmissionContext,
  type ModuleImportContext,
} from './emission-context.ts';
import {
  CLAIM_SUFFIX,
  INTERNAL_PREFIX,
  MOUNT_HOST,
  MOUNT_SUFFIX,
  SSR_SUFFIX,
  LIST_ENTRY_INDEX,
  LIST_ENTRY_MATCHER,
} from './emission-names.ts';
import { fragmentLineCount, shiftGeneratedLines } from './emission-text.ts';
import { authoredNameCollision, emittedIdentifierTokens } from '../generated-names.ts';
import {
  GENERATED_BODY_GLOBALS,
  GENERATED_LEAF_RUNTIME_SPECIFIER,
  EmissionHelpers,
} from './runtime-imports.ts';
import { analyzeMountGraph } from './instance-mount-cycle.ts';
import {
  moduleUsesContext,
  moduleUsesFormInternals,
  moduleUsesStates,
} from './instance-capabilities.ts';
import { planRetention } from './instance-retention.ts';
import { moduleUsesSharedClaimCursor } from './structure-claimability.ts';
import { collectStaticClassCandidates } from './structure-class-candidates.ts';
import { emitComponent } from './component-emission.ts';
import { CLAIM_ACTIVATION } from './claim-emission.ts';
import { PROP_WRITE_BINDING_HELPER } from './emission-dependencies.ts';
import type {
  EmittedLeafPhases,
  GeneratedLeafModule,
  LeafModulePreamble,
} from './generate-contract.ts';

export type { ExpressionPlacement } from './emission-state.ts';
export type {
  EmittedLeafPhases,
  GeneratedLeafModule,
  LeafModulePreamble,
} from './generate-contract.ts';
export { collectStaticClassCandidates } from './structure-class-candidates.ts';
export { GENERATED_LEAF_RUNTIME_SPECIFIER } from './runtime-imports.ts';

/**
 * Emit the generated leaf module for one M03 `FunctionModelModule`.
 * Deterministic for the same model/registry; unsupported shapes fail closed.
 */
/** The import table of one module, with the used entries recorded during emit. */
function createImportContext(module: FunctionModelModule): ModuleImportContext {
  const byLocal = new Map<string, FunctionModelImport>();
  for (const entry of module.imports ?? []) {
    // A duplicate local spelling is a TypeScript error in the authored module;
    // the first declaration wins here so the emitted text always parses.
    if (!byLocal.has(entry.local)) byLocal.set(entry.local, entry);
  }
  return { byLocal, used: new Map() };
}

/** One re-emitted static import, verbatim in form and specifier. */
function emitAuthoredImport(entry: FunctionModelImport): string {
  const from = JSON.stringify(entry.specifier);
  switch (entry.form) {
    case 'default':
      return `import ${entry.local} from ${from};`;
    case 'namespace':
      return `import * as ${entry.local} from ${from};`;
    default:
      return entry.imported === entry.local
        ? `import { ${entry.local} } from ${from};`
        : `import { ${entry.imported} as ${entry.local} } from ${from};`;
  }
}

export function generateLeafModule(
  module: FunctionModelModule,
  options: {
    readonly authoredSource?: string;
    readonly modulePreamble?: LeafModulePreamble;
    /**
     * T3 / 16b-LC-1 compiler-private root marker: the name of the component
     * whose local setup snapshots become a retained `__oe_rootInstance(owner,
     * host)` factory instead of per-mount/claim evaluation. It is the ROOT
     * component name the generated-element emitter already resolved; it is
     * never author syntax, never a host site fact and never a package export.
     * Omitted (hostless leaf, direct leaf tests) keeps today's bytes exactly,
     * and a root with no setup snapshot also emits no factory.
     */
    readonly rootInstance?: string;
    /**
     * M09-2e / #1803 compiler-private claim-prefix marker, widened by F16: `true`
     * when this module has a DSD template root (every shadow descriptor), so its
     * claimed content can be prefixed with canonical marked stylesheet links —
     * its own declared sheets, and a nested LIGHT child's sheets the runtime
     * lifted into this template. The ROOT claim (either form: the general cursor
     * walk or the M07b directory consumer) then skips exactly that leading
     * marked <link> run — borrowed server DOM, never deleted, re-written or
     * duplicated. A LIGHT root has no template and keeps the pre-slice claim
     * bytes.
     */
    readonly claimStyleLinkPrefix?: boolean;
    /**
     * Compiler-private LIGHT-root marker: `true` when the generated element this
     * module becomes has a LIGHT descriptor root (or an absent root, which the
     * shell defaults to light). The light-root root component then emits a
     * `oe:s:` / `oe:/s:` anchor pair inside each `<slot>` element so the
     * serializer can substitute caller children into exactly that slot without
     * pattern-matching markup.
     *
     * Omitted (hostless leaf modules, shadow roots, every pre-slice caller)
     * emits today's bytes exactly: no anchor, no runtime import.
     */
    readonly lightRoot?: boolean;
    /**
     * The host-resolved cross-module component targets this
     * module's JSX references, keyed by the authored import local (the JSX tag).
     *
     * The generator never discovers a target itself: resolution is the host's
     * capability (a stable module id needs the host's resolver), and the lane
     * hands the finished table down. Omitted (hostless leaves, every
     * pre-cross-module caller) keeps today's bytes exactly: no import row, no
     * call-site branch, and an unimported tag keeps the `OEIR_LEAF_UNKNOWN_COMPONENT`
     * refusal.
     */
    readonly externalComponents?: ReadonlyMap<string, ExternalComponentTarget>;
    /**
     * An imported entry inherits its caller's namespace and shares a claim
     * cursor with its wrapper, even if it composes no other component.
     */
    readonly recipeModule?: boolean;
    /**
     * A18-06: emit the CROSS-MODULE side of the `children` channel. The recipe
     * lane is the only caller: its module receives caller-owned children
     * recipes, so a `{props.children}` claim must hand the caller-owned recipe
     * claim its own live cursor position (the caller's recipe closure walks THIS
     * module's DOM range), and the exported `ssr` wrapper must read the caller's
     * renderer from `props.children` instead of failing closed. The
     * generated-element lane omits it: an island root has no caller, and its
     * pre-existing bytes stay identical.
     */
    readonly crossModuleChildren?: boolean;
    /**
     * A18-06 increment B: this module is a CROSS-MODULE recipe child. Every
     * component's own `signal`/`computed`/`local`/`ref` resources become
     * PER-PROJECTION values created by its own mount/claim body and by the SSR
     * producer, instead of being demanded from a host `bindings` record. No
     * setup member is added to the frozen entry: the projection scope the parent
     * hands the phase calls owns the subscriptions.
     */
    readonly projectionOwnState?: boolean;
    /**
     * Compiler-private element marker: the expression the ELEMENT ROOT
     * component's `<Name>__ssr` producer binds its props parameter to instead
     * of the raw caller record. The generated-element lane supplies it when no
     * other carrier resolves the declared rows before that producer is called.
     * Omitted (every other caller) keeps today's bytes exactly.
     */
    readonly ssrPropsSource?: string;
    /** Skip the leaf parse self-check when an outer emitter parses the assembled module. */
    readonly deferArtifactParseCheck?: boolean;
    /** Omit `<Name>__ssr` (and SSR-only runtime imports) for client-only bundles. */
    readonly omitSsr?: boolean;
    /** Omit authored file/line/column origins from shipped claim/mount code. */
    readonly omitClaimOrigins?: boolean;
    /**
     * Authored non-CSS side-effect import statements emitted verbatim in the
     * module header before the runtime import (standalone `defineElement`
     * modules preserve module side effects such as polyfills). Omitted keeps
     * today's bytes exactly.
     */
    readonly sideEffectImports?: readonly string[];
  } = {},
): GeneratedLeafModule {
  const requiredBindings = new Set<string>();
  const requiredProps = new Set<string>();
  const placements: ExpressionPlacement[] = [];
  let requiresPropsChanged = false;

  // No emitted module means no declarations or class candidates. Keep the
  // binding requirements and placements collected before the refusal.
  function refusedModule(errors: readonly IrDiagnostic[]): GeneratedLeafModule {
    return {
      module: null,
      phases: new Map(),
      ownIdentifierTokens: new Set<string>(),
      sourceMap: null,
      placements: [...placements],
      rootInstanceFactory: null,
      hostFeatures: null,
      classCandidates: [],
      requiredBindings: [...requiredBindings].sort(),
      requiredProps: [...requiredProps].sort(),
      requiresPropsChanged,
      diagnostics: errors,
    };
  }

  if (module.components.length === 0) {
    return refusedModule([
      {
        severity: 'error',
        code: 'OEIR_LEAF_MISSING_COMPONENT',
        message: 'the module has no function component to generate',
        span: { file: module.file, start: 0, end: 0, line: 1, column: 1 },
        origin: 'module',
      },
    ]);
  }
  const componentByName = new Map(
    module.components.map((component) => [component.name, component] as const),
  );
  // The module's static imports are admitted as DIRECT references: every
  // component shares one context, and the used entries are re-emitted in the
  // module header. A model without an import table keeps today's bytes.
  const importContext: ModuleImportContext = {
    ...createImportContext(module),
    retainedFunctions: options.modulePreamble?.retainedFunctions,
  };
  // Host reads become prologue declarations. Even a late read can shadow the
  // first helper call, so collect free names while indexing expressions.
  const records = new Map<string, LoweredExpressionRecord>();
  let captures: Map<string, 'import' | 'local'> | undefined;
  for (const record of module.expressions.expressions) {
    records.set(record.id, record);
    for (const { name } of record.captures) {
      if (options.modulePreamble?.runtimeBindings.has(name)) continue;
      (captures ??= new Map()).set(name, importContext.byLocal.has(name) ? 'import' : 'local');
    }
  }
  // The ONE per-emission context (S4-01): the module-wide tables every emitter
  // reads live HERE, in an object this call owns and threads through the
  // emitters. A model generated more than once gets a fresh answer per call, a
  // call that omits the option cannot inherit the previous call's targets (a
  // call site without its header import row is an invalid module, verifier F2),
  // and no module-level registry can be observed across generations.
  const { cycle, inheritedNamespace, usesRegistry } = analyzeMountGraph(
    module,
    options.recipeModule,
  );
  if (cycle !== null) return refusedModule([cycle]);
  const emission: LeafEmissionContext = {
    inheritedNamespace,
    ...(options.omitClaimOrigins === true ? { omitClaimOrigins: true } : {}),
    ...(options.omitSsr === true ? { compactDom: true } : {}),
    // An external component's mount body is opaque to the consuming module.
    registryField:
      usesRegistry || options.externalComponents?.size
        ? `, customElementRegistry: ${MOUNT_HOST}.customElementRegistry`
        : '',
    imports: importContext,
    sharedBindings: new Map(),
    hoistedBuilders: new Map(),
    externalComponents:
      options.externalComponents === undefined
        ? undefined
        : {
            // B2 cross-module targets: one module-wide table. Its `used` set is
            // filled by the mount/claim/SSR call sites and read back for the
            // module header below, so the emitted import row is a fact of
            // emission, never a second scan.
            byName: options.externalComponents,
            used: new Set<ExternalComponentTarget>(),
          },
  };
  const chunks: string[] = [];
  const helpers = new EmissionHelpers(captures);
  const diagnostics: IrDiagnostic[] = [];
  const segments: EmissionSegment[] = [];
  let rootClaim = false;
  // T3 / 16b-LC-1: the root setup factory emitted by the component chunk (at
  // most one component is the root), reported from the SAME decision that
  // wrote the declaration. Null on every failure path and without the option.
  let rootInstanceFactory: string | null = null;
  // B2: an imported reference is composition too, so claimability must see the
  // resolved targets; the recipe-mode lane may force the shared cursor instead
  // (its exported claim entry owns the cursor explicitly).
  const sharedClaimCursor =
    options.recipeModule === true ||
    moduleUsesSharedClaimCursor(module, componentByName, options.externalComponents);
  // 16b-LC retained-child: one module-level retention plan decides every body mode and
  // every retained site before emission (monotone fixpoint over the emitted
  // references + the two whole-module guards). Null means "emit today's bytes".
  // S4-02/S4-03: per-component phase facts, filled from the same decisions that
  // write the declarations (see `EmitState`/`assembleComponent`).
  const phases = new Map<string, EmittedLeafPhases>();
  const retention = planRetention(
    module,
    componentByName,
    records,
    options.rootInstance,
    emission.imports,
  );
  for (const component of module.components) {
    helpers.registerComponent(component);
    const emitted = emitComponent(
      module.file,
      component,
      records,
      componentByName,
      emission,
      sharedClaimCursor,
      options.rootInstance,
      retention,
      options.claimStyleLinkPrefix === true,
      // Only the ROOT component of a light-root generated element emits slot
      // anchors: a nested/child component in the same module is a separate host
      // whose root kind is its own descriptor's, and the leaf generator has no
      // fact for it. Restricting the gate to `options.rootInstance` keeps the
      // anchor exactly where the serializer can consume it and leaves every
      // other component's bytes untouched.
      options.lightRoot === true && component.name === options.rootInstance,
      options.crossModuleChildren === true,
      helpers,
      options.projectionOwnState === true,
      options.ssrPropsSource ?? null,
      options.omitSsr === true,
    );
    diagnostics.push(...emitted.diagnostics);
    if (emitted.diagnostics.length > 0) continue;
    // The facts come from the per-component emission decisions themselves: the
    // mount prologue is written for every emitted component, `hasClaim` is the
    // one claim decision, and `hasSsr` is the one producer decision (false for
    // a component outside the SSR producer slice, independent of claim).
    phases.set(component.name, {
      mount: `${component.name}${MOUNT_SUFFIX}`,
      claim: emitted.hasClaim === true ? `${component.name}${CLAIM_SUFFIX}` : null,
      ssr: emitted.hasSsr === true ? `${component.name}${SSR_SUFFIX}` : null,
    });
    rootInstanceFactory ??= emitted.rootInstanceFactory;
    if (component.name === options.rootInstance) rootClaim = emitted.hasClaim === true;
    for (const name of emitted.requiredBindings) requiredBindings.add(name);
    for (const name of emitted.requiredProps) requiredProps.add(name);
    requiresPropsChanged ||= emitted.requiresPropsChanged;
    // Component chunks are concatenated in module order: rebase this component's
    // segment/placement lines onto the lines already emitted before it.
    const lineOffset = fragmentLineCount(chunks);
    segments.push(...shiftGeneratedLines(emitted.segments, lineOffset));
    placements.push(...shiftGeneratedLines(emitted.placements, lineOffset));
    chunks.push(...emitted.lines);
  }
  const compactDom = options.omitSsr === true;
  if (compactDom && helpers.needsPropWriteBinding) helpers.use('__oe_bindPropWrites');
  const runtimeImports = helpers.runtimeImports();
  // S4-02: the body's compiler-owned globals and the runtime import bindings are
  // ONE owned-name list checked by the ONE collision rule; a collision reports
  // the authored binding's own span.
  const bodyOwnedNames = [...GENERATED_BODY_GLOBALS, ...runtimeImports];
  for (const component of module.components) {
    const snapshotBindings = [
      ...(component.propsPattern?.bindings ?? []),
      ...component.resources.filter(({ componentChoice }) => componentChoice === true),
    ];
    const collision = authoredNameCollision(
      bodyOwnedNames,
      snapshotBindings.map(({ name }) => name),
    );
    if (collision === undefined) continue;
    const colliding = snapshotBindings.find(({ name }) => name === collision)!;
    diagnostics.push({
      severity: 'error',
      code: 'OEIR_LEAF_INVALID_BINDING',
      message: `the setup binding "${collision}" collides with a generated name; use a different binding name`,
      span: colliding.span,
      origin: 'source',
    });
  }
  if (diagnostics.length > 0) {
    return refusedModule(diagnostics);
  }
  // A retained preamble has its own lexical check. Bare leaf imports instead
  // occupy the same scope as runtime imports and the globals helpers read.
  if (options.modulePreamble === undefined && importContext.used.size > 0) {
    const collision = authoredNameCollision(
      [...runtimeImports, ...helpers.importConflicts(requiresPropsChanged)],
      importContext.used.keys(),
    );
    if (collision !== undefined) {
      return refusedModule([
        {
          severity: 'error',
          code: 'OEIR_LEAF_INVALID_BINDING',
          message: `the import "${collision}" collides with a generated name; use a different import alias`,
          span: importContext.used.get(collision)!,
          origin: 'source',
        },
      ]);
    }
  }
  const authoredImports = [...importContext.used.keys()]
    .map((name) => importContext.byLocal.get(name)!)
    .sort((left, right) =>
      left.specifier === right.specifier
        ? left.imported < right.imported
          ? -1
          : left.imported > right.imported
            ? 1
            : 0
        : left.specifier < right.specifier
          ? -1
          : 1,
    );
  const externalImports = [...(emission.externalComponents?.used ?? [])].sort((left, right) =>
    left.identity < right.identity ? -1 : left.identity > right.identity ? 1 : 0,
  );
  const imports = [
    ...(options.modulePreamble === undefined
      ? authoredImports.map((entry) => ({
          specifier: entry.specifier,
          code: emitAuthoredImport(entry),
        }))
      : []),
    ...externalImports
      .filter(({ alias }) => !options.modulePreamble?.recipeImports?.has(alias))
      .map((entry) => ({
        specifier: entry.specifier,
        code: `import { ${entry.entryName} as ${entry.alias} } from ${JSON.stringify(entry.specifier)};`,
      })),
  ];
  if (externalImports.length > 0) {
    // Keep the relative evaluation order of the authored ESM dependencies.
    // Relayed recipes still import the module the author named.
    const order = new Map<string, number>();
    for (const { specifier } of module.imports ?? []) {
      if (!order.has(specifier)) order.set(specifier, order.size);
    }
    imports.sort((left, right) => order.get(left.specifier)! - order.get(right.specifier)!);
  }
  const headerLines = [
    '// <generated by openelement M07a leaf-claim (mount M06b2a); do not edit>',
    ...(options.sideEffectImports ?? []),
    `import { ${runtimeImports.join(', ')} } from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)};`,
    ...imports.map(({ code }) => code),
  ];
  const bindingHelper = helpers.needsBindingRequire
    ? [
        `let ${INTERNAL_PREFIX}runtimeHost;`,
        `function ${INTERNAL_PREFIX}requireBinding(name) { const value = ${INTERNAL_PREFIX}runtimeHost.bindings[name]; if (value === ${helpers.global('undefined')}) throw new ${helpers.global('Error')}("OEIR_LEAF_MISSING_VALUE: " + name); return value; }`,
      ]
    : [];
  helpers.appendAliases(headerLines);
  headerLines.push('');
  headerLines.push(...bindingHelper);
  if (helpers.needsBindingRequire) headerLines.push('');
  if (helpers.needsListMatching) {
    // Pop old positions in occurrence order. NaN never matches under ===.
    // The ordered prefix needs no index. On divergence, consume slots in a
    // copy of the old suffix, leaving removals in their original order.
    headerLines.push(
      `function ${LIST_ENTRY_INDEX}(entries, field) {`,
      '  const byKey = new Map();',
      '  for (let index = entries.length - 1; index >= 0; index--) {',
      '    const key = entries[index][field];',
      '    if (key !== key) continue;',
      '    const bucket = byKey.get(key);',
      '    if (bucket === undefined) byKey.set(key, [index]);',
      '    else bucket.push(index);',
      '  }',
      '  return byKey;',
      '}',
      '',
      `function ${LIST_ENTRY_MATCHER}(entries) {`,
      '  let byKey;',
      '  let last = -1;',
      '  const match = (key) => {',
      '    if (byKey === undefined) {',
      '      const entry = entries[match.count];',
      '      if (entry !== undefined && entry.key === key) { match.count++; return entry; }',
      '      if (match.count === entries.length) return;',
      '      match.remaining = entries.slice(match.count);',
      `      byKey = ${LIST_ENTRY_INDEX}(match.remaining, "key");`,
      '    }',
      '    const index = byKey.get(key)?.pop();',
      '    if (index === undefined) return;',
      '    if (index < last) match.reordered = true;',
      '    last = index;',
      '    const entry = match.remaining[index];',
      '    match.remaining[index] = undefined;',
      '    match.count++;',
      '    return entry;',
      '  };',
      '  match.count = 0;',
      '  match.remaining = undefined;',
      '  match.reordered = false;',
      '  return match;',
      '}',
      '',
    );
  }
  if (helpers.needsEntryAttribute) {
    headerLines.push(
      'function __oe_writeAttr(el, name, value, fresh) {',
      '  if (!fresh && el.getAttribute(name) === value) return;',
      '  if (value === null) el.removeAttribute(name);',
      '  else el.setAttribute(name, value);',
      '}',
    );
  }
  if (helpers.needsPropWriteBinding && !compactDom) {
    headerLines.push(...PROP_WRITE_BINDING_HELPER);
  }
  if (helpers.needsSpreadProps) headerLines.push(...CREATE_SPREAD_PROPS_HELPER);
  if (sharedClaimCursor) {
    headerLines.push('let __oe_claimCursor = null;', `let ${CLAIM_ACTIVATION} = null;`, '');
  }
  const preamble = options.modulePreamble;
  const text = (preamble?.text ?? '') + [...headerLines, ...chunks].join('\n');
  if (
    options.deferArtifactParseCheck !== true &&
    !parsesGeneratedModule(text, preamble ? 'generated-leaf.ts' : 'generated-leaf.js')
  ) {
    return refusedModule([
      {
        severity: 'error',
        code: 'OEIR_LEAF_INVALID_ARTIFACT',
        message: 'the emitted module does not parse as JavaScript',
        span: { file: module.file, start: 0, end: 0, line: 1, column: 1 },
        origin: 'module',
      },
    ]);
  }
  const headerShift = headerLines.length + (preamble?.lineCount ?? 0);
  const moduleSegments = shiftGeneratedLines(segments, headerShift);
  const modulePlacements = shiftGeneratedLines(placements, headerShift);
  let sourceMap: CompiledElementSourceMap | null = null;
  if (options.authoredSource !== undefined) {
    const builder = new SourceMapSegmentBuilder();
    for (const segment of preamble?.segments ?? []) builder.add(segment);
    for (const segment of moduleSegments) builder.add(segment);
    sourceMap = builder.build(module.file, options.authoredSource);
  }
  return {
    module: text,
    phases,
    // S4-02: the caller-injected props-source expression is not this
    // generation's name. Subtract it HERE, in the ONE owner of the emitted
    // text, so a consumer never has to post-process generated bytes.
    ownIdentifierTokens: emittedIdentifierTokens(
      options.ssrPropsSource === undefined ? text : text.replaceAll(options.ssrPropsSource, ''),
    ),
    sourceMap,
    placements: modulePlacements,
    rootInstanceFactory,
    hostFeatures: {
      context: moduleUsesContext({ componentByName }),
      states: moduleUsesStates({ componentByName }),
      formInternals: moduleUsesFormInternals({ componentByName }),
      ledger: runtimeImports.includes('beginInstancePass'),
      rootClaim,
    },
    requiredBindings: [...requiredBindings].sort(),
    requiredProps: [...requiredProps].sort(),
    requiresPropsChanged,
    classCandidates: collectStaticClassCandidates(module),
    diagnostics: [],
  };
}
