import {
  analyzeRouteExports,
  normalizePageAndFormSource,
  validateDirectPage,
  validateErrorBoundary,
} from '../page-source.ts';
/**
 * route-scanner.ts - Route scanner
 * Scans the routes directory and generates a route map.
 * Produces the virtual:routes module.
 *
 * Phase 1 enhancement: support for _renderer.ts / _layout.tsx / _error.tsx special files.
 *
 * Phase 2 enhancement: support for package islands auto-detection.
 * Packages can export an `islands` array in their main entry.
 *
 * Convention (minimal augmentation):
 * - _renderer.ts / _layout.tsx: exports a server wrapper around rendered route HTML
 * - _error.tsx: exports the nearest-enclosing error-boundary component
 * - Files starting with _ are not route handlers but are loaded by the framework
 *   (nested `_middleware.ts` is removed in Beta 3 and rejected with OE-MIGRATE-001)
 *
 * ─── SSR import discovery ─────────────────────────────────────
 *
 * This file discovers islands but does NOT import them (static scan only):
 *
 * 1. Local island files:
 *    - Scanned by `scanIslands()`
 *    - Metadata read by `scanIslandMeta()` (static, no import)
 *    - SSR decision: `openElement.ssr` field (static read, no import)
 *
 * 2. Package manifest islands:
 *    - Discovered by `scanPackageManifests()`
 *    - Imports package module to read `manifest` export
 *    - Browser-only packages: caught by try/catch
 *    - SSR decision: `manifest.declarations[].openElement.ssr` field
 *
 * 3. CEM manifests:
 *    - `scanCemManifests()` reads custom-elements.json without importing code.
 *    - `parseCem()` and `classifyCemManifest()` establish compatibility facts.
 *
 * 4. Nested compiled custom elements:
 *    - NOT handled in this file
 *    - Static component discovery is owned by `static-component-scanner.ts`;
 *      recursive expansion is owned by the generated SSG render runtime.
 *
 * TypeScript/TSX meaning is owned by the bundler-neutral compiler semantic
 * core. This scanner owns only file discovery, route paths, and delivery data.
 */

import ts from '@openelement/compiler/internal/typescript';
import type { RouteEntry, SpecialFileType } from '../../framework.ts';
import { createLogger } from '@openelement/element/internal/logger';
import { normalizeSeparators, pathToTagName } from '@openelement/element/internal/build-utils';
import { basename, dirname, join, resolve } from 'pathe';
import {
  buildError,
  RouteAuthoringErrorCode,
  RouteScanErrorCode,
  ScanSurfaceErrorCode,
} from '../../../internal/error-codes.ts';
import { safeReadDir, safeStat } from './route-scanner-fs.ts';
import { readScannedSource } from '../scan-pass.ts';
import type { ModuleScanSources } from '../scan-module-sources.ts';
import { isSourceModulePath, SOURCE_MODULE_EXTENSIONS } from '../source-extensions.ts';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import type { PageModuleCarrier, PageModuleFacts } from './page-classification.ts';
import { buildPageModuleFacts } from './page-module-source.ts';

/** Scanner side-channel facts consumed by entry codegen (not part of protocol RouteEntry). */
export interface ScannedRouteExtras {
  /** Explicit module specifier override (adapter virtual routes, out-of-root modules). */
  importPath?: string;
  /** Page or layout module exports a named `middleware` binding. */
  hasPageMiddleware?: boolean;
  /** Entry was contributed by an OpenElementAdapter virtual route declaration. */
  adapterRoute?: boolean;
  /** Original adapter moduleId (may be a `virtual:` id or carry a `?` query). */
  adapterModuleId?: string;
}

export type ScannedRouteEntry = RouteEntry & PageModuleCarrier & ScannedRouteExtras;

/**
 * One Tier-2 degradation note the route scan collected: a structured,
 * non-fatal record (code + location + reason) the build pass surfaces
 * through the build-diagnostics envelope channel (#1612). Never a crash,
 * never a silent drop.
 */
export interface RouteScanDiagnostic {
  code: string;
  severity: 'warning' | 'info';
  file: string;
  message: string;
}

/**
 * Startup, buildStart and watcher scans share one collector per plugin instance.
 * Draining notes preserves deduplication across passes of that instance.
 */
export class RouteScanDiagnostics {
  private readonly pending: RouteScanDiagnostic[] = [];
  private readonly seen = new Set<string>();
  private readonly ignoredTagNames = new Set<string>();

  firstIgnoredTagName(file: string): boolean {
    if (this.ignoredTagNames.has(file)) return false;
    this.ignoredTagNames.add(file);
    return true;
  }

  note(
    severity: RouteScanDiagnostic['severity'],
    code: string,
    fullPath: string,
    message: string,
  ): void {
    const file = resolve(fullPath);
    const key = `${code}\u0000${file}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.pending.push({ code, severity, file, message });
  }

  take(): RouteScanDiagnostic[] {
    return this.pending.splice(0);
  }
}

// Direct scanRoutes callers retain the process-wide drain and reset contract.
let standaloneDiagnostics = new RouteScanDiagnostics();

export function takeRouteScanDiagnostics(): RouteScanDiagnostic[] {
  return standaloneDiagnostics.take();
}

/**
 * #577: a page's enhanced form may live in an imported component — scanning
 * only the route source would silently drop the enhancement layer. Follow
 * project-local relative imports (bounded depth, cycle-safe) and scan those
 * sources too.
 */
async function sourceTreeHasEnhancedForms(
  filePath: string,
  source: string,
  depth = 0,
  seen: Set<string> = new Set(),
  sources?: ModuleScanSources,
): Promise<boolean> {
  const semantics =
    sources === undefined
      ? analyzeModuleSemantics(source, filePath, { vocabulary: ROUTER_MODULE_VOCABULARY })
      : sources.analyzeRouterModule(source, filePath);
  if (semantics.enhancedForm) return true;
  if (depth >= 3 || seen.has(filePath)) return false;
  seen.add(filePath);
  const dir = dirname(filePath);
  for (const specifier of semantics.relativeImports) {
    const candidates = [
      specifier,
      ...SOURCE_MODULE_EXTENSIONS.map((extension) => specifier + extension),
    ];
    for (const rel of candidates) {
      const candidate = join(dir, rel);
      const imported = await readScannedSource(sources, candidate);
      if (imported === undefined) continue;
      if (await sourceTreeHasEnhancedForms(candidate, imported, depth + 1, seen, sources)) {
        return true;
      }
      break;
    }
  }
  return false;
}

const log = createLogger('scanner');

/** @internal Re-arm standalone scans without affecting live plugin instances. */
export function resetRouteScanDiagnosticsForTests(): void {
  standaloneDiagnostics = new RouteScanDiagnostics();
}

/**
 * Convert a route file path to a URL path pattern.
 * e.g., 'index.ts' -> '/', 'about.ts' -> '/about', 'posts/[id].ts' -> '/posts/:id'
 *
 * Uses URLPattern-compatible syntax where possible.
 * URLPattern is the WHATWG standard for URL matching (section7.2).
 * Pattern :param is compatible with both Hono and URLPattern.
 */
export function parseRouteFilePath(filePath: string): string {
  // Normalize separators - handle Windows backslash paths
  let p = normalizeSeparators(filePath);

  // Path utility: regex is the appropriate tool
  p = p.replace(/\.[^.]+$/, '');

  // Path utility: converts [param] to :param
  // #556: a catch-all segment [...path] becomes the Hono
  // named regex parameter :path{.+} (matches across '/'), not the literal
  // single-segment ':...path' the naive replacement produced.
  p = p.replace(/\[\.\.\.([^\]]+)\]/g, ':$1{.+}');
  p = p.replace(/\[([^\]]+)\]/g, ':$1');

  // Handle index
  if (p === 'index') return '/';
  if (p.endsWith('/index')) {
    p = p.slice(0, -6); // Remove trailing /index
    // After stripping /index, check if the result is the root index
    if (p === 'index' || p === '') return '/';
  }

  // Ensure leading slash
  if (!p.startsWith('/')) p = '/' + p;

  return p;
}

/**
 * Determine route type from file path.
 * Files under 'api/' subdirectory are API routes.
 */
function getRouteType(filePath: string): 'page' | 'api' {
  const normalized = filePath.replaceAll('\\', '/');
  return normalized.startsWith('api/') || normalized.includes('/api/') ? 'api' : 'page';
}

/**
 * Generate a valid JS variable name from a route path.
 * e.g., '/' -> 'RouteIndex', '/about' -> 'RouteAbout', '/posts/:id' -> 'RoutePostsId'
 */
function pathToVarName(path: string): string {
  // Path-to-identifier transformation: regex is the appropriate tool
  let name = path
    .replace(/^\//, '')
    .replace(/\/$/, '')
    .replace(/:([^/]+)/g, '$1')
    .replace(/[^a-zA-Z0-9]/g, '_');
  if (!name || name === '_') name = 'Index';
  return 'Route_' + name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Identify special file types by name.
 * _renderer.ts / _layout.tsx -> renderer; _error.tsx -> error.
 */
function getSpecialFileType(fileName: string): SpecialFileType | null {
  const baseName = fileName.replace(/\.[^.]+$/, '');
  if (baseName === '_renderer' || baseName === '_layout') return 'renderer';
  if (baseName === '_error') return 'error';
  return null;
}

/**
 * Check if a file should be ignored for routing.
 * Dot-files are always ignored.
 */
function isIgnoredFile(fileName: string): boolean {
  return fileName.startsWith('.');
}

/**
 * Recursively scan a directory for route files.
 * Also collects _renderer.ts / _layout.tsx special files.
 */
interface ScanRoutesOptions {
  /** Scan one adapter-owned source file without traversing its siblings. */
  onlyFile?: string;
  diagnostics?: RouteScanDiagnostics;
  /** Capture source text for page routes so consumers can extract metadata. */
  includeSource?: boolean;
  /**
   * The project root a RELATIVE `routesDir` resolves against. The ONE owner of
   * that anchor is Vite's resolved config root (`state.viteRoot`); the scanner
   * must never read the process cwd for it, because a dev server may run with
   * a cwd that is not the project. An absolute `routesDir` is used as given; a
   * relative one with no `root` keeps the legacy cwd-relative spelling for
   * direct callers (tests, one-shot scripts).
   */
  root?: string;
  /**
   * The scan sources of the pass that owns this route scan (DUP-02). When
   * present, the route source is read and analyzed through the SAME per-pass
   * memo every later walker uses — so one route module costs one read and one
   * compiler analysis per scan pass, not one per stage. Absent keeps the direct
   * `analyzeModuleSemantics` path used by one-shot callers and tests.
   */
  sources?: ModuleScanSources;
  /** Force route type (adapter virtual routes declaring `page` or `api`). */
  routeTypeOverride?: 'page' | 'api';
  /** Skip legacy special-file / islands-directory migration checks. */
  skipMigrationChecks?: boolean;
}

/**
 * OE-MIGRATE-002: `app/islands/` is not part of the Beta 3 directory contract
 * (components and islands live in `app/components/`). Fails with a coded error
 * naming the directory and the migration target when present.
 */
export async function assertNoLegacyIslandsDir(dir: string): Promise<void> {
  const stat = await safeStat(dir);
  if (!stat?.isDirectory()) return;
  const entries = await safeReadDir(dir);
  if (entries !== undefined && entries.length > 0) {
    throw buildError(
      RouteAuthoringErrorCode.ISLANDS_DIR,
      `${RouteAuthoringErrorCode.ISLANDS_DIR} ${dir}: legacy app/islands/ directory found — ` +
        `move its components to app/components/ (the single Beta 3 component and island ` +
        `directory) and configure dirs.islands / islandsDir to app/components if set.`,
    );
  }
}

/**
 * Resolve the project root whose legacy `app/islands/` directory a top-level
 * scan checks. When the caller supplied `root`, that is authoritative; a
 * direct scan of `<project>/app/routes` derives the project root so standalone
 * callers keep the same default check without passing options.
 */
function legacyIslandsProjectRoot(routesDir: string, root: string | undefined): string {
  if (root !== undefined) return resolve(root);
  const absolute = resolve(routesDir);
  const parent = dirname(absolute);
  return basename(absolute) === 'routes' && basename(parent) === 'app'
    ? dirname(parent)
    : process.cwd();
}

/** OE-MIGRATE-001: legacy Beta 2 special files with explicit migration guidance. */
function legacyMigrationMessage(
  file: string,
  baseDir: string,
  fullPath: string,
): string | undefined {
  const stem = file.replace(/\.[^.]+$/, '');
  const code = RouteAuthoringErrorCode.MIGRATE_FILES;
  if (stem === '_middleware') {
    return (
      `${code} ${fullPath}: nested routes/_middleware.ts is removed in Beta 3 — ` +
      `move global middleware to app/middleware.ts (default export) and scoped middleware ` +
      `to export const middleware = [...] on the route page or its _layout.tsx.`
    );
  }
  if (stem === '_app') {
    return (
      `${code} ${fullPath}: _app is replaced by _layout.tsx — rename to _layout.tsx and ` +
      `export default function Layout(props: { children: string }): string.`
    );
  }
  if (stem === '_404') {
    return (
      `${code} ${fullPath}: _404 is replaced by a 404 route and notFound() — add ` +
      `app/routes/404.tsx (or handle unknown paths via notFound() in loaders).`
    );
  }
  if (stem === '_500') {
    return (
      `${code} ${fullPath}: _500 is replaced by route error boundaries — export ` +
      `error boundary for the route (_error.tsx).`
    );
  }
  return undefined;
}

/**
 * Recursively scan a directory for route files.
 * Also collects _renderer.ts / _layout.tsx special files.
 */
export async function scanRoutes(
  routesDir: string,
  baseDir: string = '',
  options: ScanRoutesOptions = {},
): Promise<ScannedRouteEntry[]> {
  // Consume `root`: a relative routesDir is anchored at the project root, the
  // same anchor the admission scan and the dev watcher use. Resolving once here
  // (recursion passes the absolute path down) keeps every fs read, diagnostic
  // path and dedupe key on one spelling.
  const diagnostics = options.diagnostics ?? standaloneDiagnostics;
  if (baseDir === '' && options.skipMigrationChecks !== true) {
    await assertNoLegacyIslandsDir(
      resolve(legacyIslandsProjectRoot(routesDir, options.root), 'app', 'islands'),
    );
  }
  const scanDir = options.root === undefined ? routesDir : resolve(options.root, routesDir);
  const entries: ScannedRouteEntry[] = [];
  const files = await safeReadDir(scanDir);

  if (files === undefined) {
    // Tier-2, per the options contract: a site with no routes directory is a
    // legal configuration (an API-only or island-less site), so the absence
    // is reported as a diagnostic — the classic silent-empty-site trap (a
    // typo'd routesDir) gets a coded, deduped note instead of a debug line.
    diagnostics.note(
      'warning',
      ScanSurfaceErrorCode.ROUTES_DIR_MISSING,
      scanDir,
      `The routes directory "${scanDir}" does not exist; the site scans as having no routes.`,
    );
    return entries;
  }

  for (const file of files) {
    if (options.onlyFile !== undefined && file !== options.onlyFile) continue;
    if (isIgnoredFile(file)) continue;

    const fullPath = join(scanDir, file);
    const relativePath = baseDir ? join(baseDir, file) : file;
    const fileStat = await safeStat(fullPath);
    if (!fileStat) {
      // Race-tolerant (the file vanished between listing and stat), but the
      // skip is reported, never silent.
      diagnostics.note(
        'warning',
        ScanSurfaceErrorCode.ROUTE_FILE_VANISHED,
        fullPath,
        `File vanished before stat; it is not part of this scan's route tree.`,
      );
      continue;
    }

    if (fileStat.isDirectory()) {
      // Recurse into subdirectories
      const subEntries = await scanRoutes(fullPath, relativePath, options);
      entries.push(...subEntries);
    } else if (isSourceModulePath(file)) {
      if (options.skipMigrationChecks !== true) {
        const migrationMessage = legacyMigrationMessage(file, baseDir, fullPath);
        if (migrationMessage !== undefined) {
          throw buildError(RouteAuthoringErrorCode.MIGRATE_FILES, migrationMessage);
        }
      }
      // Check for special files
      const specialType = getSpecialFileType(file);
      if (specialType) {
        const specialVarName =
          specialType === 'error'
            ? `Special_error_${baseDir ? baseDir.replace(/[^a-zA-Z0-9_$]+/g, '_') : 'root'}`
            : `Special_${specialType}_${baseDir.replace(/[\\/]/g, '_') || 'root'}`;
        let hasLayoutMiddleware = false;
        let specialPageDefinition = false;
        let specialFunctionPage: string | undefined;
        if (specialType === 'renderer') {
          const layoutSource = await readScannedSource(options.sources, fullPath);
          if (layoutSource !== undefined) {
            hasLayoutMiddleware = analyzeRouteExports(layoutSource, fullPath).names.has(
              'middleware',
            );
          }
        } else if (specialType === 'error') {
          if (!/\.[jt]sx$/i.test(file)) {
            throw buildError(
              RouteAuthoringErrorCode.ERROR_BOUNDARY,
              `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${fullPath}: _error must be a TSX module — ` +
                'rename it to _error.tsx and default-export an error-boundary function ' +
                '(`export default function Error({ status, error }) { return <main>...</main>; }`).',
            );
          }
          const errorSource = await readScannedSource(options.sources, fullPath);
          if (errorSource === undefined) {
            diagnostics.note(
              'warning',
              ScanSurfaceErrorCode.ROUTE_MODULE_UNREADABLE,
              fullPath,
              `Unable to read error boundary module; the error boundary is not part of this scan's route tree.`,
            );
          } else {
            validateErrorBoundary(errorSource, fullPath);
            const transform = normalizePageAndFormSource(errorSource, fullPath);
            const normalized = transform.changed ? transform.code : errorSource;
            const semantics =
              options.sources === undefined || transform.changed
                ? analyzeModuleSemantics(normalized, fullPath, {
                    vocabulary: ROUTER_MODULE_VOCABULARY,
                  })
                : options.sources.analyzeRouterModule(normalized, fullPath);
            if (semantics.pageDefinition !== true || semantics.pageComponentName === undefined) {
              throw buildError(
                RouteAuthoringErrorCode.ERROR_BOUNDARY,
                `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${fullPath}: _error.tsx default export must be ` +
                  'a function that returns JSX — write ' +
                  '`export default function Error({ status, error }) { return <main>...</main>; }`.',
              );
            }
            specialPageDefinition = true;
            specialFunctionPage = semantics.pageComponentName;
          }
        }
        // Add as a special entry - not a route handler, but loadable
        entries.push({
          path: parseRouteFilePath(relativePath),
          filePath: normalizeSeparators(relativePath),
          type: 'special', // Not a page or API route - renderer or error boundary only
          varName: specialVarName,
          special: specialType,
          ...(hasLayoutMiddleware ? { hasPageMiddleware: true } : {}),
          ...(specialPageDefinition ? { pageDefinition: true } : {}),
          ...(specialFunctionPage === undefined ? {} : { functionPage: specialFunctionPage }),
        });
      } else if (!file.startsWith('_')) {
        // Regular route file
        const routePath = parseRouteFilePath(relativePath);
        let routeType = options.routeTypeOverride ?? getRouteType(relativePath);
        // Spec 01 file table: a non-underscore `.ts` route file is an HTTP method
        // module. Route it as `api` when it exports HTTP methods (or has no
        // default export, which then fails with OE-ROUTE-003 below). Legacy
        // `.ts` modules that only default-export a function without HTTP methods
        // keep their Beta 2 classification so existing callers stay compatible.
        if (
          routeType === 'page' &&
          options.routeTypeOverride === undefined &&
          /\.ts$/i.test(file)
        ) {
          const tsSource = await readScannedSource(options.sources, fullPath);
          if (tsSource !== undefined) {
            const probe = analyzeRouteExports(tsSource, fullPath);
            if (!probe.hasDefault || probe.httpMethods.length > 0) routeType = 'api';
          }
        }
        // Path utility: extracts [param] patterns
        // #556: a catch-all [...path] contributes the bare
        // param name 'path' (no '...' prefix) to match the ':path{.+}' pattern.
        const paramMatches = relativePath.match(/\[([^\]]+)\]/g);
        const params = paramMatches
          ? paramMatches.map((m) => m.slice(1, -1).replace(/^\.\.\./, ''))
          : undefined;
        let tagName: string | undefined;
        let source: string | undefined;
        let isPageDefinition = false;
        // alpha15 server lane: a direct function page — the direct-page
        // transform lowers `export default function Page` to the internal page
        // descriptor over an exported function whose body is a single JSX
        // return (the module facts' mirrored admission rule). The compiler
        // lowers the function into HTML
        // constructors; no element class exists to register, so the
        // registration-coupled notes and gates below stay off it. The fact is
        // recorded only for a plain identifier resolving to a component THIS
        // module declares — an inline arrow or an unexported local never
        // admits (a shape whose JSX would escape to runtime).
        let functionPageName: string | undefined;
        let pageModule: PageModuleFacts | undefined;
        let hasPageMiddleware = false;
        if (routeType === 'page') {
          // The compiler semantic core reads route meaning without executing the module.
          source = await readScannedSource(options.sources, fullPath);
          if (source === undefined) {
            // ENOENT between listing and read: race-tolerant, but reported.
            diagnostics.note(
              'warning',
              ScanSurfaceErrorCode.ROUTE_MODULE_UNREADABLE,
              fullPath,
              `Unable to read route module; the route is not part of this scan's route tree.`,
            );
          } else {
            const exportFacts = analyzeRouteExports(source, fullPath);
            hasPageMiddleware = exportFacts.names.has('middleware');
            if (
              options.onlyFile === undefined &&
              options.routeTypeOverride === undefined &&
              /\.tsx$/i.test(file) &&
              !exportFacts.hasDefault
            ) {
              throw buildError(
                RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
                `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${fullPath}: page route module ` +
                  `must have a default export (export default function Page(...)).`,
              );
            }
            validateDirectPage(source, fullPath, Boolean(params?.length));
            const transform = normalizePageAndFormSource(source, fullPath);
            const normalized = transform.changed ? transform.code : undefined;
            if (normalized !== undefined) source = normalized;
            const semantics =
              options.sources === undefined || normalized !== undefined
                ? analyzeModuleSemantics(source, fullPath, {
                    vocabulary: ROUTER_MODULE_VOCABULARY,
                  })
                : options.sources.analyzeRouterModule(source, fullPath);
            tagName = semantics.exportedTagName;
            isPageDefinition = semantics.pageDefinition;
            functionPageName = semantics.pageComponentName;
            // M11-1: the build-only page facts. The classification itself runs
            // in the entry descriptor, where the local island identities (the
            // generated-element lane's owner evidence) are already scanned.
            pageModule = buildPageModuleFacts({
              source,
              // DUP-02: the page-facts read is syntax-only and reuses the pass's
              // ONE parse memo per (file, source, kind). A direct page's
              // normalized source is the text the facts describe.
              ...(options.sources?.sourceFile === undefined
                ? {}
                : {
                    sourceFile: options.sources.sourceFile(fullPath, source, ts.ScriptKind.TSX),
                  }),
              filePath: normalizeSeparators(relativePath),
              pageDefinition: semantics.pageDefinition,
              compiledElement: semantics.compiledElementDecorator,
              functionPage: semantics.pageComponentName,
            });
            if (tagName === undefined && !isPageDefinition) {
              // tagName not found is normal — not all page routes define one
              // (an advisory, severity 'info'; the human channel keeps it at
              // debug). Dedupe by resolved path: multiple scan passes spell
              // the same routesDir differently (relative vs absolute).
              diagnostics.note(
                'info',
                ScanSurfaceErrorCode.ROUTE_TAG_NAME_MISSING,
                fullPath,
                `No tagName export found in route module.`,
              );
            }
            // A page route's tagName export may name a content element, but a
            // direct page renders through its function; report an unused export once.
            if (isPageDefinition && tagName !== undefined && !semantics.usesExportedTagName) {
              const resolvedPath = resolve(fullPath);
              if (diagnostics.firstIgnoredTagName(resolvedPath)) {
                log.info(
                  `Route module ${resolvedPath} exports tagName '${tagName}' but never uses it; ` +
                    `the export is ignored for registration on direct page routes (#960).`,
                );
              }
            }
            // #971 (0.43, hard failure): a content element whose tag EQUALS
            // the path-derived fallback tag shadows the page class (the #952
            // ownership rule protects self-registrations), so the page
            // render is bypassed — request/actionData context never reaches
            // the page. This shape has never worked correctly; fail the build
            // with the rename guidance instead of letting it ship silently.
            // A server function page (alpha15) registers no page class at
            // all, so there is nothing to shadow — the check stays scoped to
            // routes that put a class under the fallback tag.
            if (
              isPageDefinition &&
              functionPageName === undefined &&
              tagName !== undefined &&
              tagName === fileToTagName(relativePath) &&
              semantics.usesExportedTagName
            ) {
              throw buildError(
                RouteScanErrorCode.TAG_SHADOW,
                `Route module ${resolve(fullPath)} self-registers content element '${tagName}', ` +
                  `which equals the route's fallback registration tag — the content element ` +
                  `would shadow the page class (#952 rule) and the page render would be ` +
                  `bypassed (request/actionData context would not reach the page). ` +
                  `Rename the content element to a distinct tag (e.g. '${tagName}-view').`,
              );
            }
          }
        } else {
          const apiSource = await readScannedSource(options.sources, fullPath);
          if (apiSource === undefined) {
            diagnostics.note(
              'warning',
              ScanSurfaceErrorCode.ROUTE_MODULE_UNREADABLE,
              fullPath,
              `Unable to read route module; the route is not part of this scan's route tree.`,
            );
          } else {
            const facts = analyzeRouteExports(apiSource, fullPath);
            if (!facts.hasDefault && facts.httpMethods.length === 0) {
              throw buildError(
                RouteAuthoringErrorCode.MISSING_API_METHOD,
                `${RouteAuthoringErrorCode.MISSING_API_METHOD} ${fullPath}: API route must export ` +
                  `at least one HTTP method (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) ` +
                  `or a default export.`,
              );
            }
          }
        }
        entries.push({
          path: routePath,
          filePath: normalizeSeparators(relativePath),
          type: routeType,
          varName: pathToVarName(routePath),
          tagName,
          ...(isPageDefinition ? { pageDefinition: true } : {}),
          ...(hasPageMiddleware ? { hasPageMiddleware: true } : {}),
          ...(functionPageName === undefined ? {} : { functionPage: functionPageName }),
          // #569: page sources carrying data-open-enhance require the client
          // enhancement layer even when the app has zero islands. The match
          // requires attribute shape (= or >) so prose mentioning the
          // attribute (e.g. guide pages) does not pull the layer in. #577:
          // follow relative imports so forms inside shared components count.
          ...(source !== undefined &&
          (await sourceTreeHasEnhancedForms(fullPath, source, 0, new Set(), options.sources))
            ? { hasEnhancedForms: true }
            : {}),
          ...(options.includeSource && source !== undefined ? { source } : {}),
          ...(pageModule === undefined ? {} : { pageModule }),
          params,
        });
      }
      // Other _-prefixed files (not _renderer/_layout) are silently skipped
    }
  }

  // Generated order: special files last; static, parameters, catch-all;
  // ties use code-point path/file ordering independent of machine locale.
  entries.sort((a, b) => {
    const rank = (r: RouteEntry) =>
      r.special ? 3 : !r.path.includes(':') ? 0 : r.path.includes('{.+}') ? 2 : 1;
    const difference = rank(a) - rank(b);
    if (difference) return difference;
    return a.path < b.path
      ? -1
      : a.path > b.path
        ? 1
        : a.filePath < b.filePath
          ? -1
          : a.filePath > b.filePath
            ? 1
            : 0;
  });

  // #1029: pathToVarName folds '/', '-', and '_' into '_', so paths like
  // /a-b, /a/b, and /a_b all generate the identifier Route_A_b. The virtual
  // entry would then declare the same import twice and Rollup would fail with
  // a bare "Identifier has already been declared" — fail here instead, naming
  // both source paths. Checked once at the top-level call (recursion passes a
  // non-empty baseDir).
  if (baseDir === '') {
    const seenPaths = new Map<string, string>();
    for (const entry of entries) {
      if (entry.special) continue;
      // Only compare the scanner's bracket-file grammar; no regex-language
      // equivalence or arbitrary overlap rejection is attempted.
      const shape = parseRouteFilePath(
        entry.filePath
          .replace(/\[\.\.\.[^\]]+\]/g, '[...param]')
          .replace(/\[(?!\.\.\.)[^\]]+\]/g, '[param]'),
      );
      const previous = seenPaths.get(shape);
      if (previous) {
        if (previous.replace(/\.[^.\/]+$/, '') === entry.filePath.replace(/\.[^.\/]+$/, '')) {
          throw buildError(
            RouteAuthoringErrorCode.FILE_CONFLICT,
            `${RouteAuthoringErrorCode.FILE_CONFLICT} Conflicting route extensions: '${previous}' and '${entry.filePath}'`,
          );
        }
        throw buildError(
          RouteScanErrorCode.EQUIVALENT_FILES,
          `Equivalent route files: '${previous}' and '${entry.filePath}' produce '${shape}'`,
        );
      }
      seenPaths.set(shape, entry.filePath);
    }
    const seenVarNames = new Map<string, string>();
    for (const entry of entries) {
      const existing = seenVarNames.get(entry.varName);
      if (existing !== undefined) {
        throw buildError(
          RouteScanErrorCode.VAR_NAME_COLLISION,
          `Route variable name collision: '${existing}' and '${entry.filePath}' both map to ` +
            `identifier '${entry.varName}' (pathToVarName folds '/', '-', '_' to '_'). ` +
            `Rename one of the route files.`,
        );
      }
      seenVarNames.set(entry.varName, entry.filePath);
    }
  }

  return entries;
}

/** Input for {@linkcode buildAdapterRouteEntry}: an adapter's in-memory module source. */
export interface AdapterRouteSourceInput {
  readonly adapterName: string;
  readonly declarationPath: string;
  readonly moduleId: string;
  /** Module id to emit in `import * as ... from "..."` inside generated entries. */
  readonly importPath: string;
  /** Stable routesDir-relative display path (or relative disk path for file-backed modules). */
  readonly filePath: string;
  readonly routeType: 'page' | 'api';
  readonly source: string;
  readonly params: readonly string[];
  readonly varName: string;
  readonly staticPaths?: readonly Record<string, string>[];
  readonly diagnostics: RouteScanDiagnostics;
  readonly includeSource?: boolean;
  readonly sources?: ModuleScanSources;
}

/**
 * Build one `ScannedRouteEntry` from adapter-provided source text, applying the
 * same page/form lowering, page module facts and Beta 3 export rules as disk
 * routes (`OE-ROUTE-001` missing page default, `OE-ROUTE-002` action/actions,
 * `OE-ROUTE-003` missing API method, `OE-ROUTE-004` unknown Form action,
 * `OE-ROUTE-007` dynamic parameter page without staticPaths/dynamic).
 */
export async function buildAdapterRouteEntry(
  input: AdapterRouteSourceInput,
): Promise<ScannedRouteEntry> {
  const id = input.moduleId;
  const { source } = input;
  if (input.routeType === 'page') {
    const exportFacts = analyzeRouteExports(source, id);
    if (!exportFacts.hasDefault) {
      throw buildError(
        RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
        `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: adapter page route module ` +
          `must have a default export (export default function Page(...)).`,
      );
    }
    const staticPaths = input.staticPaths;
    validateDirectPage(source, id, input.params.length > 0 && staticPaths === undefined);
  } else {
    const facts = analyzeRouteExports(source, id);
    if (!facts.hasDefault && facts.httpMethods.length === 0) {
      throw buildError(
        RouteAuthoringErrorCode.MISSING_API_METHOD,
        `${RouteAuthoringErrorCode.MISSING_API_METHOD} ${id}: API route must export ` +
          `at least one HTTP method (GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS) ` +
          `or a default export.`,
      );
    }
  }

  let tagName: string | undefined;
  let isPageDefinition = false;
  let functionPageName: string | undefined;
  let pageModule: PageModuleFacts | undefined;
  let hasPageMiddleware = false;
  let finalSource = source;
  if (input.routeType === 'page') {
    const exportFacts = analyzeRouteExports(source, id);
    hasPageMiddleware = exportFacts.names.has('middleware');
    const transform = normalizePageAndFormSource(source, id, { force: true });
    const normalized = transform.changed ? transform.code : undefined;
    if (normalized !== undefined) finalSource = normalized;
    const semantics =
      input.sources === undefined || normalized !== undefined
        ? analyzeModuleSemantics(finalSource, id, { vocabulary: ROUTER_MODULE_VOCABULARY })
        : input.sources.analyzeRouterModule(finalSource, id);
    tagName = semantics.exportedTagName;
    isPageDefinition = semantics.pageDefinition;
    functionPageName = semantics.pageComponentName;
    pageModule = buildPageModuleFacts({
      source: finalSource,
      filePath: normalizeSeparators(input.filePath),
      pageDefinition: semantics.pageDefinition,
      compiledElement: semantics.compiledElementDecorator,
      functionPage: semantics.pageComponentName,
    });
    if (
      isPageDefinition &&
      functionPageName === undefined &&
      tagName !== undefined &&
      tagName === fileToTagName(input.filePath) &&
      semantics.usesExportedTagName
    ) {
      throw buildError(
        RouteScanErrorCode.TAG_SHADOW,
        `Route module ${id} self-registers content element '${tagName}', ` +
          `which equals the route's fallback registration tag — rename it to a distinct tag (e.g. '${tagName}-view').`,
      );
    }
  }

  return {
    path: input.declarationPath,
    filePath: normalizeSeparators(input.filePath),
    importPath: input.importPath,
    adapterRoute: true,
    adapterModuleId: input.moduleId,
    type: input.routeType,
    varName: input.varName,
    tagName,
    ...(isPageDefinition ? { pageDefinition: true } : {}),
    ...(hasPageMiddleware ? { hasPageMiddleware: true } : {}),
    ...(functionPageName === undefined ? {} : { functionPage: functionPageName }),
    ...((await sourceTreeHasEnhancedForms(id, finalSource, 0, new Set(), input.sources))
      ? { hasEnhancedForms: true }
      : {}),
    ...(input.includeSource && input.routeType === 'page' ? { source: finalSource } : {}),
    ...(pageModule === undefined ? {} : { pageModule }),
    params: [...input.params],
    ...(input.staticPaths === undefined ? {} : { adapterStaticPaths: input.staticPaths }),
  } as ScannedRouteEntry & { adapterStaticPaths?: readonly Record<string, string>[] };
}

/**
 * Convert a file path to a valid Custom Element tag name.
 *
 * Delegates to `@openelement/element` so the validation rules stay in
 * one place. Top-level files like `404.ts` get a safe prefix (`el-404`) and
 * files without a natural hyphen get a `-page` suffix.
 *
 * Examples:
 *   'my-counter.ts'        -> 'my-counter'
 *   'posts/index.ts'       -> 'posts-index'
 *   'admin\\dashboard.ts'  -> 'admin-dashboard'
 *   '404.ts'               -> 'el-404'
 */
export function fileToTagName(fileName: string): string {
  return pathToTagName(fileName);
}

export {
  type LocalIslandMeta,
  readIslandConfig,
  resolveIslandHydrate,
  resolveIslandSsrDsd,
  scanIslandMeta,
  scanIslands,
  scanPackageManifests,
} from './island-scanner.ts';
export {
  type CemDetectionResult,
  type CemScanResult,
  detectAndClassifyCemPackages,
  scanCemManifests,
  type SkippedCemManifest,
} from './cem-scanner.ts';
