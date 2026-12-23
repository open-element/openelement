/**
 * style-assets — the dev-server channel.
 */
import type { Plugin, ViteDevServer } from 'vite';
import { buildStyles, type BuildStyleState } from './build-styles.ts';
import { registerStyleEdges } from './style-requests.ts';
import {
  STYLE_SHEET_LIVE,
  STYLE_SHEET_READY,
  STYLE_SHEET_URL,
} from '@openelement/protocol/style-sheet';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import {
  HASH_SLICE,
  styleAssetGraphId,
  styleAssetHash,
  styleAssetRegistryKey,
  urlOnlySheetAdapterModule,
} from './style-assets-identity.ts';
import { loadStyleRequest, scopeEdgeCss, styleEdgeResolveId } from './style-assets-edge.ts';
import { islandStyleScopeTag, type IslandStyleDeclaration } from './island-style-declarations.ts';

/**
 * The dev resource URL of one authored style edge (alpha15 S lane, S-C1.3).
 *
 * Dev has no emitted asset, so the edge's own endpoint takes its place: a
 * framework-controlled path under the dev server's `.openElement` namespace,
 * carrying the CONFIGURED base (a non-root base keeps working — the URL is
 * what the SSR link and the adapter both use) and an opaque digest of the
 * registry key (the authored path is never exposed, and the scope identity —
 * which rides that key — cannot collide with another edge's).
 *
 * No version segment: the endpoint owns its response and serves fresh bytes
 * per request (`no-store`), and the sheet object is the live copy an edit
 * re-fills (see {@linkcode devSheetAdapterModule}). A versioned URL would
 * additionally churn the declared link's href, which the claim's expected
 * resource set is built from.
 */
export function devAuthoredStyleUrl(base: string, registryKey: string): string {
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  return `${cleanBase}.openElement/authored-css.${devStyleDigest(registryKey)}.css`;
}

/** The opaque, deterministic resource id of one style edge. */
export function devStyleDigest(registryKey: string): string {
  return styleAssetHash(registryKey).slice(0, HASH_SLICE + 4);
}

/** The dev resource path suffix the dev server's middleware answers. */
const DEV_AUTHORED_STYLE_PATH = /(?:^|\/)\.openElement\/authored-css\.([0-9a-f]{16})\.css$/;

/** The digest a request path names, or undefined for a foreign path. */
export function devAuthoredStyleDigestOfPath(path: string): string | undefined {
  return DEV_AUTHORED_STYLE_PATH.exec(path)?.[1];
}

// Authored sheets use their opaque digest. The provider owns one component
// sheet per dev server. Neither event exposes a file path or a Vite module URL.
function sheetEvent(identity = 'components'): string {
  return `oe:sheet:${identity}`;
}

export function refreshDevSheet(server: ViteDevServer, identity?: string): void {
  server.environments.client.hot.send({ type: 'custom', event: sheetEvent(identity) });
}

/** Refill the adopted sheet in place, including after a module re-evaluation. */
export function devSheetAdapterModule({
  url,
  identity,
}: {
  url: string;
  identity?: string;
}): string {
  const live = identity ? `sheet['${STYLE_SHEET_LIVE}'] = true;` : '';
  return `const sheetUrl = ${JSON.stringify(url)};
const sheetId = ${JSON.stringify(identity ?? 'components')};
const holder = (globalThis.__openElementDevStyleSheets ??= new Map());
let entry = holder.get(sheetId);
if (!entry) {
  entry = { sheet: new CSSStyleSheet(), revision: 0 };
  holder.set(sheetId, entry);
}
const sheet = entry.sheet;
sheet['${STYLE_SHEET_URL}'] = sheetUrl;
${live}
function refresh() {
  const revision = ++entry.revision;
  const ready = fetch(sheetUrl, { headers: { accept: 'text/css,*/*;q=0.1' } })
    .then(response => {
      if (!response.ok) throw new Error('[openElement] dev style sheet request failed with ' + response.status + ': ' + sheetUrl);
      return response.text();
    })
    .then(css => revision === entry.revision ? sheet.replace(css) : undefined);
  // Keep the rejection observable to consumers waiting on the sheet.
  void ready.catch(() => {});
  sheet['${STYLE_SHEET_READY}'] = ready;
}
refresh();
if (import.meta.hot) {
  const event = ${JSON.stringify(sheetEvent(identity))};
  import.meta.hot.on(event, refresh);
  import.meta.hot.dispose(() => import.meta.hot.off(event, refresh));
}
export default sheet;
`;
}

/**
 * The registry KEYS of one generated island's declared sheets — the ONE
 * derivation of a declared edge's identity on the dev channel (F16).
 *
 * Registers the edges in the same context the dev resource readers
 * use. The load-bearing reason this is a shared helper: a declared `<link>`'s
 * URL ({@linkcode devAuthoredIslandStyleUrls}) and the live sheet's graph id
 * ({@linkcode devAuthoredIslandStyleGraphIds}) are two delivery forms of ONE
 * edge, so they must be the same key loop. Deriving the key twice was how an
 * href and an adapter module could name different edges.
 */
export function devAuthoredIslandStyleKeys(
  styleContext: object,
  declaration: IslandStyleDeclaration,
): readonly string[] {
  return registerStyleEdges(
    styleContext,
    declaration.moduleId,
    declaration.specifiers,
    islandStyleScopeTag(declaration),
  ).map((request) => request.moduleId);
}

/**
 * The dev URLs of one generated island's declared sheets, recorded in the
 * digest index the dev endpoint reads, so a shadow island's DSD `<link>`
 * resolves in dev exactly as it does in a build.
 */
export function devAuthoredIslandStyleUrls(
  styleContext: object,
  base: string,
  declaration: IslandStyleDeclaration,
): readonly string[] {
  return devAuthoredIslandStyleKeys(styleContext, declaration).map((key) => {
    buildStyles(styleContext).devResourceEdges.set(devStyleDigest(key), key);
    return devAuthoredStyleUrl(base, key);
  });
}

/**
 * The dev graph ids of one generated island's declared sheets (F16): the
 * adapter modules the dev client entry imports to hold each edge's LIVE sheet
 * object (the one an HMR edit re-fills). Same key loop as the URLs above, so
 * the live sheet and the declarative `<link>` can never disagree about which
 * edge they deliver.
 */
export function devAuthoredIslandStyleGraphIds(
  styleContext: object,
  declaration: IslandStyleDeclaration,
): readonly string[] {
  return devAuthoredIslandStyleKeys(styleContext, declaration).map(styleAssetGraphId);
}

export function devStyleAssetPlugin(styleContext: object): Plugin {
  let base = '/';
  // A restart can configure a replacement before the old server stops serving.
  // Each Vite environment and HTTP middleware keeps the styles it received.
  const sessions = new WeakMap<object, { styles: BuildStyleState; base: string }>();
  const sessionFor = (environment?: object) =>
    (environment === undefined ? undefined : sessions.get(environment)) ?? {
      styles: buildStyles(styleContext),
      base,
    };
  return {
    name: 'open:style-assets-dev',
    apply: 'serve',
    enforce: 'pre',
    configResolved(config) {
      base = config.base ?? '/';
    },
    // A style-asset GRAPH id (`\0oe-style-asset:<b64>.js`) is resolved to itself
    // so the `load` below can answer it — the same arm the client build's plugin
    // carries. Dev is a DIFFERENT plugin instance and had only the `.css`-edge
    // arm: the generated dev entry imports the live sheet's graph id directly
    // (the F16 dev live-sheet channel), and without this arm that import is an
    // unresolvable bare specifier. The id is a module-graph id in BOTH halves,
    // so the answer belongs in the dev plugin's resolve/load hooks — not in a
    // dev-server middleware.
    resolveId(source: string, importer?: string) {
      if (styleAssetRegistryKey(source) !== undefined) return source;
      return styleEdgeResolveId(sessionFor(this.environment).styles, source, importer);
    },
    load(id) {
      const session = sessionFor(this.environment);
      const request = loadStyleRequest(session.styles, id);
      if (!request) return null;
      const registryKey = request.moduleId;
      const url = devAuthoredStyleUrl(session.base, registryKey);
      const digest = devStyleDigest(registryKey);
      // The index is written by both halves: the server half registers it
      // while rendering (before any client can request the URL the markup
      // declares), the client half on the adapter's own load.
      session.styles.devResourceEdges.set(digest, registryKey);
      const environmentName = (this as { environment?: { name?: string } }).environment?.name;
      if (environmentName !== 'client') {
        return urlOnlySheetAdapterModule(url, [
          '// Server half of the dev style edge protocol: the sheet is declared by',
          '// the dev resource endpoint this URL names, so the DSD template and the',
          '// document head carry a parser-visible `<link>` and no inline CSS.',
        ]);
      }
      return devSheetAdapterModule({ url, identity: digest });
    },
    configureServer(server: ViteDevServer) {
      const styles = buildStyles(styleContext);
      for (const environment of Object.values(server.environments)) {
        sessions.set(environment, { styles, base });
      }
      // The resource's own endpoint. Registered before Vite's internal
      // middlewares, so neither the module graph nor Vite's CSS plugin ever
      // sees this URL — the response is a stylesheet, never a module and never
      // a style-injecting script.
      server.middlewares.use(async (request, response, next) => {
        const path = (request.url ?? '').split('?', 1)[0];
        if (path === undefined) {
          next();
          return;
        }
        const digest = devAuthoredStyleDigestOfPath(path);
        if (digest === undefined) {
          next();
          return;
        }
        const registryKey = styles.devResourceEdges.get(digest);
        const edge = registryKey === undefined ? undefined : styles.requests.get(registryKey);
        if (edge === undefined) {
          response.statusCode = 404;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(
            '[openElement] unknown dev style resource — every authored edge is ' +
              'registered from its declaration before the resource is requested',
          );
          return;
        }
        try {
          // Use the documented CSS string export. Keep the client file-access
          // boundary even though Vite evaluates the module on the server.
          const { isFileLoadingAllowed } = await import('vite');
          if (!isFileLoadingAllowed(server.config, edge.file)) {
            response.statusCode = 403;
            response.end('Forbidden stylesheet');
            return;
          }
          const { default: text } = await server.ssrLoadModule(`${edge.file}?inline`);
          if (typeof text !== 'string') {
            throw buildError(
              ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
              `Expected a CSS string from ${edge.file}?inline`,
            );
          }
          const css = scopeEdgeCss(edge, text);
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/css; charset=utf-8');
          // The endpoint owns its response and the sheet is the live copy an
          // edit re-fills: the browser must never serve a stale sheet.
          response.setHeader('Cache-Control', 'no-store');
          response.end(css);
        } catch (error) {
          response.statusCode = 500;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(
            `[openElement] dev style resource failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });
    },
  };
}
