/**
 * Finalize static documents together so all additions share one read and write.
 * Island preloads are owned by generateIslandManifests in the island pass.
 */
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'pathe';
import { createLogger } from '@openelement/element/internal/logger';
import { escapeAttr } from '@openelement/protocol/framework';
import { buildError, SsgRenderErrorCode } from '../../../internal/error-codes.ts';
import { stylesheetLinkTag } from '../../head-injection.ts';
import { htmlOutputFiles, readHtmlOutput, writeHtmlOutput } from '../html-files.ts';
import { readCanonicalRegularFile, resolveBuildOutputPath } from '../build-output-path.ts';
import { insertAfterHead } from './html-insertion.ts';
import { SSG_VIEW_TRANSITION_STYLE_PREFIX } from '../paths.ts';
import { publicFileDigest } from '../publish-manifest.ts';
export { buildSpeculationRulesJson } from './speculation-rules.ts';

const log = createLogger('postprocess');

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
  const escapedPolicy = escapeAttr(cspPolicy);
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
      '@media (scripting: enabled) {',
      '  @view-transition { navigation: auto; }',
      '  @media (prefers-reduced-motion: reduce) { @view-transition { navigation: none; } }',
      '}',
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

/** The Speculation Rules `<script>` block for a pre-built rules JSON string. */
function speculationRulesTag(rulesJson: string): string | undefined {
  if (!rulesJson.trim()) return undefined;
  return `  <script type="speculationrules">\n  ${rulesJson}\n  </script>`;
}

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
 * it again (view transitions, speculation rules and CSP), so a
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
