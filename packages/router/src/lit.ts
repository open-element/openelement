/**
 * @openelement/router/lit — First-party Lit T2 Declarative Shadow DOM SSR adapter.
 *
 * Bridges Lit and Lit-based third-party Web Component libraries (such as Web
 * Awesome / Shoelace / Material Web) into OpenElement's SSR and SSG pipelines
 * with zero mandatory dependencies: `lit` and `@lit-labs/ssr` stay optional
 * peer dependencies loaded lazily only by applications that import this
 * subpath.
 *
 * Contract:
 * - Produces Declarative Shadow DOM (`<template shadowrootmode="open">`) with
 *   `defer-hydration` enabled by default so browser islands hydrate in place
 *   via `@openelement/router/lit/hydrate` with zero FOUC / CLS.
 * - Fails explicitly when SSR fails or `@lit-labs/ssr` is missing, unless the
 *   caller provides an explicit `fallback` string (in which case the result
 *   reports `tier: 'T0'` and `fallbackReason` — never silent degradation).
 */
import { trustedHtml, type TrustedHtml } from '@openelement/element';

/** Web Component admission tier achieved by a Lit SSR render call. */
export type LitSsrTier = 'T2' | 'T0';

/** Structural shape matching a Lit `TemplateResult` without coupling `.d.ts` to `lit`. */
export interface LitTemplateLike {
  readonly _$litType$?: number;
  readonly strings?: TemplateStringsArray;
  readonly values?: readonly unknown[];
}

/** Injectable Lit SSR runtime seam (defaults to optional `@lit-labs/ssr`). */
export interface LitSsrRuntime {
  render(
    template: unknown,
    renderInfo?: Record<string, unknown>,
  ): Iterable<string | Promise<unknown>>;
  collectResult(result: Iterable<string | Promise<unknown>>): Promise<string>;
  collectResultSync?: (result: Iterable<string | Promise<unknown>>) => string;
  unsafeHTML?: (value: string) => unknown;
}

/** Options controlling a single Lit T2 SSR render call. */
export interface LitSsrOptions {
  /** Emit `defer-hydration` on SSR custom element hosts (default `true`). */
  deferHydration?: boolean;
  /** Strip top-level `<!--lit-part ...-->` / `<!--/lit-part-->` comment wrappers (default `true`). */
  trimOuterMarkers?: boolean;
  /** Compact comments and redundant whitespace inside `<style>` blocks emitted into DSD (default `true`). */
  minifyStyles?: boolean;
  /**
   * Replace inline `<style>` blocks inside Declarative Shadow DOM with
   * `<link rel="stylesheet" href="...">` for strict-CSP / zero-inline-style
   * delivery. Receives the (optionally minified) CSS text and returns the
   * stylesheet URL to link.
   */
  externalStyleHref?: (css: string) => string;
  /** Require `<template shadowrootmode=...>` in the rendered markup; fail/fallback if absent (default `false`). */
  requireDsd?: boolean;
  /** Explicit T0 light-DOM fallback HTML returned when `@lit-labs/ssr` is unavailable or throws. */
  fallback?: string;
  /** Extra renderInfo forwarded to `@lit-labs/ssr`'s `render()`. */
  renderInfo?: Record<string, unknown>;
  /** Custom runtime override (primarily for tests or custom SSR loaders). */
  runtime?: LitSsrRuntime;
}

/** Outcome of rendering a Lit template or custom element on the server. */
export interface LitSsrResult {
  readonly html: string;
  readonly tier: LitSsrTier;
  readonly fallbackReason?: string;
}

/** Attributes accepted by `LitSsrAdapter.renderElement`. */
export type LitElementAttributes = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

/** Stateful adapter that caches preloaded Lit / Web Awesome element modules. */
export interface LitSsrAdapter {
  /** Preload Lit / third-party custom element definition modules once per process. */
  preload(loaders: readonly (() => Promise<unknown>)[]): Promise<void>;
  /** Render a Lit `html` template to DSD HTML with T2/T0 provenance. */
  render(template: unknown, options?: LitSsrOptions): Promise<LitSsrResult>;
  /** Synchronous variant for sync route projectors after `await preload(...)`. */
  renderSync(template: unknown, options?: LitSsrOptions): LitSsrResult;
  /** Render a Lit `html` template directly into a `TrustedHtml` payload for OpenElement JSX. */
  renderTrustedHtml(template: unknown, options?: LitSsrOptions): Promise<TrustedHtml>;
  /** Synchronous variant returning `TrustedHtml` after `await preload(...)`. */
  renderTrustedHtmlSync(template: unknown, options?: LitSsrOptions): TrustedHtml;
  /**
   * Render a registered Lit custom element by tag name, attributes, and optional
   * slotted inner HTML without hand-authoring a Lit `html` tagged template.
   */
  renderElement(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): Promise<LitSsrResult>;
  /** Synchronous variant for sync `definePage({ props() })` after `await preload(...)`. */
  renderElementSync(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): LitSsrResult;
  /** Same as `renderElement`, returning `TrustedHtml` directly for JSX `innerHTML`. */
  renderElementTrustedHtml(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): Promise<TrustedHtml>;
  /** Synchronous variant returning `TrustedHtml` after `await preload(...)`. */
  renderElementTrustedHtmlSync(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): TrustedHtml;
}

const VALID_CUSTOM_ELEMENT_TAG = /^[a-z][a-z0-9._-]*$/;
const VALID_ATTR_NAME = /^[a-zA-Z_:][a-zA-Z0-9._:-]*$/;

let cachedRuntimePromise: Promise<LitSsrRuntime> | undefined;
let cachedRuntime: LitSsrRuntime | undefined;

function loadDefaultRuntime(): Promise<LitSsrRuntime> {
  if (!cachedRuntimePromise) {
    cachedRuntimePromise = (async () => {
      try {
        const [ssrMod, resultMod, unsafeHtmlMod] = await Promise.all([
          import('@lit-labs/ssr') as Promise<{
            render: LitSsrRuntime['render'];
          }>,
          import('@lit-labs/ssr/lib/render-result.js') as Promise<{
            collectResult: LitSsrRuntime['collectResult'];
            collectResultSync?: LitSsrRuntime['collectResultSync'];
          }>,
          import('lit/directives/unsafe-html.js')
            .then((mod) => mod as { unsafeHTML?: (value: string) => unknown })
            .catch(() => ({ unsafeHTML: undefined })),
        ]);
        const resolved: LitSsrRuntime = {
          render: ssrMod.render,
          collectResult: resultMod.collectResult,
          ...(resultMod.collectResultSync
            ? { collectResultSync: resultMod.collectResultSync }
            : {}),
          ...(unsafeHtmlMod.unsafeHTML ? { unsafeHTML: unsafeHtmlMod.unsafeHTML } : {}),
        };
        cachedRuntime = resolved;
        return resolved;
      } catch (error) {
        cachedRuntimePromise = undefined;
        cachedRuntime = undefined;
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(
          `[openElement] @openelement/router/lit requires optional peer "@lit-labs/ssr" (and "lit"). ` +
            `Install them in your app or provide a T0 fallback string. (${detail})`,
          { cause: error },
        );
      }
    })();
  }
  return cachedRuntimePromise;
}

function escapeAttrValue(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function serializeElementMarkup(tag: string, attrs?: LitElementAttributes, innerHtml = ''): string {
  if (!tag.includes('-') || !VALID_CUSTOM_ELEMENT_TAG.test(tag)) {
    throw new Error(
      `[openElement] @openelement/router/lit: invalid custom element tag "${tag}" (must be lowercase and contain a hyphen).`,
    );
  }
  const parts: string[] = [];
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (!VALID_ATTR_NAME.test(name)) {
        throw new Error(
          `[openElement] @openelement/router/lit: invalid attribute name "${name}" on <${tag}>.`,
        );
      }
      if (value === true) {
        parts.push(name);
      } else {
        parts.push(`${name}="${escapeAttrValue(String(value))}"`);
      }
    }
  }
  const open = parts.length > 0 ? `<${tag} ${parts.join(' ')}>` : `<${tag}>`;
  return `${open}${innerHtml}</${tag}>`;
}

function trimOuterLitMarkers(markup: string): string {
  return markup
    .replace(/^\s*<!--lit-part(?:\s+[^>]*)?-->/, '')
    .replace(/<!--\/lit-part-->\s*$/, '');
}

function compactStyleText(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*([{}:;,>~])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function transformDsdStyles(
  markup: string,
  minifyStyles: boolean,
  externalStyleHref?: (css: string) => string,
): string {
  if (!minifyStyles && !externalStyleHref) return markup;
  return markup.replace(/<style>([\s\S]*?)<\/style>/g, (_full, css: string) => {
    const processed = minifyStyles ? compactStyleText(css) : css;
    if (externalStyleHref) {
      const href = externalStyleHref(processed);
      return `<link rel="stylesheet" href="${escapeAttrValue(href)}">`;
    }
    return `<style>${processed}</style>`;
  });
}

function finalizeLitHtml(
  rawHtml: string,
  trimOuterMarkers: boolean,
  minifyStyles: boolean,
  requireDsd: boolean,
  externalStyleHref?: (css: string) => string,
): LitSsrResult {
  let html = rawHtml;
  if (trimOuterMarkers) html = trimOuterLitMarkers(html);
  html = transformDsdStyles(html, minifyStyles, externalStyleHref);
  if (requireDsd && !html.includes('shadowrootmode=')) {
    throw new Error(
      '[openElement] @openelement/router/lit: expected Declarative Shadow DOM (<template shadowrootmode=...>), but none was emitted.',
    );
  }
  return { html, tier: 'T2' };
}

/**
 * Synchronously render a Lit template to DSD HTML after `preload()` has loaded
 * the SSR runtime (or when `options.runtime` supplies `collectResultSync`).
 */
export function renderLitSsrSync(template: unknown, options: LitSsrOptions = {}): LitSsrResult {
  const {
    deferHydration = true,
    trimOuterMarkers = true,
    minifyStyles = true,
    externalStyleHref,
    requireDsd = false,
    fallback,
    renderInfo,
    runtime,
  } = options;
  try {
    const engine = runtime ?? cachedRuntime;
    if (!engine?.collectResultSync) {
      throw new Error(
        '[openElement] @openelement/router/lit: renderLitSsrSync requires calling `await adapter.preload(...)` first (or passing a runtime with collectResultSync).',
      );
    }
    const iterator = engine.render(template, {
      deferHydration,
      ...renderInfo,
    });
    const rawHtml = engine.collectResultSync(iterator);
    return finalizeLitHtml(rawHtml, trimOuterMarkers, minifyStyles, requireDsd, externalStyleHref);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (fallback !== undefined) {
      return { html: fallback, tier: 'T0', fallbackReason: reason };
    }
    throw error;
  }
}

/**
 * Render a Lit template to Declarative Shadow DOM HTML on the server.
 */
export async function renderLitSsr(
  template: unknown,
  options: LitSsrOptions = {},
): Promise<LitSsrResult> {
  const {
    deferHydration = true,
    trimOuterMarkers = true,
    minifyStyles = true,
    externalStyleHref,
    requireDsd = false,
    fallback,
    renderInfo,
    runtime,
  } = options;
  try {
    const engine = runtime ?? (await loadDefaultRuntime());
    const iterator = engine.render(template, {
      deferHydration,
      ...renderInfo,
    });
    const rawHtml = await engine.collectResult(iterator);
    return finalizeLitHtml(rawHtml, trimOuterMarkers, minifyStyles, requireDsd, externalStyleHref);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (fallback !== undefined) {
      return { html: fallback, tier: 'T0', fallbackReason: reason };
    }
    throw error;
  }
}

/**
 * Render a Lit template directly to `TrustedHtml` for OpenElement JSX `innerHTML`.
 */
export async function renderLitTrustedHtml(
  template: unknown,
  options: LitSsrOptions = {},
): Promise<TrustedHtml> {
  const result = await renderLitSsr(template, options);
  return trustedHtml(result.html);
}

/**
 * Create a reusable Lit T2 SSR adapter with module preloading and tag rendering.
 */
export function createLitSsrAdapter(defaults: LitSsrOptions = {}): LitSsrAdapter {
  const preloaded = new WeakSet<() => Promise<unknown>>();
  const inflight = new WeakMap<() => Promise<unknown>, Promise<void>>();

  const preload = async (loaders: readonly (() => Promise<unknown>)[]): Promise<void> => {
    // Ensure @lit-labs/ssr (and its SSR DOM shim) loads before element modules evaluate.
    if (!defaults.runtime) {
      await loadDefaultRuntime();
    }
    await Promise.all(
      loaders.map((loader) => {
        if (preloaded.has(loader)) return Promise.resolve();
        let pending = inflight.get(loader);
        if (!pending) {
          pending = loader().then(
            () => {
              preloaded.add(loader);
              inflight.delete(loader);
            },
            (error) => {
              inflight.delete(loader);
              throw error;
            },
          );
          inflight.set(loader, pending);
        }
        return pending;
      }),
    );
  };

  const mergeOptions = (options?: LitSsrOptions): LitSsrOptions => ({
    ...defaults,
    ...options,
    ...(defaults.renderInfo || options?.renderInfo
      ? { renderInfo: { ...defaults.renderInfo, ...options?.renderInfo } }
      : {}),
  });

  const render = (template: unknown, options?: LitSsrOptions): Promise<LitSsrResult> =>
    renderLitSsr(template, mergeOptions(options));

  const renderSync = (template: unknown, options?: LitSsrOptions): LitSsrResult =>
    renderLitSsrSync(template, mergeOptions(options));

  const renderTrustedHtml = (template: unknown, options?: LitSsrOptions): Promise<TrustedHtml> =>
    renderLitTrustedHtml(template, mergeOptions(options));

  const renderTrustedHtmlSync = (template: unknown, options?: LitSsrOptions): TrustedHtml =>
    trustedHtml(renderSync(template, options).html);

  const renderElement = async (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): Promise<LitSsrResult> => {
    const rawMarkup = serializeElementMarkup(tag, attrs, innerHtml);
    const merged = mergeOptions({
      fallback: options?.fallback ?? defaults.fallback,
      ...options,
    });
    try {
      const engine = merged.runtime ?? (await loadDefaultRuntime());
      if (!engine.unsafeHTML) {
        throw new Error(
          '[openElement] @openelement/router/lit: renderElement requires "lit/directives/unsafe-html.js" (or runtime.unsafeHTML).',
        );
      }
      return await renderLitSsr(engine.unsafeHTML(rawMarkup), {
        ...merged,
        runtime: engine,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const fallbackHtml = merged.fallback ?? rawMarkup;
      if (merged.fallback !== undefined) {
        return { html: fallbackHtml, tier: 'T0', fallbackReason: reason };
      }
      throw error;
    }
  };

  const renderElementSync = (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): LitSsrResult => {
    const rawMarkup = serializeElementMarkup(tag, attrs, innerHtml);
    const merged = mergeOptions({
      fallback: options?.fallback ?? defaults.fallback,
      ...options,
    });
    try {
      const engine = merged.runtime ?? cachedRuntime;
      if (!engine?.unsafeHTML) {
        throw new Error(
          '[openElement] @openelement/router/lit: renderElementSync requires calling `await adapter.preload(...)` first.',
        );
      }
      return renderLitSsrSync(engine.unsafeHTML(rawMarkup), {
        ...merged,
        runtime: engine,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const fallbackHtml = merged.fallback ?? rawMarkup;
      if (merged.fallback !== undefined) {
        return { html: fallbackHtml, tier: 'T0', fallbackReason: reason };
      }
      throw error;
    }
  };

  const renderElementTrustedHtml = async (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): Promise<TrustedHtml> => {
    const result = await renderElement(tag, attrs, innerHtml, options);
    return trustedHtml(result.html);
  };

  const renderElementTrustedHtmlSync = (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): TrustedHtml => trustedHtml(renderElementSync(tag, attrs, innerHtml, options).html);

  return {
    preload,
    render,
    renderSync,
    renderTrustedHtml,
    renderTrustedHtmlSync,
    renderElement,
    renderElementSync,
    renderElementTrustedHtml,
    renderElementTrustedHtmlSync,
  };
}
