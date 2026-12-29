/**
 * Router tooling internal SSG render pipeline.
 *
 * Shared SSG rendering logic used by cli/build-ssg.ts (Vite inline mode,
 * called from closeBundle).
 *
 * This module has zero Vite dependency - it only needs the SSR bundle module.
 *
 * The render pipeline dispatches by page kind.
 *   - STATIC pages render through the generated WinterCG app (`app.fetch`) —
 *     the same dispatcher every runtime serves, so the prerendered bytes keep
 *     the request-time middleware/status/response contract.
 *   - DYNAMIC route instances and i18n locale copies render through the
 *     generated `renderRoute()` — a build-only structured render that carries
 *     params/locale/error-boundary semantics the request dispatch cannot
 *     express at build time and reports outcomes (redirect/not-found/failure)
 *     instead of a Response.
 * Neither owner can absorb the other without changing request-time semantics;
 * what the pipeline decides from their results is ONE contract, applied to both
 * by page-artifact.ts.
 *
 * Thin orchestrator that imports focused sub-modules for:
 *   - Page artifact contract (page-artifact.ts)
 *   - Dynamic route expansion (ssg-dynamic.ts)
 *   - i18n locale expansion (ssg-dynamic.ts)
 *   - Utility helpers (ssg-helpers.ts)
 */

import { existsSync, mkdirSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { basename, dirname, join, relative } from 'pathe';
import type {
  RouteInfoEntry,
  SsgPageOutput,
  SsgRenderEvidence,
  SsgRenderOptions,
  SsgRenderSummary,
  SsrBundle,
} from '@openelement/protocol/ssg';
import {
  type ClientAssetManifest,
  EMPTY_CLIENT_ASSET_MANIFEST,
  serializeClientAssetsModule,
} from '@openelement/protocol/client-assets';
import { createLogger } from '@openelement/element/internal/logger';
import { expandDynamicRoutes, expandI18nLocales } from './ssg-dynamic.ts';
import { renderRequestTimeServerModule } from './ssg-helpers.ts';
import { SPECULATION_FILES, SPECULATION_HEADERS } from '../paths.ts';
import { pruneSsgOutput, writeSsgOutputManifest } from './output-manifest.ts';
import { classifyPageArtifact, dispatchPageRender, pageArtifactPath } from './page-artifact.ts';
import { localePagePath, ownsPageUrl, type SsgRouteLookup } from './page-url-forms.ts';
import { resetIslandManifests, routeFromRelativePath } from './island-manifest.ts';
import { formatJson, normalizeSeparators } from '@openelement/element/internal/build-utils';
import { buildError, SsgRenderErrorCode } from '../../../internal/error-codes.ts';
import { buildRequestPath } from '../../../internal/deployment-base.ts';
import { SSG_PRERENDER_ENV_KEY } from '../server-runtime/response-channel.ts';
import { DEFAULT_OUT_DIR } from './../paths.ts';
import { resolveBuildOutputPath, writeBuildOutputFile } from '../build-output-path.ts';

const log = createLogger('ssg-render');

/**
 * The generated server app surface the static generator drives (#1560):
 * the WinterCG dispatch and the fn-form mounts (page-discovery exclusion).
 */
interface SsgDispatchApp {
  routes?: ReadonlyArray<{ method: string; path: string }>;
  fetch: (request: Request, env?: Record<string, unknown>) => Promise<Response>;
}

interface GeneratedSsgBundle extends SsrBundle {
  __ssgMatchRouteId?: SsgRouteLookup;
  __ssgFileApis?: ReadonlyArray<{ path: string; filePath: string }>;
}

/**
 * The `dist/server/server-manifest.json` format version this render pipeline
 * writes. The build-evidence reader (`vite/build-plan.ts`) verifies the stamp
 * and refuses any other version instead of carrying request-time route
 * evidence from a shape it does not understand, so a format change fails the
 * build closed rather than silently dropping evidence.
 */
export const SERVER_MANIFEST_VERSION = 1;

/**
 * Drives one prerender request per target path through the app's WinterCG
 * dispatch and writes the 200 responses to disk. Sequential by design:
 * rendering is CPU-bound in-process, and a deterministic order keeps
 * build logs reproducible (the replaced toSSG pass interleaved two at a
 * time; output bytes are unaffected).
 */
async function prerenderStaticPages(
  app: SsgDispatchApp,
  targets: readonly string[],
  outputDir: string,
  base: string | undefined,
  hooks: {
    onRequestTimeExcluded(path: string): boolean;
    onNon200(path: string, status: number): void;
    onError(error: unknown): void;
  },
): Promise<string[]> {
  const ssgEnv = { [SSG_PRERENDER_ENV_KEY]: true } as Record<string, unknown>;
  const files: string[] = [];
  for (const path of targets) {
    if (hooks.onRequestTimeExcluded(path)) continue;
    const response = await app.fetch(
      // The prerender request carries the public deployment URL (base
      // included), matching the dynamic/i18n renderRoute owner. The generated
      // app strips the base for route matching while middleware and loaders
      // observe the public URL.
      new Request('http://localhost' + buildRequestPath(base, path), { method: 'GET' }),
      ssgEnv,
    );
    // The ONE artifact contract (page-artifact.ts): a declared static page must
    // answer a plain 200 page. Every other outcome is recorded exactly like the
    // toSSG pass dropped it, and the build fails on a page-route non-200 below.
    const artifact = dispatchPageRender({ kind: 'runtime', response });
    if (classifyPageArtifact(artifact).kind !== 'page') {
      hooks.onNon200(path, artifact.status);
      continue;
    }
    // The response's content type selects the artifact extension (a build-time
    // header policy question); runtime-only response headers never reach the
    // written file — the static host serves it with its own header policy.
    const filePath = pageArtifactPath(
      path,
      outputDir,
      artifact.contentType.split(';', 1)[0]!.trim() || 'text/plain',
    );
    let content: string | Uint8Array;
    try {
      content =
        artifact.contentType.includes('text') || artifact.contentType.includes('json')
          ? await response.text()
          : new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      hooks.onError(
        new Error(
          `Error processing response: ${error instanceof Error ? error.message : 'Unknown error'}`,
          { cause: error },
        ),
      );
      continue;
    }
    writeBuildOutputFile(outputDir, relative(outputDir, filePath), content);
    files.push(filePath);
  }
  return files;
}

// ─── Core render pipeline ──────────────────────────────────────

export type InternalSsgRenderEvidence = Omit<SsgRenderEvidence, 'onPrintBuildManifest'> & {
  onPrintBuildManifest?: (
    input: Parameters<NonNullable<SsgRenderEvidence['onPrintBuildManifest']>>[0],
    publicFiles: readonly string[],
  ) => void | Promise<void>;
};

export async function ssgRender(
  module: GeneratedSsgBundle,
  options: SsgRenderOptions & {
    clientAssets?: ClientAssetManifest | null;
    phase1PublicFiles?: readonly string[] | undefined;
  },
  evidence: InternalSsgRenderEvidence = {},
): Promise<SsgRenderSummary> {
  const root = options.root || process.cwd();
  const outDir = options.outDir || DEFAULT_OUT_DIR;

  // ── Dynamic route expansion via bundle.getStaticPaths() ──────
  const routeInfo: RouteInfoEntry[] = module.routeInfo ?? [];
  if (!module.routeInfo || !Array.isArray(module.routeInfo)) {
    throw buildError(
      SsgRenderErrorCode.ROUTE_INFO_MISSING,
      'SSR bundle does not export routeInfo; SSG cannot generate routes.',
    );
  }
  const renderRoute = module.renderRoute as
    | ((path: string, opts?: Record<string, unknown>) => Promise<SsgPageOutput>)
    | undefined;
  const getStaticPaths = module.getStaticPaths as
    | ((path: string) => Promise<Array<Record<string, string>>>)
    | undefined;

  const fileApis = module.__ssgFileApis ?? [];
  if (routeInfo.length === 0 && fileApis.length === 0) {
    throw buildError(
      SsgRenderErrorCode.ROUTE_INFO_EMPTY,
      '[openElement] SSG failed: routeInfo is empty. No routes were exported by the SSR bundle.',
    );
  }

  // ── Request-time route partition ──
  // renderIntent.mode was inert metadata before this line: 'dynamic' routes
  // are no longer prerendered — they are served at request time by the
  // generated server entry and recorded in server-manifest.json.
  // A page may be hybrid — static GET
  // prerendered below plus a request-time action POST. HTTP admits both on
  // one path; only 'dynamic' routes leave the prerender set.
  const requestTimeRoutes = routeInfo.filter((r) => r.rendering === 'dynamic');
  const matchRouteId = module.__ssgMatchRouteId;

  const dynamicRoutes = routeInfo.filter((r) => r.isDynamic && r.rendering !== 'dynamic');
  log.info(
    `Routes: ${routeInfo.length} total` +
      (dynamicRoutes.length > 0
        ? ` (${dynamicRoutes.length} dynamic: ${dynamicRoutes.map((r) => r.path).join(', ')})`
        : ''),
  );

  // ── Output ownership ────────────────────────────────────────
  // The pages of THIS run are the authority on the URLs they cover: a page
  // generated last time and not regenerated now is stale and must not survive
  // (a removed route would otherwise keep serving), and a page generated last
  // time under the same URL must not be mistaken for a conflict when this run
  // puts the fresh bytes in place. Both follow from one record of what the
  // previous run wrote — see output-manifest.ts for why this is a record
  // rather than a wipe of the output directory.
  //
  // This runs before the first write of the run, including the dynamic-route
  // expansion below.
  const outputDir = join(root, outDir);
  const phase1PublicFiles = options.phase1PublicFiles ?? [];
  const pruned = pruneSsgOutput(outputDir, phase1PublicFiles);
  if (pruned.length > 0) {
    log.info(`Pruned ${pruned.length} file(s) from the previous SSG build`);
  }
  // The per-page island manifests are derived from the documents this pass
  // rewrites; the island post-process runs after SSG and writes the current
  // set. Invalidate the previous build's records here so a build whose island
  // post-process never runs (a style-only client build ships no island
  // manifest, and an incomplete Phase 2 skips that pass) cannot inherit a
  // removed route's records — the page-prune asymmetry S5-07.
  resetIslandManifests(outputDir, phase1PublicFiles);
  /** Absolute paths of every page document this run generates. */
  const generatedPages: string[] = [];
  /**
   * Replace one recorded path with another (the clean-URL and 404 renames move
   * files after they are written, and the record has to follow them or the
   * next run would prune the wrong names).
   */
  const recordRename = (from: string, to: string) => {
    const index = generatedPages.indexOf(from);
    if (index === -1) generatedPages.push(to);
    else generatedPages[index] = to;
  };

  const dynamicExpansion = await expandDynamicRoutes(
    dynamicRoutes,
    renderRoute,
    getStaticPaths,
    options,
    root,
    outDir,
    generatedPages,
    matchRouteId,
  );

  // ── Static pages through the runtime dispatch (#1560) ──────
  // The entry's default export is the WinterCG app; the generator drives
  // app.fetch per eligible static path — the same dispatch every runtime
  // serves, so the prerendered bytes carry the same middleware semantics.
  // This owner covers STATIC pages only: dynamic route instances and i18n
  // locale copies render through the generated renderRoute() build-only owner
  // above/below (page-artifact.ts is the one contract both feed).

  const app = module.default as SsgDispatchApp | undefined;
  if (!app || typeof app.fetch !== 'function') {
    throw buildError(
      SsgRenderErrorCode.APP_MISSING,
      'SSR bundle loaded but no dispatchable server app found (no default export)',
    );
  }

  // The generator (like the toSSG pass it replaces) silently drops every
  // non-200 response, so static-route 404/500/redirect pages would vanish
  // without a trace. Record them here and surface them in the build summary.
  const staticNon200: Array<{ path: string; status: number }> = [];
  const warnings: string[] = [];
  // #1325: the unified entry serves pages behind a single wildcard route
  // middleware, so the app's own route list no longer enumerates pages.
  // Project eligible static pages from canonical routeInfo — matching and
  // rendering run through the real app.fetch (the runtime dispatcher). The
  // "unified" claim covers the runtime channels only: dynamic/i18n prerendering
  // is the structured renderRoute() owner, NOT app.fetch (see page-artifact.ts
  // and the seam row "SSG page render ownership split").
  const eligibleStaticPaths = routeInfo
    .filter(
      (r) =>
        r.rendering !== 'dynamic' &&
        !r.isDynamic &&
        ownsPageUrl(matchRouteId, r, r.path, { base: options.base }),
    )
    .map((r) => r.path);
  // Host fn-form API mounts coexisting on the app suppress the canonical GET
  // entry at the same path — letting a page at an API path prerender would
  // bypass the API handler (review, #1343 parity). The wildcard route
  // middleware itself is not a host route.
  const hostMountPaths = new Set(
    (app.routes ?? []).filter((r) => r.path !== '*' && r.path !== '/*').map((r) => r.path),
  );
  // Request-time routes are excluded from prerendering (eligibleStaticPaths
  // already projects them out; the check keeps the invariant local).
  const requestTimePaths = new Set(requestTimeRoutes.map((r) => r.path));
  const prerenderTargets = eligibleStaticPaths.filter(
    (path) => !hostMountPaths.has(path) && !requestTimePaths.has(path),
  );

  generatedPages.push(
    ...(await prerenderStaticPages(app, prerenderTargets, outputDir, options.base, {
      onRequestTimeExcluded: (path) => requestTimePaths.has(path),
      onNon200: (path, status) => staticNon200.push({ path, status }),
      onError: (error) => {
        throw error;
      },
    })),
  );

  // Emit the request-time server artifacts when any route needs the server at
  // request time: a dynamic page, a file API, or a page with an action.
  // A hybrid page's static GET stays on the prerendered artifact.
  const actionRoutes = routeInfo.filter((r) => r.hasAction === true);
  const requestTimePages = requestTimeRoutes.map((r) => ({
    path: r.path,
    filePath: r.filePath,
    paramNames: r.paramNames,
    hasAction: r.hasAction === true,
  }));
  if (requestTimePages.length > 0 || fileApis.length > 0 || actionRoutes.length > 0) {
    const serverDir = join(outputDir, 'server');
    mkdirSync(serverDir, { recursive: true });
    const serverManifest = {
      version: SERVER_MANIFEST_VERSION,
      requestTimeRoutes: [...requestTimePages, ...fileApis],
    };
    writeFileSync(join(serverDir, 'server-manifest.json'), formatJson(serverManifest), 'utf8');
    writeFileSync(
      join(serverDir, 'index.js'),
      // Admission predicate derivation (#1215): only the route paths reach the
      // generated module — params/precedence stay with the canonical entry.
      renderRequestTimeServerModule(requestTimePages, fileApis),
    );
    // Request-time startup imports the same delivery facts as the prerenderer.
    writeFileSync(
      join(serverDir, 'client-assets.js'),
      serializeClientAssetsModule(options.clientAssets ?? EMPTY_CLIENT_ASSET_MANIFEST),
      'utf8',
    );
    // Local preview is served by the start CLI from TypeScript source
    // (the node:http fetch server over the shared fetch handler); production
    // deploys go through the Nitro mount. No second production server is
    // generated.
    // index.js/entry.js are ESM .js files; mark the server dir as ESM.
    writeFileSync(join(serverDir, 'package.json'), '{ "type": "module" }\n', 'utf8');
    log.info(
      `Request-time server -> ${join(serverDir, 'index.js')} ` +
        `(${requestTimeRoutes.length} request-time route(s)` +
        (requestTimeRoutes.length > 0
          ? `: ${requestTimeRoutes.map((r) => r.path).join(', ')}`
          : '') +
        `; ${fileApis.length} file API(s); ${actionRoutes.length} action route(s))`,
    );
  }

  // #600: only non-200 for known page routes (in routeInfo) fail the build.
  // API routes registered on the generated app are not page routes — their non-200
  // status does not mean missing content. The same routeInfo-filter avoids
  // hard-coding path conventions such as /api/.
  const pagePaths = new Set(routeInfo.map((r) => r.path));
  const pageNon200 = staticNon200.filter((r) => pagePaths.has(r.path));
  if (pageNon200.length > 0) {
    const detail = pageNon200.map((e) => `${e.path} -> ${e.status}`).join(', ');
    log.error(
      `Static route non-200 results: ${pageNon200.length} page(s) dropped (not written): ${detail}`,
    );
    throw buildError(
      SsgRenderErrorCode.STATIC_NON_200,
      `SSG failed: ${pageNon200.length} static route(s) returned non-200 ` +
        `(pages not written): ${detail}`,
    );
  }

  // ── Post-processing ─────────────────────────────────────────

  // Convert flat HTML files to clean URLs: about.html -> about/index.html.
  //
  // The list is this run's own output, not a walk of the directory: a page the
  // previous run left behind is not this run's to reason about (the prune above
  // already removed it), and reading the directory is how a stale
  // `about/index.html` came to look like a conflict with the fresh
  // `about.html` — which left the canonical URL serving the previous build.
  // Snapshot: `recordRename` rewrites entries as the files move on disk.
  // Only HTML documents are converted — the prerender extension map also
  // produces .xml/.yaml/.txt siblings, and those keep their flat URLs.
  for (const filePath of [...generatedPages]) {
    const rel = relative(outputDir, filePath);
    if (!rel.endsWith('.html')) continue;
    if (rel.endsWith('index.html') || rel === '404.html' || rel.endsWith('/404.html')) continue;
    const baseName = rel.replace(/\.html$/, '');
    const urlBaseName = normalizeSeparators(baseName);
    const dirPath = join(outputDir, baseName);
    const indexPath = join(dirPath, 'index.html');
    // #956: an existing directory is not a conflict — /blog coexists with the
    // /blog/<article> pages under it. Skipping on the directory left index
    // routes flat (blog.html), which dropped them from the sitemap. Only a
    // page this run already put at the same URL is a real clash, and that
    // means two routes map to one clean URL.
    if (generatedPages.includes(indexPath)) continue;
    const from = resolveBuildOutputPath(outputDir, rel);
    const to = resolveBuildOutputPath(outputDir, relative(outputDir, indexPath));
    mkdirSync(dirname(to), { recursive: true });
    renameSync(from, to);
    recordRename(filePath, indexPath);
    log.info(`Clean URL: /${urlBaseName} -> ${urlBaseName}/index.html`);
  }

  log.info(`Static site generated -> ${outputDir}`);

  // ── i18n locale expansion (if ctx available) ────────────────
  // Request-time routes render per request in every locale; they are not
  // prerendered per locale either.
  await expandI18nLocales(
    evidence,
    renderRoute,
    routeInfo.filter((r) => r.rendering !== 'dynamic'),
    getStaticPaths,
    options,
    root,
    outDir,
    generatedPages,
    // V3-M4: the locale copies render the SAME raw getStaticPaths() page set
    // instead of re-invoking the author function per locale — including params
    // whose default-locale page was skipped by its redirect/404 policy. Only
    // `writtenParamsByRoute` is the output/ISR subset, and that fact is
    // already recorded through `generatedPages`.
    dynamicExpansion.paramsByRoute,
    matchRouteId,
  );

  // Rename 404/index.html -> 404.html for GitHub Pages — at the root and for
  // every locale-prefixed copy (i18n expansion writes those after the static
  // pass), so a locale error document is never served as a 200 directory page
  // (status fidelity).
  for (const index of [...generatedPages]) {
    const rel = relative(outputDir, index);
    const errorDir = dirname(rel);
    const parent = dirname(errorDir);
    if (basename(rel) !== 'index.html' || basename(errorDir) !== '404' || parent.includes('/')) {
      continue;
    }
    const html = join(parent, '404.html');
    const from = resolveBuildOutputPath(outputDir, rel);
    const to = resolveBuildOutputPath(outputDir, html);
    renameSync(from, to);
    recordRename(index, join(outputDir, html));
    try {
      rmdirSync(dirname(from));
    } catch (error) {
      // A public or host file sharing the old directory keeps its bytes.
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
    }
    log.info(`404 page -> dist/${html} (GitHub Pages)`);
  }

  // ── Post-processing: ONE document finalization pass ─────────
  // The head additions (View Transition opt-in, Speculation Rules, CSP meta)
  // compose into one read/transform/write pass per emitted document instead
  // of one full-tree pass per consumer (audit S5-04).
  const { finalizeHtmlDocuments, buildSpeculationRulesJson } = await import('./postprocess.ts');

  let speculationRulesJson: string | undefined;
  if (options.speculation) {
    const specOpts =
      typeof options.speculation !== 'object'
        ? {}
        : (options.speculation as Record<string, unknown>);
    // Only speculate on emitted static pages, including their locale copies.
    // Never publish the concrete params of a dynamic route in a shared head.
    const paths = new Set(prerenderTargets);
    const i18n = evidence.i18nOptions;
    if (i18n)
      for (const locale of i18n.locales) {
        if (locale === i18n.defaultLocale) continue;
        for (const path of prerenderTargets) {
          const copy = localePagePath(path, locale, i18n.locales);
          if (copy) paths.add(copy);
        }
      }
    speculationRulesJson = buildSpeculationRulesJson(
      specOpts,
      generatedPages
        .filter((file) => file.endsWith('.html') && basename(file) !== '404.html')
        .map((file) => routeFromRelativePath(relative(outputDir, file)))
        .filter((path) => paths.has(path))
        .map((path) => ({ path, type: 'page' })),
    );
    if (speculationRulesJson === '') speculationRulesJson = undefined;
  }

  const external = options.speculation === 'headers';
  if (external) {
    if (options.base && options.base !== '/')
      throw Error('Speculation headers require a root deployment');
    if (!speculationRulesJson) throw Error('Speculation headers require a static page');
    const [rules, headers] = SPECULATION_FILES;
    for (const name of SPECULATION_FILES) {
      if (
        phase1PublicFiles.some((file) => file.toLowerCase() === name) ||
        existsSync(resolveBuildOutputPath(outputDir, name))
      )
        throw Error(name + ' is reserved for speculation headers');
    }
    writeFileSync(resolveBuildOutputPath(outputDir, rules), speculationRulesJson, { flag: 'wx' });
    writeFileSync(resolveBuildOutputPath(outputDir, headers), SPECULATION_HEADERS, { flag: 'wx' });
    speculationRulesJson = undefined;
  }

  const cspPolicy = options.middleware?.csp?.policy;
  const publicFiles = [
    ...phase1PublicFiles,
    ...(external ? SPECULATION_FILES : []),
    ...generatedPages.map((page) => relative(outputDir, page)),
  ];
  const { viewTransitionStyle } = finalizeHtmlDocuments(outputDir, {
    publicFiles,
    ...(options.viewTransition === false
      ? {}
      : { viewTransition: { pages: generatedPages, base: options.base ?? '/' } }),
    ...(speculationRulesJson === undefined ? {} : { speculationRulesJson }),
    ...(cspPolicy === undefined
      ? {}
      : {
          csp: {
            policy: cspPolicy,
            reportOnly: options.middleware?.csp?.reportOnly || false,
            nonce: options.middleware?.csp?.nonce || false,
          },
        }),
  });
  if (speculationRulesJson !== undefined) log.info('Speculation Rules injected');
  if (cspPolicy !== undefined) log.info('CSP meta tag injected');

  // Publishing and pruning both use the inventory of files this run wrote.
  writeSsgOutputManifest(outputDir, generatedPages, viewTransitionStyle, external);

  // ── Build manifest (via ctx) ───────────────────────────────
  await evidence.onPrintBuildManifest?.(
    {
      root,
      outDir,
      phase: 3,
      headExtras: options.headExtras,
      budget: evidence.manifestBudget,
    },
    publicFiles,
  );

  return { staticNon200, warnings };
}
