import type { FrameworkScriptEntry } from './head-channel.ts';
import { OpenElementError } from '@openelement/element/authoring';
import { escapeAttr as escapeHtmlAttr } from '@openelement/element/html';
import { assertNoScriptTags, assertTrustedHeadHtml } from '../internal/head-safety.ts';
import { createLogger } from '@openelement/element/logger';

const log = createLogger('router-vite:head-injection');

export function stylesheetLinkTag(href: string): string {
  return `<link rel="stylesheet" href="${escapeHtmlAttr(
    validateSafeUrl(href, 'head.stylesheets'),
  )}" />`;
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
  if (!normalised) {
    throw new OpenElementError(`Invalid URL in ${context}: expected a non-empty URL`, {
      code: 'UNSAFE_URL',
      statusCode: 400,
      recoverable: false,
    });
  }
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

export interface HeadAssets {
  headFragments: string[];
  stylesheets?: string[];
  scripts?: FrameworkScriptEntry[];
}

/** Serialize only resolved head entries. Fragments must precede scripts that reference them. */
export function serializeHeadExtras(
  head: HeadAssets,
  transformCss: (css: string) => string,
): string {
  const fragments = head.headFragments.map((fragment) => {
    assertNoScriptTags(fragment, 'head');
    return assertTrustedHeadHtml(fragment, 'head', transformCss);
  });
  for (const href of head.stylesheets ?? []) fragments.push(stylesheetLinkTag(href));
  for (const { src, defer, integrity, crossorigin } of head.scripts ?? []) {
    const attrs = defer ? ['defer'] : [];
    attrs.push(`src="${escapeHtmlAttr(validateSafeUrl(src, 'head.scripts'))}"`);
    if (integrity) attrs.push(`integrity="${escapeHtmlAttr(integrity)}"`);
    const cors = crossorigin ?? (integrity ? 'anonymous' : undefined);
    if (cors) attrs.push(`crossorigin="${escapeHtmlAttr(cors)}"`);
    fragments.push(`<script ${attrs.join(' ')}></script>`);
  }
  return fragments.join('\n  ');
}
