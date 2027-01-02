import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  analyzeModule,
  detectTagCollisions,
  type AnalyzedComponent,
  type ModuleAnalysis,
} from '@openelement/compiler';
import type { CompilerDiagnostic } from '@openelement/protocol/errors';
import type { RootMode } from '@openelement/protocol/island';
import type { OpenElementAdapter, VirtualRouteContext, VirtualRouteDecl } from './types.ts';

/** One discovered page route file. */
export interface DiscoveredRoute {
  readonly kind: 'page';
  readonly path: string;
  readonly file: string;
  readonly relativeFile: string;
  readonly isNotFound: boolean;
  readonly render: 'static' | 'dynamic';
  readonly stream: boolean;
  readonly source: string;
}

/** One discovered API route file and its exported HTTP methods. */
export interface DiscoveredApiRoute {
  readonly kind: 'api';
  readonly path: string;
  readonly file: string;
  readonly relativeFile: string;
  readonly methods: readonly string[];
  readonly source: string;
}

/** One analyzed component file under `islandsDir`. */
export interface DiscoveredComponent {
  readonly file: string;
  readonly relativeFile: string;
  readonly tag: string;
  readonly name: string;
  readonly liveness: 'live' | 'static';
  readonly rootMode: RootMode;
  readonly reason: string;
  readonly cssImports: readonly string[];
  readonly source: string;
}

/** One discovered convention source file. */
export interface DiscoveredFile {
  readonly file: string;
  readonly relativeFile: string;
  readonly source: string;
}

/** Discovery options for {@link discoverProject}. */
export interface DiscoverProjectOptions {
  readonly root?: string;
  readonly routesDir?: string;
  readonly islandsDir?: string;
  readonly layout?: boolean | string;
  readonly adapters?: readonly OpenElementAdapter[];
  readonly mode?: 'dev' | 'build' | 'analyze';
}

/** Complete project discovery result shared by Vite, CLI and build. */
export interface DiscoveredProject {
  readonly root: string;
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly routesDirRelative: string;
  readonly islandsDirRelative: string;
  readonly routes: readonly DiscoveredRoute[];
  readonly apiRoutes: readonly DiscoveredApiRoute[];
  readonly components: readonly DiscoveredComponent[];
  readonly layout: DiscoveredFile | null;
  readonly head: DiscoveredFile | null;
  readonly middleware: DiscoveredFile | null;
  readonly virtualRoutes: readonly VirtualRouteDecl[];
  readonly diagnostics: readonly CompilerDiagnostic[];
  readonly watchFiles: readonly string[];
  readonly adapterNames: readonly string[];
}

const HTTP_METHOD_NAMES: readonly string[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
];

function toPosix(value: string): string {
  return value.replaceAll('\\', '/');
}

function relativePosix(root: string, file: string): string {
  return toPosix(path.relative(root, file));
}

async function readOptionalFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function findFirstFile(
  candidates: readonly string[],
): Promise<{ readonly file: string; readonly source: string } | null> {
  for (const candidate of candidates) {
    const source = await readOptionalFile(candidate);
    if (source !== null) return { file: candidate, source };
  }
  return null;
}

async function walkFiles(dir: string, extensions: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        out.push(full);
      }
    }
  };
  await walk(dir);
  return out;
}

function mapRouteSegments(
  relativeFile: string,
  extensionPattern: RegExp,
): {
  path: string;
  isNotFound: boolean;
} {
  const withoutExt = relativeFile.replace(extensionPattern, '');
  const segments = withoutExt.split('/').filter((segment) => segment.length > 0);
  if (segments[segments.length - 1] === 'index') segments.pop();
  let isNotFound = false;
  if (segments.length === 1 && segments[0] === '404') isNotFound = true;
  const mapped = segments.map((segment) => {
    if (/^\[\.\.\.[^\]]+\]$/.test(segment)) return '*';
    if (/^\[[^\]]+\]$/.test(segment)) return `:${segment.slice(1, -1)}`;
    return segment;
  });
  const joined = mapped.join('/');
  return { path: joined.length > 0 ? `/${joined}` : '/', isNotFound };
}

function detectExportedHttpMethods(source: string): string[] {
  const methods: string[] = [];
  for (const method of HTTP_METHOD_NAMES) {
    const patterns = [
      new RegExp(`\\bexport\\s+(?:async\\s+)?function\\s+${method}\\b`),
      new RegExp(`\\bexport\\s+(?:const|let|var)\\s+${method}\\b`),
      new RegExp(`\\bexport\\s*\\{[^}]*\\b${method}\\b`),
    ];
    if (patterns.some((pattern) => pattern.test(source))) methods.push(method);
  }
  if (methods.length === 0) {
    if (/\bexport\s+default\b/.test(source)) return ['GET'];
  }
  return methods;
}

function detectRouteMetadata(source: string): {
  render: 'static' | 'dynamic';
  stream: boolean;
} {
  const dynamic = /\bexport\s+(?:const|let|var)\s+render\s*=\s*['"]dynamic['"]/.test(source);
  const stream = /\bexport\s+(?:const|let|var)\s+stream\s*=\s*true\b/.test(source);
  return { render: dynamic ? 'dynamic' : 'static', stream };
}

function primaryComponent(analysis: ModuleAnalysis): AnalyzedComponent | null {
  return (
    analysis.defaultComponent ??
    analysis.components.find((component) => component.liveness === 'live') ??
    analysis.components[0] ??
    analysis.localComponents[0] ??
    null
  );
}

function componentReason(component: AnalyzedComponent): string {
  if (component.liveness === 'live') {
    return component.liveReasons.length > 0 ? component.liveReasons.join(', ') : 'live island';
  }
  return 'no reactive state or event handlers';
}

/**
 * Single-owner project scanner shared by the Vite plugin, build, dev server
 * and CLI commands. Discovers page routes, API routes, conventions, islands,
 * virtual adapter routes, tag collisions, and component CSS side effects.
 */
export async function discoverProject(
  options: DiscoverProjectOptions = {},
): Promise<DiscoveredProject> {
  const root = path.resolve(options.root ?? process.cwd());
  const routesDir = path.resolve(root, options.routesDir ?? 'app/routes');
  const islandsDir = path.resolve(root, options.islandsDir ?? 'app/components');
  const diagnostics: CompilerDiagnostic[] = [];
  const watchFiles = new Set<string>();

  const routes: DiscoveredRoute[] = [];
  const apiRoutes: DiscoveredApiRoute[] = [];
  const pageFiles = await walkFiles(routesDir, new Set(['.tsx', '.jsx', '.ts', '.js']));
  for (const file of pageFiles) {
    if (file.endsWith('.d.ts')) continue;
    const relative = relativePosix(routesDir, file);
    const source = await readOptionalFile(file);
    if (source === null) continue;
    const ext = path.extname(file).toLowerCase();
    const isTsData = ext === '.ts' || ext === '.js';
    if (isTsData) {
      const methods = detectExportedHttpMethods(source);
      const underApi = relative === 'api' || relative.startsWith('api/');
      if (!underApi && methods.length === 0) continue;
      const mapped = mapRouteSegments(relative, /\.(?:ts|js)$/);
      apiRoutes.push({
        kind: 'api',
        path: mapped.path,
        file,
        relativeFile: relativePosix(root, file),
        methods,
        source,
      });
      continue;
    }
    if (relative === 'api' || relative.startsWith('api/')) continue;
    const analysis = analyzeModule(source, file);
    for (const diagnostic of analysis.diagnostics) diagnostics.push(diagnostic);
    const mapped = mapRouteSegments(relative, /\.(?:tsx|jsx)$/);
    const metadata = detectRouteMetadata(source);
    routes.push({
      kind: 'page',
      path: mapped.path,
      file,
      relativeFile: relativePosix(root, file),
      isNotFound: mapped.isNotFound,
      render: metadata.render,
      stream: metadata.stream,
      source,
    });
  }

  const components: DiscoveredComponent[] = [];
  const componentFiles = await walkFiles(islandsDir, new Set(['.tsx', '.jsx']));
  for (const file of componentFiles) {
    const source = await readOptionalFile(file);
    if (source === null) continue;
    const analysis = analyzeModule(source, file);
    for (const diagnostic of analysis.diagnostics) diagnostics.push(diagnostic);
    const primary = primaryComponent(analysis);
    if (!primary) continue;
    components.push({
      file,
      relativeFile: relativePosix(root, file),
      tag: primary.tag,
      name: primary.name,
      liveness: primary.liveness,
      rootMode: primary.rootMode,
      reason: componentReason(primary),
      cssImports: analysis.cssImports,
      source,
    });
  }
  const collisions = detectTagCollisions(
    components.map((component) => ({ tag: component.tag, file: component.relativeFile })),
  );
  for (const diagnostic of collisions) diagnostics.push(diagnostic);

  const appDir = path.join(root, 'app');
  const discoveredFile = (found: {
    readonly file: string;
    readonly source: string;
  }): DiscoveredFile => ({
    file: found.file,
    relativeFile: relativePosix(root, found.file),
    source: found.source,
  });

  let layout: DiscoveredFile | null = null;
  if (options.layout !== false) {
    if (typeof options.layout === 'string') {
      const layoutFile = path.resolve(root, options.layout);
      const source = await readOptionalFile(layoutFile);
      if (source !== null) {
        layout = { file: layoutFile, relativeFile: relativePosix(root, layoutFile), source };
      }
    } else {
      const found = await findFirstFile([
        path.join(appDir, 'layout.tsx'),
        path.join(appDir, 'layout.jsx'),
      ]);
      if (found) layout = discoveredFile(found);
    }
  }
  const headFound = await findFirstFile([
    path.join(appDir, 'head.tsx'),
    path.join(appDir, 'head.jsx'),
  ]);
  const head = headFound ? discoveredFile(headFound) : null;
  const middlewareFound = await findFirstFile([
    path.join(appDir, 'middleware.ts'),
    path.join(appDir, 'middleware.js'),
    path.join(appDir, 'middleware.mjs'),
  ]);
  const middleware = middlewareFound ? discoveredFile(middlewareFound) : null;
  for (const extra of [layout, head, middleware]) {
    if (!extra) continue;
    const analysis = analyzeModule(extra.source, extra.file);
    for (const diagnostic of analysis.diagnostics) diagnostics.push(diagnostic);
  }

  const virtualRoutes: VirtualRouteDecl[] = [];
  const adapterNames: string[] = [];
  const ctx: VirtualRouteContext = {
    root,
    routesDir,
    islandsDir,
    mode: options.mode ?? 'analyze',
    addWatchFile(file: string): void {
      watchFiles.add(path.resolve(file));
    },
  };
  for (const adapter of options.adapters ?? []) {
    adapterNames.push(adapter.name);
    if (typeof adapter.virtualRoutes !== 'function') continue;
    const declared = await adapter.virtualRoutes(ctx);
    for (const route of declared) {
      if (!route || typeof route.path !== 'string' || !route.path.startsWith('/')) {
        throw new Error(
          `Adapter "${adapter.name}" virtualRoutes must declare absolute route paths starting with "/".`,
        );
      }
      const moduleId = route.moduleId ? path.resolve(root, route.moduleId) : undefined;
      virtualRoutes.push(moduleId ? { ...route, moduleId } : route);
    }
  }

  routes.sort(
    (a, b) => a.path.localeCompare(b.path) || a.relativeFile.localeCompare(b.relativeFile),
  );
  apiRoutes.sort(
    (a, b) => a.path.localeCompare(b.path) || a.relativeFile.localeCompare(b.relativeFile),
  );

  return {
    root,
    routesDir,
    islandsDir,
    routesDirRelative: relativePosix(root, routesDir),
    islandsDirRelative: relativePosix(root, islandsDir),
    routes,
    apiRoutes,
    components,
    layout,
    head,
    middleware,
    virtualRoutes,
    diagnostics,
    watchFiles: [...watchFiles].sort(),
    adapterNames,
  };
}
