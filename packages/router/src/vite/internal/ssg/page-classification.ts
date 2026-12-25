/**
 * Resolve page kinds at build time from scanned facts without executing route modules.
 *
 * Server functions render directly. Generated custom elements, including lowered MDX,
 * need a compiler-owned host producer for SSR. Conflicting ownership or a missing
 * producer yields a coded build error. The class-page fallback also covers routes
 * whose scan facts do not identify a more specific kind. It does not enable the
 * retired decorator compiler.
 *
 * The metadata stays on build-only carriers shared by dev and build. The public
 * RouteEntry and PageRouteDecl contracts remain unchanged.
 */

import { CompiledElementError } from '@openelement/compiler';
import { normalizeSeparators, pathToTagName } from '@openelement/element/build-utils';
import type { IslandDecl } from '@openelement/protocol/ssg';
import type { RouteEntry } from '../../framework.ts';
import {
  ownsGeneratedLaneKind,
  readGeneratedElementHost,
} from './generated-element-host-metadata.ts';
import type { PageRouteDecl } from '@openelement/protocol/ssg';
import { buildError } from '../../../internal/error-codes.ts';
import type { GeneratedElementHostIdentity } from './generated-element-host-metadata.ts';
import { resolveLocalIsland } from './page-module-paths.ts';

export { buildPageModuleFacts, readPageArgument } from './page-module-source.ts';
export type { PageModuleSourceFacts } from './page-module-source.ts';

/** The three page shapes the build distinguishes for route/page generation. */
export type PageKind = 'class-page' | 'function-page' | 'generated-element-page';

/** Router-internal build rejections. */
export const PageClassificationCode = {
  /**
   * The page module is claimed by more than one owning lane, or its
   * `definePage` argument shape contradicts the recorded page fact.
   */
  AMBIGUOUS_PAGE_MODULE: 'OE_ROUTE_SCAN_AMBIGUOUS_PAGE_MODULE',
  UNCOMPILED_PAGE_FUNCTION: 'OE_ROUTE_SCAN_UNCOMPILED_PAGE_FUNCTION',
  /** The page needs a compiler-owned host producer but none was resolved. */
  GENERATED_ELEMENT_PAGE_UNSUPPORTED: 'OE_ROUTE_SCAN_GENERATED_ELEMENT_PAGE_UNSUPPORTED',
} as const;

/**
 * The `definePage(…)` first-argument shape the scan records for a page
 * module. The semantic core reports the admitted server function page
 * (`pageComponentName`) but not the argument's binding shape, so the build
 * classification parses the default export once to name what it saw.
 */
export type PageArgument =
  /** A declaration in the same module (the function-page form's raw shape). */
  | { readonly kind: 'local'; readonly name: string; readonly binding: 'class' | 'function' }
  /** An import: the specifier is needed to resolve a generated-element island. */
  | { readonly kind: 'import'; readonly name: string; readonly specifier: string }
  /** An inline expression (arrow/function/call/…) — never admitted by the server lane. */
  | { readonly kind: 'inline'; readonly functionValue: boolean }
  /** A name that resolves to no declaration or import in this module. */
  | { readonly kind: 'unresolved'; readonly name: string };

/**
 * The build-only page facts the route scan records for one page module.
 * Recorded only for page routes; absent on API/special routes.
 */
export interface PageModuleFacts {
  /** True when the module default-exports the host's page-definition binding (or is `.mdx`). */
  readonly definePage: boolean;
  /** MDX resolves through the generated component declaration for its virtual module. */
  readonly mdx: boolean;
  /** True when the route module itself carries the canonically bound `@element` decorator. */
  readonly compiledElement: boolean;
  /** The server function page fact (`RouteEntry.functionPage`), when recorded. */
  readonly functionPage: string | undefined;
  /** The `definePage(…)` first-argument shape, when the page-definition call was found. */
  readonly pageArgument: PageArgument | undefined;
}

/** The build-only carrier field the scan adds to one route entry. */
export interface PageModuleCarrier {
  /**
   * Build-only page facts (M11-1). It rides the existing scanned route record
   * so dev and build share one producer; it is not part of the public
   * `RouteEntry` shape.
   */
  readonly pageModule?: PageModuleFacts;
}

/** The compiler-owned facts of one generated-element page (M11-2). */
export interface GeneratedElementPageFact {
  /** The island scan's tag: also the tag the compiler emitted the class + host under. */
  readonly tagName: string;
  /** The island's generated-element lane identity (validated: `producer`). */
  readonly identity: GeneratedElementHostIdentity;
}

/** The build-only carrier field route/page generation adds to one page declaration. */
export interface PageKindCarrier {
  /**
   * Build-only page kind (M11-1). It rides the existing `PageRouteDecl`
   * record; the public protocol type stays unchanged.
   */
  readonly pageKind?: PageKind;
  /**
   * Build-only generated-element page fact (M11-2). Present exactly when
   * `pageKind` is `generated-element-page`; the page tag is a compiler-owned
   * build fact (island tag = emitted class/host tag), never a runtime
   * `__partProgram` read. The public protocol type stays unchanged.
   */
  readonly generatedElementPage?: GeneratedElementPageFact;
}

/** One local island the classification may resolve a page component to. */
export interface LocalPageIsland {
  /** The island file path, islands-dir-relative and POSIX. */
  readonly filePath: string;
  /** The island's tag name, derived by the scan's ONE rule (`fileToTagName`). */
  readonly tagName: string;
  /** The generated-element lane identity kind the island scan recorded, if any. */
  readonly generatedLaneKind: GeneratedElementHostIdentity['kind'] | undefined;
  /**
   * The full compiler-owned host identity (M11-2): the tag's producer name is
   * needed to admit a generated page; the kind alone cannot tell a producer
   * from a missing/light lane.
   */
  readonly generatedElementHost?: GeneratedElementHostIdentity;
}

/** The build context the classifier resolves a page component import against. */
export interface PageClassificationContext {
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly islands: readonly LocalPageIsland[];
  /**
   * Every in-project module that DECLARES a generated component, keyed by the
   * build's stable module id (P-4 fix, 2026-11-21).
   *
   * The islands list above is a PATH-convention view: it can only answer for
   * modules inside `islandsDir`. A page whose component lives anywhere else was
   * therefore classified as a class page while the transform compiled it as a
   * generated element — two lanes, two answers, one module, and SSR failed with
   * PROGRAM_MISSING. This map is the AUTHORED answer (the sidecar's own tag,
   * read once by component-declaration.ts), so classification asks the same
   * question the compiler does: "does this module declare a component?".
   */
  readonly declaredComponents: ReadonlyMap<string, DeclaredPageComponent>;
}

/** One declared generated component the classifier may resolve a page to. */
export interface DeclaredPageComponent {
  /** The tag the sidecar pins (or the scan's derived one). */
  readonly tagName: string;
  /** The generated-element lane identity the compiler resolution reported. */
  readonly identity: GeneratedElementHostIdentity;
}

/** Inputs one build host has for the page-classification context. */
export interface PageClassificationContextInput {
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly islandTagNames: readonly string[];
  readonly islandFiles: readonly string[];
  readonly islandMeta: Readonly<Record<string, Partial<IslandDecl>>>;
  /** The phase-1 scan's module-id to declared tag and full compiler verdict. */
  readonly declaredTags?: ReadonlyMap<string, string>;
  readonly declaredHostIdentities?: ReadonlyMap<string, GeneratedElementHostIdentity>;
  /** Older descriptor inputs may supply only the compiler-proven export names. */
  readonly declaredHostExports?: ReadonlyMap<string, string>;
}

/**
 * Build the ONE page-classification context from the scanned island facts.
 *
 * Two build hosts need it: the entry descriptor (which classifies page routes)
 * and the client build's island reachability walk (which seeds a generated
 * page's island into the client entry). The islands mapping, the
 * `generatedElementHost` re-attachment and the fallback file spelling live here
 * ONCE — a caller must not re-derive them (P6: one source of truth).
 */
export function buildPageClassificationContext(
  input: PageClassificationContextInput,
): PageClassificationContext {
  const declaredComponents = new Map<string, DeclaredPageComponent>();
  for (const [moduleId, tagName] of input.declaredTags ?? []) {
    const identity = input.declaredHostIdentities?.get(moduleId);
    const producer = input.declaredHostExports?.get(moduleId);
    if (identity !== undefined) {
      declaredComponents.set(moduleId, { tagName, identity });
    } else if (producer !== undefined) {
      declaredComponents.set(moduleId, {
        tagName,
        identity: { kind: 'producer', component: tagName, ssrHostExport: producer },
      });
    }
  }
  return {
    routesDir: input.routesDir,
    islandsDir: input.islandsDir,
    islands: input.islandTagNames.map((tagName, index): LocalPageIsland => {
      const host = readGeneratedElementHost(input.islandMeta[tagName]);
      return {
        filePath: input.islandFiles[index] ?? `${tagName}.tsx`,
        tagName,
        generatedLaneKind: host === undefined ? undefined : host.kind,
        ...(host === undefined ? {} : { generatedElementHost: host }),
      };
    }),
    declaredComponents,
  };
}

/** The classification result: data, never a throw (the consumer owns the verdict). */
export type PageClassification =
  | {
      readonly kind: 'classified';
      readonly pageKind: PageKind;
      /** Present exactly for `generated-element-page` (producer identity). */
      readonly generatedElementPage?: GeneratedElementPageFact;
    }
  | { readonly kind: 'uncompiled-function'; readonly name?: string }
  /** The generated-element lane owns the page component but cannot render it. */
  | {
      readonly kind: 'unsupported-generated-page';
      readonly islandTag: string;
      readonly laneKind: GeneratedElementHostIdentity['kind'];
    }
  /** More than one owning lane claims the page — the fact is genuinely undecidable. */
  | { readonly kind: 'ambiguous'; readonly reason: string; readonly owners: readonly string[] };

/* ------------------------------------------------------------------------- *
 * Generation side: classify one route into a page kind.
 * ------------------------------------------------------------------------- */

/**
 * Classify one page module from its build facts plus the optional resolved
 * generated-element island. Pure: the caller owns the fail-closed verdict.
 */
export function classifyPageModule(
  facts: PageModuleFacts,
  resolvedIsland?: LocalPageIsland,
): PageClassification {
  const owners: string[] = [];
  const kinds = new Set<PageKind>();
  if (facts.compiledElement) {
    owners.push('compiled-element decorator (class lane)');
    kinds.add('class-page');
  }
  // MDX ownership comes from its generated component declaration below.
  if (facts.functionPage !== undefined) {
    owners.push(`server function page "${facts.functionPage}" (server component lane)`);
    kinds.add('function-page');
  }
  if (resolvedIsland !== undefined && ownsGeneratedLaneKind(resolvedIsland.generatedLaneKind)) {
    // M-4a/P6: the owned-kind verdict is the generated-host identity owner's
    // (generated-element-host-metadata.ts). This classifier and the client
    // island entry read that one predicate; neither keeps a kind list.
    owners.push(`generated element <${resolvedIsland.tagName}> (generated-element lane)`);
    kinds.add('generated-element-page');
  }

  if (kinds.size > 1) {
    return {
      kind: 'ambiguous',
      reason: 'more than one page-owning lane claims this module',
      owners,
    };
  }

  if (kinds.size === 1) {
    const pageKind = [...kinds][0];
    if (pageKind === 'generated-element-page' && resolvedIsland?.generatedLaneKind !== undefined) {
      const identity = resolvedIsland.generatedElementHost;
      // M11-2: only the compiler-emitted host producer can render a generated
      // page root. A `missing-producer` / `light-no-producer` lane has no
      // host artifact, so the shape stays a classified-but-unwired refusal
      // (the consumer owns the coded verdict; no silent fallback).
      if (identity?.kind === 'producer') {
        return {
          kind: 'classified',
          pageKind,
          generatedElementPage: { tagName: resolvedIsland.tagName, identity },
        };
      }
      return {
        kind: 'unsupported-generated-page',
        islandTag: resolvedIsland.tagName,
        laneKind: resolvedIsland.generatedLaneKind,
      };
    }
    return { kind: 'classified', pageKind };
  }

  // Only diagnose a known function. A call or member access may return a class.
  const argument = facts.pageArgument;
  if (argument?.kind === 'inline' && argument.functionValue) return { kind: 'uncompiled-function' };
  if (argument?.kind === 'local' && argument.binding === 'function')
    return { kind: 'uncompiled-function', name: argument.name };
  return { kind: 'classified', pageKind: 'class-page' };
}

/**
 * Read the build-only page facts off one scanned route entry.
 *
 * Returns `undefined` for a route the scan predates (a hand-built descriptor
 * route in a test or an adapter integration): the caller then falls back to
 * the protocol facts it does have.
 */
export function readPageModuleFacts(route: RouteEntry | undefined): PageModuleFacts | undefined {
  return (route as PageModuleCarrier | undefined)?.pageModule;
}

/**
 * Resolve the build-time page kind for one page route, failing closed.
 *
 * The consumer is route/page generation (`buildEntryDescriptor`): the verdict
 * is recorded as build-only metadata on the page declaration and every
 * generated handler/routeInfo branch reads that fact instead of a runtime
 * module-shape check.
 */
/**
 * Resolve the LOCAL generated-element island a page component import points at.
 *
 * Build-only, path-based (the same bounded resolution the classifier uses). The
 * client island reachability walk needs this edge: a generated page route
 * imports its island component as a VALUE (`definePage(ImportedCard)`), so the
 * route source carries no tag string and the island module carries no
 * registration; without this seed the island would never enter the client
 * entry and the SSR DSD would have no class to upgrade it. Shared with the
 * classifier, never a second resolver.
 */
export function resolvePageComponentIsland(
  route: RouteEntry,
  context: PageClassificationContext,
): LocalPageIsland | undefined {
  const facts = (route as RouteEntry & PageModuleCarrier).pageModule;
  const argument = facts?.pageArgument;
  if (argument?.kind !== 'import') return undefined;
  return resolveLocalIsland(argument.specifier, route.filePath, context);
}

/** The build-only verdict for one page route (kind + generated-page facts). */
export interface PageRouteClassification {
  readonly pageKind: PageKind;
  readonly generatedElementPage?: GeneratedElementPageFact;
}

/** Why a generated-element page shape has no renderable host artifact. */
function generatedPageRefusalReason(laneKind: GeneratedElementHostIdentity['kind']): string {
  if (laneKind === 'light-no-producer' || laneKind === 'light-producer') {
    return (
      'the component root is light, so the compiler emits no DSD host producer for it; a ' +
      'generated page root needs the compiler-emitted host producer (the light document style ' +
      'plan does not create one). Set root: shadow on the island, or move the page to a ' +
      'server function page form.'
    );
  }
  return (
    'the shadow leaf emitted no compiler-owned host producer, so there is no server artifact ' +
    'to render the page root with. Make the component claimable/SSR-capable, or use a server function page.'
  );
}

/**
 * The declared-component record for a route whose module is the lowered MDX module.
 *
 * The scan now registers that module under the VIRTUAL id the transform compiles
 * under, and the route entry carries the tag, so the lookup is by tag against the one
 * map that is keyed by module id — the same map every other declared page uses, not a
 * parallel table for MDX.
 */
function findDeclaredComponentForRoute(
  route: RouteEntry,
  context: PageClassificationContext,
): LocalPageIsland | undefined {
  const declared = context.declaredComponents;
  if (declared === undefined || declared.size === 0) return undefined;
  const expectedTag = route.tagName ?? pathToTagName(normalizeSeparators(route.filePath));
  for (const component of declared.values()) {
    if (component.tagName !== expectedTag) continue;
    return {
      filePath: route.filePath,
      tagName: component.tagName,
      generatedLaneKind: component.identity.kind,
      generatedElementHost: component.identity,
    };
  }
  return undefined;
}

/** Resolve the page kind and reject conflicting ownership or a missing producer. */
export function classifyPageRoute(
  route: RouteEntry,
  context: PageClassificationContext,
): PageRouteClassification {
  const carried = readPageModuleFacts(route);
  if (carried === undefined) {
    // No scan-produced build facts (a hand-built descriptor route — an
    // adapter integration or a test). The protocol facts are all there is and
    // the pre-M11 contract already answers from them: the recorded
    // function-page fact, else class page. Fail-closed ambiguity needs the
    // module facts; it is not guessed here.
    return { pageKind: route.functionPage === undefined ? 'class-page' : 'function-page' };
  }
  const facts = carried;
  const resolvedIsland = facts.mdx
    ? // An MDX route has no `definePage(...)` argument to resolve; its declaration is
      // keyed by the VIRTUAL module id the transform compiles under, which the
      // declared-tag scan now writes (it lowers the `.mdx` source itself).
      findDeclaredComponentForRoute(route, context)
    : facts.pageArgument?.kind === 'import'
      ? resolveLocalIsland(facts.pageArgument.specifier, route.filePath, context)
      : undefined;
  // Only the page component actually selected by this route can stop
  // generation here. Other scanned modules keep their transform diagnostics.
  const identity = resolvedIsland?.generatedElementHost;
  if (identity?.kind === 'lane-refused') {
    throw new CompiledElementError([...identity.diagnostics]);
  }
  const classification = classifyPageModule(facts, resolvedIsland);
  if (classification.kind === 'classified') {
    if (classification.pageKind !== 'generated-element-page') {
      return { pageKind: classification.pageKind };
    }
    const generatedElementPage = classification.generatedElementPage;
    if (generatedElementPage === undefined) {
      throw buildError(
        PageClassificationCode.GENERATED_ELEMENT_PAGE_UNSUPPORTED,
        `[openElement] page route ${route.path} (${route.filePath}) classified as a generated ` +
          'element page without a compiler-owned host producer identity.',
      );
    }
    return { pageKind: classification.pageKind, generatedElementPage };
  }
  if (classification.kind === 'uncompiled-function') {
    const component = classification.name ? `function "${classification.name}"` : 'inline function';
    throw Object.assign(
      buildError(
        PageClassificationCode.UNCOMPILED_PAGE_FUNCTION,
        `[openElement] page route ${route.path} (${route.filePath}): the ${component} passed to definePage has no generated server renderer. ` +
          'Export a named function returning JSX in the route module and pass its name, for example ' +
          'export function Page() { return <main />; } export default definePage(Page);',
      ),
      { pagePath: route.path, pageFile: route.filePath },
    );
  }
  if (classification.kind === 'unsupported-generated-page') {
    throw buildError(
      PageClassificationCode.GENERATED_ELEMENT_PAGE_UNSUPPORTED,
      `[openElement] page route ${route.path} (${route.filePath}) resolves its page component to ` +
        `generated element <${classification.islandTag}> (generated-element lane: ` +
        `${classification.laneKind}), but ${generatedPageRefusalReason(classification.laneKind)}`,
    );
  }
  throw buildError(
    PageClassificationCode.AMBIGUOUS_PAGE_MODULE,
    `[openElement] page route ${route.path} (${route.filePath}) cannot be classified at build ` +
      `time: ${classification.reason}` +
      (classification.owners.length > 0
        ? ` — owning lanes: ${classification.owners.join(', ')}.`
        : '.') +
      ' Choose one page form. Pass a server function or a generated element with an SSR host ' +
      'producer to definePage, or use a .mdx route.',
  );
}

/** The page kind of one route (M11-1 consumer contract; no fact accessor). */
export function resolvePageKind(route: RouteEntry, context: PageClassificationContext): PageKind {
  return classifyPageRoute(route, context).pageKind;
}

/* ------------------------------------------------------------------------- *
 * Consumers' one read.
 * ------------------------------------------------------------------------- */

/** The page kind of one page declaration, with the protocol-fact fallback. */
export function pageKindOf(
  route: {
    readonly functionPage?: string;
  } & Partial<PageKindCarrier>,
): PageKind {
  const carried = (route as PageKindCarrier & typeof route).pageKind;
  if (carried !== undefined) return carried;
  return route.functionPage === undefined ? 'class-page' : 'function-page';
}

/** True for a server function page. */
export function isFunctionPage(
  route: {
    readonly functionPage?: string;
  } & Partial<PageKindCarrier>,
): boolean {
  return pageKindOf(route) === 'function-page';
}

/** The build-only page kind carried on one generated page declaration, if any. */
export function readPageKind(route: PageRouteDecl | undefined): PageKind | undefined {
  return (route as (PageRouteDecl & PageKindCarrier) | undefined)?.pageKind;
}
