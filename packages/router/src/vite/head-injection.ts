/**
 * @openelement/router — Head injection validation & serialization.
 *
 * Provides:
 * - assertNoScriptTags() — script tag safety check for head fragments
 * - validateSafeUrl()    — URL protocol validation against XSS vectors
 * - buildHeadExtras()    — serialize headFragments, stylesheets, and scripts
 *                          into a single headExtras string
 */

import type { FrameworkOptions } from './framework.ts';

import { OpenElementError } from '@openelement/element/authoring';
import { isSafeAttributeName } from '@openelement/element/authoring';
import { escapeAttr as escapeHtmlAttr } from '@openelement/element/html';
import { assertNoScriptTags, assertTrustedHeadHtml } from '../internal/head-safety.ts';
import { createLogger } from '@openelement/element/logger';

const log = createLogger('router-vite:head-injection');

/**
 * Trust boundary for raw head markup (`headExtras`, `inject.headFragments`).
 *
 * These fragments are developer-authored trusted input at the same trust level
 * as `trustedHtml`: the framework passes them through verbatim and does NOT
 * sanitize them. Never concatenate untrusted content (user input, CMS output,
 * third-party HTML) into these fragments; sanitize such data at your own
 * system boundary before it reaches the framework.
 *
 * Two fail-closed invariants are still enforced on every fragment:
 * - no `<script>` tags (use the structured `inject.scripts` API instead);
 * - `<style>` blocks must not carry executable CSS (`@import`, `javascript:`
 *   URLs, …) or event-handler attributes.
 */
function assertSafeAttributeName(name: string, context: string): void {
  // The predicate itself lives in @openelement/element (#1033); this path
  // keeps its own failure strategy (throw instead of silent skip).
  if (!isSafeAttributeName(name)) {
    throw new OpenElementError(`Unsafe attribute in ${context}: "${name}"`, {
      code: 'UNSAFE_HEAD_INJECTION',
      statusCode: 400,
      recoverable: false,
    });
  }
}

/**
 * Serialize one plain `<link rel="stylesheet">` — the same emitter
 * `buildHeadExtras` uses for the string entries of `inject.stylesheets`, so a
 * framework-contributed link (the Tailwind entry's emitted sheet) is escaped
 * and URL-validated by the one stylesheet channel instead of hand-written
 * markup.
 */
export function stylesheetLinkTag(href: string): string {
  return `<link rel="stylesheet" href="${escapeHtmlAttr(
    validateSafeUrl(href, 'inject.stylesheets'),
  )}" />`;
}

/**
 * Serialize an attribute record into escaped `name="value"` tokens.
 * `undefined`/`false` values are dropped; `true` renders as a bare
 * (boolean) attribute. Names are validated against `context`.
 */
function serializeAttrList(
  attrs: Record<string, string | number | boolean | undefined>,
  context: string,
): string[] {
  const out: string[] = [];
  for (const [name, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    assertSafeAttributeName(name, context);
    out.push(
      value === true
        ? escapeHtmlAttr(name)
        : `${escapeHtmlAttr(name)}="${escapeHtmlAttr(String(value))}"`,
    );
  }
  return out;
}

/**
 * Validate a URL string for known XSS vectors (javascript:, data:, etc.).
 * Also validates percent-encoding is not malformed.
 * Returns the normalized URL string.
 */
export function validateSafeUrl(url: string, context: string): string {
  // Normalise: strip tab/LF/CR anywhere (WHATWG URL parsing removes them,
  // so "da\tta:…" would otherwise bypass the protocol blocklist), strip
  // surrounding whitespace; protocol checks run on the decoded value.
  const normalised = url.replace(/[\t\n\r]/g, '').trim();
  try {
    const decoded = decodeURIComponent(normalised); // catch malformed %XX
    const lower = decoded
      .toLowerCase()
      .replace(/[\t\n\r]/g, '')
      .trim();
    const blockedProtocols = ['javascript:', 'data:', 'vbscript:', 'file:'];
    for (const proto of blockedProtocols) {
      if (lower.startsWith(proto)) {
        throw new OpenElementError(
          `Unsafe URL in ${context}: "${url}" - ${proto} protocol is not allowed`,
          {
            code: 'UNSAFE_URL',
            statusCode: 400,
            recoverable: false,
          },
        );
      }
    }
  } catch (e) {
    // Re-throw OpenElementError so security warnings are not swallowed
    if (e instanceof OpenElementError) throw e;
    // decodeURIComponent can throw for two reasons:
    //   1. Malicious URLs with invalid percent-encoding (e.g., "%ZZ")
    //   2. Legitimate URLs with lone surrogates (rare, but valid URI-encoded)
    // We treat actual URIError as unsafe, but log the distinction for debugging.
    if (e instanceof URIError) {
      // The coded diagnostic note (the URL included): the safe decision below
      // — refusing the URL — never changes, and the note keeps the code token
      // contract (a host matches by code, never by prose) for the reason the
      // decode failed, instead of an uncoded debug line.
      log.debug(
        `[UNSAFE_URL] decodeURIComponent failed for URL in ${context}: "${url}" - ` +
          `${e.message}. This may be a legitimate encoding issue or a malicious URL; ` +
          'the URL is refused either way.',
      );
    }
    throw new OpenElementError(`Invalid URL in ${context}: "${url}" - malformed percent-encoding`, {
      code: 'UNSAFE_URL',
      statusCode: 400,
      recoverable: false,
    });
  }
  return normalised;
}

/** Result of building head extras from FrameworkOptions. */
export interface HeadExtrasResult {
  headExtras: string | undefined;
  allowHeadExtrasScripts: boolean;
}

/**
 * Build the headExtras string from FrameworkOptions.inject.
 *
 * Serializes headFragments, stylesheets, and scripts into a single
 * HTML string to inject into <head>. Validates all URLs and ensures
 * no raw <script> tags bypass the structured injection APIs.
 */
export function buildHeadExtras(options: FrameworkOptions): HeadExtrasResult {
  return serializeHeadExtras(options);
}

/** The Vite plugin can minify validated CSS while the public helper preserves authored bytes. */
export function serializeHeadExtras(
  options: FrameworkOptions,
  transformCss?: (css: string) => string,
): HeadExtrasResult {
  // If direct headExtras provided, validate and return
  if (options.headExtras) {
    assertNoScriptTags(options.headExtras, 'headExtras');
    return {
      headExtras: assertTrustedHeadHtml(options.headExtras, 'headExtras', transformCss),
      allowHeadExtrasScripts: false,
    };
  }

  // No inject config - no head extras
  if (!options.inject) {
    return { headExtras: undefined, allowHeadExtrasScripts: false };
  }

  const fragments: string[] = [];

  // headFragments FIRST (meta, styles, anti-flash) - must exist in DOM
  // before scripts that reference them (e.g. theme-init.js removes anti-flash).
  for (const frag of options.inject.headFragments || []) {
    assertNoScriptTags(frag, 'inject.headFragments');
    fragments.push(assertTrustedHeadHtml(frag, 'inject.headFragments', transformCss));
  }

  // Stylesheets second
  for (const entry of options.inject.stylesheets || []) {
    const isObj = typeof entry === 'object';
    if (!isObj) {
      fragments.push(stylesheetLinkTag(entry));
      continue;
    }
    const { extra, security } = assetAttributes(
      entry,
      { href: entry.href, rel: 'stylesheet' },
      'inject.stylesheets.attrs',
    );
    const linkAttrs = serializeAttrList(
      {
        rel: 'stylesheet',
        href: validateSafeUrl(entry.href, 'inject.stylesheets'),
        ...security,
        ...extra,
      },
      'inject.stylesheets',
    );
    fragments.push(`<link ${linkAttrs.join(' ')} />`);
  }

  // Scripts last - depend on headFragments being in DOM
  for (const script of options.inject.scripts || []) {
    const isObjectScript = typeof script === 'object';
    const src = validateSafeUrl(isObjectScript ? script.src : script, 'inject.scripts');
    const attrs: Record<string, string | number | boolean> = {
      ...(!isObjectScript || script.type ? { type: isObjectScript ? script.type! : 'module' } : {}),
      ...(isObjectScript && script.defer ? { defer: true } : {}),
      ...(isObjectScript && script.async ? { async: true } : {}),
      src,
    };
    if (isObjectScript) {
      const policy: AssetAttributes = { src: script.src };
      if (script.async) policy.async = true;
      if (script.defer) policy.defer = true;
      const { extra, security } = assetAttributes(script, policy, 'inject.scripts.attrs');
      Object.assign(attrs, extra, security);
    }
    const attrText = serializeAttrList(attrs, 'inject.scripts').join(' ');
    fragments.push(`<script ${attrText}></script>`);
  }

  return {
    headExtras: fragments.join('\n  '),
    allowHeadExtrasScripts: true,
  };
}

type AssetAttributes = Record<string, string | number | boolean>;

/** Keep policy attributes unique under HTML's case-insensitive name matching. */
function assetAttributes(
  asset: { integrity?: string; crossorigin?: string; attrs?: AssetAttributes },
  policy: AssetAttributes,
  context: string,
): { extra: AssetAttributes; security: AssetAttributes } {
  const security: AssetAttributes = {};
  if (asset.integrity) security.integrity = asset.integrity;
  if (asset.crossorigin) security.crossorigin = asset.crossorigin;
  else if (asset.integrity) security.crossorigin = 'anonymous';

  const reserved = { ...policy, ...security };
  const extra: AssetAttributes = {};
  for (const [key, value] of Object.entries(asset.attrs ?? {})) {
    assertSafeAttributeName(key, context);
    const name = key.toLowerCase();
    if (!Object.hasOwn(reserved, name)) {
      extra[key] = value;
      continue;
    }
    // Omitted extra SRI and CORS attributes leave the structured values intact.
    if (Object.hasOwn(security, name) && (value === false || value === undefined)) continue;
    const expected = reserved[name];
    if (value === expected) continue;
    if (name === 'rel' && String(value).toLowerCase() === expected) continue;
    if (expected === true && value !== false && value !== undefined) continue;
    if (name === 'crossorigin') {
      const mode = value === true || value === '' ? 'anonymous' : String(value).toLowerCase();
      if (mode === expected) continue;
    }
    throw new OpenElementError(`Conflicting attribute in ${context}: "${key}"`, {
      code: 'UNSAFE_HEAD_INJECTION',
      statusCode: 400,
      recoverable: false,
    });
  }
  return { extra, security };
}
