/**
 * Server-only TSX function components (alpha15 server lane): the admission
 * and generative lowering entry.
 *
 * An exported function returning JSX compiles to a plain TS
 * function that composes the Element server constructor helpers:
 *
 *   __h("article", { class: "card" }, [__h("h2", void 0, [__t(props.name)])])
 *
 * - dynamic text rides `__t` (the ONE DSD-serializer escapeText);
 * - attribute values cross `__h`'s one `escapeAttr` + shared URL screen;
 * - a build-admitted @element compiled host rides `__ssr(tag, props)` — the
 *   component path's literal runtime function;
 * - an island or foreign custom host emits its tag as-is (the existing island
 *   admission pipeline owns it);
 * - a nested server function component composes by DIRECT function call to
 *   the imported binding, resolved from the authored imports at compile time
 *   (deterministic — the host hands the compiler the imported sources).
 *   An async child is awaited by an async parent; a synchronous parent of an
 *   async child is refused. Await inside the single returned JSX is admitted
 *   only in the bounded full-await grammar (text children and nested props).
 *
 * The artifact is generated TS — not an IR, not an interpreter, no Part
 * Program, no element class, no client graph edge.
 *
 * Discovery is compiler-exclusive: `analyzeModuleSemantics` reports the
 * module's exported JSX functions (the cheap fact a graph walker reads); THIS
 * entry is the admission authority the host build calls for the modules it
 * finds reachable from its page modules. Route-side wiring is a later lane.
 */

import ts from 'typescript';
import {
  CompiledElementError,
  type CompilerFail,
  type ElementCompilerDiagnostic,
  failAt,
} from './compiler-diagnostics.ts';
import {
  createModuleIntrinsicBindings,
  hasClassElementDecorator,
  isClientOnlyModule,
  isDefaultServerFunction,
  isExportedServerComponentDeclaration,
  serverComponentName,
} from './module-analysis.ts';
import { analyzeSourceFileLiveness, type ComponentLivenessFact } from './component-liveness.ts';
import { deriveDeterministicTag, legacyPathTagName } from './component-tag.ts';
import {
  COMPONENT_JSX_DIAGNOSTIC,
  readSidecarComponentTag,
  type ComponentCallSiteFact,
  type LiveComponentTarget,
} from './component-jsx.ts';
import type { LiveComponentBinding } from './lower-program-support.ts';
import { Lowering } from './lower-program-core.ts';
import { isCompoundText } from './component-text-grammar.ts';
import { unwrapServerExpression } from './analyze-module.ts';
import { serverLocalRoot } from './lower-program-support.ts';
import { type CompiledElementSourceMap, SourceMapSegmentBuilder } from './source-map.ts';
import { type ParsedModule, type ParserPort, typescriptParser } from './parse-module.ts';
import { isJsxModuleId } from './jsx-module-id.ts';
import type { PropsTypeModuleResolver } from './props-type.ts';
import { genericServerCallProblem, projectNestedPrimitiveText } from './server-project-types.ts';
import {
  SERVER_HELPERS,
  SERVER_HELPER_SPECIFIER,
  admitComponent,
  assertNoThisReads,
  exportedServerComponents,
  parameterTextOf,
  typeParametersTextOf,
  serverComponentNearMiss,
  serverComponentValueImports,
  statementIsAsync,
} from './server-component-admission.ts';
import { ConstructorEmitter } from './server-component-emitter.ts';
import {
  emitServerBody,
  serverSynchronousValue,
  type ServerBodyLine,
} from './server-component-body.ts';

export { ConstructorEmitter } from './server-component-emitter.ts';

/** Authored source with the resolved filename that determines its syntax. */
export interface ResolvedServerComponentSource {
  readonly fileName: string;
  readonly source: string;
}

/** Host-supplied inputs for the server function component compile. */
export interface ServerComponentCompileOptions {
  /**
   * Resolve one authored import specifier to that module's SOURCE, so a
   * nested server function component composes by direct call to the imported
   * binding (compile-time resolved, deterministic). Absent or returning
   * undefined: importing components from that specifier is a coded rejection.
   * Resolution of specifiers to files stays the host's job — the compiler
   * never reads the filesystem. Supply the resolved filename when resolution
   * can pick a different extension from the authored specifier. A source-only
   * answer uses the specifier as the parser's filename.
   */
  readonly resolveModule?: (
    specifier: string,
  ) => string | ResolvedServerComponentSource | undefined;
  /**
   * The custom-element host tags the host build admitted as @element
   * compiled components: those JSX children ride `__ssr(tag, props)`.
   * Unadmitted hosts (islands, foreign tags) emit their tag as-is.
   */
  readonly compiledTags?: readonly string[];
  /**
   * Host override for an imported live component's deterministic tag fact
   * (Router's island scan owns explicit sidecar tags / legacy path tags).
   * When omitted, the compiler derives the short tag from the resolved
   * imported module's liveness metadata and file name.
   */
  readonly resolveLiveComponent?: (
    specifier: string,
    importedName: string,
    file?: string,
  ) => LiveComponentTarget | undefined;
}

/** The compiled server function component module. */
export interface CompileServerComponentResult {
  /** The generated TS module: verbatim authored content + constructor functions. */
  code: string;
  /** Real Source Map v3 for the generated component functions. */
  map: CompiledElementSourceMap;
  /** The compiled component names, sorted. */
  components: string[];
  /**
   * The statically admitted class tokens (alpha15 S lane), unioned over the
   * compiled components — the host build forwards them to the official
   * Tailwind compiler as explicit candidates.
   */
  classCandidates?: string[];
  /**
   * ADR-0207 §4/§5: live island call sites lowered in this module (deterministic
   * tag, call-site hydrate override, validated props contract). Non-enumerable
   * for byte-compatible result-key projections.
   */
  readonly callSites?: readonly ComponentCallSiteFact[];
}

/** Resolve the compiler's static source candidates through an asynchronous host. */
export async function prepareServerComponentImports(
  source: string,
  fileName: string,
  resolve: (
    specifier: string,
  ) =>
    | string
    | ResolvedServerComponentSource
    | undefined
    | Promise<string | ResolvedServerComponentSource | undefined>,
): Promise<ServerComponentCompileOptions['resolveModule']> {
  if (
    !isJsxModuleId(fileName) ||
    !source.includes('export') ||
    !source.includes('import') ||
    !source.includes('<')
  ) {
    return undefined;
  }
  const { sourceFile, syntaxDiagnostics } = typescriptParser.parseModule(source, fileName);
  if (syntaxDiagnostics.length > 0) return undefined;
  const tags = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      ts.isIdentifier(node.tagName)
    ) {
      tags.add(node.tagName.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const statement of sourceFile.statements) {
    if (isExportedServerComponentDeclaration(statement)) visit(statement);
  }
  const specifiers = new Set<string>();
  for (const { specifier, bindings } of serverComponentValueImports(sourceFile)) {
    if (bindings.some(({ local }) => tags.has(local))) specifiers.add(specifier);
  }
  if (specifiers.size === 0) return undefined;
  const modules = new Map(
    await Promise.all(
      [...specifiers].map(async (specifier) => [specifier, await resolve(specifier)] as const),
    ),
  );
  return (specifier) => modules.get(specifier);
}

/**
 * Compile one authored TSX module's server function components into the
 * generative constructor module. Returns null for modules with no exported
 * JSX-returning function (nothing to admit). Fails closed with a
 * {@link CompiledElementError} carrying the ordered OEC diagnostics.
 */
export function compileServerComponentModule(
  source: string,
  fileName: string,
  options: ServerComponentCompileOptions = {},
): CompileServerComponentResult | null {
  return compileServerModule(
    typescriptParser.parseModule(source, fileName),
    source,
    fileName,
    options,
  );
}

function compileServerModule(
  parsed: ParsedModule,
  source: string,
  fileName: string,
  options: ServerComponentCompileOptions,
  project?: PropsTypeModuleResolver,
  precomputedCandidates?: readonly ts.Statement[],
  parseImport: ParserPort['parseModule'] = typescriptParser.parseModule,
): CompileServerComponentResult | null {
  const sf = parsed.sourceFile;
  if (parsed.syntaxDiagnostics.length > 0) {
    throw new CompiledElementError(
      parsed.syntaxDiagnostics.map((diagnostic) => {
        const start = diagnostic.start ?? 0;
        const position = sf.getLineAndCharacterOfPosition(start);
        return {
          code: 'OEC9000',
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
          file: fileName,
          line: position.line + 1,
          character: position.character + 1,
          start,
          end: start + (diagnostic.length ?? 0),
        } satisfies ElementCompilerDiagnostic;
      }),
    );
  }
  const fail: CompilerFail = failAt(sf);

  const candidates =
    precomputedCandidates ?? sf.statements.filter(isExportedServerComponentDeclaration);

  // Fail closed over near-misses: an exported function in a server-component
  // module whose body contains JSX but is not an admitted shape would
  // otherwise ship as RUNTIME JSX — and the server lane has no JSX
  // interpreter. Refuse it with the code; never lower half a module.
  // The same predicate gates {@link compileServerComponentIfAdmitted}: the
  // fact scan only counts the admitted shape, so a near-miss module has an
  // empty component list and must still reach this diagnostic.
  const nearMiss = serverComponentNearMiss(sf, candidates);
  if (nearMiss !== undefined) {
    fail(
      nearMiss,
      'OEC9032',
      'this exported function renders JSX but is not an admitted server function component ' +
        '(a component needs an authored JSX return) — runtime JSX has no interpreter ' +
        'in the server lane; fix the shape or move it out of the module',
    );
  }
  if (candidates.length === 0) return null;

  // The generated module binds the helper names; a module that already binds
  // them would collide at evaluation.
  const intrinsics = createModuleIntrinsicBindings(sf);
  for (const helper of SERVER_HELPERS) {
    if (intrinsics.hasModuleScopeBinding(helper)) {
      fail(
        sf,
        'OEC9032',
        `"${helper}" is reserved for the generated constructor imports ` +
          `(${SERVER_HELPER_SPECIFIER}) — remove or rename the module-scope binding`,
      );
    }
  }

  // Nested composition: resolve the authored imports that name server
  // function components of other modules (compile-time, deterministic; the
  // host supplies the imported sources).
  const componentBindings = new Map<string, string>();
  const liveComponents = new Map<string, LiveComponentBinding>();
  const liveCallSites: ComponentCallSiteFact[] = [];
  const asyncComponents = new Set<string>();
  const localCandidates = new Map<number, string>();
  if (project?.withProjectNode !== undefined) {
    for (const candidate of candidates) {
      const name = serverComponentName(candidate);
      const declaration = ts.isVariableStatement(candidate)
        ? candidate.declarationList.declarations[0]!
        : candidate;
      localCandidates.set(declaration.getStart(sf), name);
      if (statementIsAsync(candidate)) asyncComponents.add(name);
    }
  }
  const liveModuleFacts = new Map<
    string,
    {
      readonly fileName: string | undefined;
      readonly sourceFile: ts.SourceFile;
      readonly liveness: ReturnType<typeof analyzeSourceFileLiveness>;
      readonly clientOnly: boolean;
      readonly hasSidecar: boolean;
    } | null
  >();
  const findLiveFact = (
    liveness: ReturnType<typeof analyzeSourceFileLiveness>,
    imported: string,
  ): ComponentLivenessFact | undefined =>
    liveness.components.find((component) =>
      imported === 'default'
        ? component.exportName === 'default'
        : component.exportName === imported,
    );
  const canResolveLiveSource = (specifier: string): boolean => {
    if (liveModuleFacts.has(specifier)) return true;
    if (options.resolveModule === undefined && options.resolveLiveComponent === undefined) {
      return false;
    }
    if (options.resolveModule !== undefined) {
      const importedModule = options.resolveModule(specifier);
      if (importedModule !== undefined) {
        if (typeof importedModule !== 'string' && !isJsxModuleId(importedModule.fileName)) {
          liveModuleFacts.set(specifier, null);
          return false;
        }
        const importedParsed =
          typeof importedModule === 'string'
            ? typescriptParser.parseModule(importedModule, `${fileName}→${specifier}`)
            : parseImport(importedModule.source, importedModule.fileName);
        const resolvedFile =
          typeof importedModule === 'string' ? undefined : importedModule.fileName;
        const liveness = analyzeSourceFileLiveness(importedParsed.sourceFile, {
          file: resolvedFile ?? specifier,
        });
        liveModuleFacts.set(specifier, {
          fileName: resolvedFile,
          sourceFile: importedParsed.sourceFile,
          liveness,
          clientOnly: isClientOnlyModule(importedParsed.sourceFile),
          hasSidecar: liveness.components.some((component) => component.sidecar),
        });
        return true;
      }
    }
    liveModuleFacts.set(specifier, null);
    return false;
  };
  const liveImports = [...serverComponentValueImports(sf)];
  for (const { specifier, bindings } of liveImports) {
    let importedComponents = new Map<string, boolean>();
    const resolvedModule = options.resolveModule?.(specifier);
    if (resolvedModule !== undefined) {
      if (typeof resolvedModule === 'string' || isJsxModuleId(resolvedModule.fileName)) {
        importedComponents = exportedServerComponents(
          typeof resolvedModule === 'string'
            ? typescriptParser.parseModule(resolvedModule, `${fileName}→${specifier}`)
            : parseImport(resolvedModule.source, resolvedModule.fileName),
        );
      }
    }
    canResolveLiveSource(specifier);
    const moduleFact = liveModuleFacts.get(specifier) ?? null;
    for (const { imported, local } of bindings) {
      let liveTarget = options.resolveLiveComponent?.(specifier, imported, moduleFact?.fileName);
      if (liveTarget !== undefined && liveTarget.live === false) liveTarget = undefined;
      const fact = moduleFact === null ? undefined : findLiveFact(moduleFact.liveness, imported);
      const isLive =
        liveTarget !== undefined ||
        (fact !== undefined &&
          (fact.liveness === 'live' || (moduleFact?.hasSidecar === true && fact.sidecar)));
      if (isLive) {
        if (fact !== undefined && moduleFact !== null) {
          const error = moduleFact.liveness.diagnostics.find(
            (diagnostic) =>
              diagnostic.code === COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP ||
              diagnostic.severity === 'error',
          );
          if (error !== undefined) {
            throw new CompiledElementError([
              {
                code: error.code,
                message: error.message,
                file: error.file,
                line: error.line,
                character: error.character,
                start: error.start,
                end: error.end,
                ...(error.severity === undefined ? {} : { severity: error.severity }),
                ...(error.reason === undefined ? {} : { reason: error.reason }),
                ...(error.fix === undefined ? {} : { fix: error.fix }),
                ...(error.loc === undefined ? {} : { loc: error.loc }),
              },
            ]);
          }
        }
        const sidecarTag =
          moduleFact === null ? null : readSidecarComponentTag(moduleFact.sourceFile);
        const resolvedFile = moduleFact?.fileName;
        const derivedTag = sidecarTag
          ? sidecarTag
          : moduleFact?.hasSidecar === true
            ? legacyPathTagName(resolvedFile ?? specifier)
            : (fact?.generatedTag ?? deriveDeterministicTag(resolvedFile ?? specifier));
        const tag = liveTarget?.tag ?? derivedTag;
        liveComponents.set(local, {
          tag,
          exportName: imported,
          ...(liveTarget?.defaultHydrate === undefined && fact?.defaultHydrate === undefined
            ? {}
            : { defaultHydrate: liveTarget?.defaultHydrate ?? fact?.defaultHydrate }),
          ...(liveTarget?.rootMode === undefined && fact?.rootMode === undefined
            ? {}
            : { rootMode: liveTarget?.rootMode ?? fact?.rootMode }),
          ...(liveTarget?.clientOnly === true ||
          fact?.defaultHydrate === 'only' ||
          moduleFact?.clientOnly === true
            ? { clientOnly: true }
            : {}),
          ...(resolvedFile === undefined ? {} : { file: resolvedFile }),
        });
        continue;
      }
      if (!importedComponents.has(imported)) continue;
      componentBindings.set(local, local);
      if (importedComponents.get(imported) === true) asyncComponents.add(local);
    }
  }

  const serverBinding = {
    components: componentBindings,
    liveComponents,
    liveCallSites,
    compiledTags: new Set(options.compiledTags ?? []),
    asyncComponents,
    ...(project?.withProjectNode === undefined
      ? {}
      : {
          projectComponent: (tag: ts.JsxTagNameExpression) => {
            const opening = tag.parent;
            if (!ts.isJsxOpeningLikeElement(opening)) return undefined;
            const target = project.withProjectNode?.(opening, (node, checker, program) => {
              if (!ts.isJsxOpeningLikeElement(node)) return undefined;
              const problem = genericServerCallProblem(node, checker, program);
              if (problem !== undefined) fail(tag, 'OEC9032', problem);
              const declaration = checker.getSymbolAtLocation(node.tagName)?.valueDeclaration;
              return {
                local:
                  declaration?.getSourceFile() === node.getSourceFile()
                    ? localCandidates.get(declaration.getStart())
                    : undefined,
              };
            });
            if (target === undefined && opening.typeArguments?.length) {
              fail(
                tag,
                'OEC9032',
                'the TypeScript project could not resolve the component signature',
              );
            }
            return target?.local;
          },
        }),
  };

  // Pass 1: admit and lower every component; keep its generated pieces and
  // the authored nodes the source map points at.
  interface GeneratedComponent {
    statement: ts.Statement;
    name: string;
    /** Single line for expression arrows; a signature and body for block forms. */
    single?: string;
    signature?: string;
    closing?: string;
    body?: readonly ServerBodyLine[];
    signatureNode: ts.Node;
  }
  const generatedByStatement = new Map<ts.Statement, GeneratedComponent>();
  const classCandidates = new Set<string>();
  for (const statement of candidates) {
    const component = admitComponent(statement, fail, project);
    assertNoThisReads(component.declaration, fail);
    const parameter = component.declaration.parameters[0];
    const propsName = component.parameter ?? 'props';
    if (parameter && (SERVER_HELPERS as readonly string[]).includes(propsName)) {
      fail(parameter, 'OEC9032', `a server parameter cannot shadow '${propsName}'`);
    }
    const emitOutput = (output: ts.Expression, locals?: ReadonlySet<string>): string => {
      const value = unwrapServerExpression(output);
      if (ts.isStringLiteralLike(value)) return `__t(${JSON.stringify(value.text)})`;
      if (serverLocalRoot(value, locals) !== null || isCompoundText(value)) {
        return `__t(${value.getText(sf)})`;
      }
      if (ts.isConditionalExpression(value)) {
        const test = serverSynchronousValue(sf, value.condition, fail);
        return `((${test}) ? ${emitOutput(value.whenTrue, locals)} : ${emitOutput(value.whenFalse, locals)})`;
      }
      const lowering = new Lowering(sf, component.fields, {
        ...serverBinding,
        parameter: propsName,
        asyncFunction: component.isAsync,
        promiseFields: component.promiseFields,
        localBindings: locals,
        ...(project === undefined || parameter === undefined
          ? {}
          : {
              projectText: (expression) =>
                projectNestedPrimitiveText(expression, parameter, project),
            }),
      });
      const root = lowering.lowerRoot(output);
      if (root.k !== 'el') {
        fail(output, 'OEC9007', 'a server function component must return one element');
      }
      for (const token of lowering.classCandidates) classCandidates.add(token);
      return new ConstructorEmitter(sf, lowering, propsName, fail).emit(root);
    };
    const parameterText = parameterTextOf(component);
    const typeParametersText = typeParametersTextOf(component);
    const piece: GeneratedComponent = {
      statement,
      name: component.name,
      signatureNode: statement,
    };
    const asyncKeyword = component.isAsync ? 'async ' : '';
    const exportDefault = isDefaultServerFunction(statement) ? 'default ' : '';
    if (ts.isBlock(component.body)) {
      piece.signature = component.isArrow
        ? `export const ${component.name} = ${asyncKeyword}${typeParametersText}(${parameterText}) => {`
        : `export ${exportDefault}${asyncKeyword}function ${component.name}${typeParametersText}(${parameterText}) {`;
      if (component.isArrow) piece.closing = '};';
      piece.body = emitServerBody(sf, component.body, component.parameter, fail, emitOutput);
    } else {
      piece.single = `export const ${component.name} = ${asyncKeyword}${typeParametersText}(${parameterText}) => ${emitOutput(component.body)};`;
    }
    generatedByStatement.set(statement, piece);
  }

  // Pass 2: assemble the module (helper imports first — only the helpers the
  // artifact uses — then the authored statements with the components
  // replaced), recording one real source-map segment per generated line.
  const used = new Set<string>();
  for (const piece of generatedByStatement.values()) {
    const text = piece.single ?? piece.body!.map((line) => line.code).join('\n');
    for (const helper of SERVER_HELPERS) {
      if (text.includes(`${helper}(`)) used.add(helper);
    }
  }
  const segments = new SourceMapSegmentBuilder();
  const positionOf = (node: ts.Node): { line: number; column: number } => {
    const position = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    return { line: position.line + 1, column: position.character };
  };
  const mapLine = (generatedLine: number, node: ts.Node, name?: string): void => {
    const source = positionOf(node);
    segments.add({
      generatedLine,
      generatedColumn: 0,
      sourceLine: source.line,
      sourceColumn: source.column,
      ...(name === undefined ? {} : { name }),
    });
  };
  const codeLines: string[] = [
    '/**',
    ' * Generated by @openelement/compiler for server function components.',
    ' * The admitted JSX lowered to the element server constructor helpers',
    ` * (${SERVER_HELPER_SPECIFIER}); pure server output — no Part Program, no`,
    ' * element registration, no client graph edge.',
    ' */',
  ];
  if (used.size > 0) {
    codeLines.push(`import { ${[...used].sort().join(', ')} } from '${SERVER_HELPER_SPECIFIER}';`);
  }
  for (const statement of sf.statements) {
    const piece = generatedByStatement.get(statement);
    if (piece === undefined) {
      codeLines.push(statement.getText(sf));
      continue;
    }
    if (piece.single !== undefined) {
      mapLine(codeLines.length + 1, piece.signatureNode, piece.name);
      codeLines.push(piece.single);
      continue;
    }
    mapLine(codeLines.length + 1, piece.signatureNode, piece.name);
    codeLines.push(piece.signature!);
    for (const line of piece.body!) {
      mapLine(codeLines.length + 1, line.node);
      codeLines.push(...line.code.split('\n'));
    }
    codeLines.push(piece.closing ?? '}');
  }
  const code = `${codeLines.join('\n')}\n`;
  const result: CompileServerComponentResult = {
    code,
    map: segments.build(fileName, source),
    components: candidates.map(serverComponentName).sort(),
    ...(classCandidates.size === 0 ? {} : { classCandidates: [...classCandidates].sort() }),
  };
  if (liveCallSites.length > 0) {
    Object.defineProperty(result, 'callSites', {
      enumerable: false,
      configurable: true,
      value: liveCallSites,
    });
  }
  return result;
}

/**
 * The host-build admission bridge: compile `code` through the server function
 * component lane when — and only when — this module belongs to it.
 *
 * - a module carrying a retired class decorator recognized by
 *   `hasClassElementDecorator` is outside this lane: null;
 * - a module with no admitted server function component and no near-miss
 *   exported JSX function has nothing to admit: null;
 * - a near-miss (statements before the return, a block-bodied arrow, or any
 *   other exported function/arrow whose body contains JSX but is not the
 *   single-return shape) is NOT null: it goes through
 *   {@link compileServerComponentModule}, which fails closed with OEC9032.
 *   Returning null would hand the authored module to another lane unchanged;
 * - a plain script id never carries the JSX grammar: null;
 * - the `export` + `<` prefilter skips plainly inert modules. When parsing
 *   fails and there are no candidates, the host reports the syntax error.
 *
 * Everything else goes through {@link compileServerComponentModule}, whose
 * diagnostics fail the build closed.
 */
export function compileServerComponentIfAdmitted(
  code: string,
  id: string,
  options: ServerComponentCompileOptions = {},
): CompileServerComponentResult | null {
  return compileServerComponentInProject(code, id, options);
}

/** Project-backed admission for compiler host instances. */
export function compileServerComponentInProject(
  code: string,
  id: string,
  options: ServerComponentCompileOptions = {},
  project?: PropsTypeModuleResolver,
  preParsed?: () => ParsedModule,
  parseImport?: ParserPort['parseModule'],
): CompileServerComponentResult | null {
  if (!isJsxModuleId(id)) return null;
  if (!code.includes('export') || !code.includes('<')) return null;
  const parsed = preParsed !== undefined ? preParsed() : typescriptParser.parseModule(code, id);
  if (hasClassElementDecorator(parsed.sourceFile)) return null;
  const candidates = parsed.sourceFile.statements.filter(isExportedServerComponentDeclaration);
  if (candidates.length === 0) {
    if (parsed.syntaxDiagnostics.length > 0) return null;
    if (serverComponentNearMiss(parsed.sourceFile, []) === undefined) return null;
  }
  return compileServerModule(parsed, code, id, options, project, candidates, parseImport);
}
