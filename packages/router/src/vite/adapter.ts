import type { Plugin } from 'vite';
import type { PageHead } from '../authoring-page.ts';
import type { RouteHeadContext } from '../internal/adapter-head.ts';
import { buildError } from '../internal/error-codes.ts';

export type { RouteHeadContext } from '../internal/adapter-head.ts';

/**
 * Build/dev context supplied to an application adapter.
 *
 * `addWatchFile(path)` declares a REAL user source file or directory (e.g. a
 * content collection directory) that the adapter reads to produce its virtual
 * routes. Do NOT pass adapter-generated route artifacts here: those are build
 * outputs, and treating them as user source edits would self-trigger HMR loops.
 */
export interface AdapterContext {
  readonly root: string;
  readonly base: string;
  readonly command: 'serve' | 'build';
  addWatchFile(path: string): void;
}

/**
 * A route whose source module is supplied by an adapter.
 *
 * `moduleId` must be a Vite-resolvable module id: a `virtual:...` id served by
 * one of the adapter's `vitePlugins()` (`resolveId`/`load`), an absolute file
 * path (optionally with a `?query`), or an absolute path to a generated `.tsx`
 * module outside `routesDir` that the adapter's Vite plugin serves or Vite can
 * read from disk. `type` defaults to `'page'`; `type: 'page'` modules receive
 * the direct page/form lowering just like filesystem `.tsx` pages.
 */
export interface VirtualRouteDecl {
  readonly path: string;
  readonly moduleId: string;
  readonly type?: 'page' | 'api';
}

/** Immutable measurements of the completed production build. */
export interface BuildLedger {
  readonly version: 1;
  /**
   * Per-page measurements. `domNodes` counts every visited parse5 node in the
   * parsed HTML document: document root, element nodes, text/comment nodes and
   * template content fragments (not just element tags).
   *
   * - `javascriptBytes` / `javascriptGzipBytes`: the initial HTML-declared
   *   module graph — external module scripts, inline module script code and
   *   `<link rel="modulepreload" href>` roots, each followed through its static
   *   import closure (every URL counted once). Same-origin URLs are resolved
   *   against the build's `base` prefix (`/sub/` or an absolute base) before
   *   the output-directory lookup, so deployments under a sub-path measure
   *   the same graph as root deployments.
   * - `reachableJavascriptBytes`: the initial graph plus every dynamic-import
   *   target reachable from it (the lazy closure; no gzip counterpart).
   * - `unresolvedScripts`: graph edges the ledger could not measure — missing
   *   files, external or bare specifiers, unparseable modules, and non-literal
   *   dynamic imports (`<url> (dynamic import)`).
   */
  readonly pages: readonly {
    readonly path: string;
    readonly htmlBytes: number;
    readonly htmlGzipBytes: number;
    readonly domNodes: number;
    readonly javascriptBytes: number;
    readonly javascriptGzipBytes: number;
    readonly reachableJavascriptBytes: number;
    readonly unresolvedScripts: readonly string[];
  }[];
  readonly assets: readonly {
    readonly path: string;
    readonly bytes: number;
    readonly gzipBytes: number;
  }[];
}

/** Event delivered to `OpenElementAdapter.onFileChange` in the dev server. */
export interface AdapterFileChangeEvent {
  /** Absolute path of the changed file that was registered via `ctx.addWatchFile`. */
  readonly file: string;
  readonly event: 'add' | 'change' | 'unlink';
  /**
   * Adapter-supplied invalidation callback: call it to drop the adapter's own
   * cached content/routes before the next request re-runs `virtualRoutes` or
   * loads virtual route modules.
   */
  readonly invalidate: () => void;
}

/**
 * Optional return value from `OpenElementAdapter.onFileChange`.
 * Defaults when omitted: `{ invalidate: true, restart: false }`.
 */
export interface AdapterFileChangeResult {
  /** Default true: invalidate Vite SSR modules of the adapter's virtual routes. */
  readonly invalidate?: boolean;
  /** Default false: force a full dev-server restart (route-table changes always restart). */
  readonly restart?: boolean;
}

/**
 * Public extension contract for Router adapters (Beta 3 spec 05).
 *
 * Lifecycle and ordering contract:
 * - Adapters run in `orderAdapters` order (`pre` → declaration order → `post`,
 *   rejecting duplicate or empty names).
 * - `virtualRoutes` runs during Phase 1 route discovery and on dev rescans.
 * - `transformHead` runs per page render (dev SSR and SSG) inside the Document
 *   seam, chained in `orderAdapters` order; throwing fails the request/build.
 * - `onBuildComplete` runs AFTER Vite client/SSR bundling and post-processing
 *   have written all outputs to `outDir`, receives the final frozen read-only
 *   `BuildLedger` for the real `outDir` on disk, and may add post-build files
 *   (e.g. Pagefind) — pre-existing build outputs must remain byte-identical.
 *   Pagefind-style generation may also live in Vite `writeBundle`/`closeBundle`.
 *   Any exception fails the build.
 * - Dev HMR / file dependencies: every real source path passed to
 *   `ctx.addWatchFile` is added to Vite's `server.watcher`. On `add`/`change`/
 *   `unlink` of such a file, Router calls `onFileChange` (if present) with an
 *   `invalidate` callback and, unless `{ invalidate: false }` is returned,
 *   invalidates Vite's SSR module instances for the adapter's virtual routes so
 *   the next SSR request re-executes without a full server restart. A full
 *   `server.restart()` only happens when `onFileChange` returns
 *   `{ restart: true }` or when re-running `virtualRoutes` changes the route
 *   table (`path`/`moduleId`/`type`). Adapter-generated route artifacts never
 *   trigger self-restarts.
 */
export interface OpenElementAdapter {
  readonly name: string;
  readonly enforce?: 'pre' | 'post';
  vitePlugins?(): Plugin[];
  virtualRoutes?(
    ctx: AdapterContext,
  ): Promise<readonly VirtualRouteDecl[]> | readonly VirtualRouteDecl[];
  staticPaths?(
    routePath: string,
    ctx: AdapterContext,
  ): Promise<readonly Record<string, string>[]> | readonly Record<string, string>[];
  transformHead?(head: PageHead, ctx: RouteHeadContext): PageHead;
  onBuildComplete?(ledger: BuildLedger, outDir: string): Promise<void> | void;
  onFileChange?(
    event: AdapterFileChangeEvent,
  ): void | AdapterFileChangeResult | Promise<void | AdapterFileChangeResult>;
}

/** Validate identities once and retain declaration order within each group. */
export function orderAdapters(adapters: readonly OpenElementAdapter[] = []): OpenElementAdapter[] {
  const seen = new Set<string>();
  for (const adapter of adapters) {
    if (
      !adapter ||
      typeof adapter.name !== 'string' ||
      !adapter.name.trim() ||
      seen.has(adapter.name)
    ) {
      throw buildError(
        'OE_ADAPTER_INVALID',
        `[openElement] Duplicate or empty OpenElement adapter name: ${adapter?.name}`,
      );
    }
    seen.add(adapter.name);
  }
  return [
    ...adapters.filter((adapter) => adapter.enforce === 'pre'),
    ...adapters.filter((adapter) => adapter.enforce === undefined),
    ...adapters.filter((adapter) => adapter.enforce === 'post'),
  ];
}
