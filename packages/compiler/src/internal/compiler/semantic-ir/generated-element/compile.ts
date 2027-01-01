/**
 * Compile a host-selected JSX island into a native element. Modules without
 * a site, modules with element decorators and unsupported default export
 * shapes return null. Invalid admitted components produce compiler diagnostics.
 */

import type { PrecomputedProjectFrontend } from '../../project-module-cache.ts';
import {
  CODES,
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../semantic-core/compiler-diagnostics.ts';
import {
  compileParsedFunctionModule,
  type FunctionFrontendResult,
  type FunctionModelComponent,
  type FunctionModelModule,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import {
  analyzeSourceFileLiveness,
  type ComponentLivenessFact,
} from '../../semantic-core/component-liveness.ts';
import type { CompilerDiagnostic } from '../../semantic-core/diagnostics/index.ts';
import { isJsxModuleId } from '../../semantic-core/jsx-module-id.ts';
import { hasClassElementDecorator } from '../../semantic-core/module-analysis.ts';
import { type ParsedModule, typescriptParser } from '../../semantic-core/parse-module.ts';
import type { CompiledElementSourceMap } from '../../semantic-core/source-map.ts';
import type { IrDiagnostic } from '../types.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  type GeneratedComponentModuleResolver,
  type GeneratedElementSite,
} from './contract.ts';
import { resolveExternalComponents } from './component-modules.ts';
import { rewriteLiveComponentCallProps } from './live-component-props.ts';
import { generateElementModule } from './emit.ts';
import type { GenerateElementModuleOptions } from './emit-contract.ts';
import { modulePreamble, preambleConflict } from './module-preamble.ts';
import type { PropsTypeModuleResolver } from '../../semantic-core/props-type.ts';
import {
  admitGeneratedElementSite,
  gateGeneratedElementBindings,
  gateGeneratedElementRootProps,
} from './site.ts';

/** Host-supplied inputs for one generated-element compile. */
export interface CompileGeneratedElementOptions {
  /** The host's site fact; null keeps the lane inert. */
  readonly site: GeneratedElementSite | null;
  /** The authored source for the emitted module's source map. */
  readonly authoredSource?: string;
}

/** The compiled generated-element module (text plus the leaf's unchanged map). */
export interface CompiledGeneratedElement {
  readonly code: string;
  /** The leaf source map, unchanged; the appended CE tail has no segments. */
  readonly map: CompiledElementSourceMap | null;
  readonly tag: string;
  readonly component: string;
  /**
   * The emitted host-wrapper export name (`<component>__ssrHost`), or null when
   * the emitter appended no host producer. It is the compiler-owned emitted
   * export identity (M11 review §4.1/S1), produced by the same emitter
   * `hostWrapper` decision that appends the function and returned here as
   * build metadata: `null` means "this module has no host producer" (a light or
   * absent root, a leaf without `<component>__ssr`, or a hostless/refused
   * module), not an error. `code` is byte-identical whether or not the field is
   * read; callers must not re-derive the name from the emitted text.
   */
  readonly ssrHostExport: string | null;
  /** Whether emission attached the light-root SSR producer to the constructor. */
  readonly lightSsr: boolean;
  /**
   * The module's admitted STATIC class tokens (deletion prerequisite P-1): the
   * component stylesheet's candidate set, collected from the same function model
   * the module was emitted from. Empty when every class channel is dynamic.
   */
  readonly classCandidates: readonly string[];
  /**
   * Whether this module's tree contains a `when`/`each` Block — the blocks axis of
   * the runtime-shape floor table, which picks the `./no-blocks` entry
   * when no island in the app uses one.
   *
   * Derived from the same function model used to lower this module.
   */
  readonly usesBlocks: boolean;
  /** Non-fatal compile-time advisories (such as setup-time reactive snapshots). */
  readonly warnings?: readonly ElementCompilerDiagnostic[];
  /** ADR-0207 liveness classification for the admitted root component. */
  readonly liveness?: ComponentLivenessFact;
  /** Structured Beta 4 deprecation warnings (legacy sidecar). */
  readonly deprecationWarnings?: readonly ElementCompilerDiagnostic[];
  /** The shell factory the emitted descriptor is constructed with. */
  readonly driverFactory?: string;
  /** Structured descriptor property rows for build-time consumers. */
  readonly descriptorProperties?: readonly {
    readonly name: string;
    readonly attribute?: string | false;
    readonly reflect?: boolean;
    readonly type?: string;
    readonly defaultText?: string;
  }[];
}

/**
 * Whether one lowered component's tree contains a `when` or `each` Block.
 *
 * The walk descends conditions and list templates because a Block nested inside one
 * still needs the block builders at runtime. Component references are NOT followed:
 * a child component's Blocks are its own module's business, and the router's scan
 * asks every island module separately — following them here would make one island's
 * answer depend on another's, which is exactly the coupling the per-module scan
 * avoids.
 */
function componentUsesBlocks(component: FunctionModelComponent): boolean {
  let found = false;
  const visit = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) {
      if (found) return;
      if (node.kind === 'condition') {
        found = true;
        return;
      }
      if (node.kind === 'list') {
        found = true;
        return;
      }
      if (node.kind === 'element' || node.kind === 'fragment') visit(node.children);
    }
  };
  visit(component.roots);
  return found;
}

export function toCompilerDiagnostic(diagnostic: IrDiagnostic): ElementCompilerDiagnostic {
  return {
    code: diagnostic.code,
    message: diagnostic.message,
    file: diagnostic.span.file,
    line: diagnostic.span.line,
    character: diagnostic.span.column,
    start: diagnostic.span.start,
    end: diagnostic.span.end,
    ...(diagnostic.reason === undefined ? {} : { reason: diagnostic.reason }),
    ...(diagnostic.fix === undefined ? {} : { fix: diagnostic.fix }),
    ...(diagnostic.loc === undefined ? {} : { loc: diagnostic.loc }),
  };
}

function frontendDiagnostic(diagnostic: CompilerDiagnostic): ElementCompilerDiagnostic {
  return {
    code: diagnostic.code,
    message: diagnostic.message,
    file: diagnostic.file,
    line: diagnostic.line,
    character: diagnostic.character,
    start: diagnostic.start,
    end: diagnostic.end,
    ...(diagnostic.severity === undefined ? {} : { severity: diagnostic.severity }),
    ...(diagnostic.reason === undefined ? {} : { reason: diagnostic.reason }),
    ...(diagnostic.fix === undefined ? {} : { fix: diagnostic.fix }),
    ...(diagnostic.loc === undefined ? {} : { loc: diagnostic.loc }),
  };
}

/**
 * ADR-0207 §3: lower a root `<template shadowrootmode="open|closed">` to its
 * children. The host wrapper owns the DSD template (root mode `shadow-open` or
 * `shadow-closed`); the authored template is a root declaration, not ordinary
 * markup. A non-root `<template>` keeps its authored element unchanged.
 */
function unwrapNativeDsdRoot(
  module: FunctionModelModule,
  componentName: string,
): FunctionModelModule {
  return {
    ...module,
    components: module.components.map((component) => {
      if (component.name !== componentName) return component;
      if (component.roots.length !== 1) return component;
      const root = component.roots[0]!;
      if (root.kind !== 'element' || root.tag !== 'template') return component;
      const mode = root.attributes.find(
        (attribute) =>
          attribute.kind === 'static' &&
          attribute.name.toLowerCase() === 'shadowrootmode' &&
          (attribute.value === 'open' || attribute.value === 'closed'),
      );
      if (mode === undefined) return component;
      return { ...component, roots: root.children };
    }),
  };
}

function notAComponent(componentName: string, moduleFile: string): IrDiagnostic {
  return {
    severity: 'error',
    code: GENERATED_ELEMENT_DIAGNOSTIC.NOT_A_COMPONENT,
    message:
      `the default export "${componentName}" is a function, but the function frontend did not ` +
      'admit it as a component. The default function of an island must return JSX.',
    span: { file: moduleFile, start: 0, end: 0, line: 1, column: 1 },
    origin: 'module',
  };
}

/**
 * Compile one module through the generated native element lane when — and only
 * when — the host supplied a site fact for it.
 *
 * This is the PUBLIC admission entry: the released interface snapshot pins its
 * signature, so it does not accept a cross-module resolver. The internal
 * cross-module entry below is the same compile plus that host fact.
 */
export function compileGeneratedElementIfAdmitted(
  code: string,
  id: string,
  options: CompileGeneratedElementOptions,
): CompiledGeneratedElement | null {
  return compileGeneratedElement(code, id, options, null);
}

/**
 * Cross-module compilation adds a host resolver that turns an imported JSX
 * tag into a static import of a child recipe module's frozen entry.
 *
 * This entry keeps its own published option shape alongside
 * `CompileGeneratedElementOptions`.
 */
export interface CompileGeneratedElementCrossModuleOptions {
  /** The host's site fact; null keeps the lane inert. */
  readonly site: GeneratedElementSite | null;
  /** The authored source for the emitted module's source map. */
  readonly authoredSource?: string;
  /** The host's resolver for imported component modules. */
  readonly componentModules: GeneratedComponentModuleResolver | null;
  /**
   * Omit server exports and unused style adoption in production browser bundles.
   * Dev servers installing live styles for HMR must leave this unset.
   */
  readonly clientBundle?: boolean;
}

/** Cross-module entry; see {@link CompileGeneratedElementCrossModuleOptions}. */
export function compileGeneratedElementCrossModuleIfAdmitted(
  code: string,
  id: string,
  options: CompileGeneratedElementCrossModuleOptions,
): CompiledGeneratedElement | null {
  return compileGeneratedElement(
    code,
    id,
    options,
    options.componentModules,
    'none',
    undefined,
    undefined,
    options.clientBundle === true,
  );
}

/**
 * The parsed-module entry for a host that already parsed the module and
 * compiled its function frontend (audit S2-07).
 *
 * The UI manifest generator parses each component once, then needs both the
 * function frontend (slot/part names) and the lane's authoritative emission
 * (constructor identity). Calling the public entry would parse the same source
 * a second time; this entry hands the SAME `ParsedModule` and frontend result to
 * the lane's internal `precomputed` channel, so admission and emission are
 * byte-identical to {@link compileGeneratedElementIfAdmitted} while the two
 * parses are reused.
 *
 * Internal: the released interface snapshot pins the public facade, so this
 * helper is exported from the internal module only and is not part of the
 * published `@openelement/compiler` surface.
 */
export function compileParsedGeneratedElementIfAdmitted(
  parsed: ParsedModule,
  frontend: FunctionFrontendResult,
  id: string,
  options: CompileGeneratedElementOptions,
): CompiledGeneratedElement | null {
  return compileGeneratedElement(
    parsed.sourceFile.getFullText(),
    id,
    options,
    null,
    'none',
    undefined,
    {
      parsed: () => parsed,
      frontend: () => frontend,
    },
  );
}

/** The Vite transform can leave ordinary authored TypeScript for Vite to lower. */
export function compileGeneratedElementForVite(
  code: string,
  id: string,
  options: CompileGeneratedElementCrossModuleOptions,
  resolveTypeModule: PropsTypeModuleResolver,
  retainModulePreamble = true,
  precomputed?: PrecomputedProjectFrontend,
): CompiledGeneratedElement | null {
  return compileGeneratedElement(
    code,
    id,
    options,
    options.componentModules,
    retainModulePreamble ? 'vite-transform' : 'vite-analysis',
    resolveTypeModule,
    precomputed,
    options.clientBundle === true,
  );
}

function compileGeneratedElement(
  code: string,
  id: string,
  options: CompileGeneratedElementOptions,
  /**
   * ADR-0185 D-1: the host's resolver for imported component modules, or null
   * when this build does not participate in cross-module composition.
   *
   * It is a PARAMETER of the internal entry rather than a field on
   * `CompileGeneratedElementOptions` on purpose: the public facade type is
   * pinned by the released interface snapshot, and widening it is a release
   * delta this slice does not own (ADR-0185 D-7 leaves the facade item to the
   * ABI-freeze PR). The lane behavior is identical — the publics just always
   * pass null.
   */
  componentModules: GeneratedComponentModuleResolver | null,
  preambleMode: 'none' | 'vite-analysis' | 'vite-transform' = 'none',
  resolveTypeModule?: PropsTypeModuleResolver,
  precomputed?: PrecomputedProjectFrontend,
  clientBundle = false,
): CompiledGeneratedElement | null {
  if (options.site === null) return null;
  // The site predicate is a host decision, but the lane never parses a
  // plain script id as JSX: the function grammar cannot appear in one.
  if (!isJsxModuleId(id)) return null;

  const parsed =
    precomputed !== undefined ? precomputed.parsed() : typescriptParser.parseModule(code, id);
  if (hasClassElementDecorator(parsed.sourceFile)) {
    return null;
  }
  if (parsed.syntaxDiagnostics.length > 0) {
    // The host reports the syntax error; a lane that invents a second parse
    // dialect here would hide the authored location.
    return null;
  }
  const liveness = analyzeSourceFileLiveness(parsed.sourceFile, {
    file: parsed.sourceFile.fileName,
  });
  const siteAdmission = admitGeneratedElementSite(
    parsed.sourceFile,
    options.site,
    resolveTypeModule,
    liveness,
  );
  if (siteAdmission.kind === 'declined') return null;
  if (siteAdmission.kind === 'refused') {
    throw new CompiledElementError(siteAdmission.diagnostics.map(toCompilerDiagnostic));
  }
  const admission = siteAdmission.admission;

  const frontend =
    precomputed !== undefined
      ? precomputed.frontend(false)
      : compileParsedFunctionModule(parsed, {
          importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
          resolveTypeModule,
          // `16b-LC`: the generated-element lane is the ONLY host that admits the
          // author lifecycle intrinsics, and it admits them module-wide here.
          lifecycleAdmission: { admission: 'module' },
        });
  if (frontend.module === null) {
    // Authored diagnostics from the real frontend keep their OEC codes and
    // source locations; the lane must not re-label them.
    throw new CompiledElementError([...frontend.diagnostics]);
  }
  const root: FunctionModelComponent | undefined = frontend.module.components.find(
    (component) => component.name === admission.componentName,
  );
  if (root === undefined) {
    throw new CompiledElementError([
      toCompilerDiagnostic(notAComponent(admission.componentName, id)),
    ]);
  }

  // ADR-0207 §3: a root `<template shadowrootmode="open|closed">` is a Shadow
  // DOM declaration, not ordinary markup. Lower its children as the shadow
  // root's content and let the shadow host wrapper emit the platform DSD
  // template. Non-root `<template>` elements stay ordinary HTML templates.
  const shadowRootMode = admission.root === 'shadow-open' || admission.root === 'shadow-closed';
  const emissionModuleUnrewritten =
    admission.dsdOptions !== undefined && shadowRootMode
      ? unwrapNativeDsdRoot(frontend.module, root.name)
      : frontend.module;
  const emissionRecords = new Map(
    frontend.module.expressions.expressions.map((record) => [record.id, record] as const),
  );
  const emissionModule = rewriteLiveComponentCallProps(emissionModuleUnrewritten, emissionRecords);
  const emissionRoot =
    emissionModule.components.find((component) => component.name === root.name) ?? root;

  const propsDiagnostics = gateGeneratedElementRootProps(admission, root);
  if (propsDiagnostics.length > 0) {
    throw new CompiledElementError(propsDiagnostics.map(toCompilerDiagnostic));
  }

  // ADR-0185 D-1/D-6: resolve imported JSX targets BEFORE emission. Every
  // resolution refusal therefore lands at the authored tag and no half-built
  // module can exist; a module with no cross-module reference keeps today's
  // bytes because the generator receives no table at all.
  const resolvedComponents = resolveExternalComponents(emissionModule, id, componentModules);
  if (resolvedComponents.diagnostics.length > 0) {
    throw new CompiledElementError(resolvedComponents.diagnostics.map(toCompilerDiagnostic));
  }
  const externalComponents =
    resolvedComponents.targets.size === 0 ? undefined : resolvedComponents.targets;
  const siteStyles = options.site.styles ?? [];
  // A host that declares the module's sheets (Router's style plan / package
  // manifests) delivers them through the canonical marked `<link>` / shared
  // `CSSStyleSheet`; only an un-hosted direct compile inlines the authored CSS
  // imports itself.
  const hostManagedCssImports = siteStyles.length > 0 && admission.cssImports.length > 0;
  const standaloneStyles = [
    ...new Set([
      ...(options.site.standaloneStyles ?? []),
      ...(hostManagedCssImports ? [] : admission.cssImports),
    ]),
  ];
  const declaredStylesOption: string[] = [];
  for (const specifier of [
    ...(admission.declaresStyles ? admission.styles : []),
    ...(admission.clientOnly && shadowRootMode ? siteStyles : []),
  ]) {
    if (!declaredStylesOption.includes(specifier)) declaredStylesOption.push(specifier);
  }

  const emissionOptions: GenerateElementModuleOptions = {
    rootComponent: root.name,
    // Unlike the lowered props name, this AST fact also detects destructuring.
    // Production client bundles may route read-only scalar-property islands
    // through the lightweight direct driver; non-production keeps the strict
    // no-props-parameter direct policy.
    allowDirectDriver:
      admission.propsParameter === null || (clientBundle && admission.properties.length > 0),
    // Omit absent policy settings so the shell applies its defaults.
    ...(admission.root === undefined ? {} : { root: admission.root }),
    ...(admission.scoped ? { scoped: true } : {}),
    ...(admission.delegatesFocus ? { delegatesFocus: true } : {}),
    ...(admission.dsdOptions === undefined
      ? {}
      : {
          dsd: {
            ...(admission.dsdOptions.clonable ? { clonable: true } : {}),
            ...(admission.dsdOptions.serializable ? { serializable: true } : {}),
          },
        }),
    ...(admission.formAssociated ? { formAssociated: true } : {}),
    ...(admission.properties.length === 0 ? {} : { properties: admission.properties }),
    // Only a shadow root has a DSD template for stylesheet links.
    ...((admission.declaresStyles || hostManagedCssImports) && shadowRootMode
      ? { styleLinkPrefix: true }
      : {}),
    // 2026-11-20 client style adoption: the SAME sidecar read supplies the
    // client-only fact and the declared specifiers. A client-only island has no
    // DSD template to carry the marked link, so the emitter writes real
    // module-graph imports for these specifiers and the shell adopts the
    // resulting sheet objects into the root it creates. Both facts come from
    // one read, so the scan-time and transform-time compiles cannot disagree.
    // `clientOnly` and the declared specifiers both come from the ONE sidecar
    // read, but only the SPECIFIERS are conditional on `declaresStyles`: the
    // client-only fact stands on its own, and threading it only alongside a
    // style declaration left a styleless `ssr: false` island looking like an
    // SSR island to the emitter (F16 — the emitter now reads this fact directly).
    clientOnly: admission.clientOnly,
    // A18-04 I3: a precompiled component package's declared sheets reach the
    // compiler as the site fact's host-resolved specifiers. Only a CLIENT-ONLY
    // SHADOW island consumes them: no server render means no DSD template, so
    // the shipped path is the client module-graph import + shell adoption. They
    // ride the SAME declared-styles channel (one list, one adoption path); any
    // other shape delivers through its own carrier, where an import would be a
    // second delivery of one resource.
    ...(declaredStylesOption.length === 0 && !admission.declaresStyles
      ? {}
      : { styles: declaredStylesOption }),
    // Standalone `defineElement` side-effect imports: CSS is inlined and
    // adopted into the element root; non-CSS side effects are emitted verbatim
    // in the generated leaf header. Both ride the site fact owned by
    // `normalizeDefinedElement` so the build plugin and Router dev transform
    // compile the same module shape.
    ...(standaloneStyles.length === 0 ? {} : { standaloneStyles }),
    ...(options.site.standaloneScripts === undefined || options.site.standaloneScripts.length === 0
      ? {}
      : { standaloneScripts: options.site.standaloneScripts }),
    ...(options.authoredSource === undefined ? {} : { authoredSource: options.authoredSource }),
    ...(externalComponents === undefined ? {} : { externalComponents }),
    ...(clientBundle ? { clientBundle: true } : {}),
  };
  let emitted = generateElementModule(emissionModule, options.site, emissionOptions);
  if (emitted.diagnostics.length > 0) {
    throw new CompiledElementError(emitted.diagnostics.map(toCompilerDiagnostic));
  }
  const asyncDeclarations = frontend.module.moduleAsyncEvents ?? [];
  const asyncRequired = emitted.requiredBindings.filter((name) =>
    asyncDeclarations.some((event) => event.name === name),
  );
  // The retained root factory owns component resources, never module functions.
  // Require these specific names to have a real producer before publishing the host.
  const bindingDiagnostics = gateGeneratedElementBindings(
    id,
    asyncRequired.length === 0
      ? emitted
      : { ...emitted, rootInstanceFactory: null, requiredBindings: asyncRequired },
  );
  if (bindingDiagnostics.length > 0) {
    const canonicalAsync = asyncRequired.length > 0;
    const canRetain = canonicalAsync
      ? preambleMode !== 'none'
      : preambleMode === 'vite-transform' && componentModules === null;
    const preamble =
      canRetain &&
      frontend.resolved !== undefined &&
      (canonicalAsync || frontend.module.components.length === 1)
        ? modulePreamble(
            frontend.resolved,
            root.name,
            canonicalAsync ? asyncRequired : emitted.requiredBindings,
            canonicalAsync
              ? {
                  asyncEvents: new Set(
                    asyncDeclarations
                      .filter(({ eventOwned }) => eventOwned)
                      .map(({ start }) => start),
                  ),
                  components: frontend.module.components,
                  expressions: frontend.module.expressions,
                  erasedRegistryDeclarations: frontend.module.erasedRegistryDeclarations,
                  externalComponents,
                }
              : undefined,
          )
        : null;
    if (preamble === null) {
      throw new CompiledElementError(bindingDiagnostics.map(toCompilerDiagnostic));
    }
    if ('diagnostic' in preamble) {
      throw new CompiledElementError([toCompilerDiagnostic(preamble.diagnostic)]);
    }
    const retained = generateElementModule(emissionModule, options.site, {
      ...emissionOptions,
      authoredSource: code,
      modulePreamble: preamble,
    });
    const unproduced = retained.requiredBindings.filter(
      (name) =>
        !canonicalAsync ||
        !root.resources.some(
          (resource) =>
            resource.name === name && (resource.kind === 'signal' || resource.kind === 'computed'),
        ),
    );
    if (retained.module === null || unproduced.length > 0) {
      throw new CompiledElementError(bindingDiagnostics.map(toCompilerDiagnostic));
    }
    const conflict = preambleConflict(
      retained.module,
      preamble,
      frontend.module.expressions,
      retained.placements,
    );
    if (conflict === 'generated-binding') {
      throw new CompiledElementError(bindingDiagnostics.map(toCompilerDiagnostic));
    }
    if (conflict !== undefined) {
      throw new CompiledElementError([
        toCompilerDiagnostic({
          severity: 'error',
          code: GENERATED_ELEMENT_DIAGNOSTIC.UNBOUND_BINDING,
          message: `module binding '${conflict.name}' would shadow a global used by the generated element`,
          span: conflict.span,
          origin: 'source',
        }),
      ]);
    }
    emitted = retained;
  }
  if (emitted.module === null) {
    // Defensive: the emitter returns a module whenever its diagnostics are
    // empty. Keeping the closure explicit makes that invariant a coded failure
    // rather than a null dereference.
    throw new CompiledElementError([
      toCompilerDiagnostic(notAComponent(admission.componentName, id)),
    ]);
  }
  const warnings =
    admission.serverOnly && frontend.warnings !== undefined
      ? frontend.warnings.filter((warning) => warning.code !== CODES.snapshot)
      : frontend.warnings;
  const deprecationWarnings = liveness.warnings
    .filter((warning) => warning.severity === 'warning')
    .map(frontendDiagnostic);
  const result: CompiledGeneratedElement = {
    code: emitted.module,
    map: emitted.sourceMap,
    tag: options.site.tag,
    component: root.name,
    // Additive build metadata from the emitter's one hostWrapper decision; the
    // module text and map above are unchanged by this field.
    ssrHostExport: emitted.ssrHostExport,
    lightSsr: emitted.lightSsr,
    classCandidates: emitted.classCandidates,
    usesBlocks: componentUsesBlocks(emissionRoot),
    ...(warnings === undefined || warnings.length === 0 ? {} : { warnings }),
  };
  // The ADR-0207 metadata is additive and non-enumerable so every existing
  // exact result-key assertion and JSON projection stays byte-identical.
  Object.defineProperty(result, 'liveness', {
    // Zero-sidecar verdicts are the new public analysis result; legacy sidecar
    // verdicts stay non-enumerable to preserve the pinned pre-Beta-4 key set.
    enumerable: admission.liveness?.sidecar === false,
    configurable: true,
    value: admission.liveness,
  });
  if (deprecationWarnings.length > 0) {
    Object.defineProperty(result, 'deprecationWarnings', {
      enumerable: false,
      configurable: true,
      value: deprecationWarnings,
    });
  }
  // Structured build metadata for hosts that previously scraped the emitted
  // descriptor text. Non-enumerable like `liveness` so the pinned result key
  // set and JSON projection stay unchanged.
  if (emitted.driverFactory !== undefined) {
    Object.defineProperty(result, 'driverFactory', {
      enumerable: false,
      configurable: true,
      value: emitted.driverFactory,
    });
  }
  if (emitted.descriptorProperties !== undefined) {
    Object.defineProperty(result, 'descriptorProperties', {
      enumerable: false,
      configurable: true,
      value: emitted.descriptorProperties,
    });
  }
  return result;
}
