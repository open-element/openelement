/**
 * The dev channel of the component stylesheet (alpha15 S lane S5-A, provider
 * port stage 2B).
 *
 * Production delivers the shadow utilities as a content-addressed client asset
 * (Phase 2) plus a declarative `<link>` in every DSD template. Dev has no
 * client build, so this plugin supplies the same three facts from the dev
 * server, through the same protocol and without any inline CSS or runtime DOM
 * write:
 *
 * 1. The sheet itself is served at the stable dev URL
 *    `<base>.openElement/<engine>-components.current.css`, compiled through
 *    the SELECTED provider's public API from the same candidate set the build
 *    uses (one engine, one candidate channel, one sheet).
 * 2. The generated dev SSR entry imports `virtual:open-element-style-links`;
 *    this plugin answers that import with the dev URL, so every DSD template
 *    of a component whose classes were admitted declares the resource.
 * 3. The client's shared sheet comes from the adapter module behind the
 *    provider's own component-sheet specifier: one `CSSStyleSheet` per realm
 *    held on `globalThis`, filled by `fetch` + `replace()`, carrying the
 *    protocol's readiness and identity keys. The object survives HMR
 *    re-evaluation, so an edit UPDATES the same sheet (every root holding it
 *    re-renders) instead of replacing the reference.
 *
 * HMR: a JSX module edit can change the admitted candidate set and a declared
 * theme source edit changes the theme layer. Both dirty the compile cache; the
 * watcher sends the sheet event only after registering the new candidates.
 *
 * PROVIDER SELECTION IS STATIC: the plan names one engine, the integration for
 * that engine is constructed here, and the other engine's package is never
 * imported by this dev server.
 */

import process from 'node:process';
import type { Plugin, ViteDevServer } from 'vite';
import { createLogger } from '@openelement/element/internal/logger';
import { collectShadowClassCandidates } from './internal/collect-shadow-candidates.ts';
import { STYLE_LINKS_VIRTUAL_ID } from './internal/element-style-links.ts';
import { islandStyleDeclarations } from './internal/island-style-declarations.ts';
import {
  devAuthoredIslandStyleUrls,
  devSheetAdapterModule,
  refreshDevSheet,
} from './internal/style-assets-dev.ts';
import { isJsxModuleId } from '@openelement/compiler';
import type { DevStyleSession } from './internal/dev-style-session.ts';
import { reportRecoveryFailure } from './internal/build-diagnostics.ts';
import { serverComponentAdmissionTags } from './internal/server-component-host.ts';
import {
  devIslandStyleFacts,
  generatedIslandHasClasses,
  islandSourceHasClassTokens,
} from './dev-style-island-facts.ts';
import type { OpenPluginState } from './plugin-config.ts';

const log = createLogger('router-vite:style-components-dev');

/** Module-graph id for the dev provider of `virtual:open-element-style-links`. */
export const DEV_STYLE_LINKS_MODULE_ID = '\0open-element-style-links-dev.js';

/**
 * The public dev URL of the served component stylesheet.
 *
 * Dev-only detail: the URL is ONE stable resource
 * (`…/<engine>-components.current.css`), not a versioned one. The DSD link is
 * baked into the served HTML when a page renders, and the client adapter is
 * served later; a version derived from the candidate set is sampled at both
 * moments and the set is not complete until the app's own shadow modules have
 * been transformed — so the two samples legitimately disagree and the client's
 * fail-closed resource check rejects its own server's link. Identity must be a
 * fact both halves can state, and in dev that fact is the one sheet the dev
 * server compiles. Freshness rides the other two seams instead: the response
 * is `no-store` (compiled per request), and a content-moving change
 * notifies the client adapter through a custom event, which refills
 * the same `CSSStyleSheet`. Production keeps its single content-addressed
 * asset — the dev URL is not part of the built contract.
 */
export function devComponentSheetUrl(base: string, engine: string, version = 'current'): string {
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  return `${cleanBase}.openElement/${engine}-components.${version}.css`;
}

export function devStyleComponentsPlugin(state: OpenPluginState, session: DevStyleSession): Plugin {
  let root = process.cwd();
  let base = '/';
  const styleLinksId = DEV_STYLE_LINKS_MODULE_ID;
  const adapterId = '\0oe-style-components-dev.js';
  const engine = (): string => session.current()?.provider.id ?? 'style';
  let cachedCss: { provider: unknown; candidatesKey: string; css: string } | undefined;
  const invalidateCssCache = (): void => {
    cachedCss = undefined;
  };
  const currentCss = async (): Promise<string> => {
    const provider = session.current()?.provider;
    if (provider === undefined) return '';
    // Registration is the transform's job, but a sheet request can arrive before
    // the module holding the declaring component has been transformed (a DSD
    // link is fetched as soon as the document parses). Answering from a partial
    // registry would serve an empty sheet under a URL the browser keeps — so a
    // declared SHADOW island with no registered tokens is registered here first,
    // through the SAME collector the watcher and the build use (one writer, no
    // second parser).
    //
    // The same pass also repairs the class-only shadow island's SCOPE (F16): the
    // dev transform registers that module's tokens with the site fact's root,
    // and the site fact states the root only for a module the declaration carrier
    // knows — so a TSX-only shadow island's utilities were registered LIGHT and
    // `allShadow()` below compiled nothing. Re-registering it here, with the
    // island scan's path tag as the declaration reader's fallback, puts the
    // tokens in the scope the component sheet compiles from. The collector is
    // authoritative per module, so this is a correction, not a duplicate fact.
    for (const facts of devIslandStyleFacts(root, state)) {
      if (facts.root === 'light') continue;
      await collectShadowClassCandidates({
        styleContext: state.ctx,
        root,
        project: state.compilerProject,
        workspaceRoot: state.workspaceRoot,
        componentModules: state.recipeModuleGraph?.resolve,
        viteResolver: state.resolveModule,
        modules: [{ path: facts.moduleId, tag: facts.tagName }],
        candidates: state.classCandidates,
      });
    }
    const candidates = state.classCandidates.allShadow();
    const candidatesKey = candidates.join('\n');
    if (
      cachedCss !== undefined &&
      cachedCss.provider === provider &&
      cachedCss.candidatesKey === candidatesKey
    ) {
      return cachedCss.css;
    }
    const css = await provider.compileComponents({
      // Every admitted candidate, matching the build's component sheet. A
      // light-root generated child can render inside a shadow tree, where the
      // document sheet cannot reach; the enclosing DSD's shared sheet must carry
      // its utilities too.
      candidates,
    });
    cachedCss = { provider, candidatesKey, css };
    return css;
  };
  /** A change that may move the admitted candidates or the theme layer. */
  const relevantChange = (file: string): boolean =>
    isJsxModuleId(file) ||
    file.endsWith('.css') ||
    (session.current()?.plan.theme ?? []).some((source) => file.endsWith(source));

  return {
    name: 'open:style-components-dev',
    apply: 'serve',
    enforce: 'pre',

    configResolved(config) {
      root = config.root ?? process.cwd();
      base = config.base ?? '/';
      session.setRoot(root);
    },

    async configureServer(server: ViteDevServer) {
      const resolved = await session.resolve();
      if (resolved === undefined) return;
      // The sheet's own endpoint: a direct `text/css` response, compiled per
      // request from the current candidate set. Registered before Vite's
      // internal middlewares, so neither the module graph nor the CSS plugin
      // ever sees this URL.
      server.middlewares.use(async (request, response, next) => {
        const url = request.url ?? '';
        const path = url.split('?', 1)[0];
        if (
          path === undefined ||
          !/\.openElement\/[a-z0-9-]+-components\.[^./]+\.css$/.test(path)
        ) {
          next();
          return;
        }
        try {
          const css = await currentCss();
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/css; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.end(css);
        } catch (error) {
          response.statusCode = 500;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(
            `[openElement] component stylesheet compile failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });
      log.info(
        `${engine()} component sheet served at ${devComponentSheetUrl(base, engine(), 'current')} ` +
          '(compiled by the engine’s own API, adopted as one shared CSSStyleSheet)',
      );
      // No module invalidation: each request compiles the latest candidates.
      const afterCandidatesMoved = (): void => {
        invalidateCssCache();
        refreshDevSheet(server);
      };
      // Await registration so an immediate refetch sees the edited candidates.
      const onFile = async (file: string): Promise<void> => {
        if (!relevantChange(file)) return;
        if (isJsxModuleId(file)) {
          // The compile is the same engine the transform runs (one module, not
          // the whole app).
          await collectShadowClassCandidates({
            styleContext: state.ctx,
            root,
            project: state.compilerProject,
            workspaceRoot: state.workspaceRoot,
            componentModules: state.recipeModuleGraph?.resolve,
            viteResolver: state.resolveModule,
            modules: [{ path: file }],
            candidates: state.classCandidates,
          });
        }
        afterCandidatesMoved();
      };
      /**
       * A watched file's deletion: the module left the graph, so its facts must
       * leave the registry too — otherwise the deleted component's classes keep
       * shipping in every subsequent sheet.
       */
      const onUnlink = (file: string): void => {
        if (!relevantChange(file)) return;
        state.classCandidates.remove(file);
        afterCandidatesMoved();
      };
      server.watcher.on('change', (file) => {
        void onFile(file).catch((error) => {
          reportRecoveryFailure(
            log,
            `${engine()} component sheet: re-registering ${file} failed — the served sheet ` +
              `keeps the previous facts`,
            error,
          );
        });
      });
      server.watcher.on('add', (file) => {
        void onFile(file).catch((error) => {
          reportRecoveryFailure(
            log,
            `${engine()} component sheet: registering ${file} failed — the served sheet ` +
              `keeps the previous facts`,
            error,
          );
        });
      });
      server.watcher.on('unlink', onUnlink);
    },

    resolveId(id) {
      // The style-links id is answered FIRST and WITHOUT a provider (F16). The
      // generated dev entry imports the production `STYLE_LINKS_VIRTUAL_ID`
      // unconditionally, and the build-path plugin answers it with an EMPTY list —
      // so a fixture with no style engine declared its sheets, got no URLs, and the
      // renderer failed closed on `OEIR_LEAF_MISSING_VALUE: styleLinks`. Requiring
      // a provider here is what let the empty answer win: an island's `styles`
      // declaration is authored regardless of which style engine, if any, is
      // configured.
      if (id === STYLE_LINKS_VIRTUAL_ID) return styleLinksId;
      const current = session.current();
      if (current === undefined) return null;
      // The sheet never enters Vite's module graph: it is served as a plain
      // `text/css` response (see the middleware above). A CSS-typed module id
      // would make Vite wrap the sheet in its dev style-injector, which writes
      // a <style> node at runtime — exactly what this lane forbids.
      if (id === current.provider.componentSheetSpecifier) return adapterId;
      return null;
    },

    load(id) {
      // No `session.current()` read here: the style-links module does NOT depend on
      // the configured style provider —
      // it answers "which declared sheets do these islands have", and an island's
      // `styles` declaration is authored regardless. Requiring a provider here made
      // every declared sheet vanish in a fixture with no style engine, and the
      // renderer then failed closed on `OEIR_LEAF_MISSING_VALUE: styleLinks` (F16).
      if (id === styleLinksId) {
        // M09-2e / #1803: a generated SHADOW island's declared sheets are
        // declared inside its DSD template. Dev has no emitted asset, so the
        // declaration rides the authored-CSS resource endpoint the class lane
        // already uses: the SAME compiler style-edge registry, the same Vite
        // CSS processing, a stable dev URL per edge. The renderer therefore
        // gets real URLs in dev instead of the explicit `null` it fails closed
        // on.
        // BOTH roots (F16). A shadow host's urls seed its own DSD template; a LIGHT
        // host's urls are needed here because a light child nested inside a shadow
        // tree cannot declare anything itself — its content lands in the ENCLOSING
        // template, which resolves the urls through this map. Filtering to shadow
        // was why a light-root generated island got no dev URL at all: no document
        // link, no adoption, unstyled in dev only (the build path delivered it).
        // P-1c (2026-11-21): a GENERATED shadow island's class tokens compile into
        // the one shared component sheet, and its DSD template must declare that
        // endpoint beside its authored assets. The class lane gets this for free
        // (its `static styles` and its utility fact both point at that sheet); the
        // generated lane has no class static, so the DECLARATION + the compiler's
        // static class tokens are the facts that say "this host needs it". Build
        // and dev must agree — a component styled in one and not the other is the
        // drift KR-4 forbids.
        //
        // The facts come from the carrier UNIONED with the island scan (F16). A
        // class-only shadow island declares no `styles`, so the carrier alone can
        // never name it: its tokens live in the shared component sheet and its DSD
        // template had no link parameter at all. The scan's inventory is the only
        // source that can name it, and the class tokens are the compiler's own
        // fact (the same `compileGeneratedElementIfAdmitted` the transform ran).
        //
        // Only when a style engine is CONFIGURED: with no provider there is no
        // shared component sheet at that URL, and publishing it put a URL in the
        // declared-sheet channel that nothing serves — measured as
        // `style-components.current.css` sitting where the fixture's own authored
        // edge should have been.
        const providerActive = session.current() !== undefined;
        const devIslandStyles: Array<readonly [string, readonly string[]]> = [];
        for (const facts of devIslandStyleFacts(root, state)) {
          const urls: string[] = [];
          if (facts.declaration !== undefined) {
            urls.push(...devAuthoredIslandStyleUrls(state.ctx, base, facts.declaration));
          }
          const hasClasses =
            facts.declaration === undefined
              ? islandSourceHasClassTokens(facts.moduleId, facts.tagName, state)
              : generatedIslandHasClasses(facts.moduleId, state);
          // A scan-only fact exists because the island is NOT in the carrier, and
          // its only possible URL is the shared component sheet. A LIGHT root's
          // classes are the DOCUMENT sheet's business — the component sheet is
          // compiled from the shadow view — so a light, styeless island has no
          // per-tag resource to publish (the build links nothing for it either).
          const componentSheet =
            hasClasses &&
            providerActive &&
            (facts.declaration !== undefined || facts.root !== 'light');
          if (componentSheet) urls.push(devComponentSheetUrl(base, engine()));
          if (urls.length === 0) continue;
          devIslandStyles.push([facts.tagName, [...new Set(urls)]]);
        }
        // A LIGHT-root island's content lands in the DOCUMENT, so its sheet is a
        // document resource — it belongs in the global list, not only in the
        // per-island map the DSD template reads (F16). Omitting it left a light card
        // unstyled in dev while the build path delivered it correctly.
        const documentSheetUrls: string[] = [
          ...(session.current() === undefined ? [] : [devComponentSheetUrl(base, engine())]),
          ...islandStyleDeclarations(state.ctx)
            .filter((declaration) => declaration.root === 'light')
            .flatMap((declaration) => devAuthoredIslandStyleUrls(state.ctx, base, declaration)),
        ];
        // The generated entry's own pageRuntime carries this same server tag
        // set for class-page expansion. Function-page output calls `__ssr`
        // directly, so the dev style-links module also has to seed the element
        // runtime with the descriptor's final admission set. Use the descriptor
        // rather than the raw Phase 1 scan so collisions and other descriptor
        // filtering match the registrations the entry actually emits.
        const ssrRenderableTags = serverComponentAdmissionTags(
          state.entryDescriptor?.staticComponents,
          state.entryDescriptor?.ssrAdmissionPlan.renderableTags,
        );
        const ssrAdmissionLines = [
          "import { __setSsrRenderableTags } from '@openelement/element/internal/server';",
          // Always write the current set, including []: the setter replaces the
          // process-global list, and an HMR rescan that removes every reachable
          // static tag must clear the previous descriptor's admission.
          `__setSsrRenderableTags(${JSON.stringify(ssrRenderableTags)});`,
        ];
        if (devIslandStyles.length === 0) {
          return [
            '// <generated by open:style-components-dev — dev sheet URLs; do not edit>',
            "import { __setRequestTimeStyleSheetUrls } from '@openelement/element/internal/server';",
            `__setRequestTimeStyleSheetUrls(${JSON.stringify(documentSheetUrls)});`,
            ...ssrAdmissionLines,
            '',
          ].join('\n');
        }
        return [
          '// <generated by open:style-components-dev — dev sheet URLs; do not edit>',
          "import { __setRequestTimeStyleSheetUrls } from '@openelement/element/internal/server';",
          `__setRequestTimeStyleSheetUrls(${JSON.stringify(documentSheetUrls)}, ${JSON.stringify(devIslandStyles)});`,
          ...ssrAdmissionLines,
          '',
        ].join('\n');
      }
      if (id === adapterId) {
        return devSheetAdapterModule({ url: devComponentSheetUrl(base, engine()) });
      }
      return null;
    },
  };
}
