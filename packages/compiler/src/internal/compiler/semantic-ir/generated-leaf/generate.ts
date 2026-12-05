/** Coordinate code generation for a validated function-component module. */

import { CREATE_SPREAD_PROPS_HELPER } from './component-ref-props.ts';
import {
  type CompiledElementSourceMap,
  type EmissionSegment,
  SourceMapSegmentBuilder,
} from '../../semantic-core/source-map.ts';
import { type IrDiagnostic } from '../types.ts';
import ts from 'typescript';
import {
  type FunctionModelModule,
  type FunctionModelImport,
} from '../../semantic-core/function-frontend.ts';
import {
  type ExpressionPlacement,
  type ExternalComponentTarget,
  type ModuleImportContext,
  externalComponentContexts,
  importContexts,
  fragmentLineCount,
  LIST_ENTRY_INDEX,
  LIST_ENTRY_MATCHER,
} from './emission.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER, EmissionHelpers } from './runtime-imports.ts';
import { findMountCycle, moduleUsesContext, planRetention } from './instance-emission.ts';
import { moduleUsesSharedClaimCursor, collectStaticClassCandidates } from './structure.ts';
import { emitComponent } from './component-emission.ts';
import { CLAIM_ACTIVATION } from './claim-emission.ts';
import { PROP_WRITE_BINDING_HELPER } from './emission-dependencies.ts';

export type { ExpressionPlacement } from './emission.ts';
export { collectStaticClassCandidates } from './structure.ts';
export { GENERATED_LEAF_RUNTIME_SPECIFIER } from './runtime-imports.ts';

export interface GeneratedLeafModule {
  /** Emitted ESM module; `null` when any diagnostic was emitted (fail closed). */
  readonly module: string | null;
  /**
   * End-to-end Source Map v3 for the emitted module (M05b). `null` unless the
   * caller supplies the authored source text (required for `sourcesContent`).
   */
  readonly sourceMap: CompiledElementSourceMap | null;
  /** Placement ledger for every lowered expression in the emitted module. */
  readonly placements: readonly ExpressionPlacement[];
  /**
   * T3 / 16b-LC-1: the module-local ROOT setup factory name the generator
   * actually emitted (`__oe_rootInstance`), or null when no factory exists.
   * It is produced by the SAME root-setup decision that writes the declaration,
   * so the generated-element emitter appends the descriptor's `createInstance`
   * row from this fact instead of scanning the emitted text (no second
   * authority, no regex re-derivation). Return-only build metadata: it never
   * changes the module bytes, and a hostless leaf always reports null.
   */
  readonly rootInstanceFactory: string | null;
  /** Host runtime support required by the emitted recipes and their setup. */
  readonly hostFeatures: {
    readonly context: boolean;
    readonly ledger: boolean;
    readonly rootClaim: boolean;
  } | null;
  /** Host `bindings` names the module reads (signals/computeds/functions). */
  readonly requiredBindings: readonly string[];
  /** Host `props` names the module reads. */
  readonly requiredProps: readonly string[];
  /** True when the module subscribes to `host.propsChanged` (tracked props). */
  readonly requiresPropsChanged: boolean;
  readonly diagnostics: readonly IrDiagnostic[];
  /**
   * The module's admitted STATIC class tokens (deletion prerequisite P-1): the
   * component stylesheet's candidate set. Empty when every class channel is
   * dynamic or the module declares none, which is the pre-P-1 answer for the
   * generated lane and stays byte-neutral.
   */
  readonly classCandidates: readonly string[];
}

/** Fail-closed parse check of the emitted module text (no execution). */
function parsesAsModule(text: string): boolean {
  const source = ts.createSourceFile(
    'generated-leaf.js',
    text,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  const parseDiagnostics = (source as unknown as { parseDiagnostics?: readonly unknown[] })
    .parseDiagnostics;
  return (parseDiagnostics ?? []).length === 0;
}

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

/** Source Vite will finish lowering as ordinary TypeScript in the same ESM. */
export interface LeafModulePreamble {
  readonly text: string;
  readonly lineCount: number;
  readonly segments: readonly EmissionSegment[];
  readonly retainedFunctions: ReadonlySet<string>;
  readonly runtimeBindings: ReadonlyMap<string, unknown>;
  /** Aliases already bound at their authored ESM positions. */
  readonly recipeImports?: ReadonlySet<string>;
}

// Browser and language globals read inside the emitted phase bodies. The
// runtime helpers are checked separately using the actual generated imports.
const GENERATED_BODY_GLOBALS: ReadonlySet<string> = new Set([
  'Boolean',
  'document',
  'Error',
  'Object',
  'Set',
  'String',
  'undefined',
]);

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
     * B2 / ADR-0185: the host-resolved cross-module component targets this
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
     * B2: force the module-wide shared claim cursor even when the structural
     * `moduleUsesSharedClaimCursor` walk finds no composition. The recipe-mode
     * lane uses it so an imported `<Name>__claim` body reads one module-local
     * cursor the entry's explicit-cursor wrapper seeds and captures; the
     * generated-element lane never sets it and keeps the structural answer.
     */
    readonly forceSharedClaimCursor?: boolean;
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
  } = {},
): GeneratedLeafModule {
  const records = new Map(module.expressions.expressions.map((record) => [record.id, record]));
  if (module.components.length === 0) {
    return {
      module: null,
      sourceMap: null,
      placements: [],
      rootInstanceFactory: null,
      hostFeatures: null,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      classCandidates: [],
      diagnostics: [
        {
          severity: 'error',
          code: 'OEIR_LEAF_MISSING_COMPONENT',
          message: 'the module has no function component to generate',
          span: { file: module.file, start: 0, end: 0, line: 1, column: 1 },
          origin: 'module',
        },
      ],
    };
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
    preambleShadowsMath: options.modulePreamble?.runtimeBindings.has('Math'),
  };
  for (const component of module.components) importContexts.set(component, importContext);
  // B2 cross-module targets: one module-wide table. Its `used` set is filled by
  // the mount/claim/SSR call sites and read back for the module header below, so
  // the emitted import row is a fact of emission, never a second scan.
  const externalContext =
    options.externalComponents === undefined
      ? undefined
      : { byName: options.externalComponents, used: new Set<ExternalComponentTarget>() };
  // The channel states THIS emission's table: a model generated more than once
  // (a host or test reusing one compilation) gets a fresh answer per call, and a
  // call that omits the option must not inherit the previous call's targets — a
  // call site without its header import row is an invalid module (verifier F2).
  // Clear, then set.
  for (const component of module.components) {
    if (externalContext === undefined) externalComponentContexts.delete(component);
    else externalComponentContexts.set(component, externalContext);
  }
  const cycle = findMountCycle(module);
  if (cycle !== null) {
    return {
      module: null,
      sourceMap: null,
      placements: [],
      rootInstanceFactory: null,
      hostFeatures: null,
      requiredBindings: [],
      requiredProps: [],
      requiresPropsChanged: false,
      classCandidates: [],
      diagnostics: [cycle],
    };
  }
  const chunks: string[] = [];
  const helpers = new EmissionHelpers();
  const diagnostics: IrDiagnostic[] = [];
  const requiredBindings = new Set<string>();
  const requiredProps = new Set<string>();
  const segments: EmissionSegment[] = [];
  const placements: ExpressionPlacement[] = [];
  let requiresPropsChanged = false;
  let rootClaim = false;
  // T3 / 16b-LC-1: the root setup factory emitted by the component chunk (at
  // most one component is the root), reported from the SAME decision that
  // wrote the declaration. Null on every failure path and without the option.
  let rootInstanceFactory: string | null = null;
  // B2: an imported reference is composition too, so claimability must see the
  // resolved targets; the recipe-mode lane may force the shared cursor instead
  // (its exported claim entry owns the cursor explicitly).
  const sharedClaimCursor =
    options.forceSharedClaimCursor === true ||
    moduleUsesSharedClaimCursor(module, componentByName, options.externalComponents);
  // 16b-LC retained-child: one module-level retention plan decides every body mode and
  // every retained site before emission (monotone fixpoint over the emitted
  // references + the two whole-module guards). Null means "emit today's bytes".
  const retention = planRetention(module, componentByName, records, options.rootInstance);
  for (const component of module.components) {
    const emitted = emitComponent(
      module.file,
      component,
      records,
      componentByName,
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
    );
    diagnostics.push(...emitted.diagnostics);
    if (emitted.diagnostics.length > 0) continue;
    rootInstanceFactory ??= emitted.rootInstanceFactory;
    if (component.name === options.rootInstance) rootClaim = emitted.hasClaim === true;
    for (const name of emitted.requiredBindings) requiredBindings.add(name);
    for (const name of emitted.requiredProps) requiredProps.add(name);
    requiresPropsChanged ||= emitted.requiresPropsChanged;
    // Component chunks are concatenated in module order: rebase this component's
    // segment/placement lines onto the lines already emitted before it.
    const lineOffset = fragmentLineCount(chunks);
    segments.push(
      ...emitted.segments.map((segment) => ({
        ...segment,
        generatedLine: segment.generatedLine + lineOffset,
      })),
    );
    placements.push(
      ...emitted.placements.map((placement) => ({
        ...placement,
        generatedLine: placement.generatedLine + lineOffset,
      })),
    );
    chunks.push(...emitted.lines);
  }
  const runtimeImports = helpers.runtimeImports();
  for (const component of module.components) {
    const snapshotBindings = [
      ...(component.propsPattern?.bindings ?? []),
      ...component.resources.filter(({ componentChoice }) => componentChoice === true),
    ];
    for (const { name, span } of snapshotBindings) {
      if (GENERATED_BODY_GLOBALS.has(name) || runtimeImports.includes(name)) {
        diagnostics.push({
          severity: 'error',
          code: 'OEIR_LEAF_INVALID_BINDING',
          message: `the setup binding "${name}" collides with a generated name; use a different binding name`,
          span,
          origin: 'source',
        });
      }
    }
  }
  if (diagnostics.length > 0) {
    return {
      module: null,
      sourceMap: null,
      placements: [...placements],
      // No module exists, so no declaration exists: keep the invariant
      // "non-null exactly when the factory was emitted".
      rootInstanceFactory: null,
      hostFeatures: null,
      // A refused module contributes no candidates (nothing shipped to style).
      classCandidates: [],
      requiredBindings: [...requiredBindings].sort(),
      requiredProps: [...requiredProps].sort(),
      requiresPropsChanged,
      diagnostics,
    };
  }
  const authoredImports = [...importContext.used.values()].sort((left, right) =>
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
  const externalImports = [...(externalContext?.used ?? [])].sort((left, right) =>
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
    `import { ${runtimeImports.join(', ')} } from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)};`,
    ...imports.map(({ code }) => code),
    '',
  ];
  if (helpers.needsListMatching) {
    // A reverse bucket lets each lookup consume the first unused occurrence
    // with pop(). Omit NaN because mount previously matched keys with ===.
    // The matcher records a contiguous prefix with a cursor. Only a mismatch
    // inside the remaining entries needs key buckets and a membership set.
    headerLines.push(
      `function ${LIST_ENTRY_INDEX}(entries, field, start = 0) {`,
      '  const byKey = new Map();',
      '  for (let index = entries.length - 1; index >= start; index--) {',
      '    const entry = entries[index];',
      '    const key = entry[field];',
      '    if (key !== key) continue;',
      '    const bucket = byKey.get(key);',
      '    if (bucket === undefined) byKey.set(key, [entry]);',
      '    else bucket.push(entry);',
      '  }',
      '  return byKey;',
      '}',
      '',
      `function ${LIST_ENTRY_MATCHER}(entries) {`,
      '  let index = 0;',
      '  let byKey;',
      '  const match = (key) => {',
      '    if (byKey === undefined) {',
      '      const entry = entries[index];',
      '      if (entry !== undefined && entry.key === key) { index++; return entry; }',
      '      if (index === entries.length) return;',
      `      byKey = ${LIST_ENTRY_INDEX}(entries, "key", index);`,
      '      match.used = new Set(entries.slice(0, index));',
      '    }',
      '    const entry = byKey.get(key)?.pop();',
      '    if (entry !== undefined) match.used.add(entry);',
      '    return entry;',
      '  };',
      '  match.used = undefined;',
      '  return match;',
      '}',
      '',
    );
  }
  if (helpers.needsPropWriteBinding) {
    headerLines.push(...PROP_WRITE_BINDING_HELPER);
  }
  if (helpers.needsSpreadProps) headerLines.push(...CREATE_SPREAD_PROPS_HELPER);
  if (sharedClaimCursor) {
    headerLines.push('let __oe_claimCursor = null;', `let ${CLAIM_ACTIVATION} = null;`, '');
  }
  const preamble = options.modulePreamble;
  const text = (preamble?.text ?? '') + [...headerLines, ...chunks].join('\n');
  if (!parsesAsModule(text)) {
    return {
      module: null,
      sourceMap: null,
      placements: [...placements],
      rootInstanceFactory: null,
      hostFeatures: null,
      classCandidates: [],
      requiredBindings: [...requiredBindings].sort(),
      requiredProps: [...requiredProps].sort(),
      requiresPropsChanged,
      diagnostics: [
        {
          severity: 'error',
          code: 'OEIR_LEAF_INVALID_ARTIFACT',
          message: 'the emitted module does not parse as JavaScript',
          span: { file: module.file, start: 0, end: 0, line: 1, column: 1 },
          origin: 'module',
        },
      ],
    };
  }
  const headerShift = headerLines.length + (preamble?.lineCount ?? 0);
  const moduleSegments = segments.map((segment) => ({
    ...segment,
    generatedLine: segment.generatedLine + headerShift,
  }));
  const modulePlacements = placements.map((placement) => ({
    ...placement,
    generatedLine: placement.generatedLine + headerShift,
  }));
  let sourceMap: CompiledElementSourceMap | null = null;
  if (options.authoredSource !== undefined) {
    const builder = new SourceMapSegmentBuilder();
    for (const segment of preamble?.segments ?? []) builder.add(segment);
    for (const segment of moduleSegments) builder.add(segment);
    sourceMap = builder.build(module.file, options.authoredSource);
  }
  return {
    module: text,
    sourceMap,
    placements: modulePlacements,
    rootInstanceFactory,
    hostFeatures: {
      context: moduleUsesContext({ componentByName }),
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
