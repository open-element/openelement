/** Explicit request-time application. No Native scanner or compiler session. */
import { existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, join, normalize } from 'pathe';
import { build, type UserConfig, type Plugin, type ResolvedConfig } from 'vite';
import { prerenderHttpPages } from './internal/http-prerender.ts';
import { devListener } from './dev-server.ts';
import { publishCliProject } from './internal/publish-invocation.ts';
import {
  authoredPublicPaths,
  invalidatePublishOutput,
  publishesPartialRecord,
  writePublishOutput,
} from './internal/publish-manifest.ts';
import type { RequestTimeServerModule } from './internal/static-serve.ts';
import { realPathKey } from './internal/real-path-key.ts';
import { normalizeModuleId } from './internal/module-id.ts';
import { resolveBuildOutputPath, writeBuildOutputFile } from './internal/build-output-path.ts';
import { dispatchHttpApp } from '../internal/http-app-dispatch.ts';
import process from 'node:process';

/** Paths are relative to Vite's project root. A single string client is served at /client.js. */
export interface HttpAppOptions {
  /**
   * Module exporting the application's default HTTP entry: a plain WinterCG
   * fetch handler `(request, env?, platform?) => Response`, such as
   * `export default toFetchHandler(app)` from `@openelement/router/hono`. A
   * framework app object with `.fetch` (a Hono app directly, or any `.fetch`
   * framework) is also accepted as an escape hatch.
   */
  server: string;
  /** Browser entry or a list of page modules referenced by server-side ?url imports. */
  client?: string | readonly string[];
  /** Optional CSS entry. Link /style.css in the document, including pages without JS. */
  stylesheet?: string;
  /** Public HTML paths to render through the built GET handler. Requires Cache-Control: public. */
  prerender?: readonly string[];
}

const empty = '\0open:http-empty';

/**
 * The filesystem path a dev-server URL names. `@fs` URLs are absolute; every
 * other URL is relative to the project root. Undefined means malformed
 * percent-encoding, which Vite answers with its normal 400 path.
 */
function devFilePath(root: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname.split(/[?#]/, 1)[0] || '/');
  } catch {
    return undefined;
  }
  const path = decoded.startsWith('/') ? decoded : '/' + decoded;
  // Inspect the `@fs` form BEFORE normalizing the URL. A raw `@fs/../..`
  // spelling is resolved by Vite against the filesystem root, while URL
  // normalization in the middleware would erase the `@fs` prefix and hide
  // that the request targets the same absolute file.
  if (path.startsWith('/@fs/')) {
    const rest = path.slice('/@fs/'.length);
    return normalize(/^[A-Za-z]:[\\/]/.test(rest) || rest.startsWith('/') ? rest : '/' + rest);
  }
  return resolve(root, path.replace(/^\/+/, ''));
}

/** True when `child` is `parent` itself or lies below it. */
function isWithin(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/** Run a request-time application through oe dev, build and start. */
export function httpApp(options: HttpAppOptions): Plugin {
  let config: ResolvedConfig;
  let application: UserConfig;
  let server: string;
  let client: string | undefined;
  const modules = new Map<string, string>();
  const split = Array.isArray(options.client);
  const entryPattern = /\.[cm]?[jt]sx?$/i;
  // SSR URL imports select already-built browser entries, never the raw script bytes.
  function clientUrl(id: string, urls: ReadonlyMap<string, string>) {
    if (!id.endsWith('?url')) return;
    const path = normalizeModuleId(id);
    if (!entryPattern.test(path)) return;
    const key = realPathKey(path);
    const url = urls.get(key);
    if (url) return 'export default ' + JSON.stringify(config.base + url.slice(1));
    if (split || key === realPathKey(server))
      throw new Error('Undeclared HTTP client module: ' + id);
  }
  return {
    name: 'open:http-app',
    enforce: 'pre',
    apply: (_, env) => !env.isSsrBuild,
    config(user) {
      // Let Vite resolve the application again for SSR, without replaying its
      // client output settings, resolved internal plugins or this adapter.
      application = { ...user };
      const root = resolve(user.root ?? '.');
      server = resolve(root, options.server);
      client = typeof options.client === 'string' ? resolve(root, options.client) : undefined;
      modules.clear();
      const inputs: Record<string, string> = {};
      if (client) {
        inputs.client = client;
        modules.set(realPathKey(client), '/client.js');
      } else if (Array.isArray(options.client)) {
        for (const entry of options.client) {
          const file = resolve(root, entry);
          const path = relative(root, file);
          const key = realPathKey(file);
          if (
            isAbsolute(path) ||
            path.startsWith('../') ||
            /[?#]/.test(path) ||
            !entryPattern.test(path) ||
            modules.has(key) ||
            key === realPathKey(server)
          )
            throw new Error('Invalid or duplicate HTTP client entry: ' + entry);
          inputs['page' + modules.size] = file;
          modules.set(key, '/' + path.split('/').map(encodeURIComponent).join('/'));
        }
      }
      if (options.stylesheet) {
        const path = relative(root, resolve(root, options.stylesheet));
        if (
          isAbsolute(path) ||
          path.startsWith('../') ||
          !path.endsWith('.css') ||
          /[?#]/.test(path)
        )
          throw new Error('Expected a CSS file inside the HTTP project root');
        inputs.style = resolve(root, path);
      }
      return {
        appType: 'custom',
        build: {
          assetsInlineLimit: 0,
          rolldownOptions: {
            input: modules.size || options.stylesheet ? inputs : empty,
            output: {
              entryFileNames: split ? 'client/assets/[name]-[hash].js' : 'client.js',
              ...(options.stylesheet
                ? {
                    assetFileNames: (asset: { names: readonly string[] }) =>
                      asset.names.includes('style.css')
                        ? 'style.css'
                        : join(user.build?.assetsDir ?? 'assets', '[name]-[hash][extname]'),
                  }
                : {}),
            },
          },
        },
      };
    },
    configResolved(resolved) {
      config = resolved;
      if (!config.base.startsWith('/') || config.base.startsWith('//'))
        throw new Error('HTTP applications require a same-origin absolute base path');
      if (config.publicDir) {
        const path = relative(realPathKey(config.publicDir), realPathKey(server));
        if (!isAbsolute(path) && path !== '..' && !path.startsWith('../'))
          throw new Error('Keep the HTTP server entry outside publicDir');
      }
    },
    buildStart() {
      if (config.command === 'build')
        invalidatePublishOutput(resolve(config.root, config.build.outDir));
      if (config.publicDir && (config.command === 'serve' || config.build.copyPublicDir)) {
        const reserved = [...modules.values()].map((url) => decodeURIComponent(url.slice(1)));
        if (options.stylesheet) reserved.push('style.css');
        for (const name of reserved) {
          if (existsSync(resolve(config.publicDir, name)))
            this.error('HTTP entry conflicts with publicDir file /' + name);
        }
      }
    },
    resolveId(id) {
      if (id === empty) return empty;
      // Keep the link URL in Vite's module graph so CSS updates find the same link.
      if (
        config.command === 'serve' &&
        options.stylesheet &&
        id.startsWith('/style.css?') &&
        new URLSearchParams(id.slice('/style.css?'.length)).has('direct')
      )
        return resolve(config.root, options.stylesheet) + id.slice('/style.css'.length);
    },
    load(id, options) {
      if (id === empty) return 'export {}';
      if (options?.ssr) return clientUrl(id, modules);
      // Vite resolves symlinked project roots and may add a resource query.
      // Check before loading so raw imports cannot embed the private entry.
      if (isAbsolute(id) && realPathKey(normalizeModuleId(id)) === realPathKey(server)) {
        this.error('The HTTP server entry cannot be included in the browser bundle');
      }
    },
    transform(code, id, context) {
      // The HTTP renderer owns the document, so Vite never transforms its HTML.
      // Keep the dev connection in the browser entry and leave Response bodies alone.
      if (
        config.command === 'serve' &&
        modules.size &&
        config.server.hmr !== false &&
        !context?.ssr &&
        isAbsolute(id) &&
        !id.includes('?') &&
        modules.has(realPathKey(id))
      )
        return { code: code + '\nimport "/@vite/client";', map: null };
    },
    configureServer(dev) {
      const entry = '/' + relative(config.root, server);
      // The built server bundle is private, but a top-level `server/` source
      // directory is not: only the declared entry and `<outDir>/server` are
      // protected. Vite can reach the output through both plain URLs and
      // `/@fs/` spellings, so decide on the resolved file identity.
      const out = resolve(config.root, config.build.outDir);
      const privateOutput = resolve(out, 'server');
      const protectedFiles = new Set([normalize(server), realPathKey(server)]);
      const privateRoots = new Set([normalize(privateOutput), realPathKey(privateOutput)]);
      const isProtectedPath = (pathname: string): boolean => {
        const file = devFilePath(config.root, pathname);
        if (file === undefined) return false;
        for (const form of new Set([normalize(file), realPathKey(file)])) {
          if (protectedFiles.has(form)) return true;
          for (const root of privateRoots) if (isWithin(root, form)) return true;
        }
        return false;
      };
      const serve = devListener(dev, entry, modules.size > 0, (mod: RequestTimeServerModule, req) =>
        dispatchHttpApp(mod.default, req, { env: process.env }),
      );
      dev.middlewares.use((req, res, next) => {
        const raw = req.url ?? '/';
        const rawPath = raw.split(/[?#]/, 1)[0] || '/';
        // `new URL('//host/path', base)` reads `host` as an authority, while
        // Vite still serves that origin-form pathname. Keep both on the path.
        const url = new URL(
          raw.startsWith('//') ? '/' + raw.replace(/^\/+/, '') : raw,
          'http://localhost',
        );
        if (!url.pathname.startsWith(config.base)) return next();
        const path = url.pathname.slice(config.base.length - 1);
        const rawClean = rawPath.startsWith('//') ? '/' + rawPath.replace(/^\/+/, '') : rawPath;
        // Vite's transform middleware reads the raw request URL, whose `@fs`
        // and `..` spelling `new URL` has already folded away. Check both
        // forms so `/@fs/../../<outDir>/server/...` cannot bypass the guard.
        const candidates = new Set<string>([path]);
        if (rawClean.startsWith(config.base))
          candidates.add(rawClean.slice(config.base.length - 1));
        if (path === entry || [...candidates].some(isProtectedPath)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (client && path === '/client.js')
          req.url = config.base + relative(config.root, client) + url.search;
        next();
      });
      return () => {
        dev.middlewares.use(serve);
      };
    },
    generateBundle(_, bundle) {
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type !== 'chunk') continue;
        if (item.facadeModuleId === empty) delete bundle[name];
      }
    },
    async writeBundle(_, bundle) {
      if (options.stylesheet && bundle['style.css']?.type !== 'asset')
        this.error('Expected the HTTP stylesheet at /style.css');
      const emitted = new Map<string, string>();
      // Match the entry facade in both modes, even when Vite extracts shared code.
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk' || !chunk.isEntry || !chunk.facadeModuleId) continue;
        const key = realPathKey(normalizeModuleId(chunk.facadeModuleId));
        if (modules.has(key)) emitted.set(key, '/' + chunk.fileName);
      }
      for (const file of modules.keys())
        if (!emitted.has(file)) this.error('Missing HTTP client output: ' + file);
      const out = resolve(config.root, config.build.outDir);
      const dir = resolveBuildOutputPath(out, 'server', 'directory');
      const files = new Set(Object.keys(bundle));
      const stable = new Set(
        config.build.copyPublicDir && config.publicDir && existsSync(config.publicDir)
          ? authoredPublicPaths(config.publicDir)
          : [],
      );
      for (const path of stable) {
        if (files.has(path)) this.error('Conflicting HTTP asset: ' + path);
        files.add(path);
      }
      const mounted = config.base !== '/';
      const mountEntry = '\0open:http-mount';
      await build({
        ...application,
        configFile: false,
        plugins: [
          {
            name: 'open:http-server-entry',
            enforce: 'pre',
            resolveId: (id) => (id === mountEntry ? id : undefined),
            load(id) {
              if (id !== mountEntry) return clientUrl(id, emitted);
              const source = JSON.stringify(server);
              return `export {default} from ${source}; export * from ${source};
                export const openElementHttpBase = ${JSON.stringify(config.base)};`;
            },
            generateBundle(_, output) {
              const entry = output['index.js'];
              if (entry?.type !== 'chunk' || !entry.exports.includes('default'))
                this.error('Expected a default HTTP handler or framework app in ' + server);
              // A server-only URL import has no client build to emit its public file.
              for (const [name, asset] of Object.entries(output)) {
                if (asset.type !== 'asset') continue;
                if (files.has(name) && bundle[name]?.type !== 'asset')
                  this.error('Conflicting HTTP asset: ' + name);
                if (!files.has(name)) writeBuildOutputFile(out, name, asset.source);
                files.add(name);
                delete output[name];
              }
            },
          },
          ...(application.plugins ?? []),
        ],
        root: config.root,
        mode: config.mode,
        logLevel: config.logLevel,
        base: config.base,
        build: {
          ssr: true,
          emitAssets: true,
          assetsDir: config.build.assetsDir,
          assetsInlineLimit: config.build.assetsInlineLimit,
          outDir: dir,
          copyPublicDir: false,
          rolldownOptions: {
            input: mounted ? mountEntry : server,
            output: { entryFileNames: 'index.js' },
          },
        },
      });
      const project = publishCliProject(config.plugins);
      if (options.prerender?.length) await prerenderHttpPages(out, options.prerender, files);
      writePublishOutput(out, files, {
        stable,
        complete: !publishesPartialRecord(),
        invokingProject: project ?? config.root,
        rememberOutput: project !== undefined,
        base: config.base,
        corsOriginConfigured: false,
      });
    },
  };
}
