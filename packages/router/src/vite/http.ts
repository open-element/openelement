/** Explicit request-time application. No Native scanner or compiler session. */
import { existsSync } from 'node:fs';
import { resolve, relative, isAbsolute, join } from 'pathe';
import { build, type Plugin, type ResolvedConfig } from 'vite';
import { prerenderHttpPages } from './internal/http-prerender.ts';
import { devListener } from './dev-server.ts';
import { publishCliProject } from './internal/publish-invocation.ts';
import {
  authoredPublicPaths,
  invalidatePublishOutput,
  publishesPartialRecord,
  writePublishOutput,
} from './internal/publish-manifest.ts';
import { isPrivateArtifactRequest, type RequestTimeServerModule } from './internal/static-serve.ts';
import { realPathKey } from './internal/real-path-key.ts';
import { normalizeModuleId } from './internal/module-id.ts';
import { resolveBuildOutputPath, writeBuildOutputFile } from './internal/build-output-path.ts';

/** Paths are relative to Vite's project root. A single string client is served at /client.js. */
export interface HttpAppOptions {
  /** Module exporting a default ({ req, env }) => Response handler. */
  server: string;
  /** Browser entry or a list of page modules referenced by server-side ?url imports. */
  client?: string | readonly string[];
  /** Optional CSS entry. Link /style.css in the document, including pages without JS. */
  stylesheet?: string;
  /** Public HTML paths to render through the built GET handler. Requires Cache-Control: public. */
  prerender?: readonly string[];
}

const empty = '\0open:http-empty';

/** Run a request-time application through oe dev, build and start. */
export function httpApp(options: HttpAppOptions): Plugin {
  let config: ResolvedConfig;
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
    if (url) return 'export default ' + JSON.stringify(url);
    if (split || key === realPathKey(server))
      throw new Error('Undeclared HTTP client module: ' + id);
  }
  return {
    name: 'open:http-app',
    enforce: 'pre',
    config(user) {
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
      const serve = devListener(
        dev,
        entry,
        modules.size > 0,
        (mod: RequestTimeServerModule, req) => {
          if (typeof mod.default !== 'function')
            throw new TypeError('Expected a default HTTP handler in ' + entry);
          return mod.default({ req });
        },
      );
      dev.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname === entry || isPrivateArtifactRequest(config.root, url.pathname)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        if (client && url.pathname === '/client.js')
          req.url = '/' + relative(config.root, client) + url.search;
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
      if (config.build.copyPublicDir && config.publicDir && existsSync(config.publicDir))
        for (const path of authoredPublicPaths(config.publicDir)) {
          if (files.has(path)) this.error('Conflicting HTTP asset: ' + path);
          files.add(path);
        }
      // Vite populates legacy esbuild defaults when resolving the dev optimizer.
      // Passing them back as user options warns on every production build.
      const { optimizeDeps: _devOptimizer, ...ssr } = config.ssr;
      await build({
        configFile: false,
        plugins: [
          {
            name: 'open:http-server-entry',
            enforce: 'pre',
            load: (id) => clientUrl(id, emitted),
            generateBundle(_, output) {
              const entry = output['index.js'];
              if (entry?.type !== 'chunk' || !entry.exports.includes('default'))
                this.error('Expected a default HTTP handler in ' + server);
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
        ],
        root: config.root,
        mode: config.mode,
        logLevel: config.logLevel,
        resolve: { alias: config.resolve.alias },
        ssr,
        build: {
          ssr: server,
          emitAssets: true,
          assetsDir: config.build.assetsDir,
          assetsInlineLimit: config.build.assetsInlineLimit,
          outDir: dir,
          copyPublicDir: false,
          rolldownOptions: { output: { entryFileNames: 'index.js' } },
        },
      });
      const project = publishCliProject(config.plugins);
      if (options.prerender?.length) await prerenderHttpPages(out, options.prerender, files);
      writePublishOutput(out, files, {
        complete: !publishesPartialRecord(),
        invokingProject: project ?? config.root,
        rememberOutput: project !== undefined,
      });
    },
  };
}
