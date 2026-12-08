/**
 * The ONE artifact contract the SSG render pipeline applies to both page-render
 * owners (audit S3-04).
 *
 * SSG renders pages through two owners whose powers are deliberately different:
 *
 *   - the generated WinterCG app (`app.fetch`): STATIC pages render through the
 *     same dispatcher every runtime serves — middleware chain, request scope,
 *     response status and headers. It is the authoritative request-time render,
 *     so using it for static pages keeps prerendered bytes on the runtime
 *     contract.
 *   - the generated `renderRoute()`: DYNAMIC route instances and i18n locale
 *     copies render through a build-only structured API. It carries
 *     params/locale/error-boundary semantics the request-time dispatch cannot
 *     express at build time (a build-time page may legitimately 404 or redirect
 *     instead of being written, and i18n copies need an explicit locale), and
 *     it returns structured diagnostics instead of a `Response`.
 *
 * Neither owner can absorb the other without changing request-time semantics, so
 * the owners stay split — this is a registered seam (docs/architecture/seams.md,
 * "SSG page render ownership split"). What the pipeline DECIDES from their
 * results is one contract, this module: both call sites
 * (`prerenderStaticPages` in ssg-render.ts and `writeRenderedPage` in
 * ssg-dynamic.ts) normalize through {@linkcode dispatchPageRender} and classify
 * through {@linkcode classifyPageArtifact}. The runtime owner then derives the
 * artifact file name through {@linkcode pageArtifactPath}; the structured owner
 * writes `<target>/index.html` (its document content type is fixed).
 *
 * The artifact is a FILE. Request-time header semantics — `Cache-Control`,
 * `Set-Cookie`, CSP, Vary — and a `Location` header on a non-3xx response do
 * not cross this seam: a static host serves the file with its own header policy
 * (`static-cache.ts` owns the published cache policy). The only response header
 * whose value reaches the written artifact is the content type (it selects the
 * extension). `Location` is read only as a redirect CLASSIFICATION signal on a
 * 3xx status and is never persisted: a 200 response carrying `Location` (user
 * middleware can add one) is still a page, as it was before this contract
 * (HEAD parity).
 */

import { join, relative } from 'pathe';
import type { SsgPageOutput } from '@openelement/protocol/ssg';
import { buildError, SsgRenderErrorCode } from '../../../internal/error-codes.ts';

/** File-name extension mapping for prerendered content types (toSSG parity). */
const PRERENDER_EXTENSION_MAP: Readonly<Record<string, string>> = {
  'text/html': 'html',
  'text/xml': 'xml',
  'application/xml': 'xml',
  'application/atom+xml': 'xml',
  'application/rss+xml': 'xml',
  'application/yaml': 'yaml',
};

/**
 * The content type a structured (build-only) render produces: `renderRoute`
 * always returns a document, so its owner has no MIME negotiation of its own.
 */
export const STRUCTURED_PAGE_CONTENT_TYPE = 'text/html; charset=utf-8';

/**
 * One render result normalized to the artifact contract — everything the
 * pipeline needs to decide whether (and where) a page is written, and nothing
 * the static host re-derives from its own header policy.
 */
export interface PageRenderArtifact {
  /** HTTP-equivalent status of the render. */
  status: number;
  /** The rendered content type; selects the artifact file extension. */
  contentType: string;
  /** Location of a redirect outcome, when the owner produced one. */
  redirectLocation?: string;
  /** Explicit not-found signal (the structured owner's `notFound` result). */
  notFound?: boolean;
  /** Render failure messages the owner collected. */
  failures: readonly string[];
}

/** Which owner produced one render. Exactly one of the two shapes is present. */
export type PageRenderSource =
  | { kind: 'runtime'; response: Response }
  | { kind: 'structured'; output: SsgPageOutput };

/** What the pipeline may do with one render result. */
export type PageArtifactOutcome =
  | { kind: 'page' }
  | { kind: 'redirect'; status: number; location?: string }
  | { kind: 'not-found'; status: number }
  | { kind: 'failure'; status: number; messages: string[] };

/**
 * Normalize a result from either render owner into the artifact contract.
 *
 * This is the ONE dispatch: the runtime owner contributes its real response
 * status, content type, a 3xx-only redirect location and the absence of
 * structured diagnostics; the structured owner contributes its status, explicit
 * not-found/redirect outcome and collected render failures, and its document
 * content type. Both answers are compared for the same logical page by the
 * parity suite in ssg-render-owner-parity.test.ts.
 */
export function dispatchPageRender(source: PageRenderSource): PageRenderArtifact {
  if (source.kind === 'runtime') {
    const { response } = source;
    const { status } = response;
    // `Location` is a redirect CLASSIFICATION signal, not a payload header:
    // only a 3xx response is a redirect outcome. Reading it unconditionally
    // would turn a 200 page whose middleware added `Location` into a redirect
    // and fail the build — HEAD wrote every 200 page regardless of headers.
    const redirectLocation =
      status >= 300 && status < 400 ? (response.headers.get('Location') ?? undefined) : undefined;
    return {
      status,
      contentType: response.headers.get('Content-Type') ?? '',
      redirectLocation,
      failures: [],
    };
  }
  const { output } = source;
  return {
    status: output.status ?? 200,
    contentType: STRUCTURED_PAGE_CONTENT_TYPE,
    redirectLocation: output.redirect?.location,
    notFound: output.notFound === true,
    failures: output.errors.map((error) => error.message),
  };
}

/**
 * The ONE classification: only a plain 200 render with no collected failures is
 * a writable page artifact.
 *
 * Redirect and not-found outcomes are route results, not pages (the dynamic
 * owner skips them; a static route answering one fails the build below). A
 * failure outcome must never be persisted as a 200 artifact — each caller then
 * applies its own policy (static page routes fail the build; dynamic/i18n pages
 * follow `dynamicRouteFailure`).
 *
 * Status strictness is the same for both owners: any non-200 status that did
 * not classify as redirect/not-found is a failure. That is stricter than the
 * pre-contract structured pure function, which treated an out-of-protocol
 * 2xx≠200 (201/204/206) as writable. The structured protocol only sets a status
 * for redirect/not-found/render-failure results, so this case is unreachable in
 * a real bundle and is pinned by the parity suite instead of being load-bearing
 * behavior.
 */
export function classifyPageArtifact(artifact: PageRenderArtifact): PageArtifactOutcome {
  const { status } = artifact;
  if (artifact.redirectLocation !== undefined || (status >= 300 && status < 400)) {
    return { kind: 'redirect', status, location: artifact.redirectLocation };
  }
  if (artifact.notFound === true || status === 404) {
    return { kind: 'not-found', status };
  }
  if (artifact.failures.length > 0 || status !== 200) {
    return { kind: 'failure', status, messages: [...artifact.failures] };
  }
  return { kind: 'page' };
}

/** The extension a rendered content type produces (toSSG-compatible). */
export function pageArtifactExtension(contentType: string): string {
  const baseType = contentType.split(';', 1)[0]!.trim();
  return PRERENDER_EXTENSION_MAP[baseType] ?? (baseType === 'text/plain' ? 'txt' : 'html');
}

/**
 * The output path for one rendered page, compatible with the naming the toSSG
 * pass produced (the clean-URL postprocess in ssg-render.ts still converts flat
 * `about.html` outputs to `about/index.html`):
 * `/` -> `index.<ext>`, `/p/` -> `p/index.<ext>`, `/p` -> `p.<ext>`,
 * `/p.<ext>` stays flat.
 */
export function pageArtifactPath(routePath: string, outDir: string, contentType: string): string {
  const extension = pageArtifactExtension(contentType);
  let filePath: string;
  if (routePath.endsWith(`.${extension}`)) filePath = join(outDir, routePath);
  else if (routePath === '/') filePath = join(outDir, `index.${extension}`);
  else if (routePath.endsWith('/')) filePath = join(outDir, routePath, `index.${extension}`);
  else filePath = join(outDir, `${routePath}.${extension}`);
  // Traversal guard: the resolved file must stay inside the output dir.
  const resolved = join(outDir, relative(outDir, filePath));
  if (relative(outDir, resolved).startsWith('..')) {
    throw buildError(
      SsgRenderErrorCode.PRERENDER_PATH_ESCAPED,
      `Prerender path escapes the output directory: ${routePath}`,
    );
  }
  return filePath;
}
