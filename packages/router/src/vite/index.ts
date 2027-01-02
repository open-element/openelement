import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { Plugin, ResolvedConfig, ViteDevServer } from 'vite';
import { OpenElementError } from '@openelement/protocol/errors';
import { discoverProject, type DiscoveredProject } from '../route-discovery.ts';
import type { OpenElementOptions } from '../types.ts';
import { resolveOpenElementOptions, type ResolvedOpenElementOptions } from './options.ts';
import {
  clearResolveImportCache,
  compileClientFile,
  compileSsrFile,
  FORM_ENHANCE_SOURCE,
  FRAMEWORK_ALIASES,
  ISLAND_LOADER_SOURCE,
  ROUTER_PACKAGE_ROOT,
} from './transform.ts';
import {
  finalizeBuild,
  generateServerEntry,
  readClientBuildAssets,
  type ClientBuildAssets,
} from './build.ts';
import { createDevMiddleware } from './dev.ts';
import { tailwindEntryFile, tailwindPlugins } from './tailwind.ts';

export type {
  BuildLedger,
  BuildLedgerPage,
  ExternalIslandOption,
  HeadAlternate,
  HeadEntry,
  HeadLink,
  HeadMeta,
  HeadScript,
  OpenElementAdapter,
  OpenElementOptions,
  RouteHead,
  SiteHeadOptions,
  SpeculationRulesConfig,
  SpeculationRulesOption,
  StructuredDataEntry,
  VirtualRouteContext,
  VirtualRouteDecl,
} from '../types.ts';
export type { ResolvedOpenElementOptions } from './options.ts';
export type { ClientBuildAssets } from './build.ts';

interface PluginState {
  root: string;
  options: ResolvedOpenElementOptions;
  discovery: DiscoveredProject | null;
  discoveryPromise: Promise<DiscoveredProject> | null;
  discoveryMode: 'dev' | 'build' | 'analyze';
  clientAssets: ClientBuildAssets | null;
  readonly islandEntryFiles: Map<string, string>;
  command: 'serve' | 'build';
  server: ViteDevServer | null;
  inBuildApp: boolean;
  fallbackRunning: boolean;
}

const ROUTER_ROOT_DIR = ROUTER_PACKAGE_ROOT;
const VIRTUAL_PREFIX = 'virtual:oe:';
const RESOLVED_PREFIX = '\0virtual:oe:';

function stripQuery(id: string): string {
  const index = id.search(/[?#]/);
  return index === -1 ? id : id.slice(0, index);
}

function isTsxFile(id: string): boolean {
  const clean = stripQuery(id);
  return (
    !clean.startsWith('\0') &&
    !clean.startsWith('virtual:') &&
    !clean.includes('/node_modules/') &&
    !clean.endsWith('.d.ts') &&
    (clean.endsWith('.tsx') || clean.endsWith('.jsx'))
  );
}

function isWithinDir(file: string, dir: string): boolean {
  const relative = path.relative(dir, file);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function assertBuildClean(discovery: DiscoveredProject): void {
  const errors = discovery.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length === 0) return;
  const first = errors[0]!;
  throw new OpenElementError(first.code, first.message, {
    ...(first.loc ? { loc: first.loc } : {}),
    ...(first.reason ? { reason: first.reason } : {}),
    ...(first.fix ? { fix: first.fix } : {}),
    diagnostics: errors,
  });
}

function ensureDiscovery(
  state: PluginState,
  mode: 'dev' | 'build' | 'analyze',
): Promise<DiscoveredProject> {
  if (state.discovery && state.discoveryMode === mode) return Promise.resolve(state.discovery);
  if (state.discoveryPromise && state.discoveryMode === mode) return state.discoveryPromise;
  state.discoveryMode = mode;
  const pending = discoverProject({
    root: state.root,
    routesDir: state.options.routesDir,
    islandsDir: state.options.islandsDir,
    layout: state.options.layout,
    adapters: state.options.adapters,
    mode,
  }).then((discovery) => {
    state.discovery = discovery;
    state.discoveryPromise = null;
    return discovery;
  });
  state.discoveryPromise = pending;
  return pending;
}

function invalidateDiscovery(state: PluginState): void {
  state.discovery = null;
  state.discoveryPromise = null;
}

function inputRecord(input: unknown): Record<string, string> {
  const record: Record<string, string> = {};
  if (typeof input === 'string') record.main = input;
  else if (Array.isArray(input)) {
    const used = new Set<string>();
    for (const entry of input) {
      if (typeof entry !== 'string') continue;
      const base =
        path
          .basename(entry.split(/[?#]/, 1)[0] ?? entry)
          .replace(/\.[^.]+$/, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_') || 'entry';
      let key = base;
      let suffix = 2;
      while (used.has(key)) key = `${base}${suffix++}`;
      used.add(key);
      record[key] = entry;
    }
  } else if (input && typeof input === 'object') {
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (typeof value === 'string') record[key] = value;
    }
  }
  delete record.oePlaceholder;
  delete record['virtual:oe:placeholder'];
  return record;
}

function createMainPlugin(state: PluginState): Plugin {
  return {
    name: 'openelement',
    enforce: 'pre',

    config(userConfig): Record<string, unknown> {
      const root = path.resolve(userConfig.root ?? process.cwd());
      state.root = root;
      let realRoot = root;
      try {
        realRoot = realpathSync(root);
      } catch {
        // project root may not exist yet during config resolution
      }
      return {
        appType: 'custom',
        builder: { sharedPlugins: true },
        server: {
          fs: {
            allow: [root, realRoot, path.resolve(ROUTER_ROOT_DIR, '..')],
          },
        },
        environments: {
          client: {
            build: {
              outDir: 'dist/client',
              emptyOutDir: true,
              copyPublicDir: false,
              manifest: true,
              rollupOptions: {
                output: {
                  entryFileNames: 'assets/[name]-[hash].js',
                  chunkFileNames: 'assets/[name]-[hash].js',
                  codeSplitting: {
                    groups: [
                      {
                        name(id: string) {
                          if (
                            id.includes('/@lit-labs/ssr-client/') ||
                            id.includes('/router/src/lit-hydrate.')
                          ) {
                            return 'lit-hydrate';
                          }
                          return null;
                        },
                        priority: 55,
                      },
                      {
                        name(id: string) {
                          const normalized = id.replaceAll('\\', '/');
                          if (
                            normalized.includes('/node_modules/lit/') ||
                            normalized.includes('/node_modules/@lit/') ||
                            normalized.includes('/node_modules/lit-html/') ||
                            normalized.includes('/node_modules/lit-element/')
                          ) {
                            return 'lit';
                          }
                          return null;
                        },
                        priority: 50,
                      },
                    ],
                  },
                },
              },
            },
          },
          ssr: {
            build: {
              outDir: 'dist/server',
              emptyOutDir: true,
              copyPublicDir: false,
              ssr: true,
              rollupOptions: {
                input: `${VIRTUAL_PREFIX}server-entry`,
                output: {
                  entryFileNames: 'entry.js',
                  chunkFileNames: 'chunks/[name]-[hash].js',
                  format: 'es',
                },
              },
            },
          },
        },
      };
    },

    configResolved(config: ResolvedConfig): void {
      state.root = config.root;
      state.command = config.command === 'serve' ? 'serve' : 'build';
    },

    resolveId(source: string): string | null {
      if (source.startsWith(RESOLVED_PREFIX)) return source;
      if (source.startsWith('\0')) return null;
      const alias = FRAMEWORK_ALIASES.get(source);
      if (alias) return alias;
      if (source.startsWith(VIRTUAL_PREFIX)) return `\0${source}`;
      return null;
    },

    async load(id: string): Promise<string | null> {
      if (id === `${RESOLVED_PREFIX}placeholder`) return 'export {};\n';
      if (id === `${RESOLVED_PREFIX}server-entry`) {
        const discovery = await ensureDiscovery(state, 'build');
        assertBuildClean(discovery);
        if (!state.clientAssets) {
          state.clientAssets = await readClientBuildAssets(state.root, discovery, state.options);
        }
        return generateServerEntry(discovery, state.clientAssets, state.options);
      }
      if (id.startsWith(`${RESOLVED_PREFIX}island:`)) {
        const tag = id.slice(`${RESOLVED_PREFIX}island:`.length);
        const file = state.islandEntryFiles.get(tag);
        if (!file) throw new Error(`[openElement] unknown island entry: ${tag}`);
        return `import ${JSON.stringify(file)};\n`;
      }
      if (id === `${RESOLVED_PREFIX}island-loader`) {
        return `import { autoBootstrap } from ${JSON.stringify(ISLAND_LOADER_SOURCE)};\nautoBootstrap();\n`;
      }
      if (id === `${RESOLVED_PREFIX}form-enhance`) {
        return `import { enhanceForms } from ${JSON.stringify(FORM_ENHANCE_SOURCE)};\nenhanceForms();\n`;
      }
      if (id === `${RESOLVED_PREFIX}theme-entry`) {
        return `import ${JSON.stringify(tailwindEntryFile(state.root))};\n`;
      }
      return null;
    },

    async transform(
      code: string,
      id: string,
      transformOptions?: { ssr?: boolean },
    ): Promise<{ code: string; map: null } | null> {
      if (!isTsxFile(id)) return null;
      const cleanId = stripQuery(id);
      const environment = (this as unknown as { environment?: { name?: string } }).environment;
      const isSsr = transformOptions?.ssr === true || environment?.name === 'ssr';
      if (isSsr) {
        const compiled = await compileSsrFile(code, cleanId, {
          base: state.options.base,
          dev: state.command === 'serve',
        });
        return { code: compiled, map: null };
      }
      const compiled = await compileClientFile(code, cleanId, {
        base: state.options.base,
        dev: state.command === 'serve',
      });
      return { code: compiled.code, map: null };
    },

    async options(inputOptions: { input?: unknown }): Promise<Record<string, unknown>> {
      const environment = (this as unknown as { environment?: { name?: string } }).environment;
      const envName = environment?.name;
      if (envName === 'client') {
        const discovery = await ensureDiscovery(state, 'build');
        assertBuildClean(discovery);
        state.islandEntryFiles.clear();
        const merged = inputRecord(inputOptions.input);
        const defaultIndex = path.join(state.root, 'index.html');
        for (const [key, value] of Object.entries(merged)) {
          if (path.resolve(state.root, value) === defaultIndex) delete merged[key];
        }
        for (const component of discovery.components) {
          if (component.liveness !== 'live') continue;
          state.islandEntryFiles.set(component.tag, component.file);
          merged[component.tag] = `${VIRTUAL_PREFIX}island:${component.tag}`;
        }
        merged['oe-island-loader'] = `${VIRTUAL_PREFIX}island-loader`;
        merged['oe-form-enhance'] = `${VIRTUAL_PREFIX}form-enhance`;
        if (state.options.tailwind !== false) {
          merged['client-theme'] = `${VIRTUAL_PREFIX}theme-entry`;
        }
        for (const [tag, external] of Object.entries(state.options.externalIslands)) {
          state.islandEntryFiles.set(tag, path.resolve(state.root, external.entry));
          merged[tag] = `${VIRTUAL_PREFIX}island:${tag}`;
        }
        return { ...inputOptions, input: merged };
      }
      if (envName === 'ssr') {
        return { ...inputOptions, input: { entry: `${VIRTUAL_PREFIX}server-entry` } };
      }
      return { ...inputOptions };
    },

    buildStart(): void {
      clearResolveImportCache();
    },

    async buildApp(builder): Promise<void> {
      const discovery = await ensureDiscovery(state, 'build');
      assertBuildClean(discovery);
      state.inBuildApp = true;
      try {
        state.clientAssets = null;
        const client = builder.environments.client;
        const ssr = builder.environments.ssr;
        if (client) await builder.build(client);
        state.clientAssets = await readClientBuildAssets(state.root, discovery, state.options);
        if (ssr) await builder.build(ssr);
        await finalizeBuild({
          root: state.root,
          discovery,
          options: state.options,
          assets: state.clientAssets,
        });
      } finally {
        state.inBuildApp = false;
      }
    },

    async closeBundle(error?: Error): Promise<void> {
      if (error || state.command !== 'build' || state.inBuildApp || state.fallbackRunning) return;
      // Fallback for callers that invoke legacy `vite.build()` directly: the
      // client build has finished, so build the SSR entry and prerender here.
      state.fallbackRunning = true;
      try {
        const discovery = await ensureDiscovery(state, 'build');
        assertBuildClean(discovery);
        state.clientAssets = await readClientBuildAssets(state.root, discovery, state.options);
        const { build: viteBuild } = await import('vite');
        await viteBuild({
          root: state.root,
          configFile: false,
          logLevel: 'silent',
          plugins: [
            createMainPlugin(state),
            ...(state.options.tailwind !== false ? tailwindPlugins(state.options.tailwind) : []),
          ],
          build: {
            ssr: true,
            outDir: 'dist/server',
            emptyOutDir: true,
            copyPublicDir: false,
            rollupOptions: { input: `${VIRTUAL_PREFIX}server-entry` },
          },
        });
        await finalizeBuild({
          root: state.root,
          discovery,
          options: state.options,
          assets: state.clientAssets,
        });
      } finally {
        state.fallbackRunning = false;
      }
    },

    configureServer(server: ViteDevServer): () => void {
      state.server = server;
      const root = state.root;
      const watchRoots = [
        path.resolve(root, state.options.routesDir),
        path.resolve(root, state.options.islandsDir),
        path.resolve(root, 'app'),
      ];
      const onChange = (event: string, file: string): void => {
        const abs = path.resolve(file);
        if (!watchRoots.some((dir) => isWithinDir(abs, dir))) return;
        clearResolveImportCache();
        if (event === 'add' || event === 'unlink' || event === 'addDir' || event === 'unlinkDir') {
          invalidateDiscovery(state);
          server.ws.send({ type: 'full-reload' });
          return;
        }
        if (event === 'change') {
          server.ws.send({ type: 'full-reload' });
        }
      };
      server.watcher.on('all', onChange);
      server.httpServer?.once('close', () => {
        server.watcher.off('all', onChange);
        state.server = null;
      });
      return (): void => {
        server.middlewares.use(
          createDevMiddleware({
            server,
            root,
            options: state.options,
            getDiscovery: () => ensureDiscovery(state, 'dev'),
            invalidateDiscovery: () => invalidateDiscovery(state),
          }),
        );
      };
    },
  };
}

/**
 * OpenElement Vite 8 single-graph plugin: compiles routes/islands in one Vite
 * instance, builds client island chunks and the SSR server entry, prerenders
 * static routes to `dist-public/`, and serves pages/APIs live in dev.
 */
export function openElement(options: OpenElementOptions = {}): Plugin[] {
  const resolved = resolveOpenElementOptions(options);
  const state: PluginState = {
    root: process.cwd(),
    options: resolved,
    discovery: null,
    discoveryPromise: null,
    discoveryMode: 'analyze',
    clientAssets: null,
    islandEntryFiles: new Map(),
    command: 'build',
    server: null,
    inBuildApp: false,
    fallbackRunning: false,
  };
  const plugins: Plugin[] = [createMainPlugin(state)];
  if (resolved.tailwind !== false) {
    plugins.push(...tailwindPlugins(resolved.tailwind));
  }
  for (const adapter of resolved.adapters) {
    if (typeof adapter.vitePlugins === 'function') {
      plugins.push(...adapter.vitePlugins());
    }
  }
  return plugins;
}
