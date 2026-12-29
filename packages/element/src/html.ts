/**
 * @openelement/element/html — HTML document helpers and server render entry.
 *
 * Single implementation source for HTML escaping, the document wrapper and
 * `renderToString` (spec 05 places the server renderer on this entry), plus
 * `trustedHtml`. Importing this entry therefore reaches the compiled server
 * renderer (and its light-root/nested-host serialization helpers); it does not
 * reach the browser kernel, the compiler or the per-render client entry. Build
 * and config consumers that only need escaping/wrapping should import the
 * individual helpers from here rather than the package root barrel.
 */
export {
  createDocumentStyleResources,
  documentStreamParts,
  escapeAttr,
  escapeAttrValue,
  escapeHtml,
  isComponentStyleHref,
  wrapInDocument,
} from './internal/core/html-escape.ts';
export type { DocumentStyleResources } from './internal/core/html-escape.ts';
export { trustedHtml } from './internal/core/security.ts';
export type { TrustedHtml } from './internal/core/security.ts';
export type { SafeHtml, UnsafeHtml } from '@openelement/protocol/framework';

export { renderToString } from './internal/compiled/server/render-pipeline.ts';
/**
 * Constructors used by compiled server templates. Retained on this entry for
 * build pipelines (for example Oros) that rewrite a compiled module's
 * `@openelement/element/internal/server` import to `@openelement/element/html`.
 */
export { __h, __t } from './server.ts';
