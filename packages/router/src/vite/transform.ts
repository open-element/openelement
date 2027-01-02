import { stat } from 'node:fs/promises';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeModule,
  compileComponent,
  compileServerModule,
  deriveComponentTag,
  transformTypeScript,
  type AnalyzedComponent,
  type CompileComponentOptions,
  type ModuleAnalysis,
  type ResolveImport,
  type ResolvedComponentTarget,
} from '@openelement/compiler';

const SELF_FILE = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF_FILE);
const IS_SOURCE = SELF_FILE.endsWith('.ts');
const MODULE_EXT = IS_SOURCE ? '.ts' : '.js';

/** Router package root directory. */
export const ROUTER_PACKAGE_ROOT: string = path.resolve(HERE, '../..');

/** Module file of the client island bootstrapper. */
export const ISLAND_LOADER_SOURCE: string = path.resolve(
  HERE,
  `../client/island-loader${MODULE_EXT}`,
);

/** Module file of the enhanced-form client module. */
export const FORM_ENHANCE_SOURCE: string = path.resolve(
  HERE,
  `../client/form-enhance${MODULE_EXT}`,
);

function routerSource(relative: string): string {
  return path.join(ROUTER_PACKAGE_ROOT, relative);
}

function siblingSource(packageName: string, relative: string): string {
  return path.resolve(ROUTER_PACKAGE_ROOT, '..', packageName, relative);
}

/** Workspace source aliases used only when running directly from repository TypeScript sources. */
export const FRAMEWORK_ALIASES: ReadonlyMap<string, string> = IS_SOURCE
  ? new Map<string, string>([
      ['@openelement/router', routerSource('src/index.ts')],
      ['@openelement/router/vite', routerSource('src/vite/index.ts')],
      ['@openelement/router/vite/http', routerSource('src/vite/http.ts')],
      ['@openelement/router/http', routerSource('src/http.ts')],
      ['@openelement/router/client', routerSource('src/client/router.ts')],
      ['@openelement/router/middleware', routerSource('src/middleware.ts')],
      ['@openelement/router/lit', routerSource('src/lit.ts')],
      ['@openelement/router/lit/hydrate', routerSource('src/lit-hydrate.ts')],
      ['@openelement/router/hono', routerSource('src/hono.ts')],
      ['@openelement/element', siblingSource('element', 'src/index.ts')],
      ['@openelement/element/runtime', siblingSource('element', 'src/runtime/index.ts')],
      ['@openelement/element/html', siblingSource('element', 'src/html.ts')],
      ['@openelement/element/security', siblingSource('element', 'src/security.ts')],
      ['@openelement/element/internal/security', siblingSource('element', 'src/security.ts')],
      ['@openelement/element/jsx-runtime', siblingSource('element', 'src/jsx-runtime.ts')],
      ['@openelement/element/jsx-dev-runtime', siblingSource('element', 'src/jsx-dev-runtime.ts')],
      ['@openelement/element/css-modules', siblingSource('element', 'src/css-modules.d.ts')],
      ['@openelement/protocol', siblingSource('protocol', 'src/index.ts')],
      ['@openelement/protocol/errors', siblingSource('protocol', 'src/errors.ts')],
      ['@openelement/protocol/island', siblingSource('protocol', 'src/island.ts')],
      ['@openelement/protocol/security', siblingSource('protocol', 'src/security.ts')],
      ['@openelement/protocol/manifest', siblingSource('protocol', 'src/manifest.ts')],
      ['@openelement/protocol/signal', siblingSource('protocol', 'src/signal.ts')],
    ])
  : new Map<string, string>();

/** Join a framework base path and an absolute public href. */
export function withBasePath(base: string | undefined, href: string): string {
  if (!base || base === '/' || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href) || href.startsWith('//')) {
    return href;
  }
  const prefix = base.endsWith('/') ? base.slice(0, -1) : base;
  return href.startsWith('/') ? `${prefix}${href}` : `${prefix}/${href}`;
}

function toPosix(value: string): string {
  return value.replaceAll('\\', '/');
}

async function isFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile();
  } catch {
    return false;
  }
}

/** Resolve one relative file import to an existing source file, if any. */
export async function resolveImportFile(
  specifier: string,
  importer: string,
): Promise<string | null> {
  const clean = specifier.split('?', 1)[0] ?? specifier;
  if (!clean.startsWith('.') && !clean.startsWith('/')) return null;
  const base = path.resolve(path.dirname(importer), clean);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.jsx`,
    `${base}.ts`,
    `${base}.js`,
    path.join(base, 'index.tsx'),
    path.join(base, 'index.jsx'),
    path.join(base, 'index.ts'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

function primaryOf(analysis: ModuleAnalysis): AnalyzedComponent | null {
  return (
    analysis.defaultComponent ??
    analysis.components.find((component) => component.liveness === 'live') ??
    analysis.components[0] ??
    analysis.localComponents[0] ??
    null
  );
}

const targetPrimaryCache = new Map<string, Promise<AnalyzedComponent | null>>();

/** Clear cached imported-target analyses between builds or dev invalidations. */
export function clearResolveImportCache(): void {
  targetPrimaryCache.clear();
}

function analyzeImportTarget(resolved: string): Promise<AnalyzedComponent | null> {
  let pending = targetPrimaryCache.get(resolved);
  if (!pending) {
    pending = (async (): Promise<AnalyzedComponent | null> => {
      let targetSource: string;
      try {
        targetSource = await readFile(resolved, 'utf8');
      } catch {
        return null;
      }
      const targetAnalysis = analyzeModule(targetSource, resolved);
      return primaryOf(targetAnalysis);
    })();
    targetPrimaryCache.set(resolved, pending);
  }
  return pending;
}

/**
 * Build the compiler `resolveImport` callback for one importer by inspecting
 * relative component imports (live island vs static component).
 */
export async function prepareResolveImport(code: string, filePath: string): Promise<ResolveImport> {
  const analysis = analyzeModule(code, filePath);
  const targets = new Map<string, ResolvedComponentTarget>();
  for (const binding of analysis.componentImports) {
    if (targets.has(binding.source)) continue;
    if (binding.source.includes('?')) continue;
    const source = binding.source.split('?', 1)[0] ?? binding.source;
    if (source.endsWith('.css')) continue;
    const resolved = await resolveImportFile(binding.source, filePath);
    if (!resolved) continue;
    const ext = path.extname(resolved).toLowerCase();
    if (ext !== '.tsx' && ext !== '.jsx') continue;
    const primary = await analyzeImportTarget(resolved);
    if (!primary) continue;
    const moduleId = toPosix(resolved);
    if (primary.liveness === 'live') {
      targets.set(binding.source, {
        kind: 'live',
        tag: primary.tag,
        moduleId,
        ssrExport: `${primary.name}__ssr`,
      });
    } else {
      targets.set(binding.source, {
        kind: 'static',
        tag: primary.tag,
        moduleId,
        ssrExport: primary.name,
      });
    }
  }
  return (specifier: string): ResolvedComponentTarget | null => targets.get(specifier) ?? null;
}

function shadowStyleHref(
  filePath: string,
  specifier: string,
  importer: string,
  dev: boolean,
  base: string | undefined,
): string {
  const tag = deriveComponentTag(filePath);
  if (dev) {
    const abs = specifier.startsWith('/')
      ? specifier
      : path.resolve(path.dirname(importer), specifier);
    return `/@fs/${toPosix(abs)}?direct`;
  }
  return withBasePath(base, `/client/assets/oe-${tag}.css`);
}

/** Compile one TSX/JSX module for the SSR environment. */
export async function compileSsrFile(
  code: string,
  filePath: string,
  options: { base?: string; dev?: boolean } = {},
): Promise<string> {
  const resolveImport = await prepareResolveImport(code, filePath);
  const result = compileServerModule(code, {
    filePath,
    resolveImport,
    stripSideEffectCss: true,
    resolveStyleUrl: (specifier, importer) =>
      shadowStyleHref(filePath, specifier, importer, options.dev === true, options.base),
  });
  return transformTypeScript(result.ssrCode, filePath, 'js');
}

/** Compile one TSX/JSX island module for the client environment. */
export async function compileClientFile(
  code: string,
  filePath: string,
  options: { base?: string; dev?: boolean } = {},
): Promise<{ code: string; tag: string; liveness: 'live' | 'static' }> {
  const analysis = analyzeModule(code, filePath);
  const hasComponent =
    analysis.defaultComponent !== null ||
    analysis.components.length > 0 ||
    analysis.localComponents.length > 0;
  if (!hasComponent) {
    return {
      code: await transformTypeScript(code, filePath),
      tag: deriveComponentTag(filePath),
      liveness: 'static',
    };
  }
  const result = compileComponent(code, {
    filePath,
    resolveStyleUrl: (specifier, importer) =>
      shadowStyleHref(filePath, specifier, importer, options.dev === true, options.base),
    __oeTarget: 'client',
  } as CompileComponentOptions & { readonly __oeTarget: 'client' });
  const js = await transformTypeScript(result.clientCode, filePath, 'js');
  return { code: js, tag: result.tag, liveness: result.liveness };
}
