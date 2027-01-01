import type { HydrateStrategy, RootMode } from '@openelement/protocol/island';

/** One structured `<meta>` entry accepted by the document head. */
export interface HeadMeta {
  name?: string;
  property?: string;
  content?: string;
  charset?: string;
  httpEquiv?: string;
  media?: string;
}

/** One structured `<link>` entry accepted by the document head. */
export interface HeadLink {
  rel: string;
  href: string;
  hreflang?: string;
  type?: string;
  as?: string;
  crossorigin?: string | boolean;
  crossOrigin?: string | boolean;
  title?: string;
  media?: string;
  sizes?: string;
  integrity?: string;
  referrerpolicy?: string;
  [attribute: string]: string | boolean | undefined;
}

/** One structured `<script>` descriptor accepted by the document head. */
export interface HeadScript {
  src?: string;
  type?: string;
  defer?: boolean;
  async?: boolean;
  inline?: string;
  code?: string;
  crossorigin?: string;
  crossOrigin?: string;
  integrity?: string;
  injectsIslands?: boolean;
  data?: Readonly<Record<string, string>>;
}

/** One `app/head.tsx` entry, mirroring the structural head conventions. */
export interface HeadEntry {
  meta?: HeadMeta | readonly HeadMeta[];
  link?: HeadLink | readonly HeadLink[];
  script?: HeadScript | readonly HeadScript[];
  title?: string;
  description?: string;
  lang?: string;
}

/** Route-level head exported as `export const head` or resolved per request. */
export interface RouteHead {
  title?: string;
  description?: string;
  lang?: string;
  canonical?: string;
  og?: Readonly<Record<string, string>>;
  ogImage?: string;
  meta?: readonly HeadMeta[] | Readonly<Record<string, string>>;
  links?: readonly HeadLink[];
  stylesheets?: readonly string[];
  scripts?: readonly HeadScript[];
}

/** Site-level document head options configured in `openElement({ head })`. */
export interface SiteHeadOptions {
  title?: string;
  description?: string;
  ogImage?: string;
  stylesheets?: readonly string[];
  scripts?: readonly HeadScript[];
  favicon?: string;
  lang?: string;
}

/** Structured Speculation Rules configuration. */
export interface SpeculationRulesConfig {
  mode?: 'prefetch' | 'prerender';
  eagerness?: 'immediate' | 'eager' | 'moderate' | 'conservative';
  exclude?: readonly string[];
}

/** Accepted `speculationRules` option forms. */
export type SpeculationRulesOption = boolean | 'prefetch' | 'prerender' | SpeculationRulesConfig;

/** One island recorded by the per-request SSR tracker. */
export interface IslandUsage {
  readonly tag: string;
  readonly moduleId: string;
  readonly activate: HydrateStrategy;
  readonly media?: string;
}

/** Build ledger record for one prerendered page. */
export interface BuildLedgerPage {
  readonly path: string;
  readonly htmlFile: string;
  readonly islands: readonly string[];
  readonly javascriptBytes: number;
  readonly javascriptGzipBytes: number;
  readonly unresolvedScripts: readonly string[];
}

/** Build ledger handed to adapter `onBuildComplete` hooks. */
export interface BuildLedger {
  readonly pages: readonly BuildLedgerPage[];
}

/** Context passed to adapter `virtualRoutes` hooks during discovery. */
export interface VirtualRouteContext {
  readonly root: string;
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly mode: 'dev' | 'build' | 'analyze';
  addWatchFile(path: string): void;
}

/** One adapter-contributed virtual route. */
export interface VirtualRouteDecl {
  readonly path: string;
  readonly moduleId?: string;
  readonly html?: string;
  readonly head?: RouteHead;
  readonly render?: 'static' | 'dynamic';
  readonly stream?: boolean;
  readonly isNotFound?: boolean;
  readonly handler?: (
    request: Request,
    params: Record<string, string>,
  ) => Response | Promise<Response>;
}

/** Consumer adapter contract for virtual routes, head transforms, and build ledgers. */
export interface OpenElementAdapter {
  readonly name: string;
  virtualRoutes?(
    ctx: VirtualRouteContext,
  ): Promise<readonly VirtualRouteDecl[]> | readonly VirtualRouteDecl[];
  onBuildComplete?(ledger: BuildLedger, outDir: string): void | Promise<void>;
}

/** Middleware options configured in `openElement({ middleware })`. */
export interface OpenElementMiddlewareOptions {
  corsOrigin?: string | readonly string[];
}

/** Tailwind object configuration. */
export interface OpenElementTailwindOptions {
  theme?: readonly string[];
}

/** Full options accepted by the Vite `openElement()` plugin. */
export interface OpenElementOptions {
  routesDir?: string;
  islandsDir?: string;
  layout?: boolean | string;
  tailwind?: boolean | OpenElementTailwindOptions;
  head?: SiteHeadOptions;
  speculationRules?: SpeculationRulesOption;
  viewTransitions?: boolean;
  adapters?: readonly OpenElementAdapter[];
  base?: string;
  middleware?: OpenElementMiddlewareOptions;
}

/** Public manifest shape exported from a built island / component analysis. */
export interface DiscoveredComponentInfo {
  readonly file: string;
  readonly relativeFile: string;
  readonly tag: string;
  readonly name: string;
  readonly liveness: 'live' | 'static';
  readonly rootMode: RootMode;
  readonly reason: string;
  readonly cssImports: readonly string[];
}
