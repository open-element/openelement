/**
 * The `buildEntryDescriptor()` options contract (extracted from
 * entry-descriptor.ts).
 *
 * Everything the build passes into the descriptor: source roots, the SSG flag,
 * renderer/upgrade strategy, the scanned island/static-component/package facts,
 * middleware configuration, head/document options, the declared-tag scan facts
 * and the build-only route document-style links.
 */

import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementPackageManifest,
} from '../../framework.ts';
import type { IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import type { GeneratedElementHostIdentity } from './generated-element-host-metadata.ts';
import type { RouteDocumentStyleLinks } from './entry-route-helpers.ts';

export interface EntryDescriptorOptions {
  routesDir?: string;
  islandsDir?: string;
  middleware?: FrameworkOptions['middleware'];
  ssg?: boolean;
  islandTagNames?: string[];
  /** Relative file paths for local islands (preserves subdirectory structure) */
  islandFiles?: string[];
  /**
   * Page renderer. Only 'native' (the default, compiled renderToString) is
   * supported; a retired 'lit' value fails closed in selectRendererAdapter.
   */
  renderer?: 'native';
  /** Local island metadata indexed by tag name. */
  islandMeta?: Record<string, Partial<IslandDecl>>;
  /** Compiled non-island components reachable from local page imports. */
  staticComponents?: StaticComponentDecl[];
  /** Package manifests discovered from npm packages */
  packageManifests?: OpenElementPackageManifest[];
  /** CEM-derived compatibility classifications (from compatibility classifier) */
  cemClassifications?: CompatibilityClassification[];
  /**
   * #979: foreign custom-element tags discovered by
   * scanForeignTags() in page/island JSX. Recorded in the admission plan as
   * explicit client-only entries (visibility only — no SSR behavior change).
   */
  foreignTags?: string[];
  /** @security Injected as raw HTML without sanitization */
  headExtras?: string;
  allowHeadExtrasScripts?: boolean;
  html?: { lang?: string; title?: string };
  upgradeStrategy?: HydrationStrategy;
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  /**
   * The declared-tag scan's compiler facts (alpha16 layout-pair slice): the
   * module -> tag map and the module -> compiler-emitted host export map. A
   * convention layout that is a generated element needs them to be registered
   * through the host PAIR channel; absent maps keep every class layout's bytes.
   */
  declaredElementTags?: ReadonlyMap<string, string>;
  declaredElementHostExports?: ReadonlyMap<string, string>;
  /**
   * The full generated-host identity map (kind + producer name) the
   * declared-tag scan records and the post-recipe-scan refresh upgrades. Page
   * classification reads it FIRST, so a generated page root's refusal names
   * the honest lane kind (`light-producer` vs `missing-producer`); absent
   * keeps the producer-name fallback.
   */
  declaredElementHostIdentities?: ReadonlyMap<string, GeneratedElementHostIdentity>;
  /**
   * #1411: emit the default-CORS production advisory into the generated
   * entry. The dev server passes false so a first dev run is warning-free;
   * production builds keep the warning (default true).
   */
  warnOnDefaultCors?: boolean;
  /** Declared project locales; absent keeps the single-locale descriptor shape. */
  i18n?: { locales: string[]; defaultLocale: string };
  /**
   * Build-only route → document stylesheet facts (task12), obtained by the
   * build from the router's internal carrier getter. Rides the descriptor as
   * a build-only side channel (never the public protocol shape / PageRouteDecl).
   */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}
