// L1 split (Alpha18): the site ADMISSION decision stays one place — this module
// answers "does this module belong to the generated element lane?" for the host's
// one GeneratedElementSite fact, and refuses with
// OEIR_GENERATED_ELEMENT_NOT_A_COMPONENT rather than compiling something the
// function frontend does not model. The sidecar/metadata readers and the typed
// props machinery it consults are cohesive sibling modules now
// (`site-syntax.ts`, `island-metadata.ts`, `island-property-table.ts`,
// `properties-admission.ts`, `properties-typed.ts`); every export below is
// unchanged and the moved readers are re-exported, so no importer path moves.
/**
 * M09-1a — site admission for the generated native element lane.
 *
 * The lane runs inside the compiler transform, before the router's island
 * transform. It therefore cannot see `__tagName` and cannot derive the tag; the
 * host passes one {@link GeneratedElementSite} fact for a module it has already
 * resolved under `islandsDir`. This module supplies the rest of the admission
 * from the authored AST — the one explicit "Native Export" marker, a local
 * default-exported function component, and the M09-1a fail-closed gates.
 *
 * It re-derives no semantic model: the default-export fact is a small syntax
 * walk over the same `typescriptParser` AST, matched by name against
 * `FunctionModelModule.components` (decision D4a's smaller-diff alternative —
 * adding `isDefaultExport` to the M03 model — would touch the parity surface).
 *
 * Structural opt-outs stay silent (the lane returns null and the module falls
 * through to the class lane or the existing passthrough):
 *
 * - no default export;
 * - `export default class` (the retiring class lane owns it);
 * - `export default <expression>`, including a `definePage(...)` call;
 * - a re-export (`export { default } from './x.tsx'`), including the
 *   `export { default } from '../site-ui/...'` island shape. Resolving
 *   re-exported function islands is M09-2/M11 work (residual R11);
 * - an anonymous default function.
 *
 * A local default-exported function is admitted structurally, then the lane
 * compiles it through the real function frontend. If the frontend does not
 * model it as a component, this module refuses with
 * `OEIR_GENERATED_ELEMENT_NOT_A_COMPONENT` instead of silently shipping a
 * non-constructor default export.
 */

import ts from 'typescript';
import type { RootMode } from '@openelement/protocol/part-program';
import { type SourceSpan } from '../../semantic-core/scope-resolution.ts';
import { type FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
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
  /**
   * The sidecar's client-only delivery fact (2026-11-20): explicit
   * `ssr: false`, or `hydrate: 'only'` — the same phase resolution the router
   * scanner applies. A client-only island is the only case whose declared
   * sheets need a module-graph import: no server render exists to carry the
   * marked `<link>`, and the browser creates the root the shell must style.
   * `ssr: true`/absent keep the SSR delivery and add no descriptor byte.
   */
  readonly clientOnly: boolean;
  /**
   * The native `delegatesFocus` fact the sidecar declares; false covers both an
   * absent key and an explicit `false` (the same descriptor behavior). The
   * reader has already refused `true` without `root: 'shadow'`.
   */
  readonly delegatesFocus: boolean;
  /** Sidecar `formAssociated: true`; the shell sets the native static. */
  readonly formAssociated: boolean;
  /**
   * Whether the sidecar declares a `properties` table at all (an empty table
   * counts). A declared table replaces the M09-1a props gate with the
   * type/table cross-check in {@link admitGeneratedElementProperties}.
   */
  readonly propertiesDeclared: boolean;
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
   * `function Profile({ label })` with no attribute channel. The M09-1a gate's
   * intent ("the presence of a props parameter is the whole test") is the AST
   * fact, and this closes the hole the model field cannot express.
   */
  readonly propsParameter: string | null;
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
): LocalFunctionDefaultExport {
  return {
    kind: 'local-function',
    name,
    node,
    span: spanOf(sourceFile, node),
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
): GeneratedElementSiteAdmissionResult {
  const fact = findDefaultExport(sourceFile);
  if (
    fact === null ||
    fact.kind === 'class' ||
    fact.kind === 'expression' ||
    fact.kind === 'anonymous'
  ) {
    return { kind: 'declined' };
  }
  if (!hasIslandPolicyStatement(sourceFile)) {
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
  const metadata = readIslandMetadata(sourceFile);
  if (metadata.kind === 'refused') {
    return { kind: 'refused', diagnostics: [metadata.diagnostic] };
  }
  const facts =
    metadata.kind === 'read'
      ? metadata.facts
      : {
          root: undefined,
          clientOnly: false,
          delegatesFocus: false,
          formAssociated: false,
          declaresStyles: false,
          styles: [],
          properties: undefined,
          tag: undefined,
        };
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
    facts.formAssociated,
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
      root: facts.root,
      clientOnly: facts.clientOnly,
      delegatesFocus: facts.delegatesFocus,
      formAssociated: facts.formAssociated,
      declaresStyles: facts.declaresStyles,
      styles: facts.styles,
      propertiesDeclared: propertiesAdmission.kind === 'admitted',
      properties,
      propsParameter: propsParameterOf(fact.node),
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
 *   and the fieldset-disabled state. A reflected `disabled` row is refused
 *   because the shell deliberately writes the property, not the attribute, so
 *   the fieldset/authored state stays reversible (#1226).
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
  if (disabled?.reflect) {
    return [
      refuse(
        declarationByName.get('disabled')?.node ?? defaultExport,
        'the form property "disabled" must not reflect to its attribute: the fieldset/authored ' +
          'disabled state must stay reversible',
      ),
    ];
  }
  return [];
}

/**
 * The M09-1a props gate. `component.propsParam` names an identifier parameter;
 * the admission's AST fact also catches a destructured parameter, which the
 * model spells as null. Both are the same authoring fact: the root takes props.
 */
export function gateGeneratedElementRootProps(
  admission: GeneratedElementSiteAdmission,
  component: FunctionModelComponent,
): readonly IrDiagnostic[] {
  // A declared property table has already been cross-checked against the
  // typed props parameter by the admission; the M09-1a "props with no
  // attribute channel" refusal would be wrong for it.
  if (admission.propertiesDeclared) return [];
  if (admission.propsParameter === null && component.propsParam === null) return [];
  // Prefer the AUTHORED spelling (the AST fact) so a destructured parameter is
  // reported as authored; the model name is only the merged-record alias.
  const parameter = admission.propsParameter ?? component.propsParam ?? 'props';
  return [
    {
      severity: 'error',
      code: GENERATED_ELEMENT_DIAGNOSTIC.UNDECLARED_PROPS,
      message:
        `the generated element root component takes a props parameter "${parameter}", but ` +
        'M09-1 cannot declare attributes or property conversion yet; remove the parameter ' +
        'or pass props through an admitted binding source',
      span: component.span,
      origin: 'module',
    },
  ];
}

/**
 * The M09-1a bindings gate. The generated body reads `host.bindings[*]`; no
 * production binding source exists for a function island in this slice, so a
 * non-empty requirement fails closed instead of mounting with a missing value.
 */
export function gateGeneratedElementBindings(
  file: string,
  leaf: GeneratedLeafModule,
): readonly IrDiagnostic[] {
  if (leaf.requiredBindings.length === 0) return [];
  // ADR-0183 D-4: the retained root setup factory IS the production bindings
  // source when it exists — it creates the root's `signal`/`computed` resources
  // and returns them in the record the shell keeps as `bindings`. The gate keeps
  // refusing a module that needs bindings with no factory, which is the shape it
  // was written for (a binding with no producer in this lane).
  if (leaf.rootInstanceFactory !== null) return [];
  return [
    {
      severity: 'error',
      code: GENERATED_ELEMENT_DIAGNOSTIC.UNBOUND_BINDING,
      message:
        `the generated element root requires host binding(s) ${leaf.requiredBindings
          .map((name) => `"${name}"`)
          .join(', ')}, but no production binding source exists in M09-1; ` +
        'pass the values as module imports or wait for the binding import channel',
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
