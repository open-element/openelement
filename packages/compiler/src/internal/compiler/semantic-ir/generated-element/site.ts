/**
 * The router supplies the island tag before its own island transform runs.
 * Only named local functions exported as default enter admission. The compiler
 * reads their policy and properties from the same AST as the function frontend.
 */

import ts from 'typescript';
import type { RootMode } from '@openelement/protocol/part-program';
import { type SourceSpan } from '../../semantic-core/scope-resolution.ts';
import { unwrapExpression } from '../../semantic-core/scope-resolution-contract.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import {
  analyzeSourceFileLiveness,
  collectSideEffectCssImports,
  COMPONENT_LIVENESS_DIAGNOSTIC,
  detectNativeDsdRoot,
  type ComponentLivenessFact,
  type ModuleLivenessAnalysis,
  type NativeDsdRootFacts,
} from '../../semantic-core/component-liveness.ts';
import type { CompilerDiagnostic } from '../../semantic-core/diagnostics/index.ts';
import type { IrDiagnostic } from '../types.ts';
import type { GeneratedLeafModule } from '../generated-leaf/generate.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedElementPlatformProperty,
  type GeneratedElementSite,
} from './contract.ts';
import { readIslandMetadata } from './island-metadata.ts';
import type { IslandPropertyDeclaration } from './island-property-table.ts';
import type { PropsTypeModuleResolver } from '../../semantic-core/props-type.ts';
import { admitGeneratedElementProperties } from './properties-admission.ts';
import { diagnosticAt, hasIslandPolicyStatement, hasModifier, spanOf } from './site-syntax.ts';

/** The default export is a local function declaration or local arrow/function const. */
export interface LocalFunctionDefaultExport {
  readonly kind: 'local-function';
  readonly name: string;
  readonly node: ts.FunctionLikeDeclaration;
  readonly span: SourceSpan;
  /** The module export name (`default` or the named export spelling). */
  readonly exportName?: string;
}

/**
 * The narrowed default-export fact. `class`, `expression` and `anonymous` are
 * structural opt-outs; `null` means the module has no default export at all.
 */
export type DefaultExportFact =
  | LocalFunctionDefaultExport
  | { readonly kind: 'class' }
  | { readonly kind: 'expression' }
  | { readonly kind: 'anonymous' };

/** The root-component facts the gates need, derived from the authored AST. */
export interface GeneratedElementSiteAdmission {
  /**
   * The authored sidecar declares `styles` (M09-2e / #1803): the emitted host
   * producer grows the typed styleLinks channel and the claim skips the marked
   * DSD link prefix. Unstyled modules keep the pre-slice bytes exactly.
   */
  readonly declaresStyles: boolean;
  /**
   * The static string entries of the declared `styles` list, in authored order.
   * The router island scan owns validation; this field is the fact carrier a
   * package manifest publishes so a consuming build can register the same
   * declaration a local island scan records.
   */
  readonly styles: readonly string[];
  /** Authored side-effect CSS imports (`import './hero.css'`) in source order. */
  readonly cssImports: readonly string[];
  readonly componentName: string;
  /** The default-export node, used for source-located refusals. */
  readonly defaultExportSpan: SourceSpan;
  /**
   * The root mode the sidecar itself declares, or undefined when the author
   * pinned none.
   *
   * D-root-source (2026-11-13): the compiler lane re-reads the authored
   * sidecar instead of receiving the root on the host site fact, so the fact
   * cannot go stale between the host's scan and this transform. The host fact
   * still owns the tag.
   */
  readonly root: RootMode | undefined;
  /** Native root `<template shadowrootmode>` / DSD options the site declared. */
  readonly dsdOptions?: {
    readonly delegatesFocus: boolean;
    readonly clonable: boolean;
    readonly serializable: boolean;
  };
  /**
   * The sidecar's client-only delivery fact (2026-11-20): explicit
   * `ssr: false`, or `hydrate: 'only'` — the same phase resolution the router
   * scanner applies. A client-only island is the only case whose declared
   * sheets need a module-graph import: no server render exists to carry the
   * marked `<link>`, and the browser creates the root the shell must style.
   * `ssr: true`/absent keep the SSR delivery and add no descriptor byte.
   */
  readonly clientOnly: boolean;
  /** Sidecar declares `hydrate: 'none'` (SSR-only, zero client JS). */
  readonly serverOnly: boolean;
  /**
   * The native `delegatesFocus` fact the sidecar declares; false covers both an
   * absent key and an explicit `false` (the same descriptor behavior). The
   * reader has already refused `true` without `root: 'shadow'`.
   */
  readonly delegatesFocus: boolean;
  readonly scoped?: true;
  /** Sidecar `formAssociated: true`; the shell sets the native static. */
  readonly formAssociated: boolean;
  /**
   * Whether the sidecar declares a `properties` table at all (an empty table
   * counts). A declared table requires the
   * type/table cross-check in {@link admitGeneratedElementProperties}.
   */
  readonly propertiesDeclared: boolean;
  /**
   * True when at least one declared property row was inferred automatically
   * from a typed primitive props member that `openElement.properties` omitted.
   * The M09-1a undeclared-props gate accepts such a component because the
   * props type itself established the attribute channel.
   */
  readonly propertiesInferred: boolean;
  /**
   * The resolved primitive property rows the emitter writes into the
   * descriptor, in sidecar authored order. Empty when no table is declared or
   * the declared table is empty.
   */
  readonly properties: readonly GeneratedElementPlatformProperty[];
  /**
   * The root component's props parameter spelling, or null when it takes none.
   *
   * This is deliberately derived from the AST parameter list rather than from
   * `FunctionModelComponent.propsParam`: that field is also null for a
   * destructured parameter, so a `propsParam !== null` test would admit
   * `function Profile({ label })` with no attribute channel.
   */
  readonly propsParameter: string | null;
  /** ADR-0207 liveness fact for the admitted root component. */
  readonly liveness: ComponentLivenessFact | undefined;
}

export type GeneratedElementSiteAdmissionResult =
  | { readonly kind: 'declined' }
  | { readonly kind: 'refused'; readonly diagnostics: readonly IrDiagnostic[] }
  | { readonly kind: 'admitted'; readonly admission: GeneratedElementSiteAdmission };

function localFunctionDeclaration(
  sourceFile: ts.SourceFile,
  name: string,
): ts.FunctionLikeDeclaration | null {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      const initializer = declaration.initializer;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        return initializer;
      }
      return null;
    }
  }
  return null;
}

function localFunctionFact(
  sourceFile: ts.SourceFile,
  name: string,
  node: ts.FunctionLikeDeclaration,
  exportName: string = 'default',
): LocalFunctionDefaultExport {
  return {
    kind: 'local-function',
    name,
    node,
    span: spanOf(sourceFile, node),
    exportName,
  };
}

function isJsxLikeExpression(expression: ts.Expression): boolean {
  const value = unwrapExpression(expression);
  if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) {
    return true;
  }
  if (ts.isConditionalExpression(value)) {
    return isJsxLikeExpression(value.whenTrue) || isJsxLikeExpression(value.whenFalse);
  }
  return false;
}

function blockReturnsJsx(statements: readonly ts.Statement[]): boolean {
  for (const statement of statements) {
    if (ts.isReturnStatement(statement)) {
      if (statement.expression !== undefined && isJsxLikeExpression(statement.expression)) {
        return true;
      }
      continue;
    }
    if (ts.isBlock(statement) && blockReturnsJsx(statement.statements)) return true;
    if (
      ts.isIfStatement(statement) &&
      (blockReturnsJsx([statement.thenStatement]) ||
        (statement.elseStatement !== undefined && blockReturnsJsx([statement.elseStatement])))
    ) {
      return true;
    }
  }
  return false;
}

function functionReturnsJsx(node: ts.FunctionLikeDeclaration): boolean {
  const body = node.body;
  if (body === undefined) return false;
  return ts.isBlock(body) ? blockReturnsJsx(body.statements) : isJsxLikeExpression(body);
}

function findRootComponentExport(
  sourceFile: ts.SourceFile,
  exportName: string | undefined,
  liveness: ModuleLivenessAnalysis,
): LocalFunctionDefaultExport | null {
  const defaultFact = findDefaultExport(sourceFile);
  if (defaultFact !== null) {
    return defaultFact.kind === 'local-function' ? defaultFact : null;
  }
  const named: LocalFunctionDefaultExport[] = [];
  for (const statement of sourceFile.statements) {
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name === undefined || !functionReturnsJsx(statement)) continue;
      named.push(
        localFunctionFact(sourceFile, statement.name.text, statement, statement.name.text),
      );
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const initializer = declaration.initializer;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) &&
        functionReturnsJsx(initializer)
      ) {
        named.push(
          localFunctionFact(sourceFile, declaration.name.text, initializer, declaration.name.text),
        );
      }
    }
  }
  const candidates =
    exportName === undefined ? named : named.filter((entry) => entry.name === exportName);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0]!;
  const live = new Set(
    liveness.components
      .filter((component) => component.liveness === 'live')
      .map((component) => component.name),
  );
  return candidates.find((entry) => live.has(entry.name)) ?? candidates[0]!;
}

function livenessDiagnosticToIr(diagnostic: CompilerDiagnostic): IrDiagnostic {
  return {
    severity: diagnostic.severity === 'warning' ? 'warning' : 'error',
    code: diagnostic.code,
    message: diagnostic.message,
    span: {
      file: diagnostic.file,
      start: diagnostic.start,
      end: diagnostic.end,
      line: diagnostic.line,
      column: diagnostic.character,
    },
    origin: 'source',
    ...(diagnostic.reason === undefined ? {} : { reason: diagnostic.reason }),
    ...(diagnostic.fix === undefined ? {} : { fix: diagnostic.fix }),
    ...(diagnostic.loc === undefined ? {} : { loc: diagnostic.loc }),
  };
}

/**
 * Classify the module's default export without compiling anything.
 *
 * `export default Name` is resolved against local top-level declarations only:
 * an imported or re-exported name is not a local function the lane can model,
 * and the design records that residual instead of guessing.
 */
export function findDefaultExport(sourceFile: ts.SourceFile): DefaultExportFact | null {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement)) {
      const expression = statement.expression;
      if (!ts.isIdentifier(expression)) return { kind: 'expression' };
      const local = localFunctionDeclaration(sourceFile, expression.text);
      return local === null
        ? { kind: 'expression' }
        : localFunctionFact(sourceFile, expression.text, local);
    }
    if (
      ts.isFunctionDeclaration(statement) &&
      hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
    ) {
      const name = statement.name?.text;
      if (name === undefined) return { kind: 'anonymous' };
      return localFunctionFact(sourceFile, name, statement);
    }
    if (ts.isClassDeclaration(statement) && hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
      return { kind: 'class' };
    }
    if (ts.isExportDeclaration(statement)) {
      // `export { default } from '…'` and the local `export { X as default }`
      // are re-exports, never a local default function declaration.
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          if (element.name.text === 'default') return { kind: 'expression' };
        }
      }
    }
  }
  return null;
}

function propsParameterOf(node: ts.FunctionLikeDeclaration): string | null {
  const parameter = node.parameters[0];
  if (parameter === undefined) return null;
  if (ts.isIdentifier(parameter.name)) return parameter.name.text;
  return node.getSourceFile().text.slice(parameter.name.getStart(), parameter.name.getEnd());
}

/**
 * Admit one module to the generated-element lane. `site` is the host's fact;
 * this function never derives a tag and never reads the filesystem.
 */
export function admitGeneratedElementSite(
  sourceFile: ts.SourceFile,
  site: GeneratedElementSite,
  resolveTypeModule?: PropsTypeModuleResolver,
  precomputedLiveness?: ModuleLivenessAnalysis,
): GeneratedElementSiteAdmissionResult {
  const hasSidecar = hasIslandPolicyStatement(sourceFile);
  const liveness =
    precomputedLiveness ?? analyzeSourceFileLiveness(sourceFile, { file: sourceFile.fileName });
  const fact = findRootComponentExport(sourceFile, undefined, liveness);
  if (fact === null) return { kind: 'declined' };
  const reservedHydrate = liveness.diagnostics.filter(
    (diagnostic) => diagnostic.code === COMPONENT_LIVENESS_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
  );
  if (hasSidecar && reservedHydrate.length > 0) {
    return {
      kind: 'refused',
      diagnostics: reservedHydrate.map(livenessDiagnosticToIr),
    };
  }
  if (!hasSidecar) {
    const declaredSidecar = sourceFile.statements.some(
      (statement) =>
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some(
          (declaration) =>
            ts.isIdentifier(declaration.name) && declaration.name.text === 'openElement',
        ),
    );
    if (declaredSidecar) {
      // A module that spells `openElement` with an unsupported shape (let, a
      // multi-declarator list, a dynamic initializer) is an authored sidecar
      // shape defect — keep the pre-Beta-4 refusal instead of silently
      // falling through to the sidecar-free path.
      return {
        kind: 'refused',
        diagnostics: [
          diagnosticAt(
            sourceFile,
            fact.node,
            GENERATED_ELEMENT_DIAGNOSTIC.MISSING_SITE_MARKER,
            `the generated element site "${site.tag}" requires the island policy statement ` +
              '`export const openElement = { ... }` or a statically readable policy helper in the same module',
          ),
        ],
      };
    }
    if (liveness.diagnostics.length > 0) {
      return {
        kind: 'refused',
        diagnostics: liveness.diagnostics.map(livenessDiagnosticToIr),
      };
    }
    const rootLiveness =
      liveness.components.find(
        (component) =>
          component.name === fact.name &&
          (component.exportName === (fact.exportName ?? 'default') ||
            component.exportName === fact.name),
      ) ?? liveness.components.find((component) => component.name === fact.name);
    if (rootLiveness === undefined || (rootLiveness.liveness !== 'live' && site.layout !== true)) {
      // A static zero-sidecar component stays a pure server component: no
      // host tag, no generated element module, 0 B client JS. A configured
      // layout is the one exception: the layout plan renders it through its
      // tag, so it must be admitted as a generated host.
      return { kind: 'declined' };
    }
  }
  const metadata = hasSidecar ? readIslandMetadata(sourceFile) : ({ kind: 'absent' } as const);
  if (metadata.kind === 'refused') {
    return { kind: 'refused', diagnostics: [metadata.diagnostic] };
  }
  const facts =
    metadata.kind === 'read'
      ? metadata.facts
      : {
          root: undefined,
          clientOnly: false,
          serverOnly: false,
          delegatesFocus: false,
          formAssociated: false,
          declaresStyles: false,
          styles: [] as readonly string[],
          properties: undefined,
          tag: undefined,
        };
  const dsdResult = detectNativeDsdRoot(sourceFile, fact.node, sourceFile.fileName);
  if (dsdResult.kind === 'refused') {
    return {
      kind: 'refused',
      diagnostics: dsdResult.diagnostics.map(livenessDiagnosticToIr),
    };
  }
  const nativeRoot: NativeDsdRootFacts | null = dsdResult.kind === 'root' ? dsdResult.root : null;
  const cssImports = collectSideEffectCssImports(sourceFile);
  const styles = [...facts.styles];
  const formAssociatedFromModule = liveness.components.some(
    (component) => component.formAssociated,
  );
  const formAssociated = facts.formAssociated || formAssociatedFromModule;
  const root: RootMode | undefined =
    nativeRoot !== null
      ? nativeRoot.mode === 'closed'
        ? 'shadow-closed'
        : 'shadow-open'
      : facts.root;
  const delegatesFocus = facts.delegatesFocus || (nativeRoot?.delegatesFocus ?? false);
  const rootLiveness = liveness.components.find(
    (component) =>
      component.name === fact.name &&
      (component.exportName === (fact.exportName ?? 'default') ||
        component.exportName === fact.name),
  );
  const propertiesAdmission = admitGeneratedElementProperties(
    sourceFile,
    fact.node,
    facts.properties,
    resolveTypeModule,
  );
  if (propertiesAdmission.kind === 'refused') {
    return { kind: 'refused', diagnostics: propertiesAdmission.diagnostics };
  }
  const properties = propertiesAdmission.kind === 'admitted' ? propertiesAdmission.properties : [];
  const formDiagnostics = admitGeneratedElementForm(
    sourceFile,
    fact.node,
    formAssociated,
    facts.properties,
    properties,
  );
  if (formDiagnostics.length > 0) {
    return { kind: 'refused', diagnostics: formDiagnostics };
  }
  return {
    kind: 'admitted',
    admission: {
      componentName: fact.name,
      defaultExportSpan: fact.span,
      root,
      ...(nativeRoot === null
        ? {}
        : {
            dsdOptions: {
              delegatesFocus: nativeRoot.delegatesFocus,
              clonable: nativeRoot.clonable,
              serializable: nativeRoot.serializable,
            },
          }),
      clientOnly: facts.clientOnly,
      serverOnly: facts.serverOnly,
      delegatesFocus,
      ...(facts.scoped ? { scoped: true } : {}),
      formAssociated,
      declaresStyles: facts.declaresStyles,
      styles,
      cssImports,
      propertiesDeclared: propertiesAdmission.kind === 'admitted' && facts.properties !== undefined,
      propertiesInferred: propertiesAdmission.kind === 'admitted' && propertiesAdmission.inferred,
      properties,
      propsParameter: propsParameterOf(fact.node),
      liveness: rootLiveness,
    },
  };
}

/**
 * The bounded M09-2d form mapping gate (two shapes).
 *
 * The shape is derived from the declared rows — no separate `formValue` field
 * or shape field is invented:
 *
 * - **value shape** — `formAssociated: true` plus the ordinary declared string
 *   `value` property, which is the form value source. Optional declared boolean
 *   `required`/`disabled` properties enable the required→valueMissing mirror
 *   and the fieldset-disabled state. An authored `disabled` property may
 *   reflect to the native attribute. The fieldset callback never writes it.
 * - **button shape** — `formAssociated: true` without a declared `value` row
 *   (the open-button contract): the element stays form-associated (it is listed
 *   in `form.elements` and an external `form=<id>` association resolves), but
 *   it publishes no form value, makes no validity claim, and its declared
 *   boolean `disabled` row MAY reflect. `required` mirrors valueMissing on the
 *   form value, so it has nothing to mirror here and is refused.
 *
 * Both shapes require the optional `required`/`disabled` rows to be boolean.
 */
function admitGeneratedElementForm(
  sourceFile: ts.SourceFile,
  defaultExport: ts.Node,
  formAssociated: boolean,
  declarations: readonly IslandPropertyDeclaration[] | undefined,
  properties: readonly GeneratedElementPlatformProperty[],
): readonly IrDiagnostic[] {
  if (!formAssociated) return [];
  const refuse = (node: ts.Node, message: string): IrDiagnostic =>
    diagnosticAt(sourceFile, node, GENERATED_ELEMENT_DIAGNOSTIC.FORM_VALUE_UNSUPPORTED, message);
  const byName = new Map(properties.map((property) => [property.name, property]));
  const declarationByName = new Map(
    (declarations ?? []).map((declaration) => [declaration.name, declaration]),
  );
  for (const name of ['required', 'disabled'] as const) {
    const property = byName.get(name);
    if (property === undefined) continue;
    if (property.type !== 'boolean') {
      return [
        refuse(
          declarationByName.get(name)?.node ?? defaultExport,
          `the optional form property "${name}" must be a boolean, got ${property.type}`,
        ),
      ];
    }
  }
  const value = byName.get('value');
  if (value === undefined) {
    const required = byName.get('required');
    if (required !== undefined) {
      return [
        refuse(
          declarationByName.get('required')?.node ?? defaultExport,
          'the optional form property "required" mirrors valueMissing on the declared form value; ' +
            'a form-associated element without a declared "value" property publishes no form ' +
            'value, so "required" has nothing to mirror',
        ),
      ];
    }
    return [];
  }
  if (value.type !== 'string') {
    return [
      refuse(
        declarationByName.get('value')?.node ?? defaultExport,
        `the form value property "value" must be a string, got ${value.type}`,
      ),
    ];
  }
  const disabled = byName.get('disabled');
  if (disabled?.reflect && disabled.attribute !== 'disabled') {
    return [
      refuse(
        declarationByName.get('disabled')?.node ?? defaultExport,
        'the form property "disabled" can only reflect to the native disabled attribute',
      ),
    ];
  }
  return [];
}

/**
 * `component.propsParam` names an identifier parameter;
 * the admission's AST fact also catches a destructured parameter, which the
 * model spells as null. Both are the same authoring fact: the root takes props.
 */
export function gateGeneratedElementRootProps(
  admission: GeneratedElementSiteAdmission,
  component: FunctionModelComponent,
): readonly IrDiagnostic[] {
  // Admission already cross-checked the declared table against the typed parameter.
  if (admission.propertiesDeclared || admission.propertiesInferred) return [];
  if (admission.propsParameter === null && component.propsParam === null) return [];
  // Prefer the AUTHORED spelling (the AST fact) so a destructured parameter is
  // reported as authored; the model name is only the merged-record alias.
  const parameter = admission.propsParameter ?? component.propsParam ?? 'props';
  return [
    {
      severity: 'error',
      code: GENERATED_ELEMENT_DIAGNOSTIC.UNDECLARED_PROPS,
      message:
        `The root component takes a props parameter "${parameter}". ` +
        'Declare each prop in openElement.properties and give the parameter a matching type, ' +
        'or remove the parameter if unused.',
      span: component.span,
      origin: 'module',
    },
  ];
}

/** Required host bindings need a root setup factory to produce them. */
export function gateGeneratedElementBindings(
  file: string,
  leaf: GeneratedLeafModule,
): readonly IrDiagnostic[] {
  if (leaf.requiredBindings.length === 0) return [];
  if (leaf.rootInstanceFactory !== null) return [];
  return [
    {
      severity: 'error',
      code: GENERATED_ELEMENT_DIAGNOSTIC.UNBOUND_BINDING,
      message: `the generated element root requires host binding(s) ${leaf.requiredBindings
        .map((name) => `"${name}"`)
        .join(', ')}, but the module has no root setup factory to supply them`,
      span: { file, start: 0, end: 0, line: 1, column: 1 },
      origin: 'module',
    },
  ];
}

export { hasIslandPolicyStatement, islandPolicyObjectLiteral } from './site-syntax.ts';
export { readIslandMetadata, readIslandRoot } from './island-metadata.ts';
export type { IslandRootRead, IslandMetadataFacts, IslandMetadataRead } from './island-metadata.ts';
export type { IslandPropertyDeclaration, IslandPropertyDefault } from './island-property-table.ts';
export { RESERVED_GENERATED_ELEMENT_PROPERTY_NAMES } from './properties-admission.ts';
