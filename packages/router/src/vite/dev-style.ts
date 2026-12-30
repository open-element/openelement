/**
 * Development delivery of the first-party Tailwind 4 style entry.
 *
 * Dev must deliver the COMPILED stylesheet: an authored `@theme` block is an
 * unknown at-rule to the browser, and the role aliases seated on it stay empty
 * until the entry passes through the engine's compile (#1582). The same entry
 * the client build compiles ({@linkcode renderTailwindEntry}) is served at the
 * contract URL `/.openElement/tailwind.css` and linked from the document head
 * through the framework's one structured stylesheet channel, so dev and build
 * deliver one compiled fact. The peer's hooks are proxied rather than mounted,
 * because `@tailwindcss/vite` is an optional peer resolved lazily and Vite 8
 * flattens user plugins before the `config` hook runs (verified against
 * vite 8.1.6).
 *
 * Without a style plan the plugin loads no peer and contributes no links.
 *
 * HMR: the peer registers every scanned/loaded file as a watch file, so a
 * `theme.css` edit reaches the browser as a Vite `css-update` for the served
 * entry, and the client re-requests the link with a `?t=` stamp so Vite serves
 * the fresh stylesheet.
 */

import process from 'node:process';
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import { invalidateEnvironmentModules } from './internal/module-graph-invalidation.ts';
import { createLogger } from '@openelement/element/internal/logger';
import {
  renderTailwindEntry,
  tailwindEntryModuleId,
  tailwindEntryUrl,
  tailwindPlugins,
} from './tailwind.ts';
import { setFrameworkStylesheets, type OpenPluginState } from './plugin-config.ts';
import { RESOLVED_ENTRY_ID } from './plugin-virtual-modules.ts';
import { syncEntryDescriptor } from './plugin-entry.ts';
import { stylePlanForApp, type ResolvedStyleSelection } from './internal/style-plan.ts';
import type { DevStyleSession } from './internal/dev-style-session.ts';

const log = createLogger('router-vite:style-dev');

/** Drop the cached virtual entry module so the next request re-evaluates it. */
function invalidateEntryModule(server: ViteDevServer): void {
  invalidateEnvironmentModules(server, { ids: [RESOLVED_ENTRY_ID] });
}

/** The peer's plugin hooks this wrapper proxies. */
type ProxiedHook = 'configResolved' | 'configureServer' | 'transform' | 'hotUpdate';

/**
 * The peer plugins that apply to the dev command. Without this filter the
 * build variant's transform would run in dev too, minifying the served sheet
 * and registering duplicate watch files.
 */
function applicablePlugins(plugins: readonly Plugin[], mode: string): Plugin[] {
  const env = { command: 'serve' as const, mode };
  return plugins.filter((plugin) => {
    if (!plugin.apply) return true;
    if (typeof plugin.apply === 'function') {
      return plugin.apply({ mode } as never, env);
    }
    return plugin.apply === 'serve';
  });
}

/**
 * Call one peer hook, preserving the peer's own plugin order: a hook that
 * returns nothing is skipped rather than treated as "no transform", so a later
 * peer plugin's result wins.
 */
async function callPeerHook(
  plugins: readonly Plugin[],
  hook: ProxiedHook,
  context: unknown,
  args: unknown[],
): Promise<unknown> {
  let result: unknown;
  for (const plugin of plugins) {
    const candidate: unknown = plugin[hook];
    if (candidate === null || candidate === undefined) continue;
    const fn =
      typeof candidate === 'function'
        ? candidate
        : typeof candidate === 'object' && 'handler' in candidate
          ? (candidate as { handler: unknown }).handler
          : undefined;
    if (typeof fn !== 'function') continue;
    const value = await (fn as (this: unknown, ...hookArgs: unknown[]) => unknown).apply(
      context,
      args,
    );
    if (value !== undefined) result = value;
  }
  return result;
}

/**
 * The dev pipeline's half of the style entry. Always present in the plugin
 * list (the list is fixed at `openElement()` call time while the declaration
 * may live in the application's `openElement()` options, and a package requirement is only
 * visible after the manifest scan), and inert until the resolved PLAN exists —
 * so a style-less app pays one plan read and nothing else, and no engine's
 * package is ever loaded.
 */
export function devStylePlugin(state: OpenPluginState, session: DevStyleSession): Plugin {
  let peer: Plugin[] | undefined;
  let entryRoot: string | undefined;
  let entryOptions: ResolvedStyleSelection | undefined;
  let resolvedConfig: ResolvedConfig | undefined;
  const loadPeer = async (mode: string): Promise<Plugin[]> =>
    (peer ??= applicablePlugins(await tailwindPlugins(), mode));

  return {
    name: 'open:style-dev',
    apply: 'serve',
    // The peer's dev half is `enforce: 'pre'` and compiles the CSS before
    // Vite's own css plugin reads it; the wrapper takes the same seat.
    enforce: 'pre',

    configResolved(config) {
      peer = undefined;
      entryOptions = undefined;
      session.reset();
      // The entry's identity is known now; whether the pipeline EXISTS is
      // decided in `configureServer` below, where a declared package
      // requirement is visible — the manifest scan runs in
      // `open:core`'s configureServer, which Vite calls before this plugin's.
      entryRoot = config.root ?? process.cwd();
      resolvedConfig = config;
      session.setRoot(entryRoot);
    },

    /**
     * Resolve the contract URL — and the entry's own module path — onto the
     * virtual entry's identity. Both spellings map onto the identity path;
     * the `?t=` stamp rides along verbatim so cache-busting stays exactly as
     * Vite serves it.
     */
    resolveId(id) {
      if (entryRoot === undefined || entryOptions?.provider !== 'tailwind') return;
      return tailwindEntryModuleId(entryRoot, id);
    },

    /**
     * Serve the entry from memory: the same generator the client build
     * compiles, so dev and build feed one input and a dev/prod comparison
     * diffs only the compile.
     */
    load(id) {
      if (entryRoot === undefined || entryOptions?.provider !== 'tailwind') return;
      if (tailwindEntryModuleId(entryRoot, id) !== id) return;
      return renderTailwindEntry(entryRoot, entryOptions);
    },

    async configureServer(server: ViteDevServer) {
      if (resolvedConfig === undefined || entryRoot === undefined) return;
      const plan = stylePlanForApp(state.ctx, entryRoot, state.resolvedOptions.tailwind);
      if (!plan) return;
      entryOptions = plan;
      const base = server.config.base ?? '/';

      // Fail closed at dev start rather than on the first css request: a
      // Tailwind-enabled dev server that cannot compile is an error, never a
      // silently unstyled page (the #1582 symptom).
      const plugins = await loadPeer(server.config.mode);
      setFrameworkStylesheets(state, [tailwindEntryUrl(base)]);
      syncEntryDescriptor(state);
      invalidateEntryModule(server);
      await callPeerHook(plugins, 'configResolved', this, [server.config]);
      log.info(
        `tailwind entry active — the compiled stylesheet is served at ` +
          `${tailwindEntryUrl(base)} and linked in the document head`,
      );
      await callPeerHook(plugins, 'configureServer', this, [server]);

      // Start compiling after the HTML is sent, while the browser discovers
      // the link. Vite's CSS middleware strips the base and adds ?direct for
      // a stylesheet request, so the browser joins the same pending transform.
      const client = server.environments.client;
      if (server.config.server.preTransformRequests && client.config.dev.preTransformRequests) {
        const directUrl = `${tailwindEntryUrl('/')}?direct`;
        server.middlewares.use((request, response, next) => {
          if (
            request.method === 'GET' &&
            request.headers['sec-fetch-dest'] === 'document' &&
            request.headers.accept?.includes('text/html')
          ) {
            response.once('finish', () => {
              const contentType = response.getHeader('content-type');
              if (
                response.statusCode >= 200 &&
                response.statusCode < 300 &&
                typeof contentType === 'string' &&
                /^text\/html(?:\s*;|$)/i.test(contentType)
              ) {
                void client.warmupRequest(directUrl);
              }
            });
          }
          next();
        });
      }
    },

    async transform(code, id) {
      if (!peer) return;
      return (await callPeerHook(peer, 'transform', this, [code, id])) as string | undefined;
    },

    async hotUpdate(context) {
      if (!peer) return;
      await callPeerHook(peer, 'hotUpdate', this, [context]);
    },
  };
}
