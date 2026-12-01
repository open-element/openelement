/**
 * The compiler's intrinsic-binding model, extracted verbatim from
 * `module-analysis.ts` (Alpha18 wave 5, L2).
 *
 * Compiler intrinsics are binding identities (module specifier + imported
 * name, aliases followed), never identifier spellings — a bare/global spelling
 * never admits an intrinsic (#1209, A10.1). This module owns the module-scope
 * binding table (`createModuleIntrinsicBindings`), the intrinsic resolution
 * contract, the admitted base-class set and the canonical-base-class resolver.
 * The module fact scan that consumes it stays in `module-analysis.ts`, which
 * re-exports this module's surface so the entry's exports are unchanged.
 */

import ts from 'typescript';
import type { StaticSidecarDescriptor } from '@openelement/protocol/module-descriptors';

/**
 * The canonical intrinsic-binding model (#1209, A10.1): compiler intrinsics
 * are binding identities (module specifier + imported name, aliases
 * followed), never identifier spellings. A bare/global spelling NEVER admits
 * an intrinsic. The built-in set covers `@openelement/element` only — host
 * frameworks extend admission through injected
 * {@link StaticSidecarDescriptor}s, never through compiler-side knowledge of
 * another package.
 */
export type IntrinsicName =
  | 'element'
  | 'property'
  | 'OpenElement'
  | 'ErrorBoundary'
  | 'computed'
  | 'trustedHtml';

const INTRINSIC_MODULES: Readonly<Record<IntrinsicName, readonly string[]>> = {
  element: ['@openelement/element'],
  property: ['@openelement/element'],
  OpenElement: ['@openelement/element'],
  // The README's error-boundary authoring form subclasses ErrorBoundary —
  // a canonical named import of '@openelement/element' like OpenElement, and
  // the compiler's admitted base-class set (analyze-module.ts). ErrorBoundary
  // extends OpenElement, so everything downstream of admission is unchanged.
  ErrorBoundary: ['@openelement/element'],
  computed: ['@openelement/element'],
  trustedHtml: ['@openelement/element'],
};

/** Host-supplied admission extensions for the semantic core. */
export interface SemanticCoreOptions {
  /**
   * Static-sidecar descriptors the host admits. The default core knows none:
   * a module carrying a sidecar policy statement fails closed until the host
   * injects its descriptor.
   */
  readonly staticSidecars?: readonly StaticSidecarDescriptor[];
}

interface ImportBinding {
  form: 'named' | 'namespace' | 'default';
  module: string;
  /** Exported name for named imports; '*' for namespace; 'default' for default. */
  imported: string;
  typeOnly: boolean;
}

export interface IntrinsicResolution {
  /** True only for a runtime named import of the intrinsic from its canonical module. */
  readonly canonical: boolean;
  /** The local identifier at the use site (present only when canonical). */
  readonly localName?: string;
  /**
   * Why the provenance is unsupported/ambiguous (type-only, namespace,
   * default import, conflicting duplicates, relative re-export). Callers must
   * fail closed with this reason; absent for clearly foreign or unbound
   * spellings.
   */
  readonly unsupported?: string;
}

export interface ModuleIntrinsicBindings {
  resolveIntrinsic(expression: ts.Expression, intrinsic: IntrinsicName): IntrinsicResolution;
  /**
   * True only when the expression resolves to a runtime named import matching
   * one of the injected 'static-sidecar' descriptors (aliases followed,
   * canonical specifier). Namespace, default, type-only, conflicting and
   * re-export provenance is never admitted — the caller fails closed.
   */
  isStaticSidecarCallee(expression: ts.Expression): boolean;
  /** True for a runtime (non-type-only) named import, aliases followed. */
  isRuntimeNamedImport(
    localName: string,
    module: string | readonly string[],
    imported: string,
  ): boolean;
  /**
   * True when the module binds the name itself (top-level local declaration
   * or any import): such a spelling never refers to a platform global. Same
   * top-level-only shadowing discipline the intrinsic resolution uses.
   */
  hasModuleScopeBinding(localName: string): boolean;
}

/**
 * The compiler's admitted base classes, in resolution order (alpha.13 I2,
 * KR-11): the README documents subclassing `ErrorBoundary`, and the compiler
 * admits that authoring form exactly as it admits `OpenElement` — both must
 * be runtime named imports of '@openelement/element', so the binding-source
 * check is unchanged. `ErrorBoundary extends OpenElement`, so everything
 * downstream of admission sees the same class shape.
 */
export const CANONICAL_BASE_CLASS_INTRINSICS: readonly IntrinsicName[] = [
  'OpenElement',
  'ErrorBoundary',
];

/**
 * Resolve one heritage clause against the admitted base classes. Returns the
 * first canonical resolution; when none is canonical, the first resolution
 * that names why the provenance is unsupported (so the caller's fail-closed
 * diagnostic keeps carrying the reason). A plain identifier whose text is one
 * of the admitted names is tried first, so a conflicting-binding diagnostic
 * names the base class the author wrote rather than the other one.
 */
export function resolveCanonicalBaseClass(
  bindings: ModuleIntrinsicBindings,
  heritage: ts.Expression | undefined,
): IntrinsicResolution | undefined {
  if (heritage === undefined) return undefined;
  const writtenName = ts.isIdentifier(heritage) ? heritage.text : undefined;
  const candidates = [
    ...CANONICAL_BASE_CLASS_INTRINSICS.filter((name) => name === writtenName),
    ...CANONICAL_BASE_CLASS_INTRINSICS.filter((name) => name !== writtenName),
  ];
  let unsupported: IntrinsicResolution | undefined;
  for (const intrinsic of candidates) {
    const resolution = bindings.resolveIntrinsic(heritage, intrinsic);
    if (resolution.canonical) return resolution;
    if (unsupported === undefined && resolution.unsupported !== undefined) {
      unsupported = resolution;
    }
  }
  return unsupported;
}

/**
 * Resolve the module-scope import/declaration bindings of one source file
 * once, so decorator, heritage and factory use sites all answer provenance
 * from the same table. The semantic core analyzes a single module and stays
 * bundler-neutral: it never follows re-exports across files. Host-injected
 * static-sidecar descriptors ride the options — the core itself never names
 * another package.
 */
export function createModuleIntrinsicBindings(
  sourceFile: ts.SourceFile,
  options: SemanticCoreOptions = {},
): ModuleIntrinsicBindings {
  const imports = new Map<string, ImportBinding[]>();
  const locals = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const module = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (!clause) continue;
      const clauseTypeOnly = clause.isTypeOnly ?? false;
      const add = (local: string, binding: ImportBinding): void => {
        const list = imports.get(local) ?? [];
        list.push(binding);
        imports.set(local, list);
      };
      if (clause.name) {
        add(clause.name.text, {
          form: 'default',
          module,
          imported: 'default',
          typeOnly: clauseTypeOnly,
        });
      }
      const namedBindings = clause.namedBindings;
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const element of namedBindings.elements) {
          add(element.name.text, {
            form: 'named',
            module,
            imported: element.propertyName?.text ?? element.name.text,
            typeOnly: clauseTypeOnly || (element.isTypeOnly ?? false),
          });
        }
      } else if (namedBindings && ts.isNamespaceImport(namedBindings)) {
        add(namedBindings.name.text, {
          form: 'namespace',
          module,
          imported: '*',
          typeOnly: clauseTypeOnly,
        });
      }
      continue;
    }
    // Top-level local value declarations (including ambient `declare` forms)
    // shadow any import for intrinsic resolution: a local binding is never an
    // intrinsic, which is what keeps lexical shadowing and same-name local
    // functions/classes out of the grammar.
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      locals.add(statement.name.text);
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) locals.add(declaration.name.text);
      }
    }
  }

  const describe = (binding: ImportBinding): string => {
    if (binding.form === 'namespace') return `namespace import of '${binding.module}'`;
    if (binding.form === 'default') return `default import of '${binding.module}'`;
    return `import of ${binding.imported} from '${binding.module}'`;
  };

  const resolveIdentifier = (
    name: string,
    bindingName: string,
    modules: readonly string[],
  ): IntrinsicResolution => {
    if (locals.has(name)) return { canonical: false };
    const bindings = imports.get(name) ?? [];
    if (bindings.length === 0) return { canonical: false };
    if (bindings.length > 1) {
      return {
        canonical: false,
        unsupported:
          `conflicting module-scope bindings for "${name}" (${bindings
            .map(describe)
            .join('; ')}); ` +
          `import ${bindingName} once from its canonical module '${modules.join("' or '")}'`,
      };
    }
    const binding = bindings[0];
    if (binding.form !== 'named') {
      if (modules.includes(binding.module)) {
        return {
          canonical: false,
          unsupported: `"${name}" is a ${describe(
            binding,
          )}; ${bindingName} requires a runtime named import`,
        };
      }
      return { canonical: false };
    }
    if (modules.includes(binding.module)) {
      if (binding.imported !== bindingName) return { canonical: false };
      if (binding.typeOnly) {
        return {
          canonical: false,
          unsupported:
            `"${name}" is a type-only import of ${bindingName} from '${binding.module}'; ` +
            'intrinsics are runtime named imports',
        };
      }
      return { canonical: true, localName: name };
    }
    if (binding.imported === bindingName && binding.module.startsWith('.')) {
      return {
        canonical: false,
        unsupported:
          `"${name}" imports ${bindingName} from '${binding.module}'; re-export provenance is not ` +
          `resolved across modules — import ${bindingName} from its canonical module ` +
          `'${modules.join("' or '")}'`,
      };
    }
    return { canonical: false };
  };

  return {
    resolveIntrinsic(expression, intrinsic) {
      if (ts.isIdentifier(expression)) {
        return resolveIdentifier(expression.text, intrinsic, INTRINSIC_MODULES[intrinsic]);
      }
      if (
        ts.isPropertyAccessExpression(expression) &&
        ts.isIdentifier(expression.expression) &&
        expression.name.text === intrinsic
      ) {
        const namespace = expression.expression.text;
        const bindings = imports.get(namespace) ?? [];
        if (
          !locals.has(namespace) &&
          bindings.length === 1 &&
          bindings[0].form === 'namespace' &&
          INTRINSIC_MODULES[intrinsic].includes(bindings[0].module)
        ) {
          return {
            canonical: false,
            unsupported:
              `namespace-qualified intrinsic "${namespace}.${intrinsic}" is unsupported; ` +
              `import ${intrinsic} from '${bindings[0].module}' by name`,
          };
        }
      }
      return { canonical: false };
    },
    isStaticSidecarCallee(expression) {
      if (!ts.isIdentifier(expression)) return false;
      for (const descriptor of options.staticSidecars ?? []) {
        if (
          resolveIdentifier(expression.text, descriptor.exportName, [descriptor.moduleSpecifier])
            .canonical
        )
          return true;
      }
      return false;
    },
    isRuntimeNamedImport(localName, module, imported) {
      if (locals.has(localName)) return false;
      const modules = typeof module === 'string' ? [module] : module;
      const bindings = imports.get(localName) ?? [];
      return (
        bindings.length === 1 &&
        bindings[0].form === 'named' &&
        modules.includes(bindings[0].module) &&
        bindings[0].imported === imported &&
        !bindings[0].typeOnly
      );
    },
    hasModuleScopeBinding(localName) {
      return locals.has(localName) || imports.has(localName);
    },
  };
}
