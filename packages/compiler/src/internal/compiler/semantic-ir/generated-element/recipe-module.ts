/**
 * Generate recipe modules for cross-module composition.
 *
 * A module the host marks as a component-recipe module is compiled by this lane
 * to the SAME content-only leaf the generated-element lane emits, plus ONE frozen
 * compiler-private entry per admitted named function-component export:
 *
 *   export const __oe_component_Child = Object.freeze({
 *     mount: Child__mount,
 *     claim: __oe_recipeClaim_Child,   // explicit cursor contract
 *     ssr: Child__ssr,
 *     source: "app/components/child.tsx#Child",
 *   });
 *
 * There is no shell import, no descriptor, no default export and no
 * `customElements.define`: exactly one module — the island root — owns the
 * element class. The parent imports the entries its JSX references and calls
 * the SAME phase functions a module-local reference calls.
 *
 * Claim is the one phase whose ownership cannot cross the boundary: module-local
 * claim state is a module-level cursor plus activation queue. The entry's claim
 * therefore takes an explicit start position, seeds this module's own cursor and
 * queue, lets the generated `<Name>__claim` body adopt the range, captures the
 * continuation, restores the module state, and drains its own activation queue
 * for the validated range (the callee owns and drains its range; the parent
 * continues from the returned node and never adopts the callee's cursor identity).
 *
 * The lane admits only the B2 static leaf grammar: a named props parameter,
 * static/dynamic text and primitive attribute slots, no conditions/lists/JSX
 * children/context/lifecycle/reusable JSX values, and no own reactive resources.
 * Every other shape fails closed with an authored-span code rather than shipping
 * an entry the parent cannot call.
 */

import ts from 'typescript';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../semantic-core/compiler-diagnostics.ts';
import type { PrecomputedProjectFrontend } from '../../project-module-cache.ts';
import {
  compileParsedFunctionModule,
  type FunctionModelComponent,
} from '../../semantic-core/function-frontend.ts';
import { isJsxModuleId } from '../../semantic-core/jsx-module-id.ts';
import { hasClassElementDecorator } from '../../semantic-core/module-analysis.ts';
import { parsesGeneratedModule, typescriptParser } from '../../semantic-core/parse-module.ts';
import type { PropsTypeModuleResolver } from '../../semantic-core/props-type.ts';
import type { CompiledElementSourceMap } from '../../semantic-core/source-map.ts';
import type { IrDiagnostic } from '../types.ts';
import { generateLeafModule, type EmittedLeafPhases } from '../generated-leaf/generate.ts';
import { CLAIM_ACTIVATION } from '../generated-leaf/claim-emission.ts';
import { INTERNAL_PREFIX } from '../generated-leaf/emission-names.ts';
import { analyzeMountGraph } from '../generated-leaf/instance-mount-cycle.ts';
import { componentClaimable, type ClaimContext } from '../generated-leaf/structure-claimability.ts';
import { toCompilerDiagnostic } from './compile.ts';
import { moduleDiagnostic } from './emit-support.ts';
import { recipeShapeRefusal } from './recipe-shape.ts';
import { rewriteLiveComponentCallProps } from './live-component-props.ts';
import { exportedFunctionBindings, resolveExternalComponents } from './component-modules.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  recipeEntryName,
  type GeneratedComponentModuleResolver,
  type GeneratedElementSite,
  type GeneratedRecipeCycleFact,
  type GeneratedRecipeModuleAdmission,
} from './contract.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission-context.ts';

/** One compiled frozen entry. */
export interface CompiledRecipeComponent {
  /** The admitted component's authored name (also its named export). */
  readonly name: string;
  /** The frozen entry export the parent imports (`__oe_component_<Name>`). */
  readonly entryName: string;
}

/** Host-supplied inputs for one recipe-module compile. */
export interface CompileGeneratedRecipeModuleOptions {
  /** The host's recipe-module admission; null keeps the lane inert. */
  readonly recipeModule: GeneratedRecipeModuleAdmission | null;
  /**
   * The generated-element site fact for the same module, when the host reported
   * one. The compiler rejects a module with both roles because an island
   * exports a custom element class and cannot supply recipe entries.
   */
  readonly site?: GeneratedElementSite | null;
  /** The authored source for the emitted module's source map. */
  readonly authoredSource?: string;
  /**
   * Host resolver for THIS module's own imported JSX tags.
   * Depth-2 composition: a recipe child may itself import and compose another
   * recipe child, so the child module resolves its tags through the SAME host
   * capability the island lane uses — the compiler never guesses that an
   * imported module is composable. Omitting it keeps every existing module's
   * bytes and refusals: an imported tag then fails at the authored tag.
   */
  readonly componentModules?: GeneratedComponentModuleResolver | null;
  /**
   * A18-06: admit the CALLER-OWNED children channel (`props.children`).
   *
   * The in-build lane enables it: the caller is the same build's island/
   * recipe module, so a caller-owned recipe object can cross the emitted import
   * (mount/claim) and a caller-supplied renderer can ride `props.children` in
   * SSR. The PRECOMPILED PACKAGE producer does not: the frozen package ABI v1
   * has no caller-owned children channel and no consumer supplies
   * one, so a package component projecting children would fail at render time.
   * Refusing it at the child's authored export keeps the package boundary
   * fail-closed and honest instead of shipping bytes no consumer can call.
   */
  readonly crossModuleChildren?: boolean;
  /**
   * A18-06 increment B: admit a child's OWN local resources
   * (`signal`/`computed`/`local`/`ref`) as per-projection state.
   *
   * The in-build recipe lane enables it: the child has no shell instance and the
   * frozen entry has no setup member, so the resource is created ONCE PER
   * PROJECTION inside the child's mount/claim body (and once per render inside
   * its SSR producer), and the projection scope the parent hands the phase calls
   * owns its subscriptions. The PRECOMPILED PACKAGE producer does NOT enable it:
   * the package ABI v1 entry is the same four members, but a package component's
   * per-projection state would be a delivery decision (and its consumers are not
   * in this build's graph), so the pre-slice refusal stays fail-closed and
   * honest there.
   *
   * Enabling this also admits the child's CLIENT-ONLY DOM write channels
   * (`event`/`ref`): state with no write path and no node handle would be
   * unobservable, and both channels are installed per projection on the same
   * scope (no SSR bytes, no second callback API).
   */
  readonly ownState?: boolean;
  /** Omit `<Name>__ssr` and `ssr:` entry members when emitting a browser-only bundle. */
  readonly clientBundle?: boolean;
}

/**
 * The IN-BUILD recipe-lane admission policy (A18-06).
 *
 * TWO hosts compile the same in-build recipe module and must run the SAME
 * admission: the Vite transform (which emits the bytes) and the client build's
 * server-rendered style discovery (which walks the same island import closure
 * only to collect the child's static class candidates). The policy carries the
 * caller-owned children channel and the child's own per-projection state; if
 * the discovery compiled with defaults, the shapes the transform admits would
 * be refused there and their class tokens would silently miss the component
 * sheet (the BL-10 cross-lane coupling that made a shared child with own state /
 * destructured props / JSX spread fail the whole build).
 *
 * The PRECOMPILED PACKAGE producer does NOT use this constant: the frozen
 * package ABI v1 has no caller-owned children channel and no
 * per-projection state, so its producer keeps the options omitted.
 */
export const IN_BUILD_RECIPE_MODULE_OPTIONS: Pick<
  CompileGeneratedRecipeModuleOptions,
  'crossModuleChildren' | 'ownState'
> = Object.freeze({
  crossModuleChildren: true,
  ownState: true,
});

/** The compiled recipe module (content-only leaf plus the frozen entries). */
export interface CompiledGeneratedRecipeModule {
  readonly code: string;
  readonly map: CompiledElementSourceMap | null;
  readonly components: readonly CompiledRecipeComponent[];
  /** The child component tree's static class tokens (root-attribution is B4). */
  readonly classCandidates: readonly string[];
  /** Non-fatal compile-time advisories (such as setup-time reactive snapshots). */
  readonly warnings?: readonly ElementCompilerDiagnostic[];
}

function componentDiagnostic(
  moduleFile: string,
  component: FunctionModelComponent,
  code: string,
  message: string,
): IrDiagnostic {
  return {
    severity: 'error',
    code,
    message,
    span: { ...component.span, file: moduleFile },
    origin: 'ir-object',
  };
}

/**
 * The explicit-cursor claim wrapper for one component. It seeds this module's
 * own claim globals, calls the generated module-local `<Name>__claim` as a
 * NESTED claim (so that body never initializes, checks or clears the module
 * state itself), captures the continuation, restores the saved state, drains the
 * range's activation steps and returns `[adoptedNodes, continuationNode]`.
 */
/**
 * S4-03: the recipe lane's fail-closed phase invariant, read from the leaf's
 * own emission facts (`GeneratedLeafModule.phases`) instead of a text probe.
 *
 * The frozen entry names `<Name>__mount`, the recipe claim wrapper's body calls
 * a generated `<Name>__claim`, and (unless the module is client-only) the
 * exported `<Name>__ssr`. A missing phase would otherwise surface as a bundler
 * missing-export far from the authored component, so the lane refuses it here
 * with the same coded, source-located diagnostic the retired text probe raised.
 *
 * Exported for the S4-03 guard test; compiler-private (under `semantic-ir/`).
 */
export function assertRecipePhaseFunctions(input: {
  readonly id: string;
  readonly component: FunctionModelComponent;
  readonly phases: ReadonlyMap<string, EmittedLeafPhases>;
  readonly omitSsr: boolean;
}): void {
  const { id, component, phases, omitSsr } = input;
  const emitted = phases.get(component.name);
  if (
    emitted?.mount !== `${component.name}__mount` ||
    emitted.claim !== `${component.name}__claim` ||
    (!omitSsr && emitted.ssr !== `${component.name}__ssr`)
  ) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        componentDiagnostic(
          id,
          component,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
          `export '${component.name}' did not emit the mount/claim/SSR phase functions the frozen entry names; the child shape is outside this slice`,
        ),
      ),
    ]);
  }
}

function emitClaimEntry(componentName: string, functionName: string): string[] {
  const claim = `${componentName}__claim`;
  const saved = `${INTERNAL_PREFIX}savedCursor`;
  const savedActivation = `${INTERNAL_PREFIX}savedActivation`;
  const adopted = `${INTERNAL_PREFIX}adopted`;
  const next = `${INTERNAL_PREFIX}next`;
  const steps = `${INTERNAL_PREFIX}steps`;
  const step = `${INTERNAL_PREFIX}step`;
  return [
    `function ${functionName}(${INTERNAL_PREFIX}scope, ${INTERNAL_PREFIX}props, ${INTERNAL_PREFIX}host, ${INTERNAL_PREFIX}parent, ${INTERNAL_PREFIX}start) {`,
    `  const ${saved} = __oe_claimCursor;`,
    `  const ${savedActivation} = ${CLAIM_ACTIVATION};`,
    `  __oe_claimCursor = { node: ${INTERNAL_PREFIX}start };`,
    `  ${CLAIM_ACTIVATION} = [];`,
    `  let ${adopted};`,
    '  try {',
    `    ${adopted} = ${claim}(${INTERNAL_PREFIX}scope, ${INTERNAL_PREFIX}props, ${INTERNAL_PREFIX}host, ${INTERNAL_PREFIX}parent);`,
    '  } catch (error) {',
    `    __oe_claimCursor = ${saved};`,
    `    ${CLAIM_ACTIVATION} = ${savedActivation};`,
    '    throw error;',
    '  }',
    `  const ${next} = __oe_claimCursor.node;`,
    `  const ${steps} = ${CLAIM_ACTIVATION};`,
    `  __oe_claimCursor = ${saved};`,
    `  ${CLAIM_ACTIVATION} = ${savedActivation};`,
    `  for (const ${step} of ${steps}) ${step}();`,
    `  return [${adopted}, ${next}];`,
    '}',
  ];
}

/**
 * The host detects a cycle in the import graph. The compiler locates the
 * corresponding import declaration in its own syntax tree for diagnostics.
 */
function cycleAdmissionDiagnostic(
  id: string,
  sourceFile: ts.SourceFile,
  cycle: GeneratedRecipeCycleFact,
): ElementCompilerDiagnostic {
  const message =
    `cross-module component recipe cycle: this module imports '${cycle.imported}' from ` +
    `${JSON.stringify(cycle.specifier)}, and the generated recipe modules form an import cycle ` +
    `(${cycle.chain.join(' -> ')}); a cyclic recipe graph would recurse forever at render time, ` +
    'so it is refused at the authored import';
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (statement.moduleSpecifier.text !== cycle.specifier) continue;
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    if (named !== undefined && ts.isNamedImports(named)) {
      const matches = named.elements.some(
        (element) => (element.propertyName ?? element.name).text === cycle.imported,
      );
      if (!matches) continue;
    }
    const start = statement.getStart(sourceFile);
    const position = sourceFile.getLineAndCharacterOfPosition(start);
    return {
      code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_CYCLE,
      message,
      file: id,
      line: position.line + 1,
      character: position.character + 1,
      start,
      end: statement.getEnd(),
    };
  }
  // The fact named an import this source does not spell: an internal host
  // inconsistency, never author input. Fail with a module-located record rather
  // than silently admitting the cyclic module.
  return {
    code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_CYCLE,
    message,
    file: id,
    line: 1,
    character: 1,
    start: 0,
    end: 0,
  };
}

/**
 * Compile one host-admitted recipe module. Returns null for a module this lane
 * does not own (no host fact); every refusal the lane DOES own is thrown as a
 * `CompiledElementError` with an authored span, before any module is returned.
 */
export function compileGeneratedRecipeModuleIfAdmitted(
  code: string,
  id: string,
  options: CompileGeneratedRecipeModuleOptions,
): CompiledGeneratedRecipeModule | null {
  return compileGeneratedRecipeModuleInProject(code, id, options);
}

/**
 * Compile one host-admitted recipe module from an AST the caller already
 * parsed — the component-package producer's ONE-parse rule (DUP-05).
 *
 * INTERNAL consumer only (the producer lives inside this package). Not a
 * facade export: the public lane entry above keeps its snapshot shape, and a
 * host that needs a shared parse supplies its own project precomputed object.
 */
export function compileGeneratedRecipeModuleWithPrecomputed(
  code: string,
  id: string,
  options: CompileGeneratedRecipeModuleOptions,
  precomputed: PrecomputedProjectFrontend,
): CompiledGeneratedRecipeModule | null {
  return compileGeneratedRecipeModuleInProject(code, id, options, undefined, precomputed);
}

export function compileGeneratedRecipeModuleInProject(
  code: string,
  id: string,
  options: CompileGeneratedRecipeModuleOptions,
  resolveTypeModule?: PropsTypeModuleResolver,
  precomputed?: PrecomputedProjectFrontend,
): CompiledGeneratedRecipeModule | null {
  if (options.recipeModule === null) return null;
  if (options.site !== null && options.site !== undefined) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          'this module was admitted in two composition roles: a generated element island (site fact) and a cross-module component recipe module. An island module exports a custom-element class, not recipe entries; composition roles are exclusive',
        ),
      ),
    ]);
  }
  if (!isJsxModuleId(id)) return null;
  const parsed =
    precomputed !== undefined ? precomputed.parsed() : typescriptParser.parseModule(code, id);
  if (hasClassElementDecorator(parsed.sourceFile)) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          'a module with an element decorator cannot be compiled as a cross-module component recipe',
        ),
      ),
    ]);
  }
  if (parsed.syntaxDiagnostics.length > 0) return null;
  // ADR-0185 D-6 row 5: the host's recipe import graph proved a cycle through
  // this module's outgoing component import. Refused BEFORE admission/emission so
  // a cyclic graph never produces bytes; the diagnostic lands on the authored
  // import declaration.
  const cycle = options.recipeModule.cycle ?? null;
  if (cycle !== null) {
    throw new CompiledElementError([cycleAdmissionDiagnostic(id, parsed.sourceFile, cycle)]);
  }
  const admitDefault = options.recipeModule.components?.includes('default') === true;
  const frontend =
    precomputed !== undefined
      ? precomputed.frontend(admitDefault)
      : compileParsedFunctionModule(
          parsed,
          {
            importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
            // `16b-LC`: admit lifecycle intrinsics into the model so `recipeShapeRefusal`
            // can refuse a lifecycle child with THIS lane's coded diagnostic.
            lifecycleAdmission: { admission: 'module' },
            resolveTypeModule,
          },
          admitDefault,
        );
  if (frontend.module === null) {
    throw new CompiledElementError([...frontend.diagnostics]);
  }
  const rawModule = frontend.module;
  const records = new Map(
    rawModule.expressions.expressions.map((record) => [record.id, record] as const),
  );
  const module = rewriteLiveComponentCallProps(rawModule, records);
  // ADR-0185 D-1/D-6 depth-2: resolve THIS module's imported JSX tags through
  // the same host capability the island lane consumes, BEFORE admission, so a
  // refusal lands at the authored tag and no partially composed module can
  // exist. Without the resolver the table is empty and every imported tag keeps
  // its pre-depth-2 refusal.
  const resolvedComponents = resolveExternalComponents(
    module,
    id,
    options.componentModules ?? null,
  );
  if (resolvedComponents.diagnostics.length > 0) {
    throw new CompiledElementError(resolvedComponents.diagnostics.map(toCompilerDiagnostic));
  }
  const externalComponents =
    resolvedComponents.targets.size === 0 ? undefined : resolvedComponents.targets;
  const externalTargets: ReadonlyMap<string, ExternalComponentTarget> =
    externalComponents ?? new Map();
  const explicit = options.recipeModule.components;
  const exportedNames = exportedFunctionBindings(parsed.sourceFile, explicit != null);
  const requested = explicit ?? [...exportedNames.keys()];
  const componentByName = new Map(
    module.components.map((component) => [component.name, component]),
  );
  const context: ClaimContext = {
    componentByName,
    stack: new Set(),
    ...(externalComponents === undefined ? {} : { externalComponents }),
  };
  // The caller-owned children channel is only offered to recipes compiled
  // in the same build. Those builds also own the reachable local bodies.
  const inBuild = options.crossModuleChildren === true;
  const admitted = new Map<FunctionModelComponent, string[]>();
  const diagnostics: IrDiagnostic[] = [];
  for (const name of [...new Set(requested)].sort()) {
    const localName = exportedNames.get(name);
    const component = localName === undefined ? undefined : componentByName.get(localName);
    if (component === undefined) {
      diagnostics.push(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_EXPORT_MISSING,
          `the host admitted export '${name}' as a cross-module function component, but this module declares no exported function component with that name (the export must be a named function declaration or const returning JSX)`,
        ),
      );
      continue;
    }
    const shapeRefusal = recipeShapeRefusal(component, externalTargets, componentByName, records, {
      crossModuleChildren: inBuild,
      ownState: options.ownState === true,
      localComposition: inBuild,
    });
    if (shapeRefusal !== null) {
      diagnostics.push(
        componentDiagnostic(
          id,
          shapeRefusal.component,
          shapeRefusal.code,
          `export '${name}' is outside the B2 cross-module component slice: ${shapeRefusal.message}`,
        ),
      );
      continue;
    }
    if (!componentClaimable(component, context)) {
      const cycle = inBuild ? analyzeMountGraph(module).cycle : null;
      if (cycle !== null) throw new CompiledElementError([toCompilerDiagnostic(cycle)]);
      diagnostics.push(
        componentDiagnostic(
          id,
          component,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
          `export '${name}' is not claimable (its markup cannot adopt server bytes), so the parent could neither claim nor SSR it in this slice`,
        ),
      );
      continue;
    }
    const aliases = admitted.get(component) ?? [];
    aliases.push(name);
    admitted.set(component, aliases);
  }
  if (diagnostics.length > 0) {
    throw new CompiledElementError(diagnostics.map(toCompilerDiagnostic));
  }
  if (admitted.size === 0) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_EXPORT_MISSING,
          'the host admitted this module as a cross-module component recipe module, but no named function-component export was requested and none was found',
        ),
      ),
    ]);
  }
  const leaf = generateLeafModule(module, {
    recipeModule: true,
    // A18-06: this module is the CROSS-MODULE side of every children channel it
    // receives/forwards, so its claim body hands its live cursor to the
    // caller-owned children recipe and its SSR entry reads the caller-supplied
    // children renderer from `props.children` (the shipped leaf wrapper keeps
    // its `null` renderer for island roots, where no caller exists).
    crossModuleChildren: options.crossModuleChildren === true,
    projectionOwnState: options.ownState === true,
    deferArtifactParseCheck: true,
    ...(options.clientBundle === true ? { omitSsr: true } : {}),
    ...(options.clientBundle === true ? { omitClaimOrigins: true } : {}),
    ...(externalComponents === undefined ? {} : { externalComponents }),
    ...(options.authoredSource === undefined ? {} : { authoredSource: options.authoredSource }),
  });
  if (leaf.module === null) {
    throw new CompiledElementError(leaf.diagnostics.map(toCompilerDiagnostic));
  }
  const omitSsr = options.clientBundle === true;
  const appended: string[] = [''];
  const components: CompiledRecipeComponent[] = [];
  for (const [component, aliases] of admitted) {
    const entryName = recipeEntryName(
      aliases.includes(component.name) ? component.name : aliases[0]!,
    );
    const claimFunction = `${INTERNAL_PREFIX}recipeClaim_${component.name}`;
    // Fail closed on an artifact invariant from the leaf's OWN phase facts
    // (S4-03): the frozen entry names functions the leaf must have emitted.
    // The check no longer scans the emitted text for `function <Name>__mount(`.
    assertRecipePhaseFunctions({ id, component, phases: leaf.phases, omitSsr });
    appended.push(...emitClaimEntry(component.name, claimFunction), '');
    appended.push(
      `export const ${entryName} = Object.freeze({`,
      `  mount: ${component.name}__mount,`,
      `  claim: ${claimFunction},`,
      ...(omitSsr ? [] : [`  ssr: ${component.name}__ssr,`]),
      `  source: ${JSON.stringify(`${id}#${component.name}`)},`,
      '});',
      '',
    );
    for (const name of aliases) {
      const entry = recipeEntryName(name);
      if (entry !== entryName) appended.push(`export { ${entryName} as ${entry} };`);
      components.push({ name, entryName: entry });
    }
  }
  const text = `${leaf.module}${appended.join('\n')}`;
  if (!parsesGeneratedModule(text, 'generated-recipe.js')) {
    const code = parsesGeneratedModule(leaf.module, 'generated-leaf.js')
      ? GENERATED_ELEMENT_DIAGNOSTIC.INVALID_ARTIFACT
      : 'OEIR_LEAF_INVALID_ARTIFACT';
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          code,
          'the emitted recipe module (leaf plus frozen entries) does not parse as JavaScript',
        ),
      ),
    ]);
  }
  return {
    code: text,
    map: leaf.sourceMap,
    components,
    classCandidates: leaf.classCandidates,
    ...(frontend.warnings === undefined ? {} : { warnings: frontend.warnings }),
  };
}
