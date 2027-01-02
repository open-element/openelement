import { OpenElementError } from '@openelement/protocol/errors';
import type { CompilerDiagnostic } from '@openelement/protocol/errors';
import { HYDRATE_STRATEGIES, type HydrateStrategy } from '@openelement/protocol/island';
import { VOID_TAGS, escapeHtml } from '@openelement/protocol/security';
import { collectPatternNames, isAstNode, nodeField, offsetToLocation } from './parse.ts';
import type {
  AstNode,
  ExportDefaultDeclarationNode,
  ExportNamedDeclarationNode,
  FunctionNode,
  ImportDeclarationNode,
  VariableDeclarationNode,
} from './parse.ts';
import type { AnalyzedComponent, ModuleAnalysis } from './liveness.ts';
import {
  lowerComponentJsx,
  lowerJsxExpression,
  type IrAttr,
  type IrElement,
  type IrList,
  type IrNode,
} from './jsx.ts';
import { stripTypes, stripTypesWithReplacements, type SourceReplacement } from './ts-strip.ts';
export interface ResolvedComponentTarget {
  readonly kind: 'live' | 'static';
  readonly tag?: string;
  readonly moduleId: string;
  readonly ssrExport: string;
}
export type ResolveImport = (specifier: string, importer: string) => ResolvedComponentTarget | null;
export interface SsrCodegenOptions {
  readonly resolveImport?: ResolveImport;
  readonly styles?: readonly string[];
  readonly resolveStyleUrl?: (specifier: string, importer: string) => string;
  readonly clientOnly?: boolean;
  readonly stripSideEffectCss?: boolean;
}
interface ComponentImport {
  readonly source: string;
  readonly imported: string;
  readonly local: string;
}
const SSR_HELPER_NAME: Readonly<Record<string, string>> = Object.fromEntries(
  (
    'signal:__ssrSignal computed:__ssrComputed ref:__ssrRef effect:__ssrEffect ' +
    'onConnect:__ssrNoop onDispose:__ssrNoop onError:__ssrNoop onPropertyChange:__ssrNoop ' +
    'onCleanup:__ssrNoop emit:__ssrEmit useHost:__ssrUseHost useFormInternals:__ssrFormInternals ' +
    'defineElement:__ssrDefineElement createContext:__ssrCreateContext ' +
    'provideContext:__ssrProvideContext useContext:__ssrUseContext batch:__ssrBatch untrack:__ssrUntrack'
  )
    .split(' ')
    .map((entry) => entry.split(':') as [string, string]),
);
const SSR_TRUSTED: ReadonlySet<string> = new Set(
  'trustedHtml isTrustedHtml unwrapTrustedHtml'.split(' '),
);
const SSR_HELPERS: Readonly<Record<string, string>> = {
  __ssrSignal:
    'const __ssrSignal = (init) => ({ get value() { return init; }, peek() { return init; } });',
  __ssrComputed:
    'const __ssrComputed = (fn) => ({ get value() { return fn(); }, peek() { return fn(); } });',
  __ssrRef: 'const __ssrRef = (current = null) => ({ current });',
  __ssrNoop: 'const __ssrNoop = () => {};',
  __ssrEffect: 'const __ssrEffect = () => () => {};',
  __ssrEmit: 'const __ssrEmit = () => false;',
  __ssrUseHost: 'const __ssrUseHost = () => null;',
  __ssrFormInternals:
    'const __ssrFormInternals = () => ({ setFormValue() {}, setValidity() {}, checkValidity() { return true; }, reportValidity() { return true; }, get validationMessage() { return ""; }, get validity() { return {}; }, get states() { return new Set(); }, get form() { return null; } });',
  __ssrDefineElement: 'const __ssrDefineElement = (component) => component;',
  __ssrCreateContext:
    'const __ssrCreateContext = (key, defaultValue) => Object.freeze({ key, defaultValue });',
  __ssrBatch: 'const __ssrBatch = (fn) => fn();',
  __ssrUntrack: 'const __ssrUntrack = (fn) => fn();',
  __ssrContextStack: 'const __ssrContextStack = [];',
  __ssrProvideContext:
    'const __ssrProvideContext = (context, value) => { const frame = __ssrContextStack[__ssrContextStack.length - 1]; if (frame) frame.push([context, value]); return () => {}; };',
  __ssrUseContext:
    'const __ssrUseContext = (context) => { for (let i = __ssrContextStack.length - 1; i >= 0; i--) { const frame = __ssrContextStack[i]; for (let j = frame.length - 1; j >= 0; j--) { const entry = frame[j]; if (entry[0] === context || entry[0]?.key === context?.key) { const value = entry[1]; if (value && typeof value === "object" && "value" in value) return value; return { get value() { return value; }, peek: () => value }; } } } const fallback = context?.defaultValue; return { get value() { return fallback; }, peek: () => fallback }; };',
};
const q = (value: string): string => JSON.stringify(value);
function combine(parts: readonly string[]): string {
  if (parts.length === 0) return '""';
  if (parts.length === 1) return parts[0]!;
  return `(${parts.map((part) => `(${part})`).join(' + ')})`;
}
class SsrGenerator {
  private readonly analysis: ModuleAnalysis;
  private readonly options: SsrCodegenOptions;
  private readonly htmlImports = new Map<string, string>();
  private readonly neededHelpers = new Set<string>();
  private readonly aliasDefs: string[] = [];
  private readonly componentImports: ComponentImport[] = [];
  private readonly resolvedByLocal = new Map<string, ResolvedComponentTarget>();
  private readonly replacedLocals = new Set<string>();
  private readonly handledElementLocals = new Set<string>();
  private readonly usedLocals = new Set<string>();
  private readonly loweredRoots = new Map<AnalyzedComponent, readonly IrNode[]>();
  private hydrationMarkers = true;
  constructor(analysis: ModuleAnalysis, options: SsrCodegenOptions) {
    this.analysis = analysis;
    this.options = options;
    for (const statement of analysis.program.body) {
      if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
        const id = nodeField<AstNode | null>(statement, 'id');
        const name = id?.type === 'Identifier' ? nodeField<string>(id, 'name') : undefined;
        if (name) this.usedLocals.add(name);
      } else if (statement.type === 'VariableDeclaration') {
        for (const declarator of (statement as VariableDeclarationNode).declarations) {
          if (declarator.id.type === 'Identifier') {
            const name = nodeField<string>(declarator.id, 'name');
            if (name) this.usedLocals.add(name);
          }
        }
      }
    }
    for (const binding of analysis.imports) this.usedLocals.add(binding.localName);
  }
  generate(): string {
    for (const binding of this.analysis.imports) {
      if (
        (binding.source !== '@openelement/element' &&
          binding.source !== '@openelement/element/runtime') ||
        binding.kind !== 'named'
      ) {
        continue;
      }
      const canonical = binding.importedName;
      if (SSR_TRUSTED.has(canonical)) {
        this.addHtmlImport(binding.localName, canonical);
        this.handledElementLocals.add(binding.localName);
        continue;
      }
      const helper = SSR_HELPER_NAME[canonical];
      if (!helper) continue;
      this.neededHelpers.add(helper);
      this.handledElementLocals.add(binding.localName);
      if (canonical === 'provideContext' || canonical === 'useContext') {
        this.neededHelpers.add('__ssrContextStack');
      }
      this.aliasDefs.push(`const ${binding.localName} = ${helper};`);
    }
    this.preResolveImports();
    const statements = this.emitModuleStatements();
    const sections: string[] = [];
    const imports = this.buildImports();
    if (imports.length > 0) sections.push(imports.join('\n'));
    const helpers: string[] = [];
    for (const helper of Object.keys(SSR_HELPERS)) {
      if (this.neededHelpers.has(helper)) helpers.push(SSR_HELPERS[helper]!);
    }
    helpers.push(...this.aliasDefs);
    if (helpers.length > 0) sections.push(helpers.join('\n'));
    if (statements.length > 0) sections.push(statements.join('\n\n'));
    return `${sections.join('\n\n')}\n`;
  }
  private addHtmlImport(local: string, imported: string): void {
    if (!this.htmlImports.has(local)) this.htmlImports.set(local, imported);
  }
  private preResolveImports(): void {
    const resolver = this.options.resolveImport;
    if (!resolver) return;
    for (const binding of this.analysis.componentImports) {
      if (
        binding.source === '@openelement/element' ||
        binding.source === '@openelement/element/runtime' ||
        this.resolvedByLocal.has(binding.localName)
      ) {
        continue;
      }
      const target = resolver(binding.source, this.analysis.filePath);
      if (!target) continue;
      const effective: ResolvedComponentTarget =
        target.kind === 'static' && binding.kind === 'named' && binding.importedName !== 'default'
          ? { ...target, ssrExport: binding.importedName }
          : target;
      this.resolvedByLocal.set(binding.localName, effective);
      this.replacedLocals.add(binding.localName);
      const existing = this.componentImports.find(
        (entry) => entry.source === effective.moduleId && entry.imported === effective.ssrExport,
      );
      if (existing) {
        if (effective.kind === 'live') continue;
        this.resolvedByLocal.set(binding.localName, {
          ...effective,
          ssrExport: effective.ssrExport,
        });
        continue;
      }
      let local: string;
      if (effective.kind === 'static') {
        local =
          effective.ssrExport === binding.localName
            ? binding.localName
            : this.uniqueLocal(binding.localName);
      } else {
        local = this.uniqueLocal(effective.ssrExport);
      }
      this.componentImports.push({
        source: effective.moduleId,
        imported: effective.ssrExport,
        local,
      });
    }
  }
  private uniqueLocal(preferred: string): string {
    if (!this.usedLocals.has(preferred)) {
      this.usedLocals.add(preferred);
      return preferred;
    }
    let index = 1;
    while (this.usedLocals.has(`${preferred}_${index}`)) index += 1;
    const candidate = `${preferred}_${index}`;
    this.usedLocals.add(candidate);
    return candidate;
  }
  private buildImports(): string[] {
    const lines: string[] = [];
    const htmlEntries = [...this.htmlImports.entries()].sort((a, b) =>
      a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1].localeCompare(b[1]),
    );
    if (htmlEntries.length > 0) {
      const specs = htmlEntries.map(([local, imported]) =>
        local === imported ? imported : `${imported} as ${local}`,
      );
      lines.push(`import { ${specs.join(', ')} } from '@openelement/element/html';`);
    }
    const generated = new Map<string, { imported: string; local: string }[]>();
    for (const entry of this.componentImports) {
      const list = generated.get(entry.source) ?? [];
      if (!list.some((item) => item.imported === entry.imported && item.local === entry.local)) {
        list.push({ imported: entry.imported, local: entry.local });
      }
      generated.set(entry.source, list);
    }
    for (const [source, specs] of generated) {
      const rendered = specs.map((spec) =>
        spec.imported === spec.local ? spec.imported : `${spec.imported} as ${spec.local}`,
      );
      lines.push(`import { ${rendered.join(', ')} } from ${q(source)};`);
    }
    lines.push(...this.preservedImports());
    return lines;
  }
  private preservedImports(): string[] {
    const lines: string[] = [];
    const dropCss = this.shouldDropCss();
    for (const statement of this.analysis.program.body) {
      if (statement.type !== 'ImportDeclaration') continue;
      const declaration = statement as ImportDeclarationNode;
      const source = nodeField<string>(declaration.source, 'value') ?? '';
      if (declaration.importKind === 'type') continue;
      if (declaration.specifiers.length === 0) {
        if (dropCss && source.split('?', 1)[0]?.endsWith('.css') === true) continue;
        lines.push(`import ${q(source)};`);
        continue;
      }
      const isElement =
        source === '@openelement/element' || source === '@openelement/element/runtime';
      const defaultSpecs: string[] = [];
      const namespaces: string[] = [];
      const named: string[] = [];
      for (const specifier of declaration.specifiers) {
        if (specifier.importKind === 'type') continue;
        const localName = specifier.local?.name ?? '';
        if (!localName || this.replacedLocals.has(localName)) continue;
        if (isElement && this.handledElementLocals.has(localName)) continue;
        if (specifier.type === 'ImportDefaultSpecifier') defaultSpecs.push(localName);
        else if (specifier.type === 'ImportNamespaceSpecifier')
          namespaces.push(`* as ${localName}`);
        else {
          const imported = specifier.imported;
          const importedName = imported
            ? (nodeField<string>(imported, 'name') ??
              String(nodeField<string | number>(imported, 'value') ?? localName))
            : localName;
          named.push(importedName === localName ? localName : `${importedName} as ${localName}`);
        }
      }
      const clauses = [
        ...defaultSpecs,
        ...namespaces,
        ...(named.length > 0 ? [`{ ${named.join(', ')} }`] : []),
      ];
      if (clauses.length > 0) lines.push(`import ${clauses.join(', ')} from ${q(source)};`);
    }
    return lines;
  }
  private shouldDropCss(): boolean {
    if (this.options.stripSideEffectCss === true) return true;
    const live = this.analysis.components.filter((component) => component.liveness === 'live');
    return live.length > 0 && live.every((component) => component.rootMode !== 'light');
  }
  private emitModuleStatements(): string[] {
    const componentFunctions = new Set<FunctionNode>();
    const componentNames = new Set<string>();
    for (const component of [...this.analysis.localComponents, ...this.analysis.components]) {
      componentFunctions.add(component.functionNode);
      componentNames.add(component.name);
    }
    const preserved = this.preservedStatements(componentFunctions, componentNames);
    const compiled = [
      ...this.analysis.localComponents.map((component) => this.emitStatic(component)),
      ...this.analysis.components.map((component) =>
        component.liveness === 'live' ? this.emitLive(component) : this.emitStatic(component),
      ),
    ];
    return [...preserved, ...compiled];
  }
  private handledInit(
    init: AstNode | null,
    componentFunctions: ReadonlySet<FunctionNode>,
  ): boolean {
    if (!init) return false;
    if (componentFunctions.has(init as FunctionNode)) return true;
    if (init.type === 'CallExpression') {
      const args = nodeField<readonly AstNode[]>(init, 'arguments') ?? [];
      if (args[0] && componentFunctions.has(args[0] as FunctionNode)) return true;
    }
    return false;
  }
  private preservedStatements(
    componentFunctions: ReadonlySet<FunctionNode>,
    componentNames: ReadonlySet<string>,
  ): string[] {
    const out: string[] = [];
    const keepDeclarators = (variable: VariableDeclarationNode, exported: boolean): void => {
      const kept: string[] = [];
      for (const declarator of variable.declarations) {
        const id = declarator.id;
        const name = id.type === 'Identifier' ? nodeField<string>(id, 'name') : undefined;
        if (name === 'openElement' || (name && componentNames.has(name))) continue;
        if (this.handledInit(declarator.init, componentFunctions)) continue;
        const text = this.emitWithJsx(declarator);
        if (text) kept.push(text);
      }
      if (kept.length > 0)
        out.push(`${exported ? 'export ' : ''}${variable.kind} ${kept.join(', ')};`);
    };
    for (const statement of this.analysis.program.body) {
      if (
        statement.type === 'ImportDeclaration' ||
        statement.type === 'TSInterfaceDeclaration' ||
        statement.type === 'TSTypeAliasDeclaration' ||
        statement.type === 'EmptyStatement'
      ) {
        continue;
      }
      if (statement.type === 'ExportDefaultDeclaration') {
        const inner = (statement as ExportDefaultDeclarationNode).declaration;
        if (componentFunctions.has(inner as FunctionNode)) continue;
        if (
          inner.type === 'Identifier' &&
          componentNames.has(nodeField<string>(inner, 'name') ?? '')
        )
          continue;
        if (inner.type === 'CallExpression' && this.handledInit(inner, componentFunctions)) {
          continue;
        }
        const text = this.emitWithJsx(statement);
        if (text) out.push(text);
        continue;
      }
      if (statement.type === 'ExportNamedDeclaration') {
        const declaration = statement as ExportNamedDeclarationNode;
        if (declaration.exportKind === 'type') continue;
        const inner = declaration.declaration;
        if (!inner) {
          const text = this.emitWithJsx(statement);
          if (text) out.push(text);
          continue;
        }
        if (inner.type.startsWith('TS')) continue;
        if (inner.type === 'FunctionDeclaration') {
          if (componentFunctions.has(inner as FunctionNode)) continue;
          const text = this.emitWithJsx(inner);
          if (text) out.push(`export ${text}`);
          continue;
        }
        if (inner.type === 'VariableDeclaration') {
          keepDeclarators(inner as VariableDeclarationNode, true);
          continue;
        }
        const text = this.emitWithJsx(statement);
        if (text) out.push(text);
        continue;
      }
      if (statement.type === 'VariableDeclaration') {
        keepDeclarators(statement as VariableDeclarationNode, false);
        continue;
      }
      if (statement.type === 'FunctionDeclaration') {
        if (componentFunctions.has(statement as FunctionNode)) continue;
        const text = this.emitWithJsx(statement);
        if (text) out.push(text);
        continue;
      }
      const text = this.emitWithJsx(statement);
      if (text) out.push(text);
    }
    return out;
  }
  private rootOf(component: AnalyzedComponent): readonly IrNode[] {
    let root = this.loweredRoots.get(component);
    if (!root) {
      root = lowerComponentJsx(component, this.analysis.source, this.analysis.filePath);
      this.loweredRoots.set(component, root);
    }
    return root;
  }
  private declaredSetupNames(component: AnalyzedComponent): Set<string> {
    const names = new Set<string>();
    for (const statement of component.setupStatements) {
      if (statement.type === 'VariableDeclaration') {
        for (const declarator of nodeField<readonly AstNode[]>(statement, 'declarations') ?? []) {
          collectPatternNames(nodeField<AstNode>(declarator, 'id'), names);
        }
      } else if (
        statement.type === 'FunctionDeclaration' ||
        statement.type === 'ClassDeclaration'
      ) {
        const id = nodeField<AstNode | null>(statement, 'id');
        if (id?.type === 'Identifier') {
          const name = nodeField<string>(id, 'name');
          if (name) names.add(name);
        }
      }
    }
    return names;
  }
  private jsxReplacements(node: AstNode): SourceReplacement[] {
    const found: AstNode[] = [];
    const visit = (current: AstNode): void => {
      if (current.type === 'JSXElement' || current.type === 'JSXFragment') {
        found.push(current);
        return;
      }
      for (const [key, value] of Object.entries(current as unknown as Record<string, unknown>)) {
        if (key === 'type' || key === 'start' || key === 'end' || key === 'raw') continue;
        if (Array.isArray(value)) {
          for (const item of value) if (isAstNode(item)) visit(item);
        } else if (isAstNode(value)) {
          visit(value);
        }
      }
    };
    visit(node);
    return found.map((jsx) => ({
      start: jsx.start,
      end: jsx.end,
      text: this.emitNodes(lowerJsxExpression(jsx, this.analysis.source, this.analysis.filePath)),
    }));
  }
  private emitWithJsx(node: AstNode): string {
    const replacements = this.jsxReplacements(node);
    if (replacements.length === 0) return stripTypes(node, this.analysis.source).trim();
    return stripTypesWithReplacements(node, this.analysis.source, replacements).trim();
  }
  private emitExprWithJsx(node: AstNode): string {
    return this.emitWithJsx(node);
  }
  private paramBinding(component: AnalyzedComponent, propsName: string, indent: string): string[] {
    const param = component.functionNode.params[0];
    if (!param) return [];
    const source = this.analysis.source;
    let pattern: AstNode = param;
    let fallback: string | null = null;
    if (pattern.type === 'AssignmentPattern') {
      const left = nodeField<AstNode>(pattern, 'left');
      const right = nodeField<AstNode>(pattern, 'right');
      if (left) pattern = left;
      if (right) fallback = this.emitWithJsx(right);
    }
    const value = fallback ? `${propsName} ?? (${fallback})` : propsName;
    if (pattern.type === 'Identifier') {
      const name = nodeField<string>(pattern, 'name') ?? '';
      return name && name !== propsName ? [`${indent}const ${name} = ${value};`] : [];
    }
    const text = stripTypes(pattern, source).trim();
    return text ? [`${indent}const ${text} = ${value};`] : [];
  }
  private setupLines(component: AnalyzedComponent, indent: string): string[] {
    const lines: string[] = [];
    for (const statement of component.setupStatements) {
      const text = this.emitWithJsx(statement);
      if (text) lines.push(`${indent}${text.replace(/\n/g, `\n${indent}`)}`);
    }
    return lines;
  }
  private emitStatic(component: AnalyzedComponent): string {
    const exported = this.analysis.components.includes(component);
    const declared = this.declaredSetupNames(component);
    const propsParam = declared.has('props') ? '__props' : 'props';
    const previousMarkers = this.hydrationMarkers;
    this.hydrationMarkers = false;
    let setup: string[];
    let body: string;
    try {
      setup = this.setupLines(component, '  ');
      body = this.emitNodes(this.rootOf(component));
    } finally {
      this.hydrationMarkers = previousMarkers;
    }
    const lines = [
      `${exported ? 'export ' : ''}function ${component.name}(${propsParam} = {}) {`,
      ...this.paramBinding(component, propsParam, '  '),
      ...setup,
      `  return ${body};`,
      '}',
    ];
    if (component.exportName === 'default') lines.push(`export default ${component.name};`);
    return lines.join('\n');
  }
  private emitLive(component: AnalyzedComponent): string {
    const declared = this.declaredSetupNames(component);
    const propsParam = declared.has('props') ? '__props' : 'props';
    const optsParam = declared.has('opts') ? '__opts' : 'opts';
    const lines = [`export function ${component.name}__ssr(${propsParam}, ${optsParam} = {}) {`];
    const context = this.neededHelpers.has('__ssrContextStack');
    const indent = context ? '    ' : '  ';
    if (context)
      lines.push('  const __frame = [];', '  __ssrContextStack.push(__frame);', '  try {');
    lines.push(
      ...this.paramBinding(component, propsParam, indent),
      ...this.setupLines(component, indent),
    );
    const inner = this.emitNodes(this.rootOf(component));
    this.addHtmlImport('renderIslandHost', 'renderIslandHost');
    const options = [
      `tag: ${q(component.tag)}`,
      `root: ${q(component.rootMode)}`,
      `hydrate: ${optsParam}.activate`,
      `media: ${optsParam}.media`,
      `props: ${propsParam}`,
    ];
    if (component.rootMode === 'light') {
      options.push(`children: ${inner}`);
    } else {
      options.push(`shadow: ${inner}`, `children: ${optsParam}.children`);
      if (component.shadowDelegatesFocus) options.push('shadowDelegatesFocus: true');
      const styles = this.stylesFor(component);
      if (styles.length > 0) options.push(`styles: [${styles.map(q).join(', ')}]`);
    }
    lines.push(`${indent}return renderIslandHost({ ${options.join(', ')} });`);
    if (context) lines.push('  } finally {', '    __ssrContextStack.pop();', '  }');
    lines.push('}');
    if (component.exportName === 'default') lines.push(`export default ${component.name}__ssr;`);
    return lines.join('\n');
  }
  private stylesFor(component: AnalyzedComponent): string[] {
    if (this.options.styles) return [...this.options.styles];
    const resolver = this.options.resolveStyleUrl;
    return component.cssImports.map((specifier) =>
      resolver ? resolver(specifier, this.analysis.filePath) : specifier,
    );
  }
  private emitNodes(nodes: readonly IrNode[]): string {
    return combine(nodes.map((node) => this.emitNode(node)));
  }
  private emitNode(node: IrNode): string {
    if (node.kind === 'text') return q(escapeHtml(node.value));
    if (node.kind === 'sep') return this.hydrationMarkers ? '"<!---->"' : '""';
    if (node.kind === 'text-expr') {
      this.addHtmlImport('__t', '__t');
      const rendered = `__t(${this.emitExprWithJsx(node.expr)})`;
      return this.hydrationMarkers ? `(${rendered} || " ")` : rendered;
    }
    if (node.kind === 'cond') {
      const test = this.emitExprWithJsx(node.test);
      const branches = `((${test}) ? ${this.emitNodes(node.consequent)} : ${this.emitNodes(node.alternate)})`;
      return this.hydrationMarkers
        ? `(${q('<!--oe:b:start-->')} + ${branches} + ${q('<!--oe:b:end-->')})`
        : branches;
    }
    if (node.kind === 'list') return this.emitList(node);
    return node.isComponent ? this.emitComponentCall(node) : this.emitIntrinsic(node);
  }
  private emitList(node: IrList): string {
    const collection = this.emitExprWithJsx(node.collectionExpr);
    const params = node.indexName ? `${node.itemName}, ${node.indexName}` : node.itemName;
    const body = this.emitNodes(node.body);
    const setup = node.setupStatements
      .map((statement) => this.emitWithJsx(statement))
      .filter(Boolean);
    const callback =
      setup.length === 0
        ? `(${params}) => (${body})`
        : `(${params}) => { ${setup.join(' ')} return ${body}; }`;
    const list = `(${collection}).map(${callback}).join('')`;
    return this.hydrationMarkers
      ? `(${q('<!--oe:l:start-->')} + ${list} + ${q('<!--oe:l:end-->')})`
      : list;
  }
  private emitIntrinsic(element: IrElement): string {
    const entries: string[] = [];
    for (const attr of element.attrs) entries.push(...this.emitIntrinsicAttr(attr));
    const attrs = entries.length > 0 ? `{ ${entries.join(', ')} }` : 'null';
    this.addHtmlImport('__h', '__h');
    if (VOID_TAGS.has(element.tag.toLowerCase())) return `__h(${q(element.tag)}, ${attrs})`;
    const children = element.children.map((child) => this.emitNode(child));
    return children.length > 0
      ? `__h(${q(element.tag)}, ${attrs}, ${children.join(', ')})`
      : `__h(${q(element.tag)}, ${attrs})`;
  }
  private emitIntrinsicAttr(attr: IrAttr): string[] {
    if (attr.kind === 'static') {
      const lowerName = attr.name.toLowerCase();
      const keepFalse =
        lowerName.startsWith('aria-') ||
        lowerName === 'spellcheck' ||
        lowerName === 'draggable' ||
        lowerName === 'contenteditable';
      if (attr.value === false && !keepFalse) return [];
      return [
        `${q(attr.name)}: ${typeof attr.value === 'string' ? q(attr.value) : String(attr.value)}`,
      ];
    }
    if (attr.kind === 'dynamic') return [`${q(attr.name)}: (${this.emitExprWithJsx(attr.expr)})`];
    if (attr.kind === 'innerHTML') {
      if (attr.staticValue !== null) {
        this.addHtmlImport('trustedHtml', 'trustedHtml');
        return [`innerHTML: trustedHtml(${q(attr.staticValue)})`];
      }
      return attr.expr ? [`innerHTML: (${this.emitExprWithJsx(attr.expr)})`] : [];
    }
    if (attr.kind === 'spread') return [`...(${this.emitExprWithJsx(attr.expr)})`];
    return [];
  }
  private importLocal(target: ResolvedComponentTarget, localName: string): string {
    if (target.kind === 'static') {
      const entry = this.componentImports.find(
        (item) => item.source === target.moduleId && item.imported === target.ssrExport,
      );
      return entry && entry.local !== localName ? entry.local : localName;
    }
    return (
      this.componentImports.find(
        (item) => item.source === target.moduleId && item.imported === target.ssrExport,
      )?.local ?? target.ssrExport
    );
  }
  private emitComponentCall(element: IrElement): string {
    const binding = this.analysis.componentImports.find((entry) => entry.localName === element.tag);
    const target = binding ? (this.resolvedByLocal.get(binding.localName) ?? null) : null;
    const localName = target ? this.importLocal(target, element.tag) : element.tag;
    const props: string[] = [];
    let hydrateAttr: IrAttr | null = null;
    let mediaAttr: IrAttr | null = null;
    for (const attr of element.attrs) {
      if (attr.kind === 'static' || attr.kind === 'dynamic') {
        if (attr.name === 'hydrate') {
          hydrateAttr = attr;
          continue;
        }
        if (attr.name === 'media') {
          mediaAttr = attr;
          continue;
        }
        if (attr.kind === 'static') {
          props.push(
            `${q(attr.name)}: ${typeof attr.value === 'string' ? q(attr.value) : String(attr.value)}`,
          );
        } else {
          props.push(`${q(attr.name)}: (${this.emitExprWithJsx(attr.expr)})`);
        }
      } else if (attr.kind === 'event') {
        props.push(`${q(attr.name)}: (${this.emitExprWithJsx(attr.expr)})`);
      } else if (attr.kind === 'spread') {
        props.push(`...(${this.emitExprWithJsx(attr.expr)})`);
      } else if (attr.kind === 'innerHTML' && attr.expr) {
        props.push(`innerHTML: (${this.emitExprWithJsx(attr.expr)})`);
      }
    }
    const hasChildren = element.children.length > 0;
    const children = hasChildren ? this.emitNodes(element.children) : '""';
    if (target?.kind === 'live') {
      const tag = target.tag ?? element.tag;
      const hydrate = this.readHydrate(hydrateAttr, element);
      const media = this.readMedia(mediaAttr);
      if (hydrate === 'only') {
        const placeholder = `<${tag} data-oe-activate="only"></${tag}>`;
        return `(globalThis.__oeTrackIsland?.(${q(tag)}, ${q(target.moduleId)}, "only"), ${q(placeholder)})`;
      }
      const propsExpr = props.length > 0 ? `{ ${props.join(', ')} }` : '{}';
      const tracker = `globalThis.__oeTrackIsland?.(${q(tag)}, ${q(target.moduleId)}, ${q(hydrate)}${media ? `, ${media}` : ''})`;
      return `(${tracker}, ${localName}(${propsExpr}, { activate: ${q(hydrate)}, media: ${media ?? 'undefined'}, children: ${children} }))`;
    }
    if (hasChildren) this.addHtmlImport('trustedHtml', 'trustedHtml');
    const allProps = [...props, ...(hasChildren ? [`children: trustedHtml(${children})`] : [])];
    return `${localName}(${allProps.length > 0 ? `{ ${allProps.join(', ')} }` : '{}'})`;
  }
  private readHydrate(attr: IrAttr | null, element: IrElement): HydrateStrategy {
    if (!attr) return 'load';
    const parse = (value: unknown): HydrateStrategy => {
      if (typeof value !== 'string' || !(HYDRATE_STRATEGIES as readonly string[]).includes(value)) {
        const diagnostic: CompilerDiagnostic = {
          code: 'OEC9054',
          message: `Invalid hydrate strategy on <${element.tag}>: ${typeof value === 'string' ? JSON.stringify(value) : String(value)}`,
          severity: 'error',
          loc: offsetToLocation(
            this.analysis.source,
            attr.node?.start ?? element.node.start,
            this.analysis.filePath,
          ),
          reason: `hydrate must be one of ${HYDRATE_STRATEGIES.join(', ')}.`,
          fix: 'Use hydrate="load" (or idle, visible, interaction, media, only, none).',
        };
        throw new OpenElementError('OEC9054', diagnostic.message, {
          loc: diagnostic.loc,
          reason: diagnostic.reason,
          fix: diagnostic.fix,
          diagnostics: [diagnostic],
        });
      }
      return value as HydrateStrategy;
    };
    return parse(attr.kind === 'static' ? attr.value : undefined);
  }
  private readMedia(attr: IrAttr | null): string | null {
    if (!attr) return null;
    if (attr.kind === 'static') return typeof attr.value === 'string' ? q(attr.value) : null;
    if (attr.kind === 'dynamic') return `(${this.emitExprWithJsx(attr.expr)})`;
    return null;
  }
}
export function generateServerModule(
  analysis: ModuleAnalysis,
  options: SsrCodegenOptions = {},
): string {
  return new SsrGenerator(analysis, options).generate();
}
