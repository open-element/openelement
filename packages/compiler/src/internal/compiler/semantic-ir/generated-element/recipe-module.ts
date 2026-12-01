/**
 * ADR-0185 D-2 — the generated RECIPE module lane (B2 first slice).
 *
 * A module the host marks as a component-recipe module is compiled by this lane
 * to the SAME content-only leaf the generated-element lane emits, plus ONE frozen
 * compiler-private entry per admitted named function-component export:
 *
 *   export const __oe_component_Child = Object.freeze({
 *     mount: Child__mount,
 *     claim: __oe_recipeClaim_Child,   // explicit cursor contract
 *     ssr: Child__ssr,
 *     source: "app/islands/child.tsx#Child",
 *   });
 *
 * There is no shell import, no descriptor, no default export and no
 * `customElements.define`: exactly one module — the island root — owns the
 * element class. The parent imports the entries its JSX references and calls
 * the SAME phase functions a module-local reference calls (ADR-0185 D-2/D-4).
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
import {
  compileFunctionModule,
  type FunctionModelComponent,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import { isJsxModuleId } from '../../semantic-core/jsx-module-id.ts';
import { analyzeModuleSemantics } from '../../semantic-core/module-analysis.ts';
import { typescriptParser } from '../../semantic-core/parse-module.ts';
import type { CompiledElementSourceMap } from '../../semantic-core/source-map.ts';
import type { IrDiagnostic } from '../types.ts';
import { generateLeafModule } from '../generated-leaf/generate.ts';
import { CLAIM_ACTIVATION } from '../generated-leaf/claim-emission.ts';
import { INTERNAL_PREFIX } from '../generated-leaf/emission.ts';
import {
  componentClaimable,
  componentProjectsChildren,
  type ClaimContext,
} from '../generated-leaf/structure.ts';
import { toCompilerDiagnostic } from './compile.ts';
import { exportedFunctionNames } from './component-modules.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  recipeEntryName,
  type GeneratedElementSite,
  type GeneratedRecipeCycleFact,
  type GeneratedRecipeModuleAdmission,
} from './contract.ts';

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
   * one. Present means the module was admitted in TWO composition roles, which
   * ADR-0185 D-2 refuses: an island module exports a CE class, not recipe
   * entries, so a parent importing entries from it could never work.
   */
  readonly site?: GeneratedElementSite | null;
  /** The authored source for the emitted module's source map. */
  readonly authoredSource?: string;
}

/** The compiled recipe module (content-only leaf plus the frozen entries). */
export interface CompiledGeneratedRecipeModule {
  readonly code: string;
  readonly map: CompiledElementSourceMap | null;
  readonly components: readonly CompiledRecipeComponent[];
  /** The child component tree's static class tokens (root-attribution is B4). */
  readonly classCandidates: readonly string[];
}

function moduleDiagnostic(moduleFile: string, code: string, message: string): IrDiagnostic {
  return {
    severity: 'error',
    code,
    message,
    span: { file: moduleFile, start: 0, end: 0, line: 1, column: 1 },
    origin: 'module',
  };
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

/** Fail-closed parse check of one emitted module text (no execution). */
function parsesAsModule(text: string): boolean {
  const source = ts.createSourceFile(
    'generated-recipe.js',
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
 * The B2 static leaf grammar check: the shapes this lane can emit an entry for.
 * Returns a human-readable reason, or null when the component is admitted.
 */
function recipeShapeRefusal(component: FunctionModelComponent): string | null {
  if (component.propsParam === null) {
    return 'it has no named props parameter (the destructured/rest props shape needs the props-type gate the island lane owns)';
  }
  if (component.resources.length > 0) {
    return 'it declares own component resources (signal/computed/local/ref/context/host); a B2 child owns no reactive state and reads only its props';
  }
  if (component.lifecycle.length > 0) {
    return 'it declares lifecycle intrinsics; lifecycle placement across a module boundary is outside the B2 slice';
  }
  if (component.contextProviders.length > 0) {
    return 'it provides context; the provider/owner scope across a module boundary is outside the B2 slice';
  }
  if (component.recipes.length > 0) {
    return 'it declares a reusable JSX value; recipe definitions inside a composed child are outside the B2 slice';
  }
  if (componentProjectsChildren(component)) {
    return 'it projects props.children; the children recipe renderer channel across modules is PR3 ABI work';
  }
  let refusal: string | null = null;
  const visit = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      if (refusal !== null) return;
      if (node.kind === 'condition' || node.kind === 'list') {
        refusal =
          'it contains a condition or a list; the B2 child slice admits static/dynamic text and attribute slots only';
        return;
      }
      if (
        node.kind === 'component-ref' ||
        node.kind === 'insertion-site' ||
        node.kind === 'children-projection'
      ) {
        refusal = 'it composes further child nodes; nesting across modules is outside the B2 slice';
        return;
      }
      if (node.kind === 'element') {
        for (const attribute of node.attributes) {
          if (
            attribute.kind === 'dynamic' &&
            attribute.channel !== 'attribute' &&
            attribute.channel !== 'boolean' &&
            attribute.channel !== 'property' &&
            // A reactive class is a value-shape write on an INTRINSIC element
            // of the child (not a child prop): the leaf emitters already own
            // its compare-write in every phase, so the recipe lane admits it
            // with the same rule as the island lane.
            attribute.channel !== 'class'
          ) {
            refusal = `it writes the '${attribute.channel}' channel; a B2 child's DOM writes are the attribute/boolean/property/class channels only`;
            return;
          }
        }
        visit(node.children);
        continue;
      }
      if (node.kind === 'fragment') visit(node.children);
    }
  };
  visit(component.roots);
  return refusal;
}

/**
 * The explicit-cursor claim wrapper for one component. It seeds this module's
 * own claim globals, calls the generated module-local `<Name>__claim` as a
 * NESTED claim (so that body never initializes, checks or clears the module
 * state itself), captures the continuation, restores the saved state, drains the
 * range's activation steps and returns `[adoptedNodes, continuationNode]`.
 */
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
 * The authored-import diagnostic for a host graph cycle fact (ADR-0185 D-6 row
 * 5). The host's import-graph scan owns DETECTION; the compiler owns the
 * authored LOCATION, so it finds the import declaration the fact names in its
 * own parsed source instead of trusting a host line number.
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
  const semantics = analyzeModuleSemantics(code, id);
  if (semantics.compiledElementDecorator || semantics.unsupportedElementDecorator !== undefined) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          'this module declares a class-lane element decorator but the host admitted it as a cross-module component recipe module; the class lane owns it',
        ),
      ),
    ]);
  }
  const parsed = typescriptParser.parseModule(code, id);
  if (parsed.syntaxDiagnostics.length > 0) return null;
  // ADR-0185 D-6 row 5: the host's recipe import graph proved a cycle through
  // this module's outgoing component import. Refused BEFORE admission/emission so
  // a cyclic graph never produces bytes; the diagnostic lands on the authored
  // import declaration.
  const cycle = options.recipeModule.cycle ?? null;
  if (cycle !== null) {
    throw new CompiledElementError([cycleAdmissionDiagnostic(id, parsed.sourceFile, cycle)]);
  }
  const frontend = compileFunctionModule(code, id, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    // `16b-LC`: admit lifecycle intrinsics into the model so `recipeShapeRefusal`
    // can refuse a lifecycle child with THIS lane's coded diagnostic. Without
    // this option the frontend keeps the generic `OEC9041` statement refusal at
    // the hook statement and the lifecycle branch is dead code (verifier F3):
    // the placement verdict never runs because the statement is rejected first.
    lifecycleAdmission: { admission: 'module' },
  });
  if (frontend.module === null) {
    throw new CompiledElementError([...frontend.diagnostics]);
  }
  const module = frontend.module;
  const exportedNames = exportedFunctionNames(parsed.sourceFile);
  const requested =
    options.recipeModule.components === undefined || options.recipeModule.components === null
      ? [...exportedNames].sort()
      : options.recipeModule.components;
  const componentByName = new Map(
    module.components.map((component) => [component.name, component]),
  );
  const context: ClaimContext = { componentByName, stack: new Set() };
  const admitted: FunctionModelComponent[] = [];
  const diagnostics: IrDiagnostic[] = [];
  for (const name of [...new Set(requested)].sort()) {
    const component = componentByName.get(name);
    if (component === undefined || !exportedNames.has(name)) {
      diagnostics.push(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_EXPORT_MISSING,
          `the host admitted export '${name}' as a cross-module function component, but this module declares no exported function component with that name (the export must be a named function declaration or const returning JSX)`,
        ),
      );
      continue;
    }
    const shapeRefusal = recipeShapeRefusal(component);
    if (shapeRefusal !== null) {
      diagnostics.push(
        componentDiagnostic(
          id,
          component,
          GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
          `export '${name}' is outside the B2 cross-module component slice: ${shapeRefusal}`,
        ),
      );
      continue;
    }
    if (!componentClaimable(component, context)) {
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
    admitted.push(component);
  }
  if (diagnostics.length > 0) {
    throw new CompiledElementError(diagnostics.map(toCompilerDiagnostic));
  }
  if (admitted.length === 0) {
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
    // The exported claim entry owns the module cursor explicitly; forcing the
    // shared-cursor emission is what lets one wrapper seed/capture it without
    // changing any generated `<Name>__claim` body.
    forceSharedClaimCursor: true,
    ...(options.authoredSource === undefined ? {} : { authoredSource: options.authoredSource }),
  });
  if (leaf.module === null) {
    throw new CompiledElementError(leaf.diagnostics.map(toCompilerDiagnostic));
  }
  const appended: string[] = [''];
  const components: CompiledRecipeComponent[] = [];
  for (const component of admitted) {
    const claimFunction = `${INTERNAL_PREFIX}recipeClaim_${component.name}`;
    // Fail closed on an artifact invariant: the entry names functions the leaf
    // must actually have emitted. A missing phase would otherwise surface as a
    // bundler missing-export far from the authored component.
    if (
      !leaf.module.includes(`function ${component.name}__mount(`) ||
      !leaf.module.includes(`function ${component.name}__claim(`) ||
      !leaf.module.includes(`export function ${component.name}__ssr(`)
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
    appended.push(...emitClaimEntry(component.name, claimFunction), '');
    appended.push(
      `export const ${recipeEntryName(component.name)} = Object.freeze({`,
      `  mount: ${component.name}__mount,`,
      `  claim: ${claimFunction},`,
      `  ssr: ${component.name}__ssr,`,
      `  source: ${JSON.stringify(`${id}#${component.name}`)},`,
      '});',
      '',
    );
    components.push({ name: component.name, entryName: recipeEntryName(component.name) });
  }
  const text = `${leaf.module}${appended.join('\n')}`;
  if (!parsesAsModule(text)) {
    throw new CompiledElementError([
      toCompilerDiagnostic(
        moduleDiagnostic(
          id,
          GENERATED_ELEMENT_DIAGNOSTIC.INVALID_ARTIFACT,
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
  };
}
