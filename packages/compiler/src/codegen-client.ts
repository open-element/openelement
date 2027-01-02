import { OpenElementError } from '@openelement/protocol/errors';
import { camelToKebab } from '@openelement/protocol/island';
import { collectPatternNames, nodeField, unwrapExpression } from './parse.ts';
import type { AstNode, ImportDeclarationNode } from './parse.ts';
import type { AnalyzedComponent, ModuleAnalysis } from './liveness.ts';
import {
  collectClientUnsupportedDiagnostics,
  lowerComponentJsx,
  renderTemplateHtml,
  type IrAttr,
  type IrList,
  type IrNode,
} from './jsx.ts';
import { stripTypes, stripTypesWithClientRefs, stripTypesWithRewrites } from './ts-strip.ts';
export interface ClientCodegenOptions {
  readonly styles?: readonly string[];
  readonly resolveStyleUrl?: (specifier: string, importer: string) => string;
}
const RUNTIME_ORDER: readonly string[] =
  'defineIsland tpl walk tx at effect on bindRef setHtml blk each trustedHtml'.split(' ');
const REFLECTED_BOOLEAN_PROPS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  button: { disabled: 'disabled' },
  input: {
    disabled: 'disabled',
    readonly: 'readOnly',
    required: 'required',
    multiple: 'multiple',
    autofocus: 'autofocus',
  },
  select: {
    disabled: 'disabled',
    required: 'required',
    multiple: 'multiple',
    autofocus: 'autofocus',
  },
  textarea: {
    disabled: 'disabled',
    readonly: 'readOnly',
    required: 'required',
    autofocus: 'autofocus',
  },
  optgroup: { disabled: 'disabled' },
  option: { disabled: 'disabled' },
  fieldset: { disabled: 'disabled' },
  details: { open: 'open' },
  dialog: { open: 'open' },
  video: {
    controls: 'controls',
    autoplay: 'autoplay',
    loop: 'loop',
    muted: 'muted',
    playsinline: 'playsInline',
  },
  audio: { controls: 'controls', autoplay: 'autoplay', loop: 'loop', muted: 'muted' },
  form: { novalidate: 'noValidate' },
};
const JS_STRING_ESCAPE: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};
const q = (value: string): string =>
  JSON.stringify(value).replace(/[<>\u2028\u2029]/g, (ch) => JS_STRING_ESCAPE[ch]!);
function topLevelNames(statements: readonly AstNode[]): Set<string> {
  const names = new Set<string>();
  for (const statement of statements) {
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of nodeField<readonly AstNode[]>(statement, 'declarations') ?? []) {
        collectPatternNames(nodeField<AstNode>(declarator, 'id'), names);
      }
    } else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
      const id = nodeField<AstNode | null>(statement, 'id');
      if (id?.type === 'Identifier') {
        const name = nodeField<string>(id, 'name');
        if (name) names.add(name);
      }
    }
  }
  return names;
}
class ClientGenerator {
  private readonly analysis: ModuleAnalysis;
  private readonly component: AnalyzedComponent;
  private readonly options: ClientCodegenOptions;
  private readonly source: string;
  private readonly runtimeImports = new Set<string>();
  private readonly templates = new Map<string, string>();
  private readonly templateLines: string[] = [];
  private readonly rootVar: string;
  private readonly hydrateVar: string;
  private readonly ctxVar: string;
  private bindCounter = 0;
  private listDepth = 0;
  private needsAfter = false;
  private needsFixList = false;
  private useLocalBindRef = false;
  private inlineRefNames: ReadonlySet<string> = new Set();
  constructor(
    analysis: ModuleAnalysis,
    component: AnalyzedComponent,
    options: ClientCodegenOptions,
  ) {
    this.analysis = analysis;
    this.component = component;
    this.options = options;
    this.source = analysis.source;
    const declared = topLevelNames(component.setupStatements);
    for (const param of component.functionNode.params) collectPatternNames(param, declared);
    this.ctxVar = declared.has('ctx') ? '__oeCtx' : 'ctx';
    this.rootVar = declared.has('root') ? '__oeRoot' : 'root';
    this.hydrateVar = declared.has('hydrate') ? '__oeHydrate' : 'hydrate';
  }
  generate(): string {
    const rootNodes = lowerComponentJsx(this.component, this.source, this.analysis.filePath);
    const unsupported = collectClientUnsupportedDiagnostics(
      rootNodes,
      this.source,
      this.analysis.filePath,
    );
    if (unsupported.length > 0) {
      const first = unsupported[0]!;
      throw new OpenElementError(first.code, first.message, {
        loc: first.loc,
        reason: first.reason,
        fix: first.fix,
        diagnostics: unsupported,
      });
    }
    this.runtimeImports.add('defineIsland');
    this.scanRefs(rootNodes);
    const rootTemplate =
      rootNodes.length > 0 ? this.addTemplate(renderTemplateHtml(rootNodes)) : null;
    const mount: string[] = [];
    const hasProps = this.component.functionNode.params.length > 0;
    let mountParam = this.ctxVar;
    if (!hasProps) {
      mountParam =
        this.rootVar === 'root' && this.hydrateVar === 'hydrate'
          ? '{ root, hydrate }'
          : `{ root: ${this.rootVar}, hydrate: ${this.hydrateVar} }`;
    } else if (this.rootVar === 'root' && this.hydrateVar === 'hydrate') {
      mount.push(`    const { root, hydrate } = ${this.ctxVar};`);
    } else {
      mount.push(
        `    const { root: ${this.rootVar}, hydrate: ${this.hydrateVar} } = ${this.ctxVar};`,
      );
    }
    mount.push(...this.emitPropsBinding());
    for (const statement of this.component.setupStatements) {
      const text = stripTypesWithClientRefs(statement, this.source, this.inlineRefNames).trim();
      if (text) mount.push(`      ${text.replace(/\n/g, '\n      ')}`);
    }
    if (rootTemplate) {
      mount.push(`      if (!${this.hydrateVar}) ${this.rootVar}.appendChild(${rootTemplate}());`);
    }
    const bindings = this.emitChildren(
      rootNodes,
      this.rootVar,
      [],
      '      ',
      new Map(),
      this.hydrateVar,
    );
    const prelude: string[] = [];
    if (this.needsAfter) {
      prelude.push(
        '      const __oeAfter = (a) => { let n = a.nextSibling, d = 0; while (n) { if (n.nodeType === 8) { if (n.data === "oe:b:start" || n.data === "oe:l:start") d++; else if (n.data === "oe:b:end" || n.data === "oe:l:end") { if (d === 0) return n.nextSibling; d--; } } n = n.nextSibling; } return null; };',
      );
    }
    if (this.needsFixList) {
      prelude.push(
        '      const __oeFixList = (a) => { let d = 0; for (let n = a.nextSibling; n; n = n.nextSibling) { if (n.nodeType === 8) { const data = n.data; if (data === "oe:b:start" || data === "oe:l:start") d++; else if (data === "oe:b:end" || data === "oe:l:end") { if (d === 0) { if (data === "oe:l:end") n.data = "oe:b:end"; break; } d--; } } } };',
      );
    }
    mount.push(...prelude, ...bindings);
    const sections: string[] = [];
    const imports = this.buildImports();
    if (imports.length > 0) sections.push(imports.join('\n'));
    if (this.templateLines.length > 0) sections.push(this.templateLines.join('\n'));
    sections.push(
      [
        `defineIsland(${q(this.component.tag)}, {`,
        ...this.islandOptions().map((line) => `  ${line}`),
        `  mount(${mountParam}) {`,
        ...mount,
        '  },',
        '});',
      ].join('\n'),
    );
    return `${sections.join('\n\n')}\n`;
  }
  private emitPropsBinding(): string[] {
    const param = this.component.functionNode.params[0];
    if (!param) return [];
    let pattern: AstNode = param;
    let fallback: string | null = null;
    if (pattern.type === 'AssignmentPattern') {
      const left = nodeField<AstNode>(pattern, 'left');
      const right = nodeField<AstNode>(pattern, 'right');
      if (left) pattern = left;
      if (right) fallback = stripTypes(right, this.source).trim();
    }
    const sourceProps = `${this.ctxVar}.props`;
    const value = fallback ? `${sourceProps} ?? (${fallback})` : sourceProps;
    if (pattern.type === 'Identifier') {
      const name = nodeField<string>(pattern, 'name') ?? '';
      return name ? [`    const ${name} = ${value};`] : [];
    }
    const text = stripTypes(pattern, this.source).trim();
    return text ? [`    const ${text} = ${value};`] : [];
  }
  private islandOptions(): string[] {
    const lines: string[] = [];
    if (this.component.rootMode !== 'light') lines.push(`root: ${q(this.component.rootMode)},`);
    if (this.component.formAssociated) lines.push('formAssociated: true,');
    if (this.component.shadowDelegatesFocus) lines.push('shadowDelegatesFocus: true,');
    const observed = [
      ...new Set(
        this.component.props
          .map((prop) => prop.name)
          .filter((name) => name !== 'children')
          .map((name) => camelToKebab(name)),
      ),
    ];
    if (observed.length > 0) lines.push(`observedAttributes: [${observed.map(q).join(', ')}],`);
    if (this.component.rootMode !== 'light') {
      const styles =
        this.options.styles ??
        this.component.cssImports.map((specifier) =>
          this.options.resolveStyleUrl
            ? this.options.resolveStyleUrl(specifier, this.analysis.filePath)
            : specifier,
        );
      if (styles.length > 0) lines.push(`styles: [${styles.map(q).join(', ')}],`);
    }
    return lines;
  }
  private buildImports(): string[] {
    const lines: string[] = [];
    if (this.component.rootMode === 'light') {
      for (const css of this.component.cssImports) lines.push(`import ${q(css)};`);
    }
    for (const statement of this.analysis.program.body) {
      if (statement.type !== 'ImportDeclaration') continue;
      const declaration = statement as ImportDeclarationNode;
      const source = nodeField<string>(declaration.source, 'value') ?? '';
      if (declaration.importKind === 'type') continue;
      if (declaration.specifiers.length === 0) {
        if (source.split('?', 1)[0]?.endsWith('.css') !== true) lines.push(`import ${q(source)};`);
        continue;
      }
      let defaultName: string | undefined;
      let namespaceName: string | undefined;
      const named: string[] = [];
      for (const specifier of declaration.specifiers) {
        if (specifier.importKind === 'type') continue;
        const localName = specifier.local?.name ?? '';
        if (!localName) continue;
        if (specifier.type === 'ImportDefaultSpecifier') defaultName = localName;
        else if (specifier.type === 'ImportNamespaceSpecifier') namespaceName = localName;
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
        ...(defaultName ? [defaultName] : []),
        ...(namespaceName ? [`* as ${namespaceName}`] : []),
        ...(named.length > 0 ? [`{ ${named.join(', ')} }`] : []),
      ];
      if (clauses.length > 0) lines.push(`import ${clauses.join(', ')} from ${q(source)};`);
    }
    const runtime = RUNTIME_ORDER.filter((name) => this.runtimeImports.has(name));
    if (runtime.length > 0)
      lines.push(`import { ${runtime.join(', ')} } from '@openelement/element/runtime';`);
    return lines;
  }
  private scanRefs(rootNodes: readonly IrNode[]): void {
    const refLocals = new Set<string>();
    for (const [local, canonical] of this.analysis.elementImports) {
      if (canonical === 'ref') refLocals.add(local);
    }
    const declared = topLevelNames(this.component.setupStatements);
    for (const param of this.component.functionNode.params) collectPatternNames(param, declared);
    for (const name of declared) refLocals.delete(name);
    this.inlineRefNames = refLocals;
    const handles = new Set<string>();
    for (const statement of this.component.setupStatements) {
      if (statement.type !== 'VariableDeclaration') continue;
      for (const declarator of nodeField<readonly AstNode[]>(statement, 'declarations') ?? []) {
        const id = nodeField<AstNode>(declarator, 'id');
        const init = nodeField<AstNode | null>(declarator, 'init');
        if (id?.type !== 'Identifier' || !init) continue;
        const call = unwrapExpression(init);
        if (call.type !== 'CallExpression') continue;
        const callee = nodeField<AstNode>(call, 'callee');
        const args = nodeField<readonly AstNode[]>(call, 'arguments') ?? [];
        if (
          callee?.type === 'Identifier' &&
          args.length === 0 &&
          refLocals.has(nodeField<string>(callee, 'name') ?? '')
        ) {
          const name = nodeField<string>(id, 'name');
          if (name) handles.add(name);
        }
      }
    }
    const refAttrs: AstNode[] = [];
    const scan = (nodes: readonly IrNode[]): void => {
      for (const node of nodes) {
        if (node.kind === 'element') {
          for (const attr of node.attrs) if (attr.kind === 'ref') refAttrs.push(attr.expr);
          scan(node.children);
        } else if (node.kind === 'cond') {
          scan(node.consequent);
          scan(node.alternate);
        } else if (node.kind === 'list') scan(node.body);
      }
    };
    scan(rootNodes);
    this.useLocalBindRef =
      refAttrs.length > 0 &&
      refAttrs.every((expr) => {
        const unwrapped = unwrapExpression(expr);
        return (
          unwrapped.type === 'Identifier' && handles.has(nodeField<string>(unwrapped, 'name') ?? '')
        );
      });
  }
  private addTemplate(html: string): string {
    const existing = this.templates.get(html);
    if (existing) return existing;
    this.runtimeImports.add('tpl');
    const name = `_t${this.templates.size}`;
    this.templates.set(html, name);
    this.templateLines.push(`const ${name} = tpl(${q(html)});`);
    return name;
  }
  private uid(prefix: string): string {
    const id = `${prefix}${this.bindCounter++}`;
    return id;
  }
  private expr(node: AstNode, rewrites: ReadonlyMap<string, string>): string {
    return stripTypesWithRewrites(node, this.source, rewrites).trim();
  }
  private walk(root: string, path: readonly number[]): string {
    this.runtimeImports.add('walk');
    return `walk(${root}, [${path.join(', ')}])`;
  }
  private emitAttrs(
    attrs: readonly IrAttr[],
    nodeExpr: string,
    tag: string,
    indent: string,
    rewrites: ReadonlyMap<string, string>,
    lines: string[],
  ): void {
    for (const attr of attrs) {
      if (attr.kind === 'event') {
        this.runtimeImports.add('on');
        lines.push(
          `${indent}on(${nodeExpr}, ${q(attr.event)}, ${this.expr(attr.expr, rewrites)});`,
        );
      } else if (attr.kind === 'ref') {
        const refExpr = this.expr(attr.expr, rewrites);
        if (this.useLocalBindRef && /^[A-Za-z_$][\w$]*$/.test(refExpr)) {
          lines.push(`${indent}${refExpr}.current = ${nodeExpr};`);
        } else {
          this.runtimeImports.add('bindRef');
          lines.push(`${indent}bindRef(${refExpr}, ${nodeExpr});`);
        }
      } else if (attr.kind === 'dynamic') {
        const prop = REFLECTED_BOOLEAN_PROPS[tag]?.[attr.name.toLowerCase()];
        if (prop) {
          this.runtimeImports.add('effect');
          const target = this.uid('_b');
          lines.push(
            `${indent}const ${target} = ${nodeExpr};`,
            `${indent}effect(() => { ${target}.${prop} = !!(${this.expr(attr.expr, rewrites)}); });`,
          );
        } else {
          this.runtimeImports.add('at');
          lines.push(
            `${indent}at(${nodeExpr}, ${q(attr.name)}, () => (${this.expr(attr.expr, rewrites)}));`,
          );
        }
      } else if (attr.kind === 'innerHTML') {
        this.runtimeImports.add('setHtml');
        if (attr.staticValue !== null) {
          this.runtimeImports.add('trustedHtml');
          lines.push(`${indent}setHtml(${nodeExpr}, () => trustedHtml(${q(attr.staticValue)}));`);
        } else if (attr.expr) {
          lines.push(`${indent}setHtml(${nodeExpr}, () => (${this.expr(attr.expr, rewrites)}));`);
        }
      }
    }
  }
  private emitChildren(
    nodes: readonly IrNode[],
    rootExpr: string,
    basePath: readonly number[],
    indent: string,
    rewrites: ReadonlyMap<string, string>,
    hydrateExpr: string,
  ): string[] {
    const lines: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!;
      if (node.kind === 'text' || node.kind === 'sep') {
        if (cursor) lines.push(`${indent}${cursor} = ${cursor}.nextSibling;`);
        continue;
      }
      if (node.kind === 'element') {
        let nodeExpr: string;
        let childRoot: string;
        let childPath: readonly number[];
        if (cursor) {
          const local = this.uid('_n');
          lines.push(
            `${indent}const ${local} = ${cursor};`,
            `${indent}${cursor} = ${local}.nextSibling;`,
          );
          nodeExpr = local;
          childRoot = local;
          childPath = [];
        } else {
          const path = [...basePath, i];
          nodeExpr = this.walk(rootExpr, path);
          childRoot = rootExpr;
          childPath = path;
        }
        this.emitAttrs(node.attrs, nodeExpr, node.tag, indent, rewrites, lines);
        if (node.children.length > 0) {
          lines.push(
            ...this.emitChildren(
              node.children,
              childRoot,
              childPath,
              indent,
              rewrites,
              hydrateExpr,
            ),
          );
        }
        continue;
      }
      if (node.kind === 'text-expr') {
        this.runtimeImports.add('tx');
        let nodeExpr: string;
        if (cursor) {
          const local = this.uid('_n');
          lines.push(
            `${indent}const ${local} = ${cursor};`,
            `${indent}${cursor} = ${local}.nextSibling;`,
          );
          nodeExpr = local;
        } else {
          nodeExpr = this.walk(rootExpr, [...basePath, i]);
        }
        lines.push(`${indent}tx(${nodeExpr}, () => (${this.expr(node.expr, rewrites)}));`);
        continue;
      }
      const anchor = this.uid('_a');
      lines.push(`${indent}const ${anchor} = ${cursor ?? this.walk(rootExpr, [...basePath, i])};`);
      if (node.kind === 'cond') {
        this.runtimeImports.add('blk');
        const test = this.expr(node.test, rewrites);
        const consequent = this.branchFactory(node.consequent, anchor, rewrites, hydrateExpr);
        const alternate = this.branchFactory(node.alternate, anchor, rewrites, hydrateExpr);
        lines.push(
          `${indent}blk(${anchor}, () => (${test}) ? ${consequent} : ${alternate}, ${hydrateExpr});`,
        );
      } else {
        this.emitList(node, anchor, indent, rewrites, lines, hydrateExpr);
      }
      this.needsAfter = true;
      if (cursor) {
        lines.push(`${indent}${cursor} = __oeAfter(${anchor});`);
      } else {
        cursor = this.uid('_c');
        lines.push(`${indent}let ${cursor} = __oeAfter(${anchor});`);
      }
    }
    return lines;
  }
  private branchFactory(
    nodes: readonly IrNode[],
    anchor: string,
    rewrites: ReadonlyMap<string, string>,
    hydrateExpr: string,
  ): string {
    if (nodes.length === 0) return 'null';
    const template = this.addTemplate(renderTemplateHtml(nodes));
    const rVar = this.uid('_r');
    const ret = this.uid('_ret');
    const first = this.uid('_first');
    const list = this.uid('_list');
    const cur = this.uid('_cur');
    const depth = this.uid('_d');
    const hVar = this.uid('_h');
    const lines = [
      '() => {',
      `        let ${rVar}, ${ret}, ${hVar} = false;`,
      `        if (${hydrateExpr}) {`,
      `          const ${first} = ${anchor}.nextSibling;`,
      `          if (${first} && !(${first}.nodeType === 8 && (${first}.data === "oe:b:end" || ${first}.data === "oe:l:end"))) {`,
      `            const ${list} = [];`,
      `            let ${cur} = ${first};`,
      `            let ${depth} = 0;`,
      `            while (${cur}) {`,
      `              if (${cur}.nodeType === 8) {`,
      `                if (${cur}.data === "oe:b:start" || ${cur}.data === "oe:l:start") ${depth}++;`,
      `                else if (${cur}.data === "oe:b:end" || ${cur}.data === "oe:l:end") {`,
      `                  if (${depth} === 0) break;`,
      `                  ${depth}--;`,
      '                }',
      '              }',
      `              ${list}.push(${cur});`,
      `              ${cur} = ${cur}.nextSibling;`,
      '            }',
      `            if (${list}.length > 0) { ${rVar} = { childNodes: ${list} }; ${ret} = ${list}[0]; ${hVar} = true; }`,
      '          }',
      '        }',
      `        if (!${rVar}) { ${rVar} = ${template}(); ${ret} = ${rVar}; ${hVar} = false; }`,
      ...this.emitChildren(nodes, rVar, [], '        ', rewrites, hVar),
      `        return ${ret};`,
      '      }',
    ];
    return lines.join('\n');
  }
  private emitList(
    node: IrList,
    anchor: string,
    indent: string,
    rewrites: ReadonlyMap<string, string>,
    lines: string[],
    hydrateExpr: string,
  ): void {
    this.runtimeImports.add('each');
    this.needsFixList = true;
    lines.push(`${indent}if (${hydrateExpr}) __oeFixList(${anchor});`);
    const lc = this.uid('_lc');
    lines.push(`${indent}let ${lc} = ${hydrateExpr} ? ${anchor}.nextSibling : null;`);
    const template = this.addTemplate(renderTemplateHtml(node.body));
    const depth = this.listDepth;
    const itemSig = depth === 0 ? '__item' : `__item${depth}`;
    const idxSig = depth === 0 ? '__idx' : `__idx${depth}`;
    const childRewrites = new Map(rewrites);
    childRewrites.set(node.itemName, `${itemSig}.value`);
    if (node.indexName) childRewrites.set(node.indexName, `${idxSig}.value`);
    const keyRewrites = new Map(rewrites);
    keyRewrites.delete(node.itemName);
    if (node.indexName) keyRewrites.delete(node.indexName);
    const keyExpr = node.keyExpr
      ? this.expr(node.keyExpr, keyRewrites)
      : (node.indexName ?? '__idx');
    const keyParams = node.indexName
      ? `${node.itemName}, ${node.indexName}`
      : `${node.itemName}, __idx`;
    const adoptable =
      node.body.length === 1 &&
      (node.body[0]!.kind === 'element' ||
        node.body[0]!.kind === 'text-expr' ||
        node.body[0]!.kind === 'text' ||
        node.body[0]!.kind === 'sep');
    const rVar = this.uid('_r');
    const ret = this.uid('_ret');
    const nodeVar = this.uid('_node');
    const hVar = this.uid('_h');
    const inner = '          ';
    const render = [
      `(${itemSig}, ${idxSig}) => {`,
      `${inner}let ${rVar}, ${ret}, ${hVar} = false;`,
    ];
    if (adoptable) {
      render.push(
        `${inner}if (${hydrateExpr} && ${lc} && !(${lc}.nodeType === 8 && ${lc}.data === "oe:b:end")) {`,
        `${inner}  const ${nodeVar} = ${lc};`,
        `${inner}  ${lc} = ${nodeVar}.nextSibling;`,
        `${inner}  ${rVar} = { childNodes: [${nodeVar}] };`,
        `${inner}  ${ret} = ${nodeVar};`,
        `${inner}  ${hVar} = true;`,
        `${inner}}`,
      );
    }
    render.push(
      `${inner}if (!${rVar}) { ${rVar} = ${template}(); ${ret} = ${rVar}; ${hVar} = false; }`,
    );
    for (const statement of node.setupStatements) {
      const text = stripTypesWithRewrites(statement, this.source, childRewrites).trim();
      if (text) render.push(`${inner}${text.replace(/\n/g, `\n${inner}`)}`);
    }
    this.listDepth = depth + 1;
    render.push(...this.emitChildren(node.body, rVar, [], inner, childRewrites, hVar));
    this.listDepth = depth;
    render.push(`${inner}return ${ret};`, `${indent}      }`);
    lines.push(
      `${indent}each(${anchor}, () => (${this.expr(node.collectionExpr, rewrites)}), (${keyParams}) => (${keyExpr}), ${render.join('\n')}, ${hydrateExpr});`,
      `${indent}${lc} = null;`,
    );
  }
}
export function generateClientModule(
  analysis: ModuleAnalysis,
  component: AnalyzedComponent,
  options: ClientCodegenOptions = {},
): string {
  return new ClientGenerator(analysis, component, options).generate();
}
export function generateStaticClientStub(component: AnalyzedComponent): string {
  return [
    '// Static component: erased to server HTML (0 B client JavaScript).',
    `export const __oeLiveness = ${q('static')};`,
    `export const __oeTag = ${q(component.tag)};`,
    '',
  ].join('\n');
}
