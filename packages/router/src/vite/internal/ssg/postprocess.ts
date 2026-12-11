/**
 * Router tooling internal SSG post-processing.
 *
 * Pure Node.js fs operations for SSG output post-processing.
 * No Vite dependency - these functions only read/write files.
 *
 * Post-processing pipeline (called after SSG rendering):
 * 1. injectViewTransitionOptIn() - enable cross-page View Transitions
 * 2. injectSpeculationRules() - prefetch/prerender for navigation performance
 * 3. injectCspMeta() - Content-Security-Policy meta tag
 * 4. injectElementRuntimePreload() - the shared element-runtime chunk's
 *    modulepreload, only on pages whose island manifest is non-empty (B2)
 *
 * The island client script is NOT post-processed here: since #1471 the
 * document renderer embeds the final script tags at render time from the
 * client asset manifest (#1471 — identity-driven injection, no
 * chunk-name surgery, no HTML rewriting for scripts). The #1544 modulepreload
 * is a chunk-layout artifact the manifest pass owns, so this module writes it
 * from the same per-page manifests the build just recorded.
 */

import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'pathe';
import { createLogger } from '@openelement/element';
import { buildError, SsgRenderErrorCode } from '../../../internal/error-codes.ts';
import { stylesheetLinkTag } from '../../head-injection.ts';
import { htmlOutputFiles, readHtmlOutput, visitHtmlFiles, writeHtmlOutput } from '../html-files.ts';
import { readCanonicalRegularFile, resolveBuildOutputPath } from '../build-output-path.ts';
import {
  ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE,
  insertAfterHead,
  runtimePreloadLinksByRoute,
} from './html-insertion.ts';
import { SSG_VIEW_TRANSITION_STYLE_PREFIX } from '../paths.ts';
import { publicFileDigest } from '../publish-manifest.ts';
import { type PageIslandManifest, routeFromRelativePath } from './island-manifest.ts';
export { buildSpeculationRulesJson } from './speculation-rules.ts';

const log = createLogger('postprocess');

// Shared directory walker: visitHtmlFiles from ../html-files.ts (#710) —
// walks the tree and applies a visitor to each HTML file. If the visitor
// returns a string, the file is overwritten with that content; if it returns
// null, the file is left unchanged.

// ─── Public API ────────────────────────────────────────────────────────

/**
 * Directives a `<meta>`-delivered policy cannot carry.
 *
 * The CSP grammar has no meta form for these: a policy that arrives through
 * `<meta http-equiv>` has `frame-ancestors`, `report-uri` and `sandbox` ignored
 * outright, and `report-to` is useless there because the endpoint group comes
 * from a `Reporting-Endpoints` response header a meta cannot set. Shipping them
 * anyway would be a policy that reads as enforced and is not — the exact "false
 * sense of security" the HTML specification warns about for security headers in
 * `<meta>`. The request-time path delivers a real header and carries all four.
 */
const META_IGNORED_DIRECTIVES = ['frame-ancestors', 'report-uri', 'report-to', 'sandbox'] as const;

/**
 * Inject CSP <meta> tag into all HTML files (SSG-only).
 *
 * For static sites, CSP is enforced via <meta http-equiv="Content-Security-Policy">
 * rather than HTTP headers. Two shapes have no meta delivery and are refused
 * with a code rather than shipped ineffective:
 *
 * - a REPORT-ONLY policy: `http-equiv` has no report-only pragma, so the only
 *   ways to deliver one are a real HTTP header (the request-time route does
 *   this) or the host's own header configuration;
 * - a policy carrying a directive from {@linkcode META_IGNORED_DIRECTIVES},
 *   which a meta-delivered policy ignores.
 *
 * Nonce-based CSP is NOT supported for SSG (nonces must be per-request and
 * unpredictable - impossible in static files).
 */
export function injectCspMeta(
  dir: string,
  cspPolicy: string,
  reportOnly = false,
  nonce = false,
): void {
  const metaTag = cspMetaTag(cspPolicy, reportOnly, nonce);
  visitHtmlFiles(dir, (content) => {
    if (content.includes('http-equiv="Content-Security-Policy"')) return null;
    return insertAfterHead(content, metaTag);
  });
}

/** The static CSP `<meta>` tag, with the meta-delivery refusals applied. */
function cspMetaTag(cspPolicy: string, reportOnly: boolean, nonce: boolean): string {
  if (reportOnly) {
    throw buildError(
      SsgRenderErrorCode.CSP_META_UNSUPPORTED,
      '[openElement] a report-only CSP has no static delivery: `<meta http-equiv>` carries ' +
        '`Content-Security-Policy` and nothing else, so there is no report-only pragma for the ' +
        'prerendered bytes to use. Deliver it as a real header instead — a request-time route ' +
        'with `middleware.csp.reportOnly` does, and a host that configures response headers ' +
        '(Cloudflare Pages `_headers`, Netlify, nginx) can for a purely static deployment. ' +
        'Set `middleware.csp.reportOnly` to false to enforce the policy from the static meta.',
    );
  }

  const offending = META_IGNORED_DIRECTIVES.filter((directive) =>
    new RegExp(`(?:^|;)\\s*${directive}\\b`, 'i').test(cspPolicy),
  );
  if (offending.length > 0) {
    throw buildError(
      SsgRenderErrorCode.CSP_META_UNSUPPORTED,
      `[openElement] the CSP policy carries ${offending.join(', ')}, which a ` +
        '`<meta http-equiv="Content-Security-Policy">` cannot enforce — the meta delivery ' +
        'ignores them, so the prerendered bytes would carry a policy that reads as enforced ' +
        'and is not. Deliver the policy as a real HTTP header (a request-time route, or the ' +
        'host’s own header configuration) to use these directives, or remove them for the ' +
        'static meta.',
    );
  }

  if (nonce) {
    log.warn(
      'CSP nonce is not supported for SSG static output. ' +
        'Falling back to policy-only Content-Security-Policy meta tag. ' +
        'For per-request nonces, use a server-side middleware instead.',
    );
  }

  const headerName = 'Content-Security-Policy';
  const escapedPolicy = cspPolicy.replace(/"/g, '&quot;');
  return `  <meta http-equiv="${headerName}" content="${escapedPolicy}">`;
}

// ─── View Transitions API ─────────────────────────────────────────────

function writeViewTransitionStylesheet(asset: string, css: Buffer): void {
  let fd: number;
  try {
    fd = openSync(asset, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const diagnostic = `SSG view-transition stylesheet conflicts with ${asset}`;
    const { bytes } = readCanonicalRegularFile(asset, diagnostic);
    if (!bytes.equals(css)) throw new Error(diagnostic);
    return;
  }
  try {
    writeFileSync(fd, css);
  } finally {
    closeSync(fd);
  }
}

/** The cross-document View Transition stylesheet (one content-addressed asset). */
function viewTransitionStylesheet(dir: string): string {
  const css = Buffer.from(
    [
      '@view-transition { navigation: auto; }',
      '@media (prefers-reduced-motion: reduce) { @view-transition { navigation: none; } }',
      '',
    ].join('\n'),
  );
  const hash = publicFileDigest(css).slice(0, 12);
  const assetPath = `${SSG_VIEW_TRANSITION_STYLE_PREFIX}${hash}.css`;
  const assets = dirname(assetPath);
  mkdirSync(resolveBuildOutputPath(dir, assets, 'directory'), { recursive: true });
  const assetDir = resolveBuildOutputPath(dir, assets, 'directory');
  writeViewTransitionStylesheet(join(assetDir, basename(assetPath)), css);
  return assetPath;
}

/**
 * The View Transition link a page carries. Vite's absolute base may include a
 * CDN origin; files from the public SSG snapshot use the same origin as the
 * document, under that base's path.
 */
function viewTransitionLink(
  pagePath: string,
  dir: string,
  assetPath: string,
  base: string,
): string {
  const basePath = new URL(base, 'http://localhost/').pathname
    .replace(/^\/+/, '/')
    .replace(/\/?$/, '/');
  const href =
    base === './' ? relative(dirname(pagePath), join(dir, assetPath)) : `${basePath}${assetPath}`;
  return stylesheetLinkTag(href);
}

/**
 * Inject the cross-document View Transition opt-in into all HTML files.
 *
 * The opt-in is the `@view-transition` at-rule (CSS View Transitions Level 2):
 * a document stylesheet declaring `navigation: auto` opts the current and
 * destination documents into a transition for a same-origin navigation. The
 * `<meta name="view-transition">` this used to write was the API's early
 * experimental spelling; the at-rule is what the specification defines, and it
 * is what engines now implement.
 *
 * Two facts the at-rule form lets this delivery state and the meta could not:
 *
 * - `prefers-reduced-motion: reduce` opts back out. A cross-document fade is
 *   motion the user asked not to be given, and honouring the preference is the
 *   default here.
 * - An engine without the at-rule ignores an unknown at-rule inside a
 *   stylesheet, exactly as it ignored the meta tag — no script, no feature
 *   detection, no runtime cost.
 *
 * One linked stylesheet opts in the pages prerendered by this run, regardless
 * of whether they have islands or a configured style engine. Keeping the link
 * at the start of the head lets later author styles retain cascade precedence.
 *
 * @see https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@view-transition
 */
export function injectViewTransitionOptIn(
  dir: string,
  pages: readonly string[],
  base: string,
): string | undefined {
  const htmlPages = htmlOutputFiles(
    dir,
    pages.map((page) => relative(dir, page)),
  );
  if (htmlPages.length === 0) return;

  const assetPath = viewTransitionStylesheet(dir);
  for (const page of htmlPages) {
    const link = viewTransitionLink(join(dir, page.relativePath), dir, assetPath, base);
    const content = readHtmlOutput(page);
    if (!content.includes(link)) writeHtmlOutput(page, insertAfterHead(content, link));
  }
  return assetPath;
}

// ─── Speculation Rules API ────────────────────────────────────────────

/** The Speculation Rules `<script>` block for a pre-built rules JSON string. */
function speculationRulesTag(rulesJson: string): string | undefined {
  if (!rulesJson.trim()) return undefined;
  return `  <script type="speculationrules">\n  ${rulesJson}\n  </script>`;
}

/**
 * Inject Speculation Rules into all HTML files.
 *
 * The Speculation Rules API (Chrome 121+) enables the browser to
 * prefetch or prerender pages before the user navigates to them.
 * This makes navigation feel instant for SSG sites.
 *
 * Speculation Rules are declarative JSON in a <script type="speculationrules"> tag.
 * They have zero JavaScript runtime cost - the browser handles everything natively.
 *
 * Only Chromium-based browsers (Chrome, Edge) support this as of 2026.
 * Safari and Firefox silently ignore the script tag (graceful degradation).
 *
 * @param dir - Output directory containing HTML files
 * @param rulesJson - Pre-built speculation rules JSON string
 */
export function injectSpeculationRules(dir: string, rulesJson: string): void {
  const scriptTag = speculationRulesTag(rulesJson);
  if (scriptTag === undefined) return;
  visitHtmlFiles(dir, (content) => {
    if (content.includes('<script type="speculationrules"')) return null;
    return insertAfterHead(content, scriptTag);
  });
}

// ─── Element-runtime modulepreload projection (#1544, B2) ─────────────

export {
  buildElementRuntimePreloadLink,
  ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE,
} from './html-insertion.ts';

/** Preload runtime dependencies of islands due at page load or the first idle turn. */
export function injectElementRuntimePreload(
  dir: string,
  pageManifests: readonly PageIslandManifest[],
  runtimePreloads: ReadonlyMap<string, readonly string[]>,
): void {
  const linksByRoute = runtimePreloadLinksByRoute(pageManifests, runtimePreloads);
  if (linksByRoute.size === 0) return;
  for (const entry of htmlOutputFiles(dir)) {
    const links = linksByRoute.get(routeFromRelativePath(entry.relativePath));
    if (!links) continue;
    const content = readHtmlOutput(entry);
    if (content.includes(ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE)) continue;
    writeHtmlOutput(entry, insertAfterHead(content, links));
  }
}

// ─── ONE document finalization pass ───────────────────────────────────

/** The optional head additions one SSG document finalization pass composes. */
export interface HtmlFinalizationOptions {
  /** Current public HTML names relative to the output directory. */
  readonly publicFiles?: readonly string[];
  /** The View Transition opt-in (pages that receive the link + base) or absent. */
  readonly viewTransition?: { readonly pages: readonly string[]; readonly base: string };
  /** The Speculation Rules JSON; an empty string inserts nothing. */
  readonly speculationRulesJson?: string;
  /** The static CSP policy; the meta-delivery refusals run before any write. */
  readonly csp?: {
    readonly policy: string;
    readonly reportOnly?: boolean;
    readonly nonce?: boolean;
  };
}

/**
 * ONE pass over the emitted documents: read each page once, apply every
 * requested head addition, and write only when something changed.
 *
 * Before this pass each addition walked the tree, read the file and rewrote
 * it again (view transitions, speculation rules, CSP, runtime preloads), so a
 * page was read AND rewritten once per consumer — the repeated-read defect
 * audit S5-04 records. The additions are applied in the SAME order the
 * per-consumer passes ran, so a page's final bytes are unchanged (each
 * insertion lands after `<head>`, so the last-inserted block comes first).
 * Insertion stays idempotent: a document that already carries a block is not
 * rewritten for it.
 */
export function finalizeHtmlDocuments(
  dir: string,
  options: HtmlFinalizationOptions,
): { viewTransitionStyle?: string } {
  const viewTransitionPages = new Set(
    (options.viewTransition?.pages ?? [])
      .filter((page) => page.endsWith('.html'))
      .map((page) => relative(dir, page)),
  );
  const speculationTag = options.speculationRulesJson
    ? speculationRulesTag(options.speculationRulesJson)
    : undefined;
  const cspTag = options.csp
    ? cspMetaTag(options.csp.policy, options.csp.reportOnly ?? false, options.csp.nonce ?? false)
    : undefined;

  if (viewTransitionPages.size === 0 && speculationTag === undefined && cspTag === undefined) {
    return {};
  }
  const files = htmlOutputFiles(dir, options.publicFiles);
  const viewTransitionStyle =
    viewTransitionPages.size > 0 ? viewTransitionStylesheet(dir) : undefined;
  for (const entry of files) {
    let content = readHtmlOutput(entry);
    const before = content;
    if (viewTransitionPages.has(entry.relativePath)) {
      const link = viewTransitionLink(
        join(dir, entry.relativePath),
        dir,
        viewTransitionStyle!,
        options.viewTransition!.base,
      );
      if (!content.includes(link)) content = insertAfterHead(content, link);
    }
    if (speculationTag !== undefined && !content.includes('<script type="speculationrules"')) {
      content = insertAfterHead(content, speculationTag);
    }
    if (cspTag !== undefined && !content.includes('http-equiv="Content-Security-Policy"')) {
      content = insertAfterHead(content, cspTag);
    }
    if (content !== before) writeHtmlOutput(entry, content);
  }
  return { viewTransitionStyle };
}
