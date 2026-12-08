/**
 * @openelement/router — open:mdx plugin.
 *
 * MDX/static content is lowered to a compiled page program at build time —
 * there is no runtime VNode path: a `.mdx` module resolves to a
 * virtual `.tsx` module carrying an `@element(...)` class whose render() holds
 * the page markup as a fully static compiled template, then runs through the
 * standard open:core compiled-element transform.
 *
 * The MDX contract is the STATIC MARKDOWN subset (headings, paragraphs,
 * emphasis/strong/delete, links, images, lists, code, blockquotes, hr):
 * raw HTML blocks, JSX expressions, ESM import/export and component usage
 * inside .mdx fail closed with a source-located build error. Interactive
 * content moves into compiled elements composed by the page.
 *
 * `marked` is an OPTIONAL peer of @openelement/router: only consumers with
 * `.mdx` routes need it. The lowering module (plugin-mdx-lower.ts) imports
 * `marked` at top level, so it is loaded lazily on the first `.mdx` transform
 * — consumers without MDX pages never resolve the package, and an MDX page
 * without `marked` installed fails closed with install guidance.
 */

import { readFile } from 'node:fs/promises';
import type { Plugin, ViteDevServer } from 'vite';
import { buildError, MdxErrorCode } from '../internal/error-codes.ts';
import { publishMdxScanLowering } from './plugin-mdx-scan-hook.ts';

/** Options for the `.mdx` route plugin ({@linkcode mdxPlugin}). */
export interface OpenMdxPluginOptions {
  /**
   * Routes directory (as configured in openElement()). The compiled page tag
   * derives from the route-file-relative path so the generated entry's
   * path-derived registration tag matches the program tag.
   */
  routesDir?: string;
}

const VIRTUAL_PREFIX = '\0open-mdx:';
const VIRTUAL_SUFFIX = '.tsx';

type LowerModule = typeof import('./plugin-mdx-lower.ts');

let lowerPromise: Promise<LowerModule> | undefined;

/** The optional-peer diagnostic (the one place that names `marked`). */
function lowerLoadError(cause: unknown): unknown {
  if (cause instanceof Error && /marked/.test(cause.message)) {
    return buildError(
      MdxErrorCode.OPTIONAL_PEER_MISSING,
      '[openElement] MDX routes require the optional peer dependency "marked" ' +
        '(declared by @openelement/router). Install it into your app: ' +
        '`npm install --save-dev marked` (or add "marked" to your dependencies).',
      { cause },
    );
  }
  return cause;
}

/**
 * The ONE loader for the lowering module. Single-flight, and the single owner
 * of the optional-peer diagnostic: a graph that never meets an `.mdx` route
 * must never resolve this module — or the `marked` peer it imports at top
 * level. The declared-tag scan reaches the lowering through the slot this
 * plugin publishes (plugin-mdx-scan-hook.ts), so no config-load path can pull
 * the peer into a marked-less app, and the bundled ./vite entry never gains
 * the in-package dynamic import that makes rolldown ship a chunk-loading
 * runtime (both measured 2026-11-24 in gate:packed's starter leg).
 *
 * A REJECTED load is not cached (audit RK-07). It is a fact about one attempt —
 * the peer is not installed yet, or the loader failed transiently — not about
 * the plugin instance. Caching the rejection poisoned every later `.mdx`
 * transform and the declared-tag scan for the rest of the process: installing
 * `marked` (or fixing whatever made the import fail) could never recover
 * without a process restart. The cache slot clears itself before the mapped
 * error surfaces, so the next request retries the import.
 */
function loadLower(): Promise<LowerModule> {
  lowerPromise ??= import('./plugin-mdx-lower.ts').catch((cause: unknown) => {
    lowerPromise = undefined;
    throw lowerLoadError(cause);
  });
  return lowerPromise;
}

/** Vite plugin compiling `.mdx` route files into compiled page modules. */
export function mdxPlugin(options: OpenMdxPluginOptions = {}): Plugin {
  /**
   * The project root Vite RESOLVED for this run (`configResolved`'s
   * `config.root`), captured here so the route-relative tag derives from the
   * project and never from `process.cwd()`. A host may legitimately keep its
   * cwd outside the project (a child dev server, a tool that never chdirs);
   * anchoring there lowered a nested route under its basename tag while the
   * generated entry registered the path-derived one — a request-time 500.
   *
   * This is deliberately NOT a public option: the plugin runs inside Vite, so
   * the lifecycle already owns the fact, and both real registrations
   * (`vite/plugin.ts` and the SSG build's inline plugin list) resolve a config.
   * A test or host that invokes the transform without config resolution still
   * fails closed in the lowering when it needs the anchor.
   */
  let projectRoot: string | undefined;
  /** The Vite command of the resolved config (`closeBundle`'s release rule). */
  let command: 'build' | 'serve' = 'build';
  /** This composition's active slot registration revocation. */
  let revokeScanLowering: (() => void) | undefined;
  /**
   * The last dev server this instance served. A Vite restart reuses the plugin
   * instance and runs the replacement server's `configureServer` BEFORE the
   * outgoing server's `closeBundle`, so the close path must attribute itself to
   * the right server (the plugin-watch restart rule).
   */
  let lastDevServer: ViteDevServer | undefined;
  /**
   * The Vite ENVIRONMENTS belonging to {@linkcode lastDevServer}. The
   * `closeBundle` hook runs once per closing environment and its plugin context
   * names that environment (`this.environment`), so environment identity is the
   * exact server attribution — see `closeBundle`. It is the one attribution
   * that works for a watch-disabled dev server, whose `NoopWatcher` exposes no
   * boolean `closed` flag (audit RK-07).
   */
  let lastDevEnvironments: ReadonlySet<object> | undefined;

  // This plugin is the ONE publisher of the lowering slot: composing it is the
  // build's statement that MDX routes exist, and the declared-tag scan lowers
  // its `.mdx` rows through this slot instead of a static edge (the edge would
  // put the in-package dynamic import on the bundled ./vite graph and make
  // rolldown ship its chunk runtime — measured 2026-11-24). A build without
  // this plugin leaves the slot empty and the scan reports its `.mdx` rows,
  // never resolving `marked`.
  //
  // The registration is OWNER-KEYED and revocable (audit RK-07): it is
  // published by the composition whose scan is about to run, and released only
  // for an attributed dev-server close. Publishing at factory-call time would
  // let the LAST CREATED plugin win even while an earlier composition runs; the
  // first-wins cell it replaced let the FIRST created plugin win forever.
  //
  // TWO publish points, both this owner's: `configResolved` is the initial arm
  // (it runs once per resolved config), and `buildStart` re-arms for every
  // scanning pass. A Vite build runs `configResolved` once but a `buildStart`
  // for EVERY pass — each `build --watch` rebuild and every environment of a
  // multi-environment build — and a build close must never release the
  // registration, or the second pass would scan with an empty slot, report
  // `OE_DECLARED_TAG_MDX_PLUGIN_NOT_COMPOSED` and drop its `.mdx` declared tags
  // (audit RK-07 D1).
  const publishScanLowering = (): void => {
    revokeScanLowering?.();
    revokeScanLowering = publishMdxScanLowering(plugin, async (source, file, routesDir) => {
      const { mdxToCompiledPageSource } = await loadLower();
      return mdxToCompiledPageSource(source, file, routesDir ?? options.routesDir, projectRoot);
    });
  };

  const plugin: Plugin = {
    name: 'open:mdx',
    enforce: 'pre',

    /**
     * Re-arm the registration for the scanning pass that is about to run
     * (audit RK-07 D1). This hook runs before the declared-tag scan of the SAME
     * pass — the plugin order contract is that `open:mdx` precedes `open:core`
     * in every composition (`vite/plugin.ts`, the SSG build's inline list) —
     * and it runs again on every `build --watch` rebuild and for every
     * environment of a multi-environment build, where `configResolved` does
     * not. Publishing is synchronous, so a host whose `buildStart` hooks are
     * invoked in parallel (Vite dev) still sees the slot armed.
     */
    buildStart() {
      publishScanLowering();
    },

    configResolved(config) {
      // The ONLY writer of this plugin's root: Vite's resolved config root.
      projectRoot = config.root;
      command = config.command;
      // Initial arm for the pass(es) this resolved config will run; a
      // re-resolution (Vite restart, a second composition) replaces the
      // registration, and the old revocation is identity-checked and cannot
      // clear the new one.
      publishScanLowering();
    },

    configureServer(server: ViteDevServer) {
      lastDevServer = server;
      // The server's close identity: `closeBundle` runs per closing environment,
      // and only the environments recorded here belong to the LAST server.
      lastDevEnvironments = new Set<object>(Object.values(server.environments));
    },

    closeBundle() {
      // A BUILD close never releases the registration (audit RK-07 D1): Vite
      // runs one `configResolved` but a `buildStart` for every pass, so a
      // `build --watch` rebuild and every environment of a multi-environment
      // build would otherwise scan with an empty slot after the previous pass
      // closed. The next pass's `buildStart` re-arms, and the next composition's
      // own publish replaces the registration.
      if (command !== 'serve') return;
      // A DEV server's release is attributed to the LAST server this instance
      // served, so a restart's outgoing close cannot revoke the registration the
      // replacement just published (its `configResolved`/`configureServer` ran
      // before this hook).
      //
      // Attribution is by ENVIRONMENT IDENTITY first (audit RK-07): Vite calls
      // this hook once per environment of the server being closed, and the
      // hook's plugin context names it (`this.environment`). That is the only
      // exact attribution for a watch-disabled dev server: Vite's `NoopWatcher`
      // (`server.watch: null`) exposes no boolean `closed`, and after a restart
      // BOTH the outgoing and the replacement server carry that shape — reading
      // the missing flag as "not closed" returned before every revocation, so a
      // closed watch-disabled server kept the active lowering (and a later scan
      // lowered `.mdx` through that closed composition's captured root). An
      // outgoing restart server's environments are not in this set, so its
      // close is skipped.
      //
      // The watcher flag stays as the fallback for a caller that drives the
      // hook without a Vite plugin context (a host, a test): a chokidar watcher
      // that is provably open is a superseded close; a watcher with no boolean
      // flag cannot prove anything, so the close is treated as attributable and
      // released conservatively — the same conservative fallback the core
      // plugin applies to a flag-less watcher (`plugin-watch.ts`).
      const closingEnvironment = (this as { environment?: object } | undefined)?.environment;
      if (lastDevServer !== undefined) {
        if (closingEnvironment !== undefined && lastDevEnvironments !== undefined) {
          if (!lastDevEnvironments.has(closingEnvironment)) return;
        } else {
          const closed = (lastDevServer.watcher as unknown as { closed?: unknown }).closed;
          if (typeof closed === 'boolean' && closed !== true) return;
        }
        lastDevServer = undefined;
        lastDevEnvironments = undefined;
      }
      revokeScanLowering?.();
      revokeScanLowering = undefined;
    },

    async resolveId(id, importer) {
      if (!id.endsWith('.mdx')) return null;
      // Resolve to the real file first, then remap to a virtual .tsx module so
      // the compiled-element transform (and oxc's TS stripping) apply.
      const resolved = await this.resolve(id, importer, { skipSelf: true });
      if (!resolved) return null;
      return `${VIRTUAL_PREFIX}${resolved.id}${VIRTUAL_SUFFIX}`;
    },

    async load(id) {
      if (!id.startsWith(VIRTUAL_PREFIX) || !id.endsWith(VIRTUAL_SUFFIX)) return null;
      const filePath = id.slice(VIRTUAL_PREFIX.length, -VIRTUAL_SUFFIX.length);
      try {
        return await readFile(filePath, 'utf8');
      } catch {
        throw buildError(
          MdxErrorCode.PAGE_UNREADABLE,
          `[openElement] Unable to read MDX page: ${filePath}`,
        );
      }
    },

    async transform(code, id) {
      if (!id.startsWith(VIRTUAL_PREFIX) || !id.endsWith(VIRTUAL_SUFFIX)) return null;
      const filePath = id.slice(VIRTUAL_PREFIX.length, -VIRTUAL_SUFFIX.length);
      const { mdxToCompiledPageSource } = await loadLower();
      const tsx = mdxToCompiledPageSource(code, filePath, options.routesDir, projectRoot);
      // Hand the compiled page module source to the standard pipeline: the
      // open:core transform hook compiles it (id ends in .tsx and carries a
      // real @element decorator application).
      return { code: tsx };
    },
  };
  return plugin;
}
