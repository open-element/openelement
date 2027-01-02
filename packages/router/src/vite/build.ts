import { cp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { VIEW_TRANSITION_CSS, VIEW_TRANSITION_FILE } from '../document.ts';
import type { DiscoveredProject } from '../route-discovery.ts';
import type { BuildLedger, BuildLedgerPage, IslandUsage } from '../types.ts';
import type { IslandAsset } from '../runtime/server.ts';
import { isWithinRoot } from '../cli/static-serve.ts';
import { withBasePath } from './transform.ts';
import type { ResolvedOpenElementOptions } from './options.ts';

/** One Vite client manifest entry. */
export interface ClientManifestEntry {
  file: string;
  name?: string;
  src?: string;
  isEntry?: boolean;
  imports?: readonly string[];
  dynamicImports?: readonly string[];
  css?: readonly string[];
}

/** Vite client manifest map. */
export interface ClientManifest {
  [key: string]: ClientManifestEntry;
}

/** Resolved client asset URLs used to build server manifests. */
export interface ClientBuildAssets {
  readonly islandAssets: Readonly<Record<string, IslandAsset>>;
  readonly islandLoaderScript: string | null;
  readonly formEnhanceScript: string | null;
  readonly globalStylesheets: readonly string[];
  readonly manifest: ClientManifest;
  readonly clientDir: string;
  readonly manifestPath: string;
}

interface RenderReport {
  readonly path: string;
  readonly islands: readonly string[];
  readonly islandDetails?: readonly { readonly tag: string; readonly activate: string }[];
  readonly formEnhanced: boolean;
  readonly scripts: readonly string[];
  readonly stylesheets: readonly string[];
}

function publicClientUrl(base: string, file: string): string {
  return withBasePath(base, `/client/${file.replace(/^\/+/, '')}`);
}

function findEntryByName(
  manifest: ClientManifest,
  name: string,
): { key: string; entry: ClientManifestEntry } | null {
  for (const [key, entry] of Object.entries(manifest)) {
    if (entry.name === name && entry.isEntry === true) return { key, entry };
  }
  return null;
}

/** Read Vite's client manifest and resolve island/entry asset URLs. */
export async function readClientBuildAssets(
  root: string,
  discovery: DiscoveredProject,
  options: ResolvedOpenElementOptions,
): Promise<ClientBuildAssets> {
  const clientDir = path.join(root, 'dist/client');
  const manifestPath = path.join(clientDir, '.vite/manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as ClientManifest;
  const islandAssets: Record<string, IslandAsset> = {};
  for (const component of discovery.components) {
    if (component.liveness !== 'live') continue;
    const found = findEntryByName(manifest, component.tag);
    if (!found) continue;
    const styles = (found.entry.css ?? []).map((file) => publicClientUrl(options.base, file));
    islandAssets[component.tag] = {
      script: publicClientUrl(options.base, found.entry.file),
      ...(styles.length === 1 ? { css: styles[0] } : {}),
      ...(styles.length > 1 ? { styles } : {}),
    };
  }
  for (const [tag, external] of Object.entries(options.externalIslands)) {
    const found = findEntryByName(manifest, tag);
    if (!found) continue;
    const styles = (found.entry.css ?? []).map((file) => publicClientUrl(options.base, file));
    islandAssets[tag] = {
      script: publicClientUrl(options.base, found.entry.file),
      ...(styles.length === 1 ? { css: styles[0] } : {}),
      ...(styles.length > 1 ? { styles } : {}),
    };
    void external;
  }
  const loader = findEntryByName(manifest, 'oe-island-loader');
  const formEnhance = findEntryByName(manifest, 'oe-form-enhance');
  const theme = findEntryByName(manifest, 'client-theme');
  const themeStyles = (theme?.entry.css ?? []).map((file) => publicClientUrl(options.base, file));
  return {
    islandAssets,
    islandLoaderScript: loader ? publicClientUrl(options.base, loader.entry.file) : null,
    formEnhanceScript: formEnhance ? publicClientUrl(options.base, formEnhance.entry.file) : null,
    globalStylesheets: themeStyles,
    manifest,
    clientDir,
    manifestPath,
  };
}

/** Generate the virtual SSR server entry source bundled to `dist/server/entry.js`. */
export function generateServerEntry(
  discovery: DiscoveredProject,
  assets: ClientBuildAssets,
  options: ResolvedOpenElementOptions,
): string {
  const imports: string[] = ['import { createOpenElementHandler } from "@openelement/router";'];
  const routeEntries: string[] = [];
  const apiEntries: string[] = [];
  let importIndex = 0;

  for (const route of discovery.routes) {
    const local = `route${importIndex++}`;
    imports.push(`import * as ${local} from ${JSON.stringify(route.file)};`);
    routeEntries.push(
      `  { path: ${JSON.stringify(route.path)}, file: ${JSON.stringify(route.relativeFile)}, module: ${local}, render: ${JSON.stringify(route.render)}, stream: ${String(route.stream)}, isNotFound: ${String(route.isNotFound)} }`,
    );
  }
  for (const route of discovery.virtualRoutes) {
    if (route.moduleId) {
      const local = `route${importIndex++}`;
      imports.push(`import * as ${local} from ${JSON.stringify(route.moduleId)};`);
      routeEntries.push(
        `  { path: ${JSON.stringify(route.path)}, module: ${local}, render: ${JSON.stringify(route.render ?? 'static')}, stream: ${String(route.stream === true)}, isNotFound: ${String(route.isNotFound === true)}${route.head ? `, head: ${JSON.stringify(route.head)}` : ''} }`,
      );
    } else if (route.html !== undefined) {
      routeEntries.push(
        `  { path: ${JSON.stringify(route.path)}, html: ${JSON.stringify(route.html)}, render: ${JSON.stringify(route.render ?? 'static')}, isNotFound: ${String(route.isNotFound === true)}${route.head ? `, head: ${JSON.stringify(route.head)}` : ''} }`,
      );
    }
  }
  for (const route of discovery.apiRoutes) {
    const local = `api${importIndex++}`;
    imports.push(`import * as ${local} from ${JSON.stringify(route.file)};`);
    apiEntries.push(
      `  { path: ${JSON.stringify(route.path)}, file: ${JSON.stringify(route.relativeFile)}, module: ${local} }`,
    );
  }
  let layoutExpr = 'undefined';
  if (discovery.layout) {
    const local = `layout${importIndex++}`;
    imports.push(`import * as ${local} from ${JSON.stringify(discovery.layout.file)};`);
    layoutExpr = local;
  }
  let appHeadExpr = 'undefined';
  if (discovery.head) {
    const local = `appHead${importIndex++}`;
    imports.push(`import * as ${local} from ${JSON.stringify(discovery.head.file)};`);
    appHeadExpr = local;
  }
  let middlewareExpr = 'undefined';
  if (discovery.middleware) {
    const local = `middleware${importIndex++}`;
    imports.push(`import * as ${local} from ${JSON.stringify(discovery.middleware.file)};`);
    middlewareExpr = local;
  }
  const manifestParts: string[] = [
    `routes: [\n${routeEntries.join(',\n')}\n]`,
    `apiRoutes: [\n${apiEntries.join(',\n')}\n]`,
    `layout: ${layoutExpr}`,
    `appHead: ${appHeadExpr}`,
    `middleware: ${middlewareExpr}`,
    `siteHead: ${JSON.stringify(options.head)}`,
    `base: ${JSON.stringify(options.base)}`,
    `speculationRules: ${JSON.stringify(options.speculationRules ?? false)}`,
    `viewTransitions: ${String(options.viewTransitions)}`,
    `islandAssets: ${JSON.stringify(assets.islandAssets)}`,
    `islandStrategies: ${JSON.stringify(
      Object.fromEntries(
        Object.entries(options.externalIslands).map(([tag, external]) => [tag, external.activate]),
      ),
    )}`,
    `islandLoaderScript: ${JSON.stringify(assets.islandLoaderScript)}`,
    `formEnhanceScript: ${JSON.stringify(assets.formEnhanceScript)}`,
    `globalStylesheets: ${JSON.stringify(assets.globalStylesheets)}`,
    `csrf: {}`,
  ];
  if (options.middleware.corsOrigin !== undefined) {
    manifestParts.push(`corsOrigin: ${JSON.stringify(options.middleware.corsOrigin)}`);
  }
  return [
    ...imports,
    '',
    'const manifest = {',
    ...manifestParts.map((part) => `  ${part},`),
    '};',
    '',
    'const openElementHandler = createOpenElementHandler(manifest);',
    'export { openElementHandler as handler };',
    'export const fetch = openElementHandler;',
    'export default { fetch: openElementHandler };',
    '',
  ].join('\n');
}

/** Node HTTP starter emitted beside `entry.js` as `dist/server/start.js`. */
export function generateNodeStarter(): string {
  return [
    "import { createServer } from 'node:http';",
    "import app from './entry.js';",
    '',
    'const handler = typeof app === "function" ? app : app.fetch;',
    'const port = Number(process.env.PORT ?? 3000);',
    'const host = process.env.HOST ?? "0.0.0.0";',
    '',
    'function safeHost(raw) {',
    '  if (typeof raw !== "string" || raw.length === 0 || raw.length > 255) return "localhost";',
    '  for (const ch of raw) {',
    '    const code = ch.codePointAt(0) ?? 0;',
    '    if (code <= 0x20 || code === 0x7f || code === 47 || code === 92 || code === 64 || code === 63 || code === 35 || code === 0xa0) return "localhost";',
    '  }',
    '  return raw;',
    '}',
    '',
    'function requestUrl(req) {',
    '  const raw = req.url ?? "/";',
    '  if (!raw.startsWith("/")) return null;',
    '  for (const ch of raw) {',
    '    const code = ch.codePointAt(0) ?? 0;',
    '    if (code <= 0x20 || code === 0x7f) return null;',
    '  }',
    '  try {',
    '    return new URL(`http://${safeHost(req.headers.host)}${raw}`);',
    '  } catch {',
    '    return null;',
    '  }',
    '}',
    '',
    'createServer(async (req, res) => {',
    '  try {',
    '    const url = requestUrl(req);',
    '    if (!url) {',
    '      res.statusCode = 400;',
    '      res.end("Bad Request");',
    '      return;',
    '    }',
    '    const headers = new Headers();',
    '    for (const [name, value] of Object.entries(req.headers)) {',
    '      if (Array.isArray(value)) for (const item of value) headers.append(name, item);',
    '      else if (value !== undefined) headers.set(name, value);',
    '    }',
    '    const method = req.method ?? "GET";',
    '    const chunks = [];',
    '    if (method !== "GET" && method !== "HEAD") {',
    '      for await (const chunk of req) chunks.push(Buffer.from(chunk));',
    '    }',
    '    const request = new Request(url.href, {',
    '      method,',
    '      headers,',
    '      ...(method === "GET" || method === "HEAD" ? {} : { body: Buffer.concat(chunks) }),',
    '    });',
    '    const response = await handler(request);',
    '    res.statusCode = response.status;',
    '    res.statusMessage = response.statusText;',
    '    const setCookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : null;',
    '    response.headers.forEach((value, name) => {',
    '      if (setCookies && name.toLowerCase() === "set-cookie") return;',
    '      res.setHeader(name, value);',
    '    });',
    '    if (setCookies && setCookies.length > 0) res.setHeader("Set-Cookie", setCookies);',
    '    if (response.body) {',
    '      for await (const chunk of response.body) res.write(Buffer.from(chunk));',
    '    }',
    '    res.end();',
    '  } catch (error) {',
    '    if (!res.headersSent) res.statusCode = 500;',
    '    res.end("Internal Server Error");',
    '    console.error(error);',
    '  }',
    '}).listen(port, host, () => {',
    '  console.log(`openElement server listening on http://${host}:${port}`);',
    '});',
    '',
  ].join('\n');
}

function trimLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) start++;
  return value.slice(start);
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(0, end);
}

function hasTraversalSegments(value: string): boolean {
  if (value.includes('\0') || value.includes('\\')) return true;
  return value.split('/').some((segment) => segment === '..');
}

function safeResolveWithin(root: string, relative: string): string | null {
  if (relative.includes('\0') || relative.includes('\\') || path.isAbsolute(relative)) return null;
  if (hasTraversalSegments(relative)) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  return isWithinRoot(base, target) ? target : null;
}

function htmlOutputPath(routePath: string): string {
  if (routePath === '/') return 'index.html';
  if (routePath === '/404') return '404.html';
  if (!routePath.startsWith('/') || hasTraversalSegments(routePath)) {
    throw new Error(`[openElement] build: unsafe route path ${JSON.stringify(routePath)}.`);
  }
  const clean = trimTrailingSlashes(trimLeadingSlashes(routePath));
  return `${clean}/index.html`;
}

function extractScriptSources(html: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  while (cursor < html.length) {
    const open = html.indexOf('<script', cursor);
    if (open === -1) break;
    const close = html.indexOf('>', open + 7);
    if (close === -1) break;
    const attrs = html.slice(open + 7, close);
    cursor = close + 1;
    let i = 0;
    while (i < attrs.length) {
      const eq = attrs.indexOf('src=', i);
      if (eq === -1) break;
      const quote = attrs[eq + 4];
      if (quote !== '"' && quote !== "'") {
        i = eq + 5;
        continue;
      }
      const end = attrs.indexOf(quote, eq + 5);
      if (end === -1) break;
      out.push(attrs.slice(eq + 5, end));
      break;
    }
  }
  return out;
}

async function collectShadowCss(discovery: DiscoveredProject): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const root = path.resolve(discovery.root);
  let realRoot = root;
  try {
    realRoot = await realpath(root);
  } catch {
    // root may not resolve during a synthetic discovery
  }
  for (const component of discovery.components) {
    if (component.rootMode === 'light' || component.cssImports.length === 0) continue;
    const chunks: string[] = [];
    for (const specifier of component.cssImports) {
      const clean = specifier.split('?', 1)[0] ?? specifier;
      if (
        clean.length === 0 ||
        path.isAbsolute(clean) ||
        clean.includes('\\') ||
        clean.includes('\0') ||
        clean.split('/').includes('..')
      ) {
        continue;
      }
      const file = path.resolve(path.dirname(component.file), clean);
      try {
        const real = await realpath(file);
        if (!isWithinRoot(realRoot, real)) continue;
        chunks.push(await readFile(real, 'utf8'));
      } catch {
        // missing optional side-effect stylesheet: keep the build resilient
      }
    }
    if (chunks.length > 0) out.set(component.tag, chunks.join('\n'));
  }
  return out;
}

interface MeasureResult {
  readonly bytes: number;
  readonly gzipBytes: number;
  readonly unresolvedScripts: string[];
}

async function measureScripts(
  scripts: readonly string[],
  assets: ClientBuildAssets,
  distPublic: string,
  base: string,
): Promise<MeasureResult> {
  let bytes = 0;
  let gzipBytes = 0;
  const unresolved = new Set<string>();
  const visitedFiles = new Set<string>();
  const manifestByFile = new Map<string, { key: string; entry: ClientManifestEntry }>();
  for (const [key, entry] of Object.entries(assets.manifest)) {
    manifestByFile.set(entry.file, { key, entry });
  }
  const clientRoot = path.resolve(assets.clientDir);
  let realClientRoot = clientRoot;
  try {
    realClientRoot = await realpath(clientRoot);
  } catch {
    // client output may not exist in synthetic fixtures
  }
  const publicRoot = path.resolve(distPublic);
  let realPublicRoot = publicRoot;
  try {
    realPublicRoot = await realpath(publicRoot);
  } catch {
    // dist-public may not exist in synthetic fixtures
  }
  const visitFile = async (
    file: string,
    absPath: string,
    root: string,
    realRoot: string,
  ): Promise<boolean> => {
    if (hasTraversalSegments(file) || path.isAbsolute(file)) return false;
    const resolved = path.resolve(absPath);
    if (!isWithinRoot(root, resolved)) return false;
    let real: string;
    try {
      real = await realpath(resolved);
    } catch {
      return false;
    }
    if (!isWithinRoot(realRoot, real)) return false;
    if (visitedFiles.has(real)) return true;
    let content: Buffer;
    try {
      content = await readFile(real);
    } catch {
      return false;
    }
    visitedFiles.add(real);
    bytes += content.byteLength;
    gzipBytes += gzipSync(content, { level: 9 }).length;
    return true;
  };
  const visitKey = async (key: string): Promise<boolean> => {
    const entry = assets.manifest[key];
    if (!entry) return false;
    const ok = await visitFile(
      entry.file,
      path.join(clientRoot, entry.file),
      clientRoot,
      realClientRoot,
    );
    for (const dep of entry.imports ?? []) await visitKey(dep);
    return ok;
  };
  const stripBase = (url: string): string => {
    if (base === '/' || base === '') return url;
    const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
    return url.startsWith(prefix) ? url.slice(prefix.length) || '/' : url;
  };
  for (const raw of scripts) {
    const url = raw.split(/[?#]/, 1)[0] ?? raw;
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url) || url.startsWith('//')) {
      unresolved.add(raw);
      continue;
    }
    const relativeUrl = stripBase(url);
    if (relativeUrl.startsWith('/client/')) {
      const file = relativeUrl.slice('/client/'.length);
      const found = manifestByFile.get(file);
      if (found) {
        const ok = await visitKey(found.key);
        if (!ok) unresolved.add(raw);
      } else if (
        !(await visitFile(file, path.join(clientRoot, file), clientRoot, realClientRoot))
      ) {
        unresolved.add(raw);
      }
      continue;
    }
    const publicFile = path.join(publicRoot, trimLeadingSlashes(relativeUrl));
    if (
      !(await visitFile(trimLeadingSlashes(relativeUrl), publicFile, publicRoot, realPublicRoot))
    ) {
      unresolved.add(raw);
    }
  }
  return { bytes, gzipBytes, unresolvedScripts: [...unresolved] };
}

/** Prerender static pages, copy client assets/public files, and build the ledger. */
export async function finalizeBuild(input: {
  root: string;
  discovery: DiscoveredProject;
  options: ResolvedOpenElementOptions;
  assets: ClientBuildAssets;
}): Promise<BuildLedger> {
  const { root, discovery, options, assets } = input;
  const distPublic = path.join(root, 'dist-public');
  const distClient = path.join(root, 'dist/client');
  const distServer = path.join(root, 'dist/server');
  await rm(distPublic, { recursive: true, force: true });
  await mkdir(distPublic, { recursive: true });
  try {
    await cp(path.join(root, 'public'), distPublic, { recursive: true });
  } catch {
    // no public directory configured
  }
  try {
    await cp(path.join(distClient, 'assets'), path.join(distPublic, 'client/assets'), {
      recursive: true,
    });
  } catch {
    // no client assets emitted
  }
  try {
    await cp(path.join(distClient, 'assets'), path.join(distPublic, 'assets'), {
      recursive: true,
    });
  } catch {
    // no client assets emitted
  }
  try {
    for (const entry of await readdir(distClient, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      await cp(path.join(distClient, entry.name), path.join(distPublic, entry.name));
    }
  } catch {
    // no root client outputs emitted
  }
  if (options.viewTransitions) {
    const target = path.join(distPublic, VIEW_TRANSITION_FILE);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, VIEW_TRANSITION_CSS, 'utf8');
  }
  const shadowCss = await collectShadowCss(discovery);
  for (const [tag, css] of shadowCss) {
    if (!/^[a-zA-Z0-9._-]+$/.test(tag) || tag.includes('..')) continue;
    const target = safeResolveWithin(distPublic, `client/assets/oe-${tag}.css`);
    if (!target) throw new Error(`[openElement] build: unsafe shadow CSS output for ${tag}.`);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, css, 'utf8');
  }
  await mkdir(distServer, { recursive: true });
  await writeFile(path.join(distServer, 'start.js'), generateNodeStarter(), 'utf8');

  const entryPath = path.join(distServer, 'entry.js');
  const entryModule = (await import(`${pathToFileURL(entryPath).href}?t=${Date.now()}`)) as {
    default?:
      | { fetch?: (request: Request) => Promise<Response> }
      | ((request: Request) => Promise<Response>);
    fetch?: (request: Request) => Promise<Response>;
    handler?: (request: Request) => Promise<Response>;
  };
  const app = entryModule.default ?? entryModule;
  const serverFetch =
    typeof app === 'function' ? app : (entryModule.fetch ?? entryModule.handler ?? app.fetch);
  if (typeof serverFetch !== 'function') {
    throw new Error('[openElement] built dist/server/entry.js does not export a fetch handler.');
  }

  const globalHolder = globalThis as unknown as {
    __oeOnPageRendered?: (report: RenderReport) => void;
  };
  const previousHook = globalHolder.__oeOnPageRendered;
  let activePath: string | null = null;
  let capturedReport: RenderReport | null = null;
  globalHolder.__oeOnPageRendered = (report: RenderReport): void => {
    if (activePath === report.path) capturedReport = report;
  };

  const ledgerPages: BuildLedgerPage[] = [];
  const islandManifestRecords: Array<{
    route: string;
    islands: Array<{ tagName: string; chunkUrl: string; strategy: string }>;
  }> = [];
  const knownIslandTags = Object.keys(assets.islandAssets);
  const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    const targets: Array<{
      path: string;
      run: (request: Request) => Promise<Response>;
      staticHtml?: string;
    }> = [];
    for (const route of discovery.routes) {
      if (route.render === 'dynamic') continue;
      if (route.path.includes(':') || route.path.includes('*')) continue;
      targets.push({
        path: route.path,
        run: (request: Request) => serverFetch(request),
      });
    }
    for (const route of discovery.virtualRoutes) {
      if ((route.render ?? 'static') === 'dynamic') continue;
      if (route.path.includes(':') || route.path.includes('*')) continue;
      if (route.moduleId || route.html !== undefined) {
        targets.push({ path: route.path, run: (request: Request) => serverFetch(request) });
      } else if (route.handler) {
        const handler = route.handler;
        targets.push({
          path: route.path,
          run: (request: Request) => Promise.resolve(handler(request, {})),
        });
      }
    }
    targets.sort((a, b) => a.path.localeCompare(b.path));

    for (const target of targets) {
      capturedReport = null;
      activePath = target.path;
      const request = new Request(new URL(target.path, 'http://openelement.local'), {
        method: 'GET',
        headers: { accept: 'text/html' },
      });
      const response = await target.run(request);
      const html = await response.text();
      activePath = null;
      const htmlFile = htmlOutputPath(target.path);
      const outputFile = safeResolveWithin(distPublic, htmlFile);
      if (!outputFile) {
        throw new Error(`[openElement] build: unsafe output path for ${target.path}.`);
      }
      await mkdir(path.dirname(outputFile), { recursive: true });
      await writeFile(outputFile, html, 'utf8');
      const report = capturedReport as RenderReport | null;
      const scripts = report ? [...report.scripts] : extractScriptSources(html);
      const measured = await measureScripts(scripts, assets, distPublic, options.base);
      const details = new Map(
        (report?.islandDetails ?? []).map((detail) => [detail.tag, detail.activate]),
      );
      const presentTags = knownIslandTags
        .filter((tag) => new RegExp(`<${escapeRegExp(tag)}(?=[\\s/>])`).test(html))
        .toSorted();
      islandManifestRecords.push({
        route: target.path.length > 1 ? trimTrailingSlashes(target.path) : '/',
        islands: presentTags.flatMap((tag) => {
          const asset = assets.islandAssets[tag];
          if (!asset?.script) return [];
          return [
            {
              tagName: tag,
              chunkUrl: asset.script,
              strategy: details.get(tag) ?? options.externalIslands[tag]?.activate ?? 'load',
            },
          ];
        }),
      });
      ledgerPages.push({
        path: target.path,
        htmlFile,
        islands: report ? [...report.islands] : [],
        javascriptBytes: measured.bytes,
        javascriptGzipBytes: measured.gzipBytes,
        unresolvedScripts: measured.unresolvedScripts,
      });
    }
  } finally {
    if (previousHook) globalHolder.__oeOnPageRendered = previousHook;
    else delete globalHolder.__oeOnPageRendered;
  }

  ledgerPages.sort((a, b) => a.path.localeCompare(b.path));
  const ledger: BuildLedger = { pages: ledgerPages };
  const manifestDir = path.join(distPublic, 'island-manifests');
  await mkdir(manifestDir, { recursive: true });
  for (const record of islandManifestRecords) {
    const hash = createHash('sha256').update(record.route).digest('hex');
    await writeFile(
      path.join(manifestDir, `page-${hash}.json`),
      `${JSON.stringify(
        {
          route: record.route,
          islands: record.islands,
          builtAt: '1970-01-01T00:00:00.000Z',
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  }
  const publicViteManifestDir = path.join(distPublic, 'client', '.vite');
  await mkdir(publicViteManifestDir, { recursive: true });
  await copyFileIfPresent(
    path.join(distClient, '.vite', 'manifest.json'),
    path.join(publicViteManifestDir, 'manifest.json'),
  );
  try {
    for (const adapter of options.adapters) {
      if (typeof adapter.onBuildComplete === 'function') {
        await adapter.onBuildComplete(ledger, distPublic);
      }
    }
  } finally {
    await rm(publicViteManifestDir, { recursive: true, force: true });
  }
  await writePublishManifest(distPublic, path.join(root, 'dist'), options);
  return ledger;
}

async function listPublicFiles(dir: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory())
      out.push(...(await listPublicFiles(path.join(dir, entry.name), relative)));
    else if (entry.isFile()) out.push(relative);
  }
  return out.sort();
}

function isHashedAsset(relative: string): boolean {
  let rest: string;
  if (relative.startsWith('client/assets/')) rest = relative.slice('client/assets/'.length);
  else if (relative.startsWith('assets/')) rest = relative.slice('assets/'.length);
  else return false;
  if (rest.length === 0 || rest.includes('..') || rest.includes('\\') || rest.includes('\0')) {
    return false;
  }
  const dot = rest.lastIndexOf('.');
  if (dot <= 0 || dot === rest.length - 1) return false;
  const ext = rest.slice(dot + 1);
  for (let i = 0; i < ext.length; i++) {
    const code = ext.charCodeAt(i);
    if (
      !((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122))
    ) {
      return false;
    }
  }
  const slash = rest.lastIndexOf('/');
  let dash = rest.lastIndexOf('-', dot - 1);
  while (dash > slash) {
    const hash = rest.slice(dash + 1, dot);
    if (hash.length >= 6) {
      let validHash = true;
      for (let i = 0; i < hash.length; i++) {
        const code = hash.charCodeAt(i);
        if (
          !(
            (code >= 48 && code <= 57) ||
            (code >= 65 && code <= 90) ||
            (code >= 97 && code <= 122) ||
            code === 45 ||
            code === 95
          )
        ) {
          validHash = false;
          break;
        }
      }
      if (validHash) return true;
    }
    dash = dash > 0 ? rest.lastIndexOf('-', dash - 1) : -1;
  }
  return false;
}

async function writePublishManifest(
  distPublic: string,
  distRoot: string,
  options: ResolvedOpenElementOptions,
): Promise<void> {
  const files: Array<{
    path: string;
    size: number;
    sha256: string;
    cacheControl: string;
  }> = [];
  for (const relative of await listPublicFiles(distPublic)) {
    const bytes = await readFile(path.join(distPublic, relative));
    const immutable = isHashedAsset(relative);
    files.push({
      path: relative,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      cacheControl: immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
  }
  const base = options.base && options.base !== '/' ? trimTrailingSlashes(options.base) : undefined;
  await writeFile(
    path.join(distRoot, 'publish-manifest.json'),
    `${JSON.stringify(
      {
        version: 3,
        complete: true,
        owner: createHash('sha256').update('openElement').digest('hex'),
        ...(base ? { base } : {}),
        files,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
}

async function copyFileIfPresent(source: string, target: string): Promise<void> {
  try {
    await writeFile(target, await readFile(source));
  } catch {
    // No Vite manifest emitted for this build.
  }
}

/** Extract scripts helper used by dev/build tests. */
export function extractScriptSrcs(html: string): string[] {
  return extractScriptSources(html);
}

/** Helper to describe islands usage for external callers. */
export function usageTags(islands: readonly IslandUsage[]): string[] {
  return islands.map((island) => island.tag);
}
