/**
 * M09-1a — the generated native element emitter.
 *
 * `generateElementModule` is APPEND-ONLY over the landed M07a leaf generator:
 * it calls `generateLeafModule`, keeps its text, source map and placements
 * byte-identical, and appends one CE tail. It renames no leaf symbol and
 * rewrites no leaf line, so the leaf source map and every placement stay
 * valid; the appended lines carry no authored source and no map segments
 * (their absence is stated on the result as `tail`, not implied).
 *
 * The tail:
 *
 * - imports the internal M09-0/M09-shadow shell by its compiler-private
 *   specifier;
 * - for a CLIENT-ONLY island (`ssr: false` / `hydrate: 'only'`), imports each
 *   declared `.css` specifier as a REAL module edge and carries the bindings on
 *   the descriptor's `styles` row (2026-11-20): no server render exists to
 *   deliver the sheet, so the shell adopts these objects into the root it
 *   creates. A client-only declaration with no static specifier refuses at build
 *   time instead of rendering unstyled;
 * - builds a descriptor with `tag`, the resolved `properties` rows (or `[]`),
 *   the leaf's exported `create<Name>Recipe` factory, `createInstance` only
 *   when the leaf generator reported a root setup factory (T3 / 16b-LC-1 —
 *   the row is driven by `rootInstanceFactory`, the generator's own emission
 *   decision, never by scanning the emitted text), `root` only when the
 *   authored sidecar pinned one (D-root-source: the lane reads it, the shell
 *   owns the `light` default), and `delegatesFocus: true` only when the
 *   sidecar declares it (the shell owns the `false` default);
 * - constructs the class and default-exports it, with one named alias and the
 *   tag constant, so the existing island entry (`mod[exportName] ?? mod.default`)
 *   receives a constructor without any entry-selection change;
 * - executes NO `customElements.define` and never mentions the registry;
 * - appends `<Name>__ssrHost(props, lightChildren?)` (M09-2a) ONLY when the
 *   descriptor root is a shadow mode AND the leaf emitted `<Name>__ssr`. The
 *   wrapper composes the content-only `<Name>__ssr` bytes with the canonical
 *   DSD template through the `generated-element/dsd-ssr.ts` leaf, so the host
 *   artifact the browser parser adopts and the root the descriptor pins come
 *   from ONE declaration. A `delegatesFocus: true` descriptor threads the typed
 *   DSD option into the same template (`shadowrootdelegatesfocus`), so the
 *   claimed root reports the same fact the descriptor does; without it the
 *   shell's root-option check would refuse the claim. A light root appends
 *   nothing: its tail keeps the exact M09-1a bytes.
 *
 * Fixed identifier collisions fail closed instead of producing a module that
 * cannot parse: the tail's module-scope names, the alias and the import
 * binding are checked against the leaf text before the tail is appended.
 * A hostless module (site null) returns the leaf result unchanged.
 *
 * The result also reports the emitted host-wrapper export name
 * (`ssrHostExport`) as build metadata, produced by the SAME `hostWrapper`
 * decision that appends the wrapper. It is return-only: the field never
 * changes the module text, and callers must read it instead of re-deriving the
 * name from the emitted artifact (M11 review §3/§4.1). The inherited
 * `rootInstanceFactory` field is the same kind of return-only metadata for the
 * T3 root setup factory: non-null exactly when the leaf wrote the declaration.
 */

import { generateLeafModule } from '../generated-leaf/generate.ts';
import { CLAIM_SUFFIX, MOUNT_PROPS, MOUNT_SUFFIX } from '../generated-leaf/emission-names.ts';
import { FORM_INTERNALS_PROPERTY } from '../generated-leaf/instance-records.ts';
import type { FunctionModelModule } from '../../semantic-core/function-frontend.ts';
import { parsesGeneratedModule } from '../../semantic-core/parse-module.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_SHELL_SPECIFIER,
  type GeneratedElementSite,
} from './contract.ts';
import { collectStaticClassCandidates } from '../generated-leaf/generate.ts';
import { type GenerateElementModuleOptions, type GeneratedElementModule } from './emit-contract.ts';
import { HOST_ATTRIBUTES_KEY, HOST_ATTRIBUTES_VAR } from './emit-contract.ts';
import { IDENTIFIER, emptyResult, hostTemplateRoot, moduleDiagnostic } from './emit-support.ts';
import { collidingGeneratedNames } from '../generated-names.ts';
import { buildPropertyEmission } from './emit-property.ts';
import { NESTED_HOST_RECORD_ARG, directElementFactory } from './emit-shadow-driver.ts';
import { dedupeInlineStyleSpecifiers, inlineStyleSpecifier } from './standalone-styles.ts';

/** Quote an authored module specifier; keep single quotes when safe. */
function moduleSpecifierLiteral(specifier: string): string {
  if (
    !specifier.includes("'") &&
    !specifier.includes('\\') &&
    !/[\r\n\u2028\u2029]/.test(specifier)
  ) {
    return `'${specifier}'`;
  }
  return JSON.stringify(specifier);
}

export function generateElementModule(
  module: FunctionModelModule,
  site: GeneratedElementSite | null,
  options: GenerateElementModuleOptions = {},
): GeneratedElementModule {
  // T3 / 16b-LC-1: the root marker must be known BEFORE the leaf call because
  // the leaf owns where the root setup initializers are evaluated. It is the
  // SAME candidate the tail below validates; an invalid/absent root passes no
  // marker, so the existing diagnostics and byte paths are unchanged. The
  // option is compiler-private (never author syntax, never a site fact) and is
  // passed only for a site module — a hostless leaf stays byte-identical.
  const rootCandidate =
    site === null
      ? undefined
      : (options.rootComponent ??
        (module.components.length === 1 ? module.components[0]!.name : undefined));
  const rootInstanceName =
    rootCandidate !== undefined &&
    IDENTIFIER.test(rootCandidate) &&
    module.components.some((component) => component.name === rootCandidate)
      ? rootCandidate
      : undefined;
  // The DSD template root this descriptor pins (`null` for a LIGHT/absent root,
  // which has no template at all). Computed HERE because it now decides the
  // claim's prefix walk as well as the host wrapper below, and both must read
  // the same fact.
  const templateRoot = hostTemplateRoot(options.root);
  // M09-2e / #1803: derived from the authored sidecar by the lane admission,
  // never from a host fact.
  //
  // P-3 (2026-11-21): a shadow module whose ONLY styling is utility classes
  // declares no `styles`, yet its DSD template still needs the build's shared
  // COMPONENT sheet (the compiler collected those tokens as class candidates).
  //
  // F16 nested-light lift: NEITHER fact gates the runtime `styleLinks` forward
  // any more. The runtime lifts a nested LIGHT island's declared sheets into the
  // ENCLOSING template while it expands that child, so ANY shadow host's DSD
  // template can begin with marked links even when this module declares no
  // styles and carries no candidate token. The wrapper therefore forwards the
  // channel unconditionally (see the wrapper below); this fact keeps only the
  // DECLARED case's fail-closed strictness, and the `styleLinks` identifier
  // collision guard, so no module's diagnostics grow without a declaration.
  const declaredStyles = options.styleLinkPrefix === true;
  const utilityChannel =
    (options.root === 'shadow-open' || options.root === 'shadow-closed') &&
    collectStaticClassCandidates(module).length > 0;
  const styleLinkPrefix = declaredStyles || utilityChannel;
  // A simple shadow module with no declared style channel and no composed
  // child component cannot receive lifted nested sheets; its claim skips the
  // borrowed style-link prefix (and the marked-delivery reader module) on the
  // normal path. A module with composed children keeps the prefix walk.
  const claimStyleLinkPrefix =
    options.clientBundle !== true ||
    styleLinkPrefix ||
    module.components.length > 1 ||
    options.externalComponents !== undefined;
  // 2026-11-20 client style adoption: only the client-only fact (`ssr: false`
  // or `hydrate: 'only'`), read by the SAME lane admission that supplies the
  // declared list. The imports are emitted for a client-only island only — an
  // SSR island's sheet is already delivered by the marked `<link>` inside its
  // DSD template, and adding a module-graph copy would change bytes for a
  // second delivery that the link-delivery guard then has to undo.
  const clientOnly = options.clientOnly === true;
  const clientStyles = clientOnly ? (options.styles ?? []) : [];
  // A standalone `defineElement` module's authored CSS imports have no host
  // intercept: the emitter inlines each stylesheet and wraps it in a
  // StyleSheet object the shell adopts into the root it owns.
  const standaloneStyles = dedupeInlineStyleSpecifiers(options.standaloneStyles ?? []);
  // Only a shadow descriptor has a DSD template / adopted shadow root to
  // receive inlined StyleSheet objects. A standalone light root keeps the
  // authored native CSS import so Vite's CSS pipeline owns it (P4 HTML-first).
  const inlineStandaloneStyles = templateRoot === null ? [] : standaloneStyles;
  const nativeStandaloneStyles = templateRoot === null ? standaloneStyles : [];
  const standaloneScripts = options.standaloneScripts ?? [];
  const names = {
    descriptor: '__oeElementDescriptor',
    element: `__oe${rootCandidate}Element`,
    alias: `${rootCandidate}Element`,
    tag: '__oeElementTag',
    shellImport: '__oe_createElementClass',
    ssrHostImport: 'serializeGeneratedElementHtml',
    // M11 complete vertical: the emitted host producer seeds its content props
    // from the host's canonical attribute pairs through the shell's ONE
    // attribute-conversion surface (the same leaf the client shell's
    // `attributeChangedCallback` path uses) plus the declared primitive
    // defaults. The descriptor rows emitted above ARE the input; nothing is
    // re-derived and no second conversion table exists.
    hostPropsSeed: 'seedGeneratedElementHostProperties',
    hostPropsVar: '__oeHostProps',
    propsResolver: 'resolveGeneratedElementProps',
    ssrHost: `${rootCandidate}__ssrHost`,
    // The light-root SSR producer name (the leaf's parameterless `<Name>__ssr`).
    ssrProducer: `${rootCandidate}__ssr`,
    // 2026-11-20 client style adoption: one module-scope import binding per
    // declared sheet. The name is compiler-owned and collision-checked against
    // the leaf text like every other tail identifier.
    styleImport: (index: number): string => `__oeStyle${index}`,
    // Standalone inline-sheet bindings use their own compiler-owned prefix so
    // they can never collide with the client-only `__oeStyle${index}` imports
    // when both channels are present.
    standaloneStyleImport: (index: number): string => `__oeInlineStyle${index}`,
    standaloneStyleSheet: (index: number): string => `__oeInlineSheet${index}`,
    styleSheetCtor: '__oeStyleSheetCtor',
  };
  const propertyEmission = buildPropertyEmission(options.properties ?? []);
  // A CLIENT-ONLY island with NO declared sheet has no server render, so it must
  // have no host producer — stated here rather than inferred from the leaf's
  // silence. Inference is how it worked until F16: the leaf declined `__ssr` for a
  // property channel, which incidentally kept such islands producerless, and
  // admitting that channel exposed how fragile the dependency was.
  //
  // A client-only island that DOES declare sheets keeps the wrapper: its
  // `styleLinks` channel is the SSR/DSD half of "one asset, one delivery", and the
  // client row is additive on top of it.
  const producerlessClientOnly = options.clientOnly === true && clientStyles.length === 0;
  // No host wrapper exists for this module (client-only with no declared sheet),
  // and a LIGHT root's `ssrProducer` is resolved by the shell's own light
  // producer — so this producer is the ONLY place left that can apply the
  // element-declared defaults. Every other module keeps its caller-resolved
  // props, and therefore its exact bytes.
  const omitSsr = options.clientBundle === true;
  const directPropsSource =
    !omitSsr &&
    propertyEmission.usesPropsResolver &&
    producerlessClientOnly &&
    templateRoot !== null
      ? `${names.propsResolver}(${names.descriptor}, ${MOUNT_PROPS})`
      : null;
  const leaf = generateLeafModule(module, {
    ...(options.authoredSource === undefined ? {} : { authoredSource: options.authoredSource }),
    ...(options.modulePreamble === undefined ? {} : { modulePreamble: options.modulePreamble }),
    ...(rootInstanceName === undefined ? {} : { rootInstance: rootInstanceName }),
    // F16: the DSD template claim skips a LEADING marked stylesheet-link run —
    // delivery markup, not claimed content. The template may carry this
    // module's declared sheets (M09-2e) or — new — a nested LIGHT child's
    // sheets the runtime lifted into it, so the prefix is a property of the
    // TEMPLATE, not of this module's own styling declaration. A LIGHT root has
    // no template, so its claim keeps the pre-slice bytes.
    ...(templateRoot === null || !claimStyleLinkPrefix ? {} : { claimStyleLinkPrefix: true }),
    // Slot anchors are a LIGHT-root feature only: a light root's children are
    // projections into its own `<slot>` elements, so its producer must name
    // them. A shadow root distributes its light children through the platform
    // and a hostless module is not a host, so both keep the pre-slice bytes.
    ...(templateRoot === null ? { lightRoot: true } : {}),
    // B2: host-resolved cross-module targets pass straight through; omitted for
    // every non-composing module (the header/emitters then keep today's bytes).
    ...(options.externalComponents === undefined
      ? {}
      : { externalComponents: options.externalComponents }),
    ...(directPropsSource === null ? {} : { ssrPropsSource: directPropsSource }),
    ...(omitSsr ? { omitSsr: true } : {}),
    ...(options.clientBundle === true ? { omitClaimOrigins: true } : {}),
    ...(nativeStandaloneStyles.length === 0 && standaloneScripts.length === 0
      ? {}
      : {
          sideEffectImports: [
            ...nativeStandaloneStyles.map(
              (specifier) => `import ${moduleSpecifierLiteral(specifier)};`,
            ),
            ...standaloneScripts,
          ],
        }),
    ...(site === null ? {} : { deferArtifactParseCheck: true }),
  });
  const leafText = leaf.module;
  if (leafText === null) {
    return {
      ...emptyResult(leaf, leaf.diagnostics),
      // The leaf failed before any tail existed; its diagnostics propagate.
      leaf: null,
      tail: null,
    };
  }
  if (site === null) {
    return {
      module: leafText,
      phases: leaf.phases,
      ownIdentifierTokens: leaf.ownIdentifierTokens,
      sourceMap: leaf.sourceMap,
      placements: leaf.placements,
      rootInstanceFactory: leaf.rootInstanceFactory,
      hostFeatures: leaf.hostFeatures,
      requiredBindings: leaf.requiredBindings,
      requiredProps: leaf.requiredProps,
      requiresPropsChanged: leaf.requiresPropsChanged,
      classCandidates: leaf.classCandidates,
      diagnostics: leaf.diagnostics,
      leaf: leafText,
      tail: null,
      ssrHostExport: null,
      lightSsr: false,
    };
  }

  const rootName = rootCandidate;
  if (rootName === undefined || !IDENTIFIER.test(rootName)) {
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        GENERATED_ELEMENT_DIAGNOSTIC.NOT_A_COMPONENT,
        'the generated element emitter needs one named default-exported component to append a CE tail',
      ),
    ]);
  }
  // Fail closed BEFORE a descriptor exists: a client-only island that declares
  // `styles` but reaches this stage with no static specifier would ship a
  // root the browser creates with nothing to adopt — an unstyled render with no
  // error. The router scan owns the author-facing list-shape refusals; this is
  // the lane's own closure over the SAME sidecar fact (shim #24's failure
  // behaviour, kept by the client style slice).
  if (clientOnly && options.styles !== undefined && clientStyles.length === 0) {
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        GENERATED_ELEMENT_DIAGNOSTIC.CLIENT_STYLES_UNWIRED,
        'this island declares openElement.styles and is client-only (ssr: false), but no static ' +
          '.css specifier reached the emitter. A client-only island has no DSD template to carry ' +
          'the stylesheet link, so the sheet can only arrive through a module-graph import: ' +
          'refusing instead of rendering the element unstyled',
      ),
    ]);
  }
  if (!module.components.some((component) => component.name === rootName)) {
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        GENERATED_ELEMENT_DIAGNOSTIC.NOT_A_COMPONENT,
        `the default export "${rootName}" is not a component of this module`,
      ),
    ]);
  }

  const root = options.root;
  // The M09-2a host wrapper is appended only for a shadow descriptor whose leaf
  // actually emitted the content-only `<Name>__ssr`. A light root (or an absent
  // root, which the shell defaults to light) appends nothing at all, so the
  // M09-1a light tail keeps its exact bytes.
  const delegatesFocus = options.delegatesFocus === true;
  const formAssociated = options.formAssociated === true;
  const supports = leaf.hostFeatures;
  const hasClientStyles = clientStyles.length !== 0 || inlineStandaloneStyles.length !== 0;
  const direct = directElementFactory(module, leaf, options, hasClientStyles, declaredStyles);
  const hasDeclaredProperties = (options.properties?.length ?? 0) !== 0;
  const scalarProperties =
    options.clientBundle === true &&
    (options.properties?.length ?? 0) > 0 &&
    (options.properties ?? []).every(
      (property) =>
        (property.type === 'string' || property.type === 'number' || property.type === 'boolean') &&
        property.attribute !== null,
    );
  const propertiesFeatureExport = scalarProperties
    ? 'generatedElementScalarProperties'
    : 'generatedElementProperties';
  const needsInternals =
    formAssociated ||
    supports?.states === true ||
    supports?.formInternals === true ||
    options.root === 'shadow-closed';
  const needsStyles =
    direct === null && supports !== null && (options.clientBundle !== true || hasClientStyles);
  const rowless = supports !== null && !hasDeclaredProperties;
  const hostPropsSeedImport = rowless
    ? `seedGeneratedElementHostPropertiesWithoutRows as ${names.hostPropsSeed}`
    : names.hostPropsSeed;
  const hostPropsSeedArguments = rowless
    ? 'props, attributes'
    : `${names.descriptor}.properties, props, attributes`;
  const hostFeatures: readonly (readonly [field: string, exported: string, local: string])[] =
    supports === null || direct !== null
      ? []
      : [
          ...(formAssociated
            ? [['form', 'GeneratedElementForm', '__oe_formFeature'] as const]
            : []),
          ...(needsInternals
            ? [['internals', 'generatedElementInternals', '__oe_internalsFeature'] as const]
            : []),
          ...(supports.context
            ? [['context', 'createGeneratedElementContext', '__oe_contextFeature'] as const]
            : []),
          ...(supports.ledger
            ? [['ledger', 'generatedElementLedger', '__oe_ledgerFeature'] as const]
            : []),
          ...(hasDeclaredProperties
            ? [['properties', propertiesFeatureExport, '__oe_propertiesFeature'] as const]
            : []),
          ...(supports.rootClaim
            ? [
                [
                  'recovery',
                  omitSsr ? 'generatedElementClientClaimRecovery' : 'generatedElementClaimRecovery',
                  '__oe_recoveryFeature',
                ] as const,
              ]
            : []),
          ...(needsStyles
            ? [['styles', 'generatedElementStyles', '__oe_stylesFeature'] as const]
            : []),
        ];
  const formInternalsFeatureLocal = '__oe_formInternalsFeature';
  const featureEntries = hostFeatures.map(([key, , local]) => `${key}: ${local}`);
  if (supports?.formInternals === true) {
    featureEntries.push(`formInternals: ${formInternalsFeatureLocal}`);
  }
  const fields = featureEntries.join(', ');
  const featureArgument =
    supports === null || direct ? '' : fields === '' ? ', {}' : `, { ${fields} }`;
  const shellFactory =
    direct ??
    (supports === null
      ? 'createGeneratedElementClass'
      : omitSsr && templateRoot === null
        ? 'createGeneratedLightElementClassWithFeatures'
        : 'createGeneratedElementClassWithFeatures');
  if (delegatesFocus && templateRoot === null) {
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        GENERATED_ELEMENT_DIAGNOSTIC.DELEGATES_FOCUS_WITHOUT_SHADOW,
        'delegatesFocus requires a shadow descriptor root; the shell refuses the pair at class ' +
          'creation time',
      ),
    ]);
  }
  // A CLIENT-ONLY island with NO declared sheet has no server render, so it must
  // have no host producer — stated here rather than inferred from the leaf's
  // silence. Inference is how it worked until F16: the leaf declined `__ssr` for a
  // property channel, which incidentally kept such islands producerless, and
  // admitting that channel exposed how fragile the dependency was.
  //
  // A client-only island that DOES declare sheets keeps the wrapper: its
  // `styleLinks` channel is the SSR/DSD half of "one asset, one delivery", and the
  // client row is additive on top of it.
  // S4-03: phase presence is a leaf fact (`phases`), never a text probe. The
  // leaf reports `<root>__ssr` exactly when it wrote the declaration; the wrapper
  // is appended only then (referencing an absent symbol would be a runtime
  // `ReferenceError`). The comparison is NAME-STRICT and therefore FAIL CLOSED on
  // a missing entry: `undefined !== null` would answer "present" for a component
  // the fact map does not carry, while `=== names.ssrProducer` answers "absent".
  // The retired declaration probe was fail-closed on the same shape, and every
  // leaf fact map emitted today is complete, so the strict read preserves that
  // failure mode instead of trading it for a silent fail-open if a future
  // refactor ever makes a fact map partial.
  const rootPhases = leaf.phases.get(rootName);
  const hasSsrContent = !omitSsr && rootPhases?.ssr === names.ssrProducer;
  const lightSsr = !omitSsr && templateRoot === null && hasSsrContent;
  const hostWrapper =
    !omitSsr && !producerlessClientOnly && templateRoot !== null && hasSsrContent
      ? { root: templateRoot, name: names.ssrHost }
      : null;
  const collisionNames = [
    names.descriptor,
    names.element,
    names.alias,
    names.tag,
    names.shellImport,
    ...hostFeatures.map(([, , local]) => local),
    ...(supports?.formInternals === true ? [formInternalsFeatureLocal] : []),
    ...clientStyles.map((_, index) => names.styleImport(index)),
    ...inlineStandaloneStyles.flatMap((_, index) => [
      names.standaloneStyleImport(index),
      names.standaloneStyleSheet(index),
    ]),
    ...(inlineStandaloneStyles.length === 0 ? [] : [names.styleSheetCtor]),
    ...propertyEmission.identifiers,
    ...(propertyEmission.usesPropsResolver && (hostWrapper !== null || directPropsSource !== null)
      ? [names.propsResolver]
      : []),
    ...(hostWrapper === null
      ? []
      : [
          names.ssrHostImport,
          names.hostPropsSeed,
          names.hostPropsVar,
          names.ssrHost,
          ...(styleLinkPrefix ? ['styleLinks'] : []),
        ]),
  ];
  // S4-02: the collision check reads the leaf's OWN identifier tokens. The
  // leaf subtracts the `ssrPropsSource` expression THIS emitter injected (the
  // direct-resolve producer binds its props through the tail's own resolver
  // identifier, so that compiler-owned occurrence is not an author collision),
  // and this stage no longer post-processes generated bytes.
  const collisions = collidingGeneratedNames(leaf.ownIdentifierTokens, collisionNames);
  if (collisions.length > 0) {
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        GENERATED_ELEMENT_DIAGNOSTIC.NAME_COLLISION,
        `the generated element tail identifiers already occur in the leaf module: ${collisions
          .map((name) => `"${name}"`)
          .join(', ')}`,
      ),
    ]);
  }
  // T3 / 16b-LC-1: the descriptor row is driven by the leaf generator's OWN
  // emission decision (`rootInstanceFactory` is non-null exactly when the
  // factory declaration was written), never by scanning the emitted text. A
  // root with no local setup snapshot has an empty bindings record; the compiler-owned name is
  // deliberately absent from the tail collision list above.
  const rootInstanceFactory = leaf.rootInstanceFactory;

  const tail = [
    '',
    '// ---- generated native element (M09-1) ----',
    `import { ${[
      `${shellFactory} as ${names.shellImport}`,
      ...hostFeatures.map(([, exported, local]) => `${exported} as ${local}`),
      ...(propertyEmission.usesPropsResolver && (hostWrapper !== null || directPropsSource !== null)
        ? [names.propsResolver]
        : []),
      ...(hostWrapper === null ? [] : [names.ssrHostImport, hostPropsSeedImport]),
    ].join(', ')} } from ${JSON.stringify(GENERATED_ELEMENT_SHELL_SPECIFIER)};`,
    // 2026-11-20 client style adoption: a client-only island's declared sheets
    // ride REAL module-graph edges. The router build's style-asset intercept
    // answers each specifier with the sheet adapter (a `CSSStyleSheet` carrying
    // the emitted asset URL), so the descriptor below receives objects, not
    // strings, and the sheet is the SAME emitted asset the build-time
    // declaration already produces (the emitter dedups by content-hash file).
    ...clientStyles.map(
      (specifier, index) => `import ${names.styleImport(index)} from ${JSON.stringify(specifier)};`,
    ),
    // Standalone `defineElement` module CSS: the authored `import './x.css'`
    // is inlined by Vite and wrapped in a StyleSheet the shell adopts into the
    // root it owns (light, open shadow or closed shadow). The generated module
    // is the element's only delivery, so the sheet must ride consumer JS.
    ...inlineStandaloneStyles.map(
      (specifier, index) =>
        `import ${names.standaloneStyleImport(index)} from ${JSON.stringify(inlineStyleSpecifier(specifier))};`,
    ),
    ...(inlineStandaloneStyles.length === 0
      ? []
      : [
          `import { StyleSheet as ${names.styleSheetCtor} } from "@openelement/element/internal/style-sheet";`,
        ]),
    '',
    ...propertyEmission.factoryLines,
    ...(propertyEmission.factoryLines.length === 0 ? [] : ['']),
    ...inlineStandaloneStyles.flatMap((_, index) => [
      `const ${names.standaloneStyleSheet(index)} = new ${names.styleSheetCtor}();`,
      `${names.standaloneStyleSheet(index)}.replaceSync(${names.standaloneStyleImport(index)});`,
    ]),
    ...(inlineStandaloneStyles.length === 0 ? [] : ['']),
    ...(supports?.formInternals === true
      ? [
          `const ${formInternalsFeatureLocal} = {`,
          '  attachHostChannels(record, element, state) {',
          `    Object.defineProperty(record, ${JSON.stringify(FORM_INTERNALS_PROPERTY)}, {`,
          '      get: () => __oe_internalsFeature.attach(element, state),',
          '    });',
          '  },',
          '};',
          '',
        ]
      : []),
    `const ${names.descriptor} = {`,
    `  tag: ${JSON.stringify(site.tag)},`,
    // No authored root → no descriptor property: the shell's own
    // `descriptor.root ?? 'light'` default is the single default owner.
    ...(root === undefined || direct ? [] : [`  root: ${JSON.stringify(root)},`]),
    ...(delegatesFocus ? ['  delegatesFocus: true,'] : []),
    ...(formAssociated ? ['  formAssociated: true,'] : []),
    ...(direct === 'createDirectScalarShadowClient' ||
    direct === 'createDirectScalarLightElementClass' ||
    direct === null
      ? propertyEmission.rowLines
      : []),
    // A client-only island's sheets are carried to the shell as imported sheet
    // objects; every other lane keeps its pre-slice descriptor bytes (the SSR
    // lane's sheet is the marked `<link>` inside the DSD template).
    ...(clientStyles.length === 0 && inlineStandaloneStyles.length === 0
      ? []
      : [
          `  styles: [${[
            ...clientStyles.map((_, index) => names.styleImport(index)),
            ...inlineStandaloneStyles.map((_, index) => names.standaloneStyleSheet(index)),
          ].join(', ')}],`,
        ]),
    ...(direct &&
    (templateRoot !== null ||
      direct === 'createDirectScalarLightElementClass' ||
      direct === 'createDirectLightClient')
      ? [
          `  source: ${JSON.stringify(`${module.file}#${rootName}`)},`,
          `  mount: ${rootName}${MOUNT_SUFFIX},`,
          `  claim: ${rootName}${CLAIM_SUFFIX},`,
        ]
      : [`  createRecipe: create${rootName}Recipe,`]),
    // T3 / 16b-LC-1: the root setup factory is the descriptor's call-once
    // retained setup site (compiler-private member the shell already owns from
    // LC-0). Emitted only when the leaf declared it.
    ...(rootInstanceFactory === null ? [] : [`  createInstance: ${rootInstanceFactory},`]),
    // A LIGHT (or absent) descriptor root serializes its own children, so its
    // SSR entry point is the leaf's parameterless `<Name>__ssr` — the shadow
    // root's `<Name>__ssrHost` DSD wrapper has no light DOM to produce. The row
    // is emitted only when the leaf really emitted that producer, and the shell
    // attaches it as the class's static `__ssr` (one class = one registration).
    ...(lightSsr ? [`  ssrProducer: ${names.ssrProducer},`] : []),
    '};',
    '',
    `const ${names.element} = ${names.shellImport}(${names.descriptor}${featureArgument});`,
    '',
    `export default ${names.element};`,
    `export { ${names.element} as ${names.alias} };`,
    `export const ${names.tag} = ${JSON.stringify(site.tag)};`,
    // The host-level DSD producer (M09-2a; M11 complete vertical). The content
    // stays the leaf's content-only `<Name>__ssr` bytes; the wrapper adds the
    // canonical template through the one browser-safe producer leaf, and seeds
    // the content props from the host's canonical attribute pairs through the
    // shell's ONE attribute-conversion surface. Static/authored host attributes
    // are therefore standard SSR input (not a dynamic-only channel), while the
    // parent's in-process property channel still wins when both carry a value.
    ...(hostWrapper === null
      ? []
      : [
          '',
          '// ---- generated shadow host SSR (M09-2a) ----',
          // P-6 (2026-11-21): the SHADOW host producer receives the SAME nested-host
          // expander the LIGHT root's producer receives, in the same last position.
          // Without it a shadow page's inner components stayed unexpanded tags while
          // the class lane and the light lane both expanded theirs — a parity gap,
          // not a design boundary. Appended LAST so every existing caller's argument
          // positions are unchanged.
          // FIXED PARAMETER POSITIONS (P-6): the producer ALWAYS declares
          // `(props, lightChildren, attributes, styleLinks, nestedHost)`, even when
          // this module has no stylesheet channel. An optional parameter that
          // shifts position with a build fact makes the CALLER'S argument order
          // depend on the callee's styling — the runtime would hand a function to
          // `styleLinks` and the leaf would never see its expander. Declaring the
          // slot always keeps one order for every module.
          //
          // F16 nested-light lift: the channel is FORWARDED for every shadow host,
          // unconditionally. A nested LIGHT island's declared sheets are lifted
          // into THIS template by the runtime while it builds `content:` above, so
          // the list can be non-empty even when this module declares no styles and
          // carries no class candidate. Gating the forward on this module's own
          // styling dropped those links (measured on /combobox: the page template
          // declared none and the light island rendered unstyled inside the page's
          // shadow tree). The `=== undefined` guard keeps an absent channel out of
          // the literal, and the canonical serializer writes zero bytes for an
          // empty list, so a template with no links keeps its exact bytes.
          `export function ${hostWrapper.name}(props, lightChildren, attributes, styleLinks, nestedHost) {`,
          // Mixed generated-element/entry artifacts: the new producer requires
          // the declared stylesheet URLs, but an old 3-arg caller (or a missing
          // carrier) would otherwise render the shadow host silently unstyled.
          // Fail closed before any seed/serialization work; the per-URL shape
          // stays owned by the canonical marked-link serializer.
          // ONLY the DECLARED case fails closed. A module that merely has class
          // candidates takes the channel tolerantly: an app with no utility engine
          // legitimately passes no URLs, and failing it closed would turn "no
          // utility engine" into a build error for every shadow component.
          ...(declaredStyles
            ? [
                '  if (!Array.isArray(styleLinks) || styleLinks.length === 0) throw new Error("OEIR_LEAF_MISSING_VALUE: styleLinks (the styled generated element received no declared stylesheet URLs; mixed generated-element/entry artifacts or a missing style-link carrier)");',
              ]
            : []),
          `  const ${names.hostPropsVar} = ${names.hostPropsSeed}(${hostPropsSeedArguments});`,
          ...(propertyEmission.emitsHostAttributeSeed
            ? [`  const ${HOST_ATTRIBUTES_VAR} = ${names.hostPropsVar}.${HOST_ATTRIBUTES_KEY};`]
            : []),
          `  return ${names.ssrHostImport}({`,
          `    tag: ${JSON.stringify(site.tag)},`,
          `    root: ${JSON.stringify(hostWrapper.root)},`,
          `    dsd: { ${delegatesFocus ? 'delegatesFocus: true, ' : ''}${
            options.dsd?.clonable === true ? 'clonable: true, ' : ''
          }${
            options.dsd?.serializable === true ? 'serializable: true, ' : ''
          }customElementRegistry: ${options.scoped ? 'true' : 'nestedHost?.scoped'} },`,
          `    content: ${rootName}__ssr(${
            propertyEmission.usesPropsResolver
              ? `${names.propsResolver}(${names.descriptor}, ${names.hostPropsVar})`
              : names.hostPropsVar
          }, ${options.scoped ? 'undefined' : NESTED_HOST_RECORD_ARG}),`,
          '    ...(lightChildren === undefined ? {} : { lightChildren }),',
          ...(inlineStandaloneStyles.length === 0
            ? []
            : [
                `    inlineStyles: [${inlineStandaloneStyles
                  .map((_, index) => names.standaloneStyleImport(index))
                  .join(', ')}],`,
              ]),
          propertyEmission.emitsHostAttributeSeed
            ? `    ...(attributes === undefined && ${HOST_ATTRIBUTES_VAR} === undefined ? {} : { attributes: ${HOST_ATTRIBUTES_VAR} === undefined ? attributes : ${HOST_ATTRIBUTES_VAR} }),`
            : '    ...(attributes === undefined ? {} : { attributes }),',
          '    ...(styleLinks === undefined ? {} : { styleLinks }),',
          '  });',
          '}',
        ]),
    '',
  ].join('\n');

  const emitted = `${leafText}${tail}`;
  const extension = options.modulePreamble ? 'ts' : 'js';
  if (!parsesGeneratedModule(emitted, `generated-element.${extension}`)) {
    const code = parsesGeneratedModule(leafText, `generated-leaf.${extension}`)
      ? GENERATED_ELEMENT_DIAGNOSTIC.INVALID_ARTIFACT
      : 'OEIR_LEAF_INVALID_ARTIFACT';
    return emptyResult(leaf, [
      moduleDiagnostic(
        module.file,
        code,
        'the emitted module with the generated element tail does not parse as JavaScript',
      ),
    ]);
  }
  return {
    module: emitted,
    // The leaf facts ride through verbatim: this stage appends a tail, it never
    // changes which leaf phases exist or which identifiers the leaf itself
    // introduced.
    phases: leaf.phases,
    ownIdentifierTokens: leaf.ownIdentifierTokens,
    // The leaf map is reused, not rebuilt: its segments describe the same
    // prefix lines; the appended tail has no authored source.
    sourceMap: leaf.sourceMap,
    placements: leaf.placements,
    rootInstanceFactory: leaf.rootInstanceFactory,
    hostFeatures: leaf.hostFeatures,
    requiredBindings: leaf.requiredBindings,
    requiredProps: leaf.requiredProps,
    requiresPropsChanged: leaf.requiresPropsChanged,
    classCandidates: leaf.classCandidates,
    diagnostics: [],
    leaf: leafText,
    tail,
    // Return-only build metadata from the SAME hostWrapper decision above: the
    // name is exactly what the appended `export function` declares, or null
    // when no wrapper exists. The emitted bytes never carry this field.
    ssrHostExport: hostWrapper === null ? null : hostWrapper.name,
    lightSsr,
    driverFactory: shellFactory,
    descriptorProperties: propertyEmission.properties,
  };
}

export type { GenerateElementModuleOptions, GeneratedElementModule } from './emit-contract.ts';
