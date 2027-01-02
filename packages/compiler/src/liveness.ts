import type { CompilerDiagnostic } from '@openelement/protocol/errors';
import { isValidCustomElementTag, type RootMode } from '@openelement/protocol/island';
import {
  collectPatternNames,
  isEventHandlerName,
  jsxAttrName,
  jsxTagName,
  nodeField,
  offsetToLocation,
  parseErrorsToDiagnostics,
  parseSource,
  unwrapExpression,
  walkAst,
} from './parse.ts';
import type {
  AstNode,
  BlockStatementNode,
  CallExpressionNode,
  ExportDefaultDeclarationNode,
  ExportNamedDeclarationNode,
  FunctionNode,
  IdentifierNode,
  ImportDeclarationNode,
  ImportSpecifierNode,
  JSXAttributeNode,
  JSXElementNode,
  JSXOpeningElementNode,
  LiteralNode,
  ProgramNode,
  SourceLang,
  TemplateLiteralNode,
  VariableDeclarationNode,
} from './parse.ts';
import { deriveComponentTag } from './tag.ts';
import { stripTypes } from './ts-strip.ts';
import { walkScoped } from './scope-walk.ts';

export const LIVE_PRIMITIVES: ReadonlySet<string> = new Set(
  'signal computed effect ref useHost useContext provideContext useFormInternals onConnect onDispose onError onPropertyChange emit defineElement'.split(
    ' ',
  ),
);

export const STANDARD_GLOBALS: ReadonlySet<string> = new Set(
  (
    'Math JSON Date Array Object Map Set WeakMap WeakSet URL URLSearchParams Intl Promise Number String Boolean BigInt Symbol ' +
    'Error TypeError RangeError RegExp console structuredClone atob btoa crypto TextEncoder TextDecoder AbortController AbortSignal ' +
    'Headers Request Response FormData fetch setTimeout clearTimeout setInterval clearInterval queueMicrotask performance parseInt ' +
    'parseFloat isNaN isFinite encodeURI encodeURIComponent decodeURI decodeURIComponent undefined NaN Infinity globalThis'
  ).split(' '),
);

export const BROWSER_DOM_GLOBALS: ReadonlySet<string> = new Set(
  (
    'window document navigator localStorage sessionStorage location history HTMLElement Element Node customElements ' +
    'MutationObserver IntersectionObserver ResizeObserver requestAnimationFrame cancelAnimationFrame matchMedia ' +
    'getComputedStyle CustomEvent Event'
  ).split(' '),
);

export type AnalyzeModuleOptions = { clientOnly?: boolean; tag?: string };

export type PropInfo = {
  name: string;
  type?: string;
  optional: boolean;
  defaultValueCode?: string;
};

export type ModuleImportBinding = {
  localName: string;
  importedName: string;
  source: string;
  kind: 'default' | 'named';
};

export interface AnalyzedComponent {
  readonly name: string;
  readonly exportName: string;
  readonly liveness: 'live' | 'static';
  readonly liveReasons: readonly string[];
  readonly rootMode: RootMode;
  readonly shadowDelegatesFocus: boolean;
  readonly formAssociated: boolean;
  readonly props: readonly PropInfo[];
  readonly slots: readonly string[];
  readonly events: readonly string[];
  readonly cssImports: readonly string[];
  readonly tag: string;
  readonly functionNode: FunctionNode;
  readonly setupStatements: readonly AstNode[];
  readonly rootJsxNode: AstNode | null;
}

export interface ModuleAnalysis {
  readonly filePath: string;
  readonly source: string;
  readonly lang: SourceLang;
  readonly program: ProgramNode;
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly tag: string;
  readonly cssImports: readonly string[];
  readonly imports: readonly ModuleImportBinding[];
  readonly componentImports: readonly ModuleImportBinding[];
  readonly elementImports: ReadonlyMap<string, string>;
  readonly components: readonly AnalyzedComponent[];
  readonly localComponents: readonly AnalyzedComponent[];
  readonly defaultComponent: AnalyzedComponent | null;
}

function findAttr(opening: JSXOpeningElementNode, name: string): JSXAttributeNode | null {
  for (const attribute of opening.attributes) {
    if (attribute.type === 'JSXAttribute' && jsxAttrName(attribute as JSXAttributeNode) === name) {
      return attribute as JSXAttributeNode;
    }
  }
  return null;
}

function readStaticAttr(attr: JSXAttributeNode): {
  isStatic: boolean;
  value?: string | number | boolean | null;
} {
  if (attr.value === null) return { isStatic: true, value: true };
  const value = attr.value;
  if (value.type === 'Literal')
    return {
      isStatic: true,
      value: (value as LiteralNode).value as string | number | boolean | null,
    };
  if (value.type !== 'JSXExpressionContainer') return { isStatic: false };
  const expression = nodeField<AstNode>(value, 'expression');
  if (!expression) return { isStatic: false };
  const unwrapped = unwrapExpression(expression);
  if (unwrapped.type === 'Literal')
    return {
      isStatic: true,
      value: (unwrapped as LiteralNode).value as string | number | boolean | null,
    };
  if (
    unwrapped.type === 'TemplateLiteral' &&
    (unwrapped as TemplateLiteralNode).expressions.length === 0
  ) {
    const quasi = (unwrapped as TemplateLiteralNode).quasis[0];
    return { isStatic: true, value: quasi?.value.cooked ?? quasi?.value.raw ?? '' };
  }
  return { isStatic: false };
}

function isJsxRoot(node: AstNode): boolean {
  const unwrapped = unwrapExpression(node);
  return unwrapped.type === 'JSXElement' || unwrapped.type === 'JSXFragment';
}

function functionReturn(fn: FunctionNode): {
  setupStatements: readonly AstNode[];
  returnExpression: AstNode | null;
} {
  if (fn.body.type !== 'BlockStatement') return { setupStatements: [], returnExpression: fn.body };
  const block = fn.body as BlockStatementNode;
  for (let i = block.body.length - 1; i >= 0; i--) {
    const statement = block.body[i];
    if (statement?.type === 'ReturnStatement') {
      return {
        setupStatements: block.body.slice(0, i),
        returnExpression: nodeField<AstNode | null>(statement, 'argument') ?? null,
      };
    }
  }
  return { setupStatements: block.body, returnExpression: null };
}

function isJsxReturningFunction(node: AstNode | null | undefined): node is FunctionNode {
  if (
    !node ||
    (node.type !== 'FunctionDeclaration' &&
      node.type !== 'FunctionExpression' &&
      node.type !== 'ArrowFunctionExpression')
  ) {
    return false;
  }
  const extracted = functionReturn(node as FunctionNode);
  return extracted.returnExpression !== null && isJsxRoot(extracted.returnExpression);
}

function collectTypeDeclarations(program: ProgramNode): Map<string, AstNode> {
  const map = new Map<string, AstNode>();
  const register = (node: AstNode | null | undefined): void => {
    if (node?.type !== 'TSInterfaceDeclaration' && node?.type !== 'TSTypeAliasDeclaration') return;
    const id = nodeField<AstNode>(node, 'id');
    const name = id?.type === 'Identifier' ? nodeField<string>(id, 'name') : undefined;
    if (name) map.set(name, node);
  };
  for (const statement of program.body) {
    register(statement);
    if (statement.type === 'ExportNamedDeclaration')
      register(nodeField<AstNode | null>(statement, 'declaration'));
  }
  return map;
}

function keyName(node: AstNode | undefined): string | undefined {
  if (node?.type === 'Identifier') return nodeField<string>(node, 'name');
  if (node?.type === 'Literal')
    return String(nodeField<string | number>(node, 'value') ?? '') || undefined;
  return undefined;
}

function propsFromMembers(members: readonly AstNode[], source: string): PropInfo[] {
  const props: PropInfo[] = [];
  for (const member of members) {
    if (member.type !== 'TSPropertySignature' || nodeField<boolean>(member, 'computed') === true)
      continue;
    const name = keyName(nodeField<AstNode>(member, 'key'));
    if (!name) continue;
    const annotation = nodeField<AstNode | null>(member, 'typeAnnotation');
    const inner = annotation ? nodeField<AstNode>(annotation, 'typeAnnotation') : undefined;
    props.push({
      name,
      type: inner ? source.slice(inner.start, inner.end).trim() : undefined,
      optional: nodeField<boolean>(member, 'optional') === true,
    });
  }
  return props;
}

function propsFromType(
  typeNode: AstNode | null | undefined,
  typeDecls: ReadonlyMap<string, AstNode>,
  source: string,
  seen: Set<string> = new Set(),
): PropInfo[] {
  if (!typeNode) return [];
  const node =
    typeNode.type === 'TSTypeAnnotation'
      ? nodeField<AstNode>(typeNode, 'typeAnnotation')
      : typeNode;
  if (!node) return [];
  if (node.type === 'TSTypeLiteral')
    return propsFromMembers(nodeField<readonly AstNode[]>(node, 'members') ?? [], source);
  if (node.type === 'TSInterfaceDeclaration') {
    const body = nodeField<AstNode>(node, 'body');
    return body ? propsFromMembers(nodeField<readonly AstNode[]>(body, 'body') ?? [], source) : [];
  }
  if (node.type === 'TSTypeAliasDeclaration')
    return propsFromType(nodeField<AstNode>(node, 'typeAnnotation'), typeDecls, source, seen);
  if (node.type !== 'TSTypeReference') return [];
  const typeName = nodeField<AstNode>(node, 'typeName');
  const name = typeName?.type === 'Identifier' ? nodeField<string>(typeName, 'name') : undefined;
  if (!name || seen.has(name)) return [];
  const declaration = typeDecls.get(name);
  return declaration ? propsFromType(declaration, typeDecls, source, new Set([...seen, name])) : [];
}

function extractProps(
  param: AstNode | null | undefined,
  typeDecls: ReadonlyMap<string, AstNode>,
  source: string,
): PropInfo[] {
  if (!param) return [];
  const pattern =
    param.type === 'AssignmentPattern' ? (nodeField<AstNode>(param, 'left') ?? param) : param;
  if (pattern.type === 'ObjectPattern') {
    const annotation = nodeField<AstNode | null>(pattern, 'typeAnnotation');
    const declared = new Map(
      propsFromType(annotation, typeDecls, source).map((prop) => [prop.name, prop]),
    );
    const props: PropInfo[] = [];
    for (const property of nodeField<readonly AstNode[]>(pattern, 'properties') ?? []) {
      if (property.type !== 'Property' || nodeField<boolean>(property, 'computed') === true)
        continue;
      const name = keyName(nodeField<AstNode>(property, 'key'));
      if (!name) continue;
      const value = nodeField<AstNode>(property, 'value');
      let defaultValueCode: string | undefined;
      let binding = value;
      if (value?.type === 'AssignmentPattern') {
        const right = nodeField<AstNode>(value, 'right');
        if (right) defaultValueCode = stripTypes(right, source).trim();
        binding = nodeField<AstNode>(value, 'left');
      }
      const declaredProp = declared.get(name);
      let inlineType: string | undefined;
      if (binding?.type === 'Identifier') {
        const annotationNode = nodeField<AstNode | null>(binding, 'typeAnnotation');
        const inner = annotationNode
          ? nodeField<AstNode>(annotationNode, 'typeAnnotation')
          : undefined;
        if (inner) inlineType = source.slice(inner.start, inner.end).trim();
      } else if (binding) {
        inlineType = 'object';
      }
      props.push({
        name,
        type: inlineType ?? declaredProp?.type,
        optional: declaredProp?.optional === true || defaultValueCode !== undefined,
        defaultValueCode,
      });
    }
    return props;
  }
  if (pattern.type === 'Identifier') {
    const annotation = nodeField<AstNode | null>(pattern, 'typeAnnotation');
    if (!annotation) return [];
    return propsFromType(annotation, typeDecls, source).map((prop) => ({
      name: prop.name,
      type: prop.type,
      optional: prop.optional,
      defaultValueCode: prop.defaultValueCode,
    }));
  }
  return [];
}

function readRootInfo(
  returnExpression: AstNode | null,
  source: string,
  filePath: string,
): {
  rootMode: RootMode;
  shadowDelegatesFocus: boolean;
  rootTemplateNode: JSXElementNode | null;
  rootJsxNode: AstNode | null;
  diagnostics: CompilerDiagnostic[];
} {
  const diagnostics: CompilerDiagnostic[] = [];
  const light = {
    rootMode: 'light' as RootMode,
    shadowDelegatesFocus: false,
    rootTemplateNode: null,
    rootJsxNode: null,
    diagnostics,
  };
  if (!returnExpression) return light;
  walkAst(returnExpression, (node) => {
    if (node.type !== 'JSXElement') return;
    const opening = nodeField<JSXOpeningElementNode>(node, 'openingElement');
    if (!opening || jsxTagName(opening.name) !== 'template') return;
    const modeAttr = findAttr(opening, 'shadowrootmode');
    if (!modeAttr) return;
    const mode = readStaticAttr(modeAttr);
    if (mode.isStatic && (mode.value === 'open' || mode.value === 'closed')) return;
    diagnostics.push({
      code: 'OEC9052',
      message: 'Native <template shadowrootmode> must be a static "open" or "closed" literal.',
      severity: 'error',
      loc: offsetToLocation(source, modeAttr.start, filePath),
      reason: mode.isStatic
        ? `shadowrootmode received unsupported literal ${JSON.stringify(mode.value)}.`
        : 'Dynamic shadowrootmode expressions cannot be serialized as Declarative Shadow DOM.',
      fix: 'Use <template shadowrootmode="open"> or <template shadowrootmode="closed">.',
    });
  });
  let root = unwrapExpression(returnExpression);
  if (root.type === 'JSXFragment') {
    const meaningful = (nodeField<readonly AstNode[]>(root, 'children') ?? []).filter(
      (child) =>
        !(child.type === 'JSXText' && !(nodeField<string>(child, 'value') ?? '').trim()) &&
        child.type !== 'JSXEmptyExpression',
    );
    if (meaningful.length === 1 && meaningful[0]) root = unwrapExpression(meaningful[0]);
  }
  if (root.type === 'JSXElement') {
    const element = root as JSXElementNode;
    const opening = element.openingElement;
    if (jsxTagName(opening.name) === 'template') {
      const modeAttr = findAttr(opening, 'shadowrootmode');
      const mode = modeAttr ? readStaticAttr(modeAttr) : null;
      if (mode?.isStatic && (mode.value === 'open' || mode.value === 'closed')) {
        const delegatesAttr = findAttr(opening, 'shadowrootdelegatesfocus');
        let delegates = false;
        if (delegatesAttr) {
          const value = readStaticAttr(delegatesAttr);
          delegates = !(value.isStatic && (value.value === false || value.value === 'false'));
        }
        return {
          rootMode: mode.value === 'closed' ? 'closed' : 'shadow',
          shadowDelegatesFocus: delegates,
          rootTemplateNode: element,
          rootJsxNode: element,
          diagnostics,
        };
      }
    }
  }
  return { ...light, rootJsxNode: root };
}

function collectSlots(root: AstNode | null): string[] {
  const slots: string[] = [];
  if (!root) return slots;
  walkAst(root, (node) => {
    if (node.type !== 'JSXElement') return;
    const opening = nodeField<JSXOpeningElementNode>(node, 'openingElement');
    if (!opening || jsxTagName(opening.name) !== 'slot') return;
    const nameAttr = findAttr(opening, 'name');
    let name = 'default';
    if (nameAttr) {
      const value = readStaticAttr(nameAttr);
      if (value.isStatic && typeof value.value === 'string' && value.value) name = value.value;
    }
    if (!slots.includes(name)) slots.push(name);
  });
  return slots;
}

function collectEvents(fn: FunctionNode, elementImports: ReadonlyMap<string, string>): string[] {
  const events: string[] = [];
  walkAst(fn, (node) => {
    if (node.type !== 'CallExpression') return;
    const call = node as CallExpressionNode;
    const local =
      call.callee.type === 'Identifier' ? nodeField<string>(call.callee, 'name') : undefined;
    if (!local || elementImports.get(local) !== 'emit') return;
    const first = call.arguments[0];
    if (first?.type === 'Literal' && typeof nodeField<unknown>(first, 'value') === 'string') {
      const name = nodeField<string>(first, 'value');
      if (name && !events.includes(name)) events.push(name);
    }
  });
  return events;
}

function classifyLiveness(
  fn: FunctionNode,
  elementImports: ReadonlyMap<string, string>,
  viaDefineElement: boolean,
): { kind: 'live' | 'static'; reasons: string[]; formAssociated: boolean } {
  const reasons: string[] = [];
  const add = (reason: string): void => {
    if (!reasons.includes(reason)) reasons.push(reason);
  };
  if (viaDefineElement) add('defineElement()');
  let formAssociated = false;
  walkAst(fn, (node, parent) => {
    if (node.type === 'Identifier') {
      const name = nodeField<string>(node, 'name');
      const canonical = name ? elementImports.get(name) : undefined;
      if (!canonical || !LIVE_PRIMITIVES.has(canonical)) return;
      if (
        parent?.type === 'MemberExpression' &&
        nodeField<AstNode>(parent, 'property') === node &&
        nodeField<boolean>(parent, 'computed') !== true
      )
        return;
      if (
        parent?.type === 'Property' &&
        nodeField<AstNode>(parent, 'key') === node &&
        nodeField<boolean>(parent, 'computed') !== true &&
        nodeField<boolean>(parent, 'shorthand') !== true
      )
        return;
      if (parent?.type === 'VariableDeclarator' && nodeField<AstNode>(parent, 'id') === node)
        return;
      add(`${canonical}()`);
      if (canonical === 'useFormInternals') formAssociated = true;
    } else if (node.type === 'JSXAttribute') {
      const name = jsxAttrName(node as JSXAttributeNode);
      if (isEventHandlerName(name)) add(`${name} event handler`);
    }
  });
  return { kind: reasons.length > 0 ? 'live' : 'static', reasons, formAssociated };
}

function moduleDeclaredNames(program: ProgramNode): Set<string> {
  const names = new Set<string>();
  for (const statement of program.body) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of nodeField<readonly ImportSpecifierNode[]>(statement, 'specifiers') ??
        []) {
        const local = nodeField<IdentifierNode>(specifier, 'local');
        if (local?.name) names.add(local.name);
      }
    } else if (statement.type === 'VariableDeclaration') {
      for (const declarator of (statement as VariableDeclarationNode).declarations)
        collectPatternNames(declarator.id, names);
    } else if (statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') {
      const id = nodeField<IdentifierNode | null>(statement, 'id');
      if (id?.name) names.add(id.name);
    }
  }
  return names;
}

function localFunctionsOf(fn: FunctionNode): Map<string, FunctionNode> {
  const map = new Map<string, FunctionNode>();
  if (fn.body.type !== 'BlockStatement') return map;
  for (const statement of (fn.body as BlockStatementNode).body) {
    if (statement.type === 'FunctionDeclaration') {
      const id = nodeField<IdentifierNode | null>(statement, 'id');
      if (id?.name) map.set(id.name, statement as FunctionNode);
    } else if (statement.type === 'VariableDeclaration') {
      for (const declarator of (statement as VariableDeclarationNode).declarations) {
        const init = declarator.init;
        if (declarator.id.type === 'Identifier' && init?.type === 'ArrowFunctionExpression') {
          map.set(nodeField<string>(declarator.id, 'name') ?? '', init as FunctionNode);
        } else if (declarator.id.type === 'Identifier' && init?.type === 'FunctionExpression') {
          map.set(nodeField<string>(declarator.id, 'name') ?? '', init as FunctionNode);
        }
      }
    }
  }
  return map;
}

function validateBrowserGlobals(
  component: AnalyzedComponent,
  program: ProgramNode,
  elementImports: ReadonlyMap<string, string>,
  source: string,
  filePath: string,
  clientOnly: boolean,
): CompilerDiagnostic[] {
  if (clientOnly) return [];
  const diagnostics: CompilerDiagnostic[] = [];
  const localFunctions = localFunctionsOf(component.functionNode);
  const clientNodes = new Set<AstNode>();
  const markClient = (node: AstNode | null | undefined, seen: Set<AstNode> = new Set()): void => {
    if (!node || seen.has(node)) return;
    seen.add(node);
    clientNodes.add(node);
    if (node.type === 'Identifier') {
      const local = localFunctions.get(nodeField<string>(node, 'name') ?? '');
      if (local) markClient(local, seen);
    } else if (
      node.type === 'ArrowFunctionExpression' ||
      node.type === 'FunctionExpression' ||
      node.type === 'FunctionDeclaration'
    ) {
      walkAst(nodeField<AstNode>(node, 'body'), (inner) => {
        const local =
          inner.type === 'Identifier'
            ? localFunctions.get(nodeField<string>(inner, 'name') ?? '')
            : undefined;
        if (local && !seen.has(local)) markClient(local, seen);
      });
    }
  };
  walkAst(component.functionNode, (node) => {
    if (node.type === 'CallExpression') {
      const call = node as CallExpressionNode;
      const name =
        call.callee.type === 'Identifier' ? nodeField<string>(call.callee, 'name') : undefined;
      const canonical = name ? elementImports.get(name) : undefined;
      if (canonical === 'effect' || canonical === 'onConnect' || canonical === 'onDispose') {
        for (const argument of call.arguments) markClient(argument);
      }
    } else if (node.type === 'JSXAttribute') {
      const attr = node as JSXAttributeNode;
      if (isEventHandlerName(jsxAttrName(attr)) && attr.value?.type === 'JSXExpressionContainer') {
        const expression = nodeField<AstNode | null>(attr.value, 'expression');
        if (expression) markClient(expression);
      }
    }
  });
  const reported = new Set<string>();
  walkScoped(
    component.functionNode,
    {
      isClientNode: (node) => clientNodes.has(node),
      onIdentifier: (node, context) => {
        if (context.client || context.shadowed || !BROWSER_DOM_GLOBALS.has(context.name)) return;
        const key = `${node.start}:${context.name}`;
        if (reported.has(key)) return;
        reported.add(key);
        diagnostics.push({
          code: 'OEC9043',
          message: `Browser DOM global "${context.name}" is not allowed during server rendering.`,
          severity: 'error',
          loc: offsetToLocation(source, node.start, filePath),
          reason: `"${context.name}" is a browser-only global used outside a client-only scope.`,
          fix: 'Move browser DOM access into effect(() => ...) or mount with hydrate="only"',
        });
      },
    },
    [moduleDeclaredNames(program)],
  );
  return diagnostics;
}

function readDefineElementOptions(
  call: CallExpressionNode,
  source: string,
  filePath: string,
  diagnostics: CompilerDiagnostic[],
  resolve?: (name: string) => FunctionNode | undefined,
): { functionNode: FunctionNode; definedTag?: string } | null {
  const target = call.arguments[0];
  if (!target) return null;
  let functionNode: FunctionNode | null = null;
  if (
    target.type === 'FunctionExpression' ||
    target.type === 'ArrowFunctionExpression' ||
    target.type === 'FunctionDeclaration'
  ) {
    functionNode = target as FunctionNode;
  } else if (target.type === 'Identifier') {
    const name = nodeField<string>(target, 'name');
    functionNode = (name && resolve?.(name)) || null;
  }
  if (!functionNode) return null;
  let definedTag: string | undefined;
  const optionsArg = call.arguments[1];
  if (optionsArg?.type === 'ObjectExpression') {
    for (const property of nodeField<readonly AstNode[]>(optionsArg, 'properties') ?? []) {
      if (property.type !== 'Property' || nodeField<boolean>(property, 'computed') === true)
        continue;
      const key = nodeField<AstNode>(property, 'key');
      const name =
        key?.type === 'Identifier'
          ? nodeField<string>(key, 'name')
          : key?.type === 'Literal'
            ? String(nodeField<string | number>(key, 'value') ?? '')
            : '';
      if (name !== 'tag') continue;
      const value = nodeField<AstNode>(property, 'value');
      if (value?.type === 'Literal' && typeof nodeField<unknown>(value, 'value') === 'string') {
        const literalTag = nodeField<string>(value, 'value') ?? '';
        if (isValidCustomElementTag(literalTag)) {
          definedTag = literalTag;
        } else {
          diagnostics.push({
            code: 'OEC9056',
            message: `Invalid custom-element tag ${JSON.stringify(literalTag)} in defineElement options.`,
            severity: 'error',
            loc: offsetToLocation(source, value.start, filePath),
            reason:
              'Explicit custom-element tags must be lowercase ASCII names containing a hyphen and not reserved names.',
            fix: 'Use a valid tag such as "acme-widget".',
          });
        }
      } else if (value) {
        definedTag = stripTypes(value, source).trim();
      }
    }
  }
  return { functionNode, definedTag };
}

function isDefineElementCall(
  node: AstNode | null | undefined,
  elementImports: ReadonlyMap<string, string>,
): node is CallExpressionNode {
  if (!node || node.type !== 'CallExpression') return false;
  const call = node as CallExpressionNode;
  if (call.callee.type !== 'Identifier') return false;
  const name = nodeField<string>(call.callee, 'name');
  return (
    name === 'defineElement' || (name !== undefined && elementImports.get(name) === 'defineElement')
  );
}

function inferName(fn: FunctionNode, fallback: string | undefined, filePath: string): string {
  if (fn.id?.name) return fn.id.name;
  if (fallback) return fallback;
  const derived = deriveComponentTag(filePath)
    .split('-')
    .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ''))
    .join('');
  return derived || 'Component';
}

export function analyzeModule(
  source: string,
  filePath: string,
  options: AnalyzeModuleOptions = {},
): ModuleAnalysis {
  const parsed = parseSource(source, filePath);
  const program = parsed.program;
  if (parsed.errors.length > 0) {
    return {
      filePath,
      source,
      lang: parsed.lang,
      program,
      diagnostics: parseErrorsToDiagnostics(parsed.errors, source, filePath),
      tag: options.tag ?? deriveComponentTag(filePath),
      cssImports: [],
      imports: [],
      componentImports: [],
      elementImports: new Map(),
      components: [],
      localComponents: [],
      defaultComponent: null,
    };
  }
  const diagnostics: CompilerDiagnostic[] = [];
  const cssImports: string[] = [];
  const imports: ModuleImportBinding[] = [];
  const elementImports = new Map<string, string>();
  const typeDecls = collectTypeDeclarations(program);
  const allowCss = parsed.lang === 'tsx' || parsed.lang === 'jsx';
  const isElementSource = (value: string): boolean =>
    value === '@openelement/element' || value === '@openelement/element/runtime';
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') continue;
    const declaration = statement as ImportDeclarationNode;
    const sourceValue = nodeField<string>(declaration.source, 'value') ?? '';
    if (declaration.specifiers.length === 0) {
      const file = sourceValue.split('?', 1)[0] ?? '';
      if (allowCss && file.endsWith('.css') && !cssImports.includes(sourceValue)) {
        cssImports.push(sourceValue);
      }
      continue;
    }
    if (declaration.importKind === 'type') continue;
    for (const specifier of declaration.specifiers) {
      if (specifier.importKind === 'type') continue;
      const localName = specifier.local?.name ?? '';
      if (!localName) continue;
      let importedName = 'default';
      let kind: 'default' | 'named' = 'default';
      if (specifier.type === 'ImportNamespaceSpecifier') {
        importedName = '*';
        kind = 'named';
      } else if (specifier.type !== 'ImportDefaultSpecifier') {
        const imported = specifier.imported;
        importedName = imported
          ? (nodeField<string>(imported, 'name') ??
            String(nodeField<string | number>(imported, 'value') ?? localName))
          : localName;
        kind = 'named';
      }
      imports.push({ localName, importedName, source: sourceValue, kind });
      if (isElementSource(sourceValue) && kind === 'named') {
        elementImports.set(localName, importedName);
      }
    }
  }
  type LocalFunction = { fn: FunctionNode; definedTag?: string; viaDefineElement: boolean };
  const localFunctions = new Map<string, LocalFunction>();
  const resolveLocal = (name: string): FunctionNode | undefined => localFunctions.get(name)?.fn;
  const registerDeclarator = (declarator: AstNode): void => {
    if (declarator.type !== 'VariableDeclarator') return;
    const id = nodeField<AstNode>(declarator, 'id');
    const init = nodeField<AstNode | null>(declarator, 'init');
    if (id?.type !== 'Identifier' || !init) return;
    const localName = nodeField<string>(id, 'name') ?? '';
    if (!localName || localName === 'openElement') return;
    if (isDefineElementCall(init, elementImports)) {
      const info = readDefineElementOptions(init, source, filePath, diagnostics, resolveLocal);
      if (info) {
        localFunctions.set(localName, {
          fn: info.functionNode,
          definedTag: info.definedTag,
          viaDefineElement: true,
        });
      }
    } else if (isJsxReturningFunction(init)) {
      localFunctions.set(localName, { fn: init, viaDefineElement: false });
    }
  };
  for (const statement of program.body) {
    const inner =
      statement.type === 'ExportNamedDeclaration'
        ? nodeField<AstNode | null>(statement, 'declaration')
        : statement;
    if (!inner) continue;
    if (inner.type === 'FunctionDeclaration' && isJsxReturningFunction(inner)) {
      const id = nodeField<IdentifierNode | null>(inner, 'id');
      if (id?.name) localFunctions.set(id.name, { fn: inner, viaDefineElement: false });
    } else if (inner.type === 'VariableDeclaration') {
      for (const declarator of (inner as VariableDeclarationNode).declarations) {
        registerDeclarator(declarator);
      }
    }
  }
  const components: AnalyzedComponent[] = [];
  const localComponents: AnalyzedComponent[] = [];
  const exportedNames = new Set<string>();
  const buildComponent = (
    fn: FunctionNode,
    exportName: string,
    localName: string | undefined,
    definedTag: string | undefined,
    viaDefineElement: boolean,
  ): AnalyzedComponent => {
    const extracted = functionReturn(fn);
    const live = classifyLiveness(fn, elementImports, viaDefineElement);
    const rootInfo = readRootInfo(extracted.returnExpression, source, filePath);
    const component: AnalyzedComponent = {
      name: inferName(fn, localName, filePath),
      exportName,
      liveness: live.kind,
      liveReasons: live.reasons,
      rootMode: rootInfo.rootMode,
      shadowDelegatesFocus: rootInfo.shadowDelegatesFocus,
      formAssociated: live.formAssociated,
      props: extractProps(fn.params[0], typeDecls, source),
      slots: collectSlots(rootInfo.rootJsxNode),
      events: collectEvents(fn, elementImports),
      cssImports: live.kind === 'live' ? cssImports : [],
      tag: options.tag ?? definedTag ?? deriveComponentTag(filePath),
      functionNode: fn,
      setupStatements: extracted.setupStatements,
      rootJsxNode: rootInfo.rootJsxNode,
    };
    diagnostics.push(
      ...rootInfo.diagnostics,
      ...validateBrowserGlobals(
        component,
        program,
        elementImports,
        source,
        filePath,
        options.clientOnly === true,
      ),
    );
    return component;
  };
  const addExported = (
    fn: FunctionNode,
    exportName: string,
    localName: string | undefined,
    definedTag: string | undefined,
    viaDefineElement: boolean,
  ): void => {
    components.push(buildComponent(fn, exportName, localName, definedTag, viaDefineElement));
    if (localName) exportedNames.add(localName);
  };
  const addFromInit = (init: AstNode | null, localName: string): void => {
    if (isDefineElementCall(init, elementImports)) {
      const info = readDefineElementOptions(init, source, filePath, diagnostics, resolveLocal);
      if (info) addExported(info.functionNode, localName, localName, info.definedTag, true);
    } else if (init && isJsxReturningFunction(init)) {
      addExported(init, localName, localName, undefined, false);
    }
  };
  for (const statement of program.body) {
    if (statement.type === 'ExportDefaultDeclaration') {
      const inner = (statement as ExportDefaultDeclarationNode).declaration;
      if (inner.type === 'Identifier') {
        const localName = nodeField<string>(inner, 'name') ?? '';
        const local = localFunctions.get(localName);
        if (local)
          addExported(local.fn, 'default', localName, local.definedTag, local.viaDefineElement);
      } else if (isDefineElementCall(inner, elementImports)) {
        const info = readDefineElementOptions(inner, source, filePath, diagnostics, resolveLocal);
        if (info) addExported(info.functionNode, 'default', undefined, info.definedTag, true);
      } else if (isJsxReturningFunction(inner)) {
        addExported(inner, 'default', inner.id?.name, undefined, false);
      }
      continue;
    }
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const declaration = statement as ExportNamedDeclarationNode;
    if (declaration.exportKind === 'type' || !declaration.declaration) continue;
    const inner = declaration.declaration;
    if (inner.type === 'VariableDeclaration') {
      for (const declarator of (inner as VariableDeclarationNode).declarations) {
        if (declarator.id.type !== 'Identifier') continue;
        const localName = nodeField<string>(declarator.id, 'name') ?? '';
        if (localName === 'openElement') {
          diagnostics.push({
            code: 'OEC9051',
            message: 'Legacy `export const openElement` sidecar is not supported in Beta 4.',
            severity: 'error',
            loc: offsetToLocation(source, declarator.start, filePath),
            reason:
              'The openElement sidecar has been removed; liveness, root mode and hydration are inferred directly from the component and its call sites.',
            fix: 'Use `import "./x.css"`, `<template shadowrootmode="open">`, and `<MyComponent hydrate="..." />` instead.',
          });
        } else {
          addFromInit(declarator.init, localName);
        }
      }
    } else if (inner.type === 'FunctionDeclaration' && isJsxReturningFunction(inner)) {
      const id = nodeField<IdentifierNode | null>(inner, 'id');
      const localName = id?.name ?? '';
      if (localName) addExported(inner, localName, localName, undefined, false);
    }
  }
  for (const [localName, entry] of localFunctions) {
    if (exportedNames.has(localName)) continue;
    localComponents.push(
      buildComponent(entry.fn, localName, localName, entry.definedTag, entry.viaDefineElement),
    );
  }
  const defaultComponent =
    components.find((component) => component.exportName === 'default') ?? null;
  return {
    filePath,
    source,
    lang: parsed.lang,
    program,
    diagnostics,
    tag: options.tag ?? defaultComponent?.tag ?? components[0]?.tag ?? deriveComponentTag(filePath),
    cssImports,
    imports,
    componentImports: imports,
    elementImports,
    components,
    localComponents,
    defaultComponent,
  };
}
