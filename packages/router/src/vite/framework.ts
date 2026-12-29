/** Adapter-owned framework, build, content, and routing contracts. */
import type { OpenElementAdapter } from './adapter.ts';
import type { FrameworkOptions as ElementFrameworkOptions } from '@openelement/protocol/framework';
import type { TailwindOptions } from '../config.ts';
import type { CriticalAssetsOptions } from './internal/ssg/critical-assets.ts';

export type {
  LayoutConfig,
  CompatibilityClassification,
  CompatibilityTier,
  ComponentLayer,
  RouteEntry,
  SpecialFileType,
} from '@openelement/protocol/framework';
export type { RenderError, SsrAdmissionDecision } from '@openelement/protocol/render';
// The router's existing delivery machinery uses the legacy island vocabulary.
export type { HydrationStrategy } from '@openelement/protocol/framework';

/**
 * Project locale declaration.
 *
 * The build expands every static and dynamic route under each additional
 * locale prefix (`/zh/docs`), passes the resolved locale to page `head`/`props`
 * hooks and localizes layout navigation. Absent means a single-locale site
 * with no locale prefixing — the pre-i18n output, byte for byte.
 */
export interface OpenElementI18nOptions {
  /** Locale prefixes the build expands, e.g. `['en', 'zh']`. */
  locales: string[];
  /** Locale served without a prefix. Defaults to the first entry. */
  defaultLocale?: string;
}

/**
 * Adapter options extend Element options with build-only delivery
 * declarations. The element package remains unaware of Vite/SSG policy.
 */
export type FrameworkOptions = ElementFrameworkOptions & {
  adapters?: readonly OpenElementAdapter[];
  criticalAssets?: CriticalAssetsOptions;
  i18n?: OpenElementI18nOptions;
  /**
   * Set `true` or `{ theme }` to enable Tailwind. If omitted, Tailwind runs
   * only when a component package supplies style sources or requires
   * compilation. Setting `false` disables automatic compilation; the build
   * then fails if a package requires it.
   */
  tailwind?: boolean | TailwindOptions;
  /** CSRF origin policy for page actions and unsafe API methods (`false` disables). */
  csrf?: false | { allowedOrigins?: readonly string[] };
  /** Strict build budgets in KB; exceeding a configured budget fails the build. */
  budgets?: { islandKB?: number; pageKB?: number; totalJsKB?: number };
  /** Build ledger emission: `true` writes `oe-ledger.json`, string writes that path. */
  ledger?: boolean | string;
};

/** Locale options carried through the build context to the i18n integration. */
export interface OpenElementI18nContextOptions {
  locales: string[];
  defaultLocale: string;
  [key: string]: unknown;
}

export type { OpenElementPackageManifest } from '@openelement/protocol/manifest';

// Build-side extensions are adapter-owned: Element remains unaware of
// Vite/SSG delivery and critical-path decisions.
export type { IslandDeliveryStrategy } from './internal/ssg/delivery.ts';
export type {
  CriticalAssetsOptions,
  CriticalAssetsResult,
  CriticalFontAsset,
  CriticalInlineScriptAsset,
  CriticalStyleAsset,
} from './internal/ssg/critical-assets.ts';
