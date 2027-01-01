/**
 * Orchestration entry for the standalone `defineElement` compiler adapter:
 * normalize one authored module and finalize the generated element module.
 */
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import ts from 'typescript';
import { isValidTagName } from '@openelement/protocol/island';
import { SSR_REGISTRY_STUB_MARKER } from '@openelement/protocol/registry-markers';
import {
  applyEdits,
  DEFINED_ELEMENT_DIAGNOSTIC,
  exportedNamesOf,
  failAt,
  failLocated,
  failStylesUnsupported,
  hasModifier,
  isDefaultExportStatement,
  isPlainRecord,
  optionsLiteral,
  propsType,
  uniquePlaceholder,
  unwrapDefinedElementExpression,
  validateDefinedElementOptions,
  type DefinedElementMerge,
  type DefinedElementSource,
  type TextEdit,
} from './defined-element-options.ts';
import {
  collectSideEffectImports,
  defineElementCall,
  failForeignDefineElementCall,
  findForeignDefineElementCalls,
  isNodeModulesModuleId,
  scanDefineElementImports,
  walkDefineElementCalls,
} from './defined-element-imports.ts';
import {
  isReferenceIdentifier,
  mergeDefinedElementModule,
  withSideEffectScripts,
} from './defined-element-merge.ts';
import {
  analyzeSourceFileLiveness,
  detectNativeDsdRoot,
  type ComponentLivenessFact,
} from './semantic-core/component-liveness.ts';
import { deriveDeterministicTag } from './semantic-core/component-tag.ts';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';

export { DEFINED_ELEMENT_DIAGNOSTIC, isNodeModulesModuleId, mergeDefinedElementModule };
export type {
  DefinedElementMerge,
  DefinedElementSource,
  DefinedElementSideEffectImports,
  DefinedElementSideEffectScript,
} from './defined-element-options.ts';
export type { MergedDefinedElement, MergeDefinedElementInput } from './defined-element-merge.ts';

export interface NormalizeDefinedElementOptions {
  /**
   * Require the authored module to declare an explicit public `tag` option.
   * Published component packages set this so the external custom-element name
   * cannot drift with module paths or upgrades.
   */
  readonly requireTag?: boolean;
}

/** True when a default export statement points at the compiled element. */
function isElementDefaultStatement(
  statement: ts.Statement,
  componentName: string,
  bindingName: string | null,
): boolean {
  if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
    const expression = unwrapDefinedElementExpression(statement.expression);
    return (
      ts.isIdentifier(expression) &&
      (expression.text === componentName || expression.text === bindingName)
    );
  }
  if (
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.moduleSpecifier === undefined &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  ) {
    for (const element of statement.exportClause.elements) {
      if (element.name.text !== 'default') continue;
      const local = (element.propertyName ?? element.name).text;
      return local === componentName || local === bindingName;
    }
  }
  return false;
}

/** Translate the public declaration into the existing generated-element compiler contract. */
export function normalizeDefinedElement(
  source: string,
  id: string,
  normalizeOptions: NormalizeDefinedElementOptions = {},
): DefinedElementSource | null {
  if (isNodeModulesModuleId(id)) return null;
  if (!source.includes('defineElement') || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return null;
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const importScan = scanDefineElementImports(file);
  const bindings = importScan.bindings;
  const foreignCalls = findForeignDefineElementCalls(file, importScan);
  if (foreignCalls.length > 0) failForeignDefineElementCall(file, foreignCalls);
  if (bindings.named.size === 0 && bindings.namespaces.size === 0) return null;

  interface DefineElementDeclaration {
    readonly statement: ts.Statement;
    readonly call: ts.CallExpression;
    readonly declarator: ts.VariableDeclaration | null;
    readonly bindingName: string | null;
    readonly directDefault: boolean;
  }

  const declarations: DefineElementDeclaration[] = [];
  for (const statement of file.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const call = defineElementCall(statement.expression, bindings);
      if (call !== null) {
        declarations.push({
          statement,
          call,
          declarator: null,
          bindingName: null,
          directDefault: true,
        });
      }
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!declaration.initializer || !ts.isIdentifier(declaration.name)) continue;
      const call = defineElementCall(declaration.initializer, bindings);
      if (call === null) continue;
      declarations.push({
        statement,
        call,
        declarator: declaration,
        bindingName: declaration.name.text,
        directDefault: false,
      });
    }
  }

  const allAliasCalls = walkDefineElementCalls(file, importScan).direct;
  if (declarations.length === 0) {
    if (allAliasCalls.length === 0) return null;
    failAt(
      file,
      allAliasCalls[0]!,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement must be called at module top level and assigned to a module binding or the default export',
    );
  }
  if (declarations.length > 1) {
    failAt(
      file,
      declarations[1]!.statement,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const found = declarations[0]!;
  for (const callNode of allAliasCalls) {
    if (callNode === found.call) continue;
    failAt(
      file,
      callNode,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const { statement, call, declarator, bindingName, directDefault } = found;
  const [componentNode, rawOptionsNode] = call.arguments;
  const component =
    componentNode === undefined ? undefined : unwrapDefinedElementExpression(componentNode);
  const optionsNode =
    rawOptionsNode === undefined ? undefined : unwrapDefinedElementExpression(rawOptionsNode);
  if (!component || !ts.isIdentifier(component) || !optionsNode) {
    failAt(
      file,
      call,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement requires a local named component and literal options',
    );
  }
  const componentName = component.text;
  const fn = file.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === componentName,
  );
  if (!fn)
    failAt(
      file,
      component,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement component must be a local function declaration',
    );
  const fnDefault = hasModifier(fn, ts.SyntaxKind.DefaultKeyword);
  const fnExported = hasModifier(fn, ts.SyntaxKind.ExportKeyword);
  const fnName = fn.name?.text ?? componentName;
  const options = optionsLiteral(optionsNode, file) as Record<string, unknown>;
  if (!options || typeof options !== 'object' || Array.isArray(options))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      'Invalid defineElement options',
    );
  // `optionsLiteral` already rejected any explicit `styles` key (including an
  // empty array, `undefined`, a getter or shorthand) and every options shape
  // that could hide one, all with STYLES_UNSUPPORTED. This guard documents the
  // post-condition for the typed options value the rest of the normalizer reads.
  if (Object.hasOwn(options, 'styles')) failStylesUnsupported(file, optionsNode);
  const validated = validateDefinedElementOptions(file, optionsNode, options);
  if (normalizeOptions.requireTag === true && typeof options.tag !== 'string') {
    failLocated(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.TAG_REQUIRED,
      'a published live component module must declare an explicit public tag through defineElement(Component, { tag })',
      "add a static tag such as { tag: 'acme-counter' } so consumer HTML, Vue and React tags never drift",
    );
  }
  const nativeDsd = detectNativeDsdRoot(file, fn, id);
  if (nativeDsd.kind === 'refused') {
    throw new CompiledElementError([...nativeDsd.diagnostics]);
  }
  const nativeRootFamily: 'shadow' | 'closed' | undefined =
    nativeDsd.kind === 'root'
      ? nativeDsd.root.mode === 'closed'
        ? 'closed'
        : 'shadow'
      : undefined;
  const declaredRoot = Object.hasOwn(options, 'root') ? validated.root : undefined;
  if (
    nativeRootFamily !== undefined &&
    declaredRoot !== undefined &&
    declaredRoot !== nativeRootFamily
  ) {
    failLocated(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      `defineElement root: "${declaredRoot}" conflicts with the native <template shadowrootmode="${nativeDsd.kind === 'root' ? nativeDsd.root.mode : 'open'}"> root`,
      'remove the deprecated root option and let <template shadowrootmode> declare the shadow root',
    );
  }
  const normalizedStem = basename(id.split('?')[0]!)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  // Trim edge hyphens without a backtracking regex: the compiler derives the
  // stem from a module path, so keep this linear even for hostile repetition.
  let stemStart = 0;
  let stemEnd = normalizedStem.length;
  while (stemStart < stemEnd && normalizedStem.charCodeAt(stemStart) === 45) stemStart += 1;
  while (stemEnd > stemStart && normalizedStem.charCodeAt(stemEnd - 1) === 45) stemEnd -= 1;
  const stem = normalizedStem.slice(stemStart, stemEnd) || 'component';
  const tag =
    (typeof options.tag === 'string' ? options.tag : undefined) ??
    'oe-' + stem + '-' + createHash('sha256').update(id).digest('hex').slice(0, 8);
  if (typeof tag !== 'string' || !isValidTagName(tag))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.TAG_INVALID,
      `Invalid custom element tag ${JSON.stringify(tag)}: use a lowercase ASCII custom-element name with at least one hyphen that is not a reserved or xml-prefixed name`,
    );
  const root = nativeRootFamily ?? validated.root;
  const propOptions = isPlainRecord(options.props)
    ? (options.props as Record<string, Record<string, unknown>>)
    : undefined;
  const defaults = propsType(fn, file);
  const authoredParameterDefaults = new Set<string>();
  const firstParameter = fn.parameters[0];
  if (firstParameter !== undefined && ts.isObjectBindingPattern(firstParameter.name)) {
    for (const element of firstParameter.name.elements) {
      if (element.initializer === undefined || element.dotDotDotToken !== undefined) continue;
      if (!ts.isIdentifier(element.name)) continue;
      const property = element.propertyName;
      const name =
        property === undefined
          ? element.name.text
          : ts.isIdentifier(property) ||
              ts.isStringLiteral(property) ||
              ts.isNumericLiteral(property)
            ? property.text
            : null;
      if (name !== null) authoredParameterDefaults.add(name);
    }
  }
  const properties =
    defaults === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(defaults).map(([name, value]) => {
            const override = propOptions?.[name];
            const keepsAuthoredDefault =
              authoredParameterDefaults.has(name) &&
              !(override !== undefined && Object.hasOwn(override, 'default'));
            return [
              name,
              {
                ...(keepsAuthoredDefault ? {} : { default: value }),
                ...override,
              },
            ];
          }),
        );
  const policy = {
    tag,
    root,
    ...(validated.hydrate === undefined ? {} : { hydrate: validated.hydrate }),
    ...(validated.delegatesFocus ? { delegatesFocus: true } : {}),
    ...(validated.formAssociated ? { formAssociated: true } : {}),
    ...(properties === undefined ? {} : { properties }),
  };

  let elementDefault = false;
  let otherDefault = false;
  const otherExportNames: string[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement) {
      if (ts.isVariableStatement(statementNode)) {
        for (const name of exportedNamesOf(statementNode)) {
          if (name !== bindingName) otherExportNames.push(name);
        }
      }
      continue;
    }
    if (statementNode === fn) {
      if (fnDefault) elementDefault = true;
      else if (fnExported) otherExportNames.push(componentName);
      continue;
    }
    if (isDefaultExportStatement(statementNode)) {
      if (isElementDefaultStatement(statementNode, componentName, bindingName))
        elementDefault = true;
      else otherDefault = true;
      // A single export clause can combine `default` with other named exports
      // (`export { Widget as default, Widget as Named, helper }`). The default
      // specifier is removed in the synthetic compile view, so the base module
      // must be preserved to keep those sibling names exported.
      otherExportNames.push(...exportedNamesOf(statementNode));
      continue;
    }
    otherExportNames.push(...exportedNamesOf(statementNode));
  }
  const bindingExportNames: string[] = [];
  if (bindingName !== null) {
    if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      bindingExportNames.push(bindingName);
    }
    for (const statementNode of file.statements) {
      if (
        !ts.isExportDeclaration(statementNode) ||
        statementNode.isTypeOnly ||
        statementNode.moduleSpecifier !== undefined ||
        statementNode.exportClause === undefined ||
        !ts.isNamedExports(statementNode.exportClause)
      )
        continue;
      for (const element of statementNode.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text;
        if (local === bindingName) bindingExportNames.push(element.name.text);
      }
    }
  }
  const named =
    bindingName !== null && bindingExportNames.includes(bindingName) ? bindingName : undefined;
  const hadExistingDefault = otherDefault;
  const defaultWasDefineElement = directDefault || elementDefault;
  const hasOtherExports = otherExportNames.length > 0;
  const needsMerge = hadExistingDefault || hasOtherExports;

  // The compiler's generated-element lane needs a default-exported local
  // function plus the sidecar policy. Build that synthetic view from the
  // authored module without deleting the component function or any other
  // authored statement it still provides.
  const compileEdits: TextEdit[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement || statementNode === fn) continue;
    if (isDefaultExportStatement(statementNode)) {
      compileEdits.push({
        start: statementNode.getStart(file),
        end: statementNode.end,
        value: '',
      });
    }
  }
  if (fnExported || fnDefault) {
    for (const modifier of ts.getModifiers(fn) ?? []) {
      if (
        modifier.kind === ts.SyntaxKind.ExportKeyword ||
        modifier.kind === ts.SyntaxKind.DefaultKeyword
      ) {
        let end = modifier.end;
        while (end < source.length && /\s/.test(source[end]!)) end += 1;
        compileEdits.push({ start: modifier.getStart(file), end, value: '' });
      }
    }
  }
  if (ts.isExportAssignment(statement)) {
    compileEdits.push({
      start: statement.getStart(file),
      end: statement.end,
      value: `export default ${componentName};`,
    });
  } else if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations;
    const declaratorIndex = declarator === null ? -1 : declarations.indexOf(declarator);
    if (declarations.length === 1) {
      compileEdits.push({
        start: statement.getStart(file),
        end: statement.end,
        value: `export default ${componentName};`,
      });
    } else if (declaratorIndex >= 0) {
      if (declaratorIndex === 0) {
        compileEdits.push({
          start: declarations[0]!.getStart(file),
          end: declarations[1]!.getStart(file),
          value: '',
        });
      } else {
        compileEdits.push({
          start: declarations[declaratorIndex - 1]!.end,
          end: declarations[declaratorIndex]!.end,
          value: '',
        });
      }
      compileEdits.push({
        start: statement.end,
        end: statement.end,
        value: `\nexport default ${componentName};`,
      });
    }
  }
  const compileSource =
    applyEdits(source, compileEdits) + `\nexport const openElement = ${JSON.stringify(policy)};\n`;

  let merge: DefinedElementMerge | undefined;
  if (needsMerge) {
    const placeholder = uniquePlaceholder(source);
    const baseEdits: TextEdit[] = [];
    // Replace the defineElement call itself: a binding keeps its declaration
    // (`export const X = placeholder;` / `const X = placeholder;` / a multi-
    // declarator list keeps its other declarators), and `export default
    // defineElement(...)` becomes `export default placeholder;`.
    baseEdits.push({ start: call.getStart(file), end: call.end, value: placeholder });
    const fnStart = fn.getStart(file);
    const fnEnd = fn.end;
    if (fnDefault) {
      // The component function WAS the module's default export; it becomes the
      // compiled element class, never a dangling identifier.
      baseEdits.push({ start: fnStart, end: fnEnd, value: `export default ${placeholder};` });
    } else if (fnExported) {
      // A named export of the component function becomes an alias of the
      // compiled element class (the authored function no longer exists).
      baseEdits.push({
        start: fnStart,
        end: fnEnd,
        value: `export { ${placeholder} as ${fnName} };`,
      });
    } else {
      baseEdits.push({ start: fnStart, end: fnEnd, value: '' });
    }
    const callStart = call.getStart(file);
    const callEnd = call.end;
    const inside = (node: ts.Node, start: number, end: number): boolean =>
      node.getStart(file) >= start && node.end <= end;
    const rewrite = (node: ts.Node): void => {
      if (inside(node, fnStart, fnEnd) || inside(node, callStart, callEnd)) return;
      if (ts.isIdentifier(node) && node.text === componentName) {
        const parent = node.parent;
        if (
          (ts.isJsxOpeningElement(parent) ||
            ts.isJsxSelfClosingElement(parent) ||
            ts.isJsxClosingElement(parent)) &&
          parent.tagName === node
        ) {
          failAt(
            file,
            node,
            DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
            `defineElement component ${componentName} is compiled as custom element <${tag}>; ` +
              `render it by tag (<${tag} />) instead of a JSX component reference <${componentName} />`,
          );
        }
        if (ts.isExportSpecifier(parent)) {
          const exportDeclaration = parent.parent?.parent;
          if (
            exportDeclaration !== undefined &&
            ts.isExportDeclaration(exportDeclaration) &&
            exportDeclaration.moduleSpecifier !== undefined
          )
            return;
          if (parent.propertyName === node) {
            // `export { Widget as Foo }` — local binding position.
            baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
          } else if (parent.propertyName === undefined && parent.name === node) {
            // `export { Widget }` — keep the exported name while pointing at
            // the element class.
            baseEdits.push({
              start: parent.getStart(file),
              end: parent.end,
              value: `${placeholder} as ${node.text}`,
            });
          }
          return;
        }
        if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
          // `{ Widget }` must keep its property key when the value changes.
          baseEdits.push({
            start: parent.getStart(file),
            end: parent.end,
            value: `${node.text}: ${placeholder}`,
          });
          return;
        }
        if (isReferenceIdentifier(node)) {
          baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
        }
        return;
      }
      ts.forEachChild(node, rewrite);
    };
    for (const statementNode of file.statements) {
      if (statementNode === fn) continue;
      if (ts.isImportDeclaration(statementNode)) continue;
      if (ts.isExportDeclaration(statementNode) && statementNode.moduleSpecifier !== undefined)
        continue;
      if (statementNode === statement) {
        // The defineElement call is replaced as a whole; sibling declarators in
        // the same statement may still reference the component function.
        if (ts.isVariableStatement(statementNode)) {
          for (const declaration of statementNode.declarationList.declarations) {
            if (declaration === declarator || declaration.initializer === undefined) continue;
            rewrite(declaration.initializer);
          }
        }
        continue;
      }
      rewrite(statementNode);
    }
    merge = {
      mode: hadExistingDefault ? 'server' : 'preserve',
      baseSource: applyEdits(source, baseEdits),
      placeholder,
      hadExistingDefault,
      defaultWasDefineElement,
      ...(bindingName === null ? {} : { declaredName: bindingName }),
    };
  }

  const sideEffectImports = collectSideEffectImports(file, source);
  return {
    tag,
    root,
    ...(validated.hydrate === undefined ? {} : { hydrate: validated.hydrate }),
    ...(named === undefined ? {} : { named }),
    ...(sideEffectImports === undefined ? {} : { sideEffectImports }),
    source: compileSource,
    ...(merge === undefined ? {} : { merge }),
  };
}

/**
 * Standalone zero-config admission: derive the site fact for a module that
 * uses neither a sidecar nor `defineElement`. Its deterministic tag comes from
 * the same B4-03 resolver the Router island scanner uses, and its root comes
 * from the component's native `<template shadowrootmode>` (or Light DOM).
 * Returns null for modules with no live exported component; those stay on the
 * server component lane.
 */
export function normalizeZeroConfigStandaloneComponent(
  source: string,
  id: string,
): DefinedElementSource | null {
  if (isNodeModulesModuleId(id)) return null;
  if (!/\.[cm]?[jt]sx?(?:\?|$)/.test(id) || !source.includes('<')) return null;
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const liveness = analyzeSourceFileLiveness(file, { file: id });
  if (liveness.components.length === 0) return null;
  if (liveness.components.some((component) => component.sidecar)) return null;
  const live = liveness.components.filter((component) => component.liveness === 'live');
  if (live.length === 0) return null;
  const rootComponent: ComponentLivenessFact =
    live.find((component) => component.exportName === 'default') ?? live[0]!;
  const root =
    rootComponent.rootMode === 'shadow-open'
      ? 'shadow'
      : rootComponent.rootMode === 'shadow-closed'
        ? 'closed'
        : 'light';
  const sideEffectImports = collectSideEffectImports(file, source);
  return {
    source,
    tag: rootComponent.generatedTag ?? deriveDeterministicTag(id),
    root,
    ...(rootComponent.exportName === 'default' ? {} : { named: rootComponent.exportName }),
    ...(sideEffectImports === undefined ? {} : { sideEffectImports }),
  };
}

/**
 * The generated-element site fact a `defineElement` declaration carries.
 * The declaration itself owns this fact, so both the standalone compiler
 * plugin and the Router dev transform compile the component under the same
 * tag/root instead of asking the host's island scan (which does not own a
 * plain `defineElement` module).
 */
export function definedElementSite(definition: DefinedElementSource): {
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly standalone: true;
  readonly standaloneStyles?: readonly string[];
  readonly standaloneScripts?: readonly string[];
} {
  const sideEffects = definition.sideEffectImports;
  const styles = sideEffects?.styles ?? [];
  // A mixed module's base already carries its non-CSS side effects (the merge
  // re-attaches any a compiled base dropped), so the generated leaf only owns
  // them for a standalone module.
  const scripts =
    definition.merge === undefined
      ? (sideEffects?.scripts.map((script) => script.statement) ?? [])
      : [];
  return {
    tag: definition.tag,
    root: definition.root,
    standalone: true,
    ...(styles.length === 0 ? {} : { standaloneStyles: styles }),
    ...(scripts.length === 0 ? {} : { standaloneScripts: scripts }),
  };
}

/** The self-registration tail appended to a `defineElement` module. */
export function definedElementRegistration(tag: string, binding: string): string {
  const tagJson = JSON.stringify(tag);
  const ssrMarker = JSON.stringify(SSR_REGISTRY_STUB_MARKER);
  return (
    `\nif (typeof customElements !== 'undefined') {\n` +
    `  const previous = customElements.get(${tagJson});\n` +
    `  if (previous && previous !== ${binding} && customElements[${ssrMarker}] !== true) throw new Error('Custom element tag already registered: ${tag}');\n` +
    `  if (!previous || (customElements[${ssrMarker}] === true && previous !== ${binding})) customElements.define(${tagJson}, ${binding});\n` +
    `}\n`
  );
}

/**
 * Resolve the authored base module a mixed `defineElement` module keeps
 * alongside the generated element. A page-bearing base goes through the host's
 * server-component lane (one callback, so every host compiles it the same
 * way); a preserve-mode base ships as authored.
 */
export async function resolveDefinedElementBaseSource(
  definition: DefinedElementSource,
  compileServerBase: (
    baseSource: string,
  ) => Promise<string | null | undefined> | string | null | undefined,
): Promise<string | undefined> {
  const merge = definition.merge;
  if (merge === undefined) return undefined;
  if (merge.mode === 'preserve') return merge.baseSource;
  const compiled = await compileServerBase(merge.baseSource);
  return compiled === null || compiled === undefined ? merge.baseSource : compiled;
}

export interface FinalizedDefinedElementModule {
  readonly code: string;
  /** The generated element class binding in `code` (for tests/diagnostics). */
  readonly elementLocal: string;
  /** True when the element was merged into an authored base module. */
  readonly merged: boolean;
}

/**
 * The ONE definition-module result assembly shared by the build plugin and the
 * Router dev transform: a pure `defineElement` module becomes the generated
 * class plus its self-registration (and declared named export); a mixed module
 * is merged with its compiled/preserved base and then registers the element
 * binding. Keeping this here is what prevents the dev host from drifting from
 * the build path again.
 */
export function finalizeDefinedElementModule(input: {
  readonly definition: DefinedElementSource;
  readonly generatedCode: string;
  readonly mergedBaseCode?: string;
}): FinalizedDefinedElementModule {
  const { definition, generatedCode, mergedBaseCode } = input;
  if (definition.merge !== undefined) {
    if (mergedBaseCode === undefined) {
      throw new Error('defineElement mixed module is missing its base module');
    }
    const merged = mergeDefinedElementModule({
      definition,
      generatedCode,
      baseCode: mergedBaseCode,
    });
    return {
      code:
        withSideEffectScripts(definition, merged.code) +
        definedElementRegistration(definition.tag, merged.elementLocal),
      elementLocal: merged.elementLocal,
      merged: true,
    };
  }
  const binding = /export default (\w+);/.exec(generatedCode)?.[1];
  if (!binding) throw new Error('Missing generated element export');
  const registration = definedElementRegistration(definition.tag, binding);
  const alreadyExported =
    definition.named !== undefined &&
    new RegExp('\\bas\\s+' + definition.named + '\\s*}').test(generatedCode);
  const named =
    definition.named && !alreadyExported ? `export { ${binding} as ${definition.named} };\n` : '';
  return {
    code: withSideEffectScripts(definition, generatedCode) + registration + named,
    elementLocal: binding,
    merged: false,
  };
}
