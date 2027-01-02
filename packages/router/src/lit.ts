import { isSafeAttributeName, escapeAttr, isUnsafeUrlValue } from '@openelement/protocol/security';
import { isValidCustomElementTag } from '@openelement/protocol/island';

/** Web Component admission tier achieved by a Lit SSR render call. */
export type LitSsrTier = 'T2' | 'T0';

/** Structural shape of a Lit template result without coupling to `lit`. */
export interface LitTemplateLike {
  readonly _$litType$?: number;
  readonly strings?: TemplateStringsArray;
  readonly values?: readonly unknown[];
}

/** Injectable Lit SSR runtime seam (defaults to optional `@lit-labs/ssr`). */
export interface LitSsrRuntime {
  render(template: unknown, renderInfo?: Record<string, unknown>): Iterable<unknown>;
  collectResult(result: Iterable<unknown>): Promise<string>;
  collectResultSync?(result: Iterable<unknown>): string;
  unsafeHTML?(value: string): unknown;
}

/** Options controlling Lit SSR rendering. */
export interface LitSsrOptions {
  deferHydration?: boolean;
  trimOuterMarkers?: boolean;
  minifyStyles?: boolean;
  externalStyleHref?: (css: string) => string;
  requireDsd?: boolean;
  fallback?: string;
  renderInfo?: Record<string, unknown>;
  runtime?: LitSsrRuntime;
}

/** Outcome of rendering a Lit template or custom element on the server. */
export interface LitSsrResult {
  readonly html: string;
  readonly tier: LitSsrTier;
  readonly fallbackReason?: string;
}

/** Attributes accepted by {@link LitSsrAdapter.renderElementSync}. */
export type LitElementAttributes = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

/** Stateful adapter caching preloaded Lit element modules. */
export interface LitSsrAdapter {
  preload(loaders: readonly (() => Promise<unknown>)[]): Promise<void>;
  render(template: unknown, options?: LitSsrOptions): Promise<LitSsrResult>;
  renderSync(template: unknown, options?: LitSsrOptions): LitSsrResult;
  renderElement(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): Promise<LitSsrResult>;
  renderElementSync(
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml?: string,
    options?: LitSsrOptions,
  ): LitSsrResult;
}

const VALID_ATTR = /^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/;
const URL_ATTRS: ReadonlySet<string> = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'poster',
  'cite',
  'data',
  'xlink:href',
]);
const LIT_PART_OPEN = '<!--lit-part';
const LIT_PART_CLOSE = '<!--/lit-part-->';

let cachedRuntimePromise: Promise<LitSsrRuntime> | undefined;
let resolvedRuntime: LitSsrRuntime | undefined;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function loadDefaultRuntime(): Promise<LitSsrRuntime> {
  if (resolvedRuntime) return Promise.resolve(resolvedRuntime);
  cachedRuntimePromise ??= (async (): Promise<LitSsrRuntime> => {
    const [ssrModule, resultModule, unsafeModule] = await Promise.all([
      import('@lit-labs/ssr'),
      import('@lit-labs/ssr/lib/render-result.js'),
      import('lit/directives/unsafe-html.js'),
    ]);
    const runtime: LitSsrRuntime = {
      render: (template, renderInfo) =>
        ssrModule.render(template as never, renderInfo) as unknown as Iterable<unknown>,
      collectResult: (result) => resultModule.collectResult(result as never),
      collectResultSync: (result) => resultModule.collectResultSync(result as never),
      unsafeHTML: (value) => unsafeModule.unsafeHTML(value),
    };
    resolvedRuntime = runtime;
    return runtime;
  })();
  return cachedRuntimePromise;
}

function serializeElement(
  tag: string,
  attrs: LitElementAttributes | undefined,
  innerHtml: string,
): string {
  if (!isValidCustomElementTag(tag)) {
    throw new Error(`[openElement] @openelement/router/lit: invalid custom element tag "${tag}"`);
  }
  const parts: string[] = [];
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (!VALID_ATTR.test(name) || !isSafeAttributeName(name)) {
      throw new Error(
        `[openElement] @openelement/router/lit: invalid or unsafe attribute "${name}" on <${tag}>`,
      );
    }
    const lower = name.toLowerCase();
    if (typeof value === 'boolean' && lower.startsWith('aria-')) {
      parts.push(`${name}="${value ? 'true' : 'false'}"`);
      continue;
    }
    if (value === undefined || value === null || value === false) continue;
    if (value === true) {
      parts.push(name);
      continue;
    }
    const text = String(value);
    if (hasControlChar(text)) {
      throw new Error(
        `[openElement] @openelement/router/lit: control character in attribute "${name}"`,
      );
    }
    if (URL_ATTRS.has(lower) && isUnsafeUrlValue(text)) {
      throw new Error(
        `[openElement] @openelement/router/lit: unsafe URL in attribute "${name}" on <${tag}>`,
      );
    }
    parts.push(`${name}="${escapeAttr(text)}"`);
  }
  const open = parts.length > 0 ? `<${tag} ${parts.join(' ')}>` : `<${tag}>`;
  return `${open}${innerHtml}</${tag}>`;
}

function trimLitMarkers(html: string): string {
  let out = html;
  if (out.startsWith(LIT_PART_OPEN)) {
    const end = out.indexOf('-->');
    if (end !== -1) out = out.slice(end + 3);
  }
  const trimmed = out.trimEnd();
  if (trimmed.endsWith(LIT_PART_CLOSE)) {
    out = trimmed.slice(0, trimmed.length - LIT_PART_CLOSE.length);
  }
  return out;
}

function rewriteStyles(html: string, hrefFor: (css: string) => string): string {
  let out = '';
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf('<style>', cursor);
    if (open === -1) break;
    const close = html.indexOf('</style>', open + 7);
    if (close === -1) break;
    out += html.slice(cursor, open);
    const css = html.slice(open + 7, close);
    const href = hrefFor(css);
    if (
      typeof href !== 'string' ||
      href.length === 0 ||
      hasControlChar(href) ||
      isUnsafeUrlValue(href)
    ) {
      throw new Error(
        `[openElement] @openelement/router/lit: externalStyleHref returned an unsafe URL: ${String(href)}`,
      );
    }
    out += `<link rel="stylesheet" href="${escapeAttr(href)}">`;
    cursor = close + 8;
  }
  return out + html.slice(cursor);
}

function finalizeHtml(raw: string, options: LitSsrOptions): LitSsrResult {
  let html = options.trimOuterMarkers === false ? raw : trimLitMarkers(raw);
  if (options.externalStyleHref) {
    const hrefFor = options.externalStyleHref;
    html = rewriteStyles(html, hrefFor);
  }
  if (options.requireDsd === true && !html.includes('shadowrootmode=')) {
    throw new Error(
      '[openElement] @openelement/router/lit: expected Declarative Shadow DOM (<template shadowrootmode=...>) but none was emitted.',
    );
  }
  return { html, tier: 'T2' };
}

/**
 * Create a reusable Lit T2 SSR adapter with optional module preloading.
 * `@lit-labs/ssr` and `lit` stay lazy optional peers loaded on first render.
 */
export function createLitSsrAdapter(defaults: LitSsrOptions = {}): LitSsrAdapter {
  const preloaded = new WeakSet<() => Promise<unknown>>();
  const inflight = new WeakMap<() => Promise<unknown>, Promise<void>>();

  const merge = (options?: LitSsrOptions): LitSsrOptions => ({
    ...defaults,
    ...options,
    ...(defaults.renderInfo || options?.renderInfo
      ? { renderInfo: { ...defaults.renderInfo, ...options?.renderInfo } }
      : {}),
  });

  const preload = async (loaders: readonly (() => Promise<unknown>)[]): Promise<void> => {
    if (!defaults.runtime) await loadDefaultRuntime();
    await Promise.all(
      loaders.map((loader) => {
        if (preloaded.has(loader)) return Promise.resolve();
        let pending = inflight.get(loader);
        if (!pending) {
          pending = Promise.resolve()
            .then(() => loader())
            .then(
              () => {
                preloaded.add(loader);
                inflight.delete(loader);
              },
              (error: unknown) => {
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

  const renderTemplate = (
    engine: LitSsrRuntime,
    template: unknown,
    options: LitSsrOptions,
  ): LitSsrResult => {
    const iterator = engine.render(template, {
      deferHydration: options.deferHydration !== false,
      ...options.renderInfo,
    });
    if (typeof engine.collectResultSync !== 'function') {
      throw new Error(
        '[openElement] @openelement/router/lit: renderSync requires a runtime with collectResultSync.',
      );
    }
    return finalizeHtml(engine.collectResultSync(iterator), options);
  };

  const renderTemplateAsync = async (
    engine: LitSsrRuntime,
    template: unknown,
    options: LitSsrOptions,
  ): Promise<LitSsrResult> => {
    const iterator = engine.render(template, {
      deferHydration: options.deferHydration !== false,
      ...options.renderInfo,
    });
    return finalizeHtml(await engine.collectResult(iterator), options);
  };

  const failResult = (error: unknown, options: LitSsrOptions): LitSsrResult | never => {
    const reason = error instanceof Error ? error.message : String(error);
    if (options.fallback !== undefined) {
      return { html: options.fallback, tier: 'T0', fallbackReason: reason };
    }
    throw error;
  };

  const renderSync = (template: unknown, options?: LitSsrOptions): LitSsrResult => {
    const merged = merge(options);
    try {
      const engine = merged.runtime ?? resolvedRuntime;
      if (!engine) {
        throw new Error(
          '[openElement] @openelement/router/lit: renderSync requires `await adapter.preload(...)` first.',
        );
      }
      return renderTemplate(engine, template, merged);
    } catch (error) {
      return failResult(error, merged);
    }
  };

  const render = async (template: unknown, options?: LitSsrOptions): Promise<LitSsrResult> => {
    const merged = merge(options);
    try {
      const engine = merged.runtime ?? (await loadDefaultRuntime());
      return await renderTemplateAsync(engine, template, merged);
    } catch (error) {
      return failResult(error, merged);
    }
  };

  const renderElementSync = (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): LitSsrResult => {
    const merged = merge(options);
    try {
      const engine = merged.runtime ?? resolvedRuntime;
      if (!engine) {
        throw new Error(
          '[openElement] @openelement/router/lit: call `await adapter.preload([...])` before renderElementSync().',
        );
      }
      if (!engine.unsafeHTML) {
        throw new Error(
          '[openElement] @openelement/router/lit: renderElementSync requires runtime.unsafeHTML.',
        );
      }
      return renderTemplate(
        engine,
        engine.unsafeHTML(serializeElement(tag, attrs, innerHtml)),
        merged,
      );
    } catch (error) {
      return failResult(error, merged);
    }
  };

  const renderElement = async (
    tag: string,
    attrs?: LitElementAttributes,
    innerHtml = '',
    options?: LitSsrOptions,
  ): Promise<LitSsrResult> => {
    const merged = merge(options);
    try {
      const engine = merged.runtime ?? (await loadDefaultRuntime());
      if (!engine.unsafeHTML) {
        throw new Error(
          '[openElement] @openelement/router/lit: renderElement requires runtime.unsafeHTML.',
        );
      }
      return await renderTemplateAsync(
        engine,
        engine.unsafeHTML(serializeElement(tag, attrs, innerHtml)),
        merged,
      );
    } catch (error) {
      return failResult(error, merged);
    }
  };

  return { preload, render, renderSync, renderElement, renderElementSync };
}
