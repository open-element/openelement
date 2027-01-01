/**
 * Canonical project analysis shared by `oe explain`, `oe doctor` and `oe cem`
 * (ADR-0207 §9, P6 single source of truth).
 *
 * Every command reads the SAME analyzers the build uses:
 * - `@openelement/compiler`'s liveness classifier (`analyzeSourceFileLiveness`);
 * - the compiler's generated-element lane for full diagnostics and the
 *   canonical driver factory name (`compileGeneratedElementCrossModuleIfAdmitted`);
 * - the router's canonical route scanner (`scanRoutes`) and island discovery
 *   (`scanIslands`), plus the canonical sidecar reader (`readIslandConfig`);
 * - the build ledger written by the build pipeline (`dist/oe-ledger.json` or
 *   `dist-public/oe-ledger.json`) for measured closure bytes.
 *
 * Nothing in this module parses JSX or sidecars a second time.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import ts from '@openelement/compiler/internal/typescript';
import {
  analyzeModuleLiveness,
  analyzeSourceFileLiveness,
  collectSideEffectCssImports,
  compileGeneratedElementCrossModuleIfAdmitted,
  type ComponentLivenessFact,
  type ModuleLivenessAnalysis,
  unwrapExpression,
} from '@openelement/compiler';
import { normalizeSeparators, pathToTagName } from '@openelement/element/internal/build-utils';
import {
  resolveDirs,
  type OpenElementDirsConfig,
  type ResolveSourceRootOverrides,
} from '../config.ts';
import {
  readIslandConfig,
  type StaticIslandConfig,
} from '../vite/internal/ssg/island-sidecar-config.ts';
import { scanIslands } from '../vite/internal/ssg/island-scanner.ts';
import {
  RouteScanDiagnostics,
  fileToTagName,
  scanRoutes,
  type ScannedRouteEntry,
} from '../vite/internal/ssg/route-scanner.ts';
import {
  cliDiagnostic,
  dedupeCliDiagnostics,
  projectCompilerDiagnostic,
  type CliDiagnostic,
} from './diagnostics.ts';
import { probeRelativeSourceFile } from '../vite/internal/source-file-probe.ts';

// ─── Report vocabulary ──────────────────────────────────────────────

/** Descriptor root mode, matching the compiler's liveness fact. */
export type ExplainRootMode = 'light' | 'shadow-open' | 'shadow-closed';

/** Hydration strategy carried by the liveness fact. */
export type ExplainHydrateStrategy = 'load' | 'idle' | 'visible' | 'only' | 'media' | 'none';

/** Driver tier and the canonical factory that implements it. */
export interface DriverReport {
  readonly tier: 'direct' | 'generic' | 'none';
  readonly kind: 'direct' | 'generic' | 'none';
  readonly mode: 'direct' | 'generic' | 'none';
  readonly factory: string | null;
  readonly reason: string | null;
}

/** Component closure bytes measured from the build ledger. */
export interface BytesMeasurement {
  readonly raw: number;
  readonly gzip: number;
  /** Alias of `raw` (ledger asset field spelling). */
  readonly bytes: number;
  /** Alias of `gzip` (ledger asset field spelling). */
  readonly gzipBytes: number;
  readonly files: readonly string[];
}

/** Structured source location used by `triggerLoc`. */
export interface TriggerLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/** One component entry reported by `oe explain`. */
export interface ComponentReport {
  readonly kind: 'component';
  readonly file: string;
  readonly relativeFile: string;
  readonly name: string;
  readonly exportName: string;
  readonly liveness: 'live' | 'static';
  readonly reason: string;
  readonly triggerLoc: TriggerLocation;
  readonly tag: string;
  readonly rootMode: ExplainRootMode;
  readonly defaultHydrate: ExplainHydrateStrategy;
  readonly formAssociated: boolean;
  readonly styles: readonly string[];
  readonly driver: DriverReport;
  readonly driverTier: 'direct' | 'generic' | 'none';
  readonly driverFactory: string | null;
  readonly driverReason: string | null;
  readonly bytes: BytesMeasurement | null;
  readonly bytesHint: string | null;
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly sidecar: boolean;
}

/** One route entry reported by `oe explain` (also carries component facts). */
export interface RouteReport {
  readonly kind: 'route';
  readonly path: string;
  readonly file: string;
  readonly relativeFile: string;
  readonly filePath: string;
  readonly type: 'page' | 'api' | 'island' | 'special';
  readonly special: string | null;
  readonly varName: string;
  readonly tagName: string | null;
  readonly tag: string;
  readonly liveness: 'live' | 'static';
  readonly reason: string;
  readonly triggerLoc: TriggerLocation;
  readonly rootMode: ExplainRootMode;
  readonly defaultHydrate: ExplainHydrateStrategy;
  readonly formAssociated: boolean;
  readonly styles: readonly string[];
  readonly driver: DriverReport;
  readonly driverTier: 'direct' | 'generic' | 'none';
  readonly driverFactory: string | null;
  readonly driverReason: string | null;
  readonly bytes: BytesMeasurement | null;
  readonly bytesHint: string | null;
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly sidecar: boolean;
}

// ─── Project context ────────────────────────────────────────────────

/** Package metadata read leniently from the project's package.json. */
export interface ProjectPackageMeta {
  readonly name: string | null;
  readonly version: string | null;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly peerDependencies: Readonly<Record<string, string>>;
}

/** Resolved project root, convention directories and config facts. */
export interface ProjectContext {
  readonly root: string;
  readonly packageJson: ProjectPackageMeta | null;
  readonly configFile: string | null;
  readonly configFileRelative: string | null;
  readonly configText: string | null;
  readonly configOpenElement: boolean;
  readonly configSyntaxErrors: readonly { line: number; column: number; message: string }[];
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly componentsDir: string;
  readonly dirsBase: string;
  readonly routesDirAbs: string;
  readonly islandsDirAbs: string;
  readonly componentsDirAbs: string;
}

const CONFIG_FILES = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
  'vite.config.cjs',
  'vite.config.cts',
] as const;

function readJsonFile(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return undefined;
  }
}

function stringRecord(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') result[key] = entry;
  }
  return result;
}

function readPackageMeta(root: string): ProjectPackageMeta | null {
  const parsed = readJsonFile(join(root, 'package.json'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  return {
    name: typeof record.name === 'string' && record.name.length > 0 ? record.name : null,
    version:
      typeof record.version === 'string' && record.version.length > 0 ? record.version : null,
    dependencies: stringRecord(record.dependencies),
    devDependencies: stringRecord(record.devDependencies),
    peerDependencies: stringRecord(record.peerDependencies),
  };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function staticStringExpression(expression: ts.Expression | undefined): string | undefined {
  if (expression === undefined) return undefined;
  const value = unwrapExpression(expression);
  if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value)) return value.text;
  return undefined;
}

function objectStringProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): string | undefined {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const key = ts.isIdentifier(property.name)
      ? property.name.text
      : ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (key !== name) continue;
    const value = staticStringExpression(property.initializer);
    if (value !== undefined) return value;
  }
  return undefined;
}

function objectLiteralProperty(
  object: ts.ObjectLiteralExpression,
  name: string,
): ts.ObjectLiteralExpression | undefined {
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const key = ts.isIdentifier(property.name)
      ? property.name.text
      : ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (key !== name) continue;
    const value = unwrapExpression(property.initializer);
    if (ts.isObjectLiteralExpression(value)) return value;
  }
  return undefined;
}

export interface ViteConfigFacts {
  readonly openElement: boolean;
  readonly dirs: OpenElementDirsConfig;
  readonly routesDir?: string;
  readonly islandsDir?: string;
  readonly componentsDir?: string;
  readonly syntaxErrors: readonly { line: number; column: number; message: string }[];
}

/** Read the static `openElement({ ... })` directory options from a Vite config. */
export function readViteConfigFacts(file: string, text: string): ViteConfigFacts {
  const scriptKind = /\.[cm]?js$/i.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind);
  const syntaxErrors: { line: number; column: number; message: string }[] = [];
  const parseDiagnostics = (
    sourceFile as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }
  ).parseDiagnostics;
  if (parseDiagnostics !== undefined) {
    for (const diagnostic of parseDiagnostics) {
      const start = diagnostic.start ?? 0;
      const position = sourceFile.getLineAndCharacterOfPosition(start);
      syntaxErrors.push({
        line: position.line + 1,
        column: position.character + 1,
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      });
    }
  }
  let openElement = false;
  let optionObject: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node): void => {
    if (optionObject === undefined && ts.isCallExpression(node)) {
      const callee = unwrapExpression(node.expression);
      const isOpenElementCall =
        (ts.isIdentifier(callee) && callee.text === 'openElement') ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === 'openElement');
      if (isOpenElementCall) {
        openElement = true;
        const first = node.arguments[0];
        if (first !== undefined) {
          const unwrapped = unwrapExpression(first);
          if (ts.isObjectLiteralExpression(unwrapped)) optionObject = unwrapped;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const dirsObject =
    optionObject === undefined ? undefined : objectLiteralProperty(optionObject, 'dirs');
  const dirValue = (name: string): string | undefined =>
    dirsObject === undefined ? undefined : objectStringProperty(dirsObject, name);
  const routesDirValue = dirValue('routes');
  const islandsDirValue = dirValue('islands');
  const componentsDirValue = dirValue('components');
  const dirs: OpenElementDirsConfig = {
    ...(routesDirValue === undefined ? {} : { routes: routesDirValue }),
    ...(islandsDirValue === undefined ? {} : { islands: islandsDirValue }),
    ...(componentsDirValue === undefined ? {} : { components: componentsDirValue }),
  };
  const optionValue = (name: string): string | undefined =>
    optionObject === undefined ? undefined : objectStringProperty(optionObject, name);
  const routesDir = optionValue('routesDir');
  const islandsDir = optionValue('islandsDir');
  const componentsDir = optionValue('componentsDir');
  return {
    openElement,
    dirs,
    ...(routesDir === undefined ? {} : { routesDir }),
    ...(islandsDir === undefined ? {} : { islandsDir }),
    ...(componentsDir === undefined ? {} : { componentsDir }),
    syntaxErrors,
  };
}

function resolveProjectPath(root: string, configured: string): string {
  const normalized = normalizeSeparators(configured);
  return isAbsolute(normalized) ? normalized : resolve(root, normalized);
}

/** Resolve the project context used by all three CLI commands. */
export function loadProjectContext(rootInput: string = process.cwd()): ProjectContext {
  const root = resolve(rootInput);
  const packageJson = readPackageMeta(root);
  let configFile: string | null = null;
  for (const candidate of CONFIG_FILES) {
    const path = join(root, candidate);
    if (isFile(path)) {
      configFile = path;
      break;
    }
  }
  const configText = configFile === null ? null : readFileSync(configFile, 'utf8');
  const facts =
    configFile === null || configText === null
      ? { openElement: false, dirs: {}, syntaxErrors: [] as ViteConfigFacts['syntaxErrors'] }
      : readViteConfigFacts(configFile, configText);
  const overrides: ResolveSourceRootOverrides = {
    ...(facts.routesDir === undefined ? {} : { routesDir: facts.routesDir }),
    ...(facts.islandsDir === undefined ? {} : { islandsDir: facts.islandsDir }),
    ...(facts.componentsDir === undefined ? {} : { componentsDir: facts.componentsDir }),
  };
  const dirs = resolveDirs(facts.dirs, overrides);
  return {
    root,
    packageJson,
    configFile,
    configFileRelative: configFile === null ? null : relativePosix(root, configFile),
    configText,
    configOpenElement: facts.openElement,
    configSyntaxErrors: facts.syntaxErrors,
    routesDir: normalizeSeparators(dirs.routes),
    islandsDir: normalizeSeparators(dirs.islands),
    componentsDir: normalizeSeparators(dirs.components),
    dirsBase: normalizeSeparators(dirs.base),
    routesDirAbs: resolveProjectPath(root, dirs.routes),
    islandsDirAbs: resolveProjectPath(root, dirs.islands),
    componentsDirAbs: resolveProjectPath(root, dirs.components),
  };
}

/** Project-relative POSIX path (or the absolute path when outside the root). */
export function relativePosix(root: string, file: string): string {
  const rel = normalizeSeparators(relative(root, file));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return normalizeSeparators(file);
  return rel;
}

/** True when `file` is inside `directory` (or equal to it). */
export function isInsideDirectory(directory: string, file: string): boolean {
  const rel = relative(directory, file);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function resolveImportFile(specifier: string, fromFile: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), specifier);
  return probeRelativeSourceFile(base, isFile) ?? null;
}

/** Host-resolved liveness for transitive imported-component composition. */
export interface ImportLivenessResolver {
  isImportedComponentLive(
    specifier: string,
    importedName: string,
    fromFile?: string,
  ): boolean | undefined;
  liveExportsOf(file: string): ReadonlySet<string>;
}

export function createImportLivenessResolver(): ImportLivenessResolver {
  const cache = new Map<string, ReadonlySet<string>>();
  const inProgress = new Set<string>();
  const liveExportsOf = (file: string): ReadonlySet<string> => {
    const key = resolve(file);
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    if (inProgress.has(key)) return new Set();
    inProgress.add(key);
    let live = new Set<string>();
    let source: string | undefined;
    try {
      source = readFileSync(key, 'utf8');
    } catch {
      source = undefined;
    }
    if (source !== undefined) {
      const analysis = analyzeModuleLiveness(source, key, {
        file: key,
        isImportedComponentLive: (specifier, importedName, fromFile) => {
          if (fromFile === undefined) return undefined;
          const target = resolveImportFile(specifier, fromFile);
          if (target === null) return undefined;
          const targetLive = liveExportsOf(target);
          return targetLive.has(importedName) ? true : undefined;
        },
      });
      const resolved = new Set<string>();
      for (const fact of analysis.components) {
        if (fact.liveness !== 'live' && !fact.sidecar) continue;
        resolved.add(fact.exportName);
        resolved.add(fact.name);
      }
      live = resolved;
    }
    inProgress.delete(key);
    cache.set(key, live);
    return live;
  };
  return {
    liveExportsOf,
    isImportedComponentLive: (specifier, importedName, fromFile) => {
      if (fromFile === undefined) return undefined;
      const target = resolveImportFile(specifier, fromFile);
      if (target === null) return undefined;
      return liveExportsOf(target).has(importedName) ? true : undefined;
    },
  };
}

// ─── Build ledger and measured bytes ────────────────────────────────

export interface LedgerComponentFact {
  readonly file?: string;
  readonly name?: string;
  readonly exportName?: string;
  readonly tagName?: string;
}

export interface ViteManifestEntryLite {
  readonly key: string;
  readonly file: string;
  readonly imports: readonly string[];
  readonly css: readonly string[];
}

export interface ClientAssetsLite {
  readonly islands?: Readonly<
    Record<string, { readonly file?: string; readonly activation?: { readonly file?: string } }>
  >;
}

/** The loaded build-ledger facts a CLI command reads for closure bytes. */
export interface BuildLedgerContext {
  readonly found: boolean;
  readonly path: string | null;
  readonly outDir: string | null;
  readonly assets: ReadonlyMap<string, { readonly bytes: number; readonly gzipBytes: number }>;
  readonly components: readonly LedgerComponentFact[];
  readonly islandChunks: ReadonlyMap<string, readonly string[]>;
  readonly viteManifest: readonly ViteManifestEntryLite[];
  readonly viteManifestByKey: ReadonlyMap<string, ViteManifestEntryLite>;
  readonly viteManifestByFile: ReadonlyMap<string, ViteManifestEntryLite>;
  readonly clientAssets: ClientAssetsLite | null;
  readonly warning: CliDiagnostic | null;
}

export const NO_LEDGER_HINT =
  'No build ledger found. Run `oe build` (with openElement({ ledger: true })) to measure component closure bytes.';

function indexViteManifest(entries: readonly ViteManifestEntryLite[]): {
  readonly byKey: ReadonlyMap<string, ViteManifestEntryLite>;
  readonly byFile: ReadonlyMap<string, ViteManifestEntryLite>;
} {
  const byKey = new Map<string, ViteManifestEntryLite>();
  const byFile = new Map<string, ViteManifestEntryLite>();
  for (const entry of entries) {
    if (!byKey.has(entry.key)) byKey.set(entry.key, entry);
    const file = normalizeSeparators(entry.file);
    if (!byFile.has(file)) byFile.set(file, entry);
  }
  return { byKey, byFile };
}

function emptyLedgerContext(warning: CliDiagnostic | null = null): BuildLedgerContext {
  return {
    found: false,
    path: null,
    outDir: null,
    assets: new Map(),
    components: [],
    islandChunks: new Map(),
    viteManifest: [],
    viteManifestByKey: new Map(),
    viteManifestByFile: new Map(),
    clientAssets: null,
    warning,
  };
}

function readIslandChunks(dirs: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  const seenDirs = new Set<string>();
  for (const dir of dirs) {
    if (seenDirs.has(dir) || !isDirectory(dir)) continue;
    seenDirs.add(dir);
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!/^page-[0-9a-f]{64}\.json$/.test(entry)) continue;
      const parsed = readJsonFile(join(dir, entry));
      if (typeof parsed !== 'object' || parsed === null) continue;
      const islands = (parsed as { islands?: unknown }).islands;
      if (!Array.isArray(islands)) continue;
      for (const island of islands) {
        if (typeof island !== 'object' || island === null) continue;
        const record = island as { tagName?: unknown; chunkUrl?: unknown };
        if (typeof record.tagName !== 'string' || typeof record.chunkUrl !== 'string') continue;
        const list = result.get(record.tagName) ?? [];
        if (!list.includes(record.chunkUrl)) list.push(record.chunkUrl);
        result.set(record.tagName, list);
      }
    }
  }
  return result;
}

function readViteManifest(outDirs: readonly string[]): ViteManifestEntryLite[] {
  for (const outDir of outDirs) {
    const path = join(outDir, 'client', '.vite', 'manifest.json');
    const parsed = readJsonFile(path);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
    const entries: ViteManifestEntryLite[] = [];
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const record = value as {
        file?: unknown;
        imports?: unknown;
        css?: unknown;
      };
      if (typeof record.file !== 'string') continue;
      entries.push({
        key,
        file: record.file,
        imports: Array.isArray(record.imports)
          ? record.imports.filter((item): item is string => typeof item === 'string')
          : [],
        css: Array.isArray(record.css)
          ? record.css.filter((item): item is string => typeof item === 'string')
          : [],
      });
    }
    return entries;
  }
  return [];
}

function readClientAssets(outDirs: readonly string[]): ClientAssetsLite | null {
  for (const outDir of outDirs) {
    const path = join(outDir, 'server', 'client-assets.js');
    if (!isFile(path)) continue;
    try {
      const text = readFileSync(path, 'utf8');
      const marker = 'export const clientAssets =';
      const start = text.indexOf(marker);
      if (start === -1) continue;
      const jsonStart = text.indexOf('{', start);
      const jsonEnd = text.lastIndexOf('}');
      if (jsonStart === -1 || jsonEnd <= jsonStart) continue;
      const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1)) as unknown;
      if (typeof parsed === 'object' && parsed !== null) return parsed as ClientAssetsLite;
    } catch {
      // Ignore an unreadable generated artifact; the ledger remains authoritative.
    }
  }
  return null;
}

/** Load the build ledger (dist/ then dist-public/) and its measured asset maps. */
export function loadBuildLedgerContext(rootInput: string): BuildLedgerContext {
  const root = resolve(rootInput);
  const candidates = [
    join(root, 'dist', 'oe-ledger.json'),
    join(root, 'dist-public', 'oe-ledger.json'),
  ];
  let ledgerPath: string | null = null;
  for (const candidate of candidates) {
    if (isFile(candidate)) {
      ledgerPath = candidate;
      break;
    }
  }
  if (ledgerPath === null) return emptyLedgerContext();
  const outDir = dirname(ledgerPath);
  const outDirs = [...new Set([outDir, join(root, 'dist'), join(root, 'dist-public')])];
  const parsed = readJsonFile(ledgerPath);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ...emptyLedgerContext(),
      found: true,
      path: relativePosix(root, ledgerPath),
      outDir,
      warning: cliDiagnostic({
        code: 'OE_EXPLAIN_LEDGER_INVALID',
        severity: 'warning',
        file: relativePosix(root, ledgerPath),
        reason: `The build ledger ${relativePosix(root, ledgerPath)} is not a readable JSON object.`,
        fix: 'Re-run oe build (with the ledger option enabled) to regenerate a valid dist/oe-ledger.json.',
      }),
    };
  }
  const record = parsed as { assets?: unknown; components?: unknown };
  const assets = new Map<string, { bytes: number; gzipBytes: number }>();
  if (Array.isArray(record.assets)) {
    for (const asset of record.assets) {
      if (typeof asset !== 'object' || asset === null) continue;
      const entry = asset as { path?: unknown; bytes?: unknown; gzipBytes?: unknown };
      if (
        typeof entry.path !== 'string' ||
        typeof entry.bytes !== 'number' ||
        typeof entry.gzipBytes !== 'number'
      ) {
        continue;
      }
      assets.set(normalizeSeparators(entry.path), {
        bytes: entry.bytes,
        gzipBytes: entry.gzipBytes,
      });
    }
  }
  const components: LedgerComponentFact[] = [];
  if (Array.isArray(record.components)) {
    for (const component of record.components) {
      if (typeof component !== 'object' || component === null) continue;
      const entry = component as Record<string, unknown>;
      components.push({
        ...(typeof entry.file === 'string' ? { file: entry.file } : {}),
        ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
        ...(typeof entry.exportName === 'string' ? { exportName: entry.exportName } : {}),
        ...(typeof entry.tagName === 'string' ? { tagName: entry.tagName } : {}),
      });
    }
  }
  const viteManifest = readViteManifest(outDirs);
  const viteManifestIndex = indexViteManifest(viteManifest);
  return {
    found: true,
    path: relativePosix(root, ledgerPath),
    outDir,
    assets,
    components,
    islandChunks: readIslandChunks(outDirs.map((dir) => join(dir, 'island-manifests'))),
    viteManifest,
    viteManifestByKey: viteManifestIndex.byKey,
    viteManifestByFile: viteManifestIndex.byFile,
    clientAssets: readClientAssets(outDirs),
    warning: null,
  };
}

function normalizeLedgerUrl(url: string): string {
  let value = url;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(value);
  if (scheme !== null) {
    try {
      value = new URL(value).pathname;
    } catch {
      // keep the raw value
    }
  }
  value = value.split(/[?#]/, 1)[0] ?? value;
  return normalizeSeparators(value).replace(/^\/+/, '');
}

function matchLedgerAsset(
  assets: ReadonlyMap<string, { readonly bytes: number; readonly gzipBytes: number }>,
  url: string,
): { readonly path: string; readonly bytes: number; readonly gzipBytes: number } | null {
  const normalized = normalizeLedgerUrl(url);
  if (normalized.length === 0) return null;
  const exact = assets.get(normalized);
  if (exact !== undefined) return { path: normalized, ...exact };
  const fromClient = normalized.includes('client/')
    ? normalized.slice(normalized.indexOf('client/'))
    : null;
  if (fromClient !== null) {
    const direct = assets.get(fromClient);
    if (direct !== undefined) return { path: fromClient, ...direct };
  }
  let best: { path: string; bytes: number; gzipBytes: number } | null = null;
  for (const [path, value] of assets) {
    if (
      path === normalized ||
      normalized.endsWith(`/${path}`) ||
      path.endsWith(`/${normalized}`) ||
      (fromClient !== null && path === fromClient)
    ) {
      if (best === null || path.length > best.path.length) {
        best = { path, ...value };
      }
    }
  }
  return best;
}

/** Measure one component's client closure from the loaded ledger. */
export function measureComponentBytes(
  ledger: BuildLedgerContext,
  tag: string,
  liveness: 'live' | 'static',
): BytesMeasurement | null {
  if (!ledger.found) return null;
  if (liveness === 'static') {
    return { raw: 0, gzip: 0, bytes: 0, gzipBytes: 0, files: [] };
  }
  const rootUrls: string[] = [];
  for (const url of ledger.islandChunks.get(tag) ?? []) rootUrls.push(url);
  const clientIsland = ledger.clientAssets?.islands?.[tag];
  if (typeof clientIsland?.file === 'string') rootUrls.push(clientIsland.file);
  if (typeof clientIsland?.activation?.file === 'string')
    rootUrls.push(clientIsland.activation.file);
  if (rootUrls.length === 0) {
    // Fallback: a ledger-only environment (no island manifests) still names the
    // emitted chunk with the canonical islands/<name>-[hash].js convention.
    for (const path of ledger.assets.keys()) {
      const base = path.slice(path.lastIndexOf('/') + 1);
      if (base.startsWith(`${tag}-`) || base === `${tag}.js`) rootUrls.push(path);
    }
  }
  const collected = new Map<string, number>();
  const collectAsset = (path: string): void => {
    const asset = ledger.assets.get(path);
    if (asset !== undefined) collected.set(path, asset.bytes);
  };
  const visitedEntries = new Set<string>();
  const visitManifestEntry = (entry: ViteManifestEntryLite): void => {
    const identity = `${entry.key}\u0000${entry.file}`;
    if (visitedEntries.has(identity)) return;
    visitedEntries.add(identity);
    const filePath = normalizeSeparators(entry.file);
    collectAsset(filePath.startsWith('client/') ? filePath : `client/${filePath}`);
    for (const css of entry.css) {
      const cssPath = normalizeSeparators(css);
      collectAsset(cssPath.startsWith('client/') ? cssPath : `client/${cssPath}`);
    }
    for (const dependency of entry.imports) {
      const next =
        ledger.viteManifestByKey.get(dependency) ??
        ledger.viteManifestByFile.get(normalizeSeparators(dependency));
      if (next !== undefined) visitManifestEntry(next);
    }
  };
  for (const url of rootUrls) {
    const matched = matchLedgerAsset(ledger.assets, url);
    if (matched === null) continue;
    collectAsset(matched.path);
    const relativeToClient = matched.path.startsWith('client/')
      ? matched.path.slice('client/'.length)
      : matched.path;
    const manifestEntry =
      ledger.viteManifestByKey.get(relativeToClient) ??
      ledger.viteManifestByFile.get(relativeToClient) ??
      ledger.viteManifestByFile.get(normalizeSeparators(matched.path));
    if (manifestEntry !== undefined) visitManifestEntry(manifestEntry);
    const byFileEntry = ledger.viteManifestByFile.get(relativeToClient);
    if (byFileEntry !== undefined && byFileEntry !== manifestEntry) {
      visitManifestEntry(ledger.viteManifestByKey.get(byFileEntry.key) ?? byFileEntry);
    }
  }
  if (collected.size === 0) return null;
  let raw = 0;
  let gzip = 0;
  const files = Array.from(collected.keys()).toSorted();
  for (const file of files) {
    const asset = ledger.assets.get(file);
    if (asset === undefined) continue;
    raw += asset.bytes;
    gzip += asset.gzipBytes;
  }
  return { raw, gzip, bytes: raw, gzipBytes: gzip, files };
}

export function bytesHintFor(
  ledger: BuildLedgerContext,
  tag: string,
  liveness: 'live' | 'static',
): string | null {
  if (!ledger.found) {
    return NO_LEDGER_HINT;
  }
  if (liveness === 'static') return null;
  return `No measured client asset for tag "${tag}" in the build ledger. Run \`oe build\` and ensure the component is reachable from a route.`;
}

// ─── Compiler lane (diagnostics + canonical driver) ─────────────────

export interface ComponentCompileResult {
  readonly code: string | null;
  readonly factory: string | null;
  readonly descriptorProperties: readonly CompiledDescriptorProperty[] | null;
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly error: string | null;
}

export interface CompiledDescriptorProperty {
  readonly name: string;
  readonly attribute: string | false | null;
  readonly reflect: boolean;
  readonly type: string;
  readonly defaultText?: string;
}

function errorToCliDiagnostic(error: unknown, file: string): CliDiagnostic {
  const record =
    typeof error === 'object' && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : {};
  const code =
    typeof record.code === 'string' && record.code.length > 0
      ? record.code
      : 'OE_ISLAND_METADATA_ERROR';
  const message = error instanceof Error ? error.message : String(error);
  return cliDiagnostic({ code, severity: 'error', file, reason: message, fix: '' });
}

function rootModeToSiteRoot(rootMode: ExplainRootMode): 'light' | 'shadow' | 'closed' {
  return rootMode === 'shadow-open' ? 'shadow' : rootMode === 'shadow-closed' ? 'closed' : 'light';
}

/** Compile one live component through the canonical generated-element lane. */
export function compileComponentElement(
  source: string,
  file: string,
  input: {
    readonly tag: string;
    readonly rootMode: ExplainRootMode;
    readonly styles: readonly string[];
  },
): ComponentCompileResult {
  let compiled: {
    code: string;
    warnings?: readonly unknown[];
    deprecationWarnings?: readonly unknown[];
    driverFactory?: string;
    descriptorProperties?: readonly {
      readonly name: string;
      readonly attribute?: string | false;
      readonly reflect?: boolean;
      readonly type?: string;
      readonly defaultText?: string;
    }[];
  } | null;
  try {
    compiled = compileGeneratedElementCrossModuleIfAdmitted(source, file, {
      site: {
        tag: input.tag,
        root: rootModeToSiteRoot(input.rootMode),
        ...(input.styles.length === 0 ? {} : { styles: input.styles }),
      },
      componentModules: null,
      clientBundle: true,
    });
  } catch (error) {
    const diagnosticsValue =
      typeof error === 'object' && error !== null
        ? (error as { diagnostics?: unknown }).diagnostics
        : undefined;
    if (Array.isArray(diagnosticsValue) && diagnosticsValue.length > 0) {
      const diagnostics = dedupeCliDiagnostics(
        diagnosticsValue
          .filter(
            (entry): entry is Parameters<typeof projectCompilerDiagnostic>[0] =>
              typeof entry === 'object' &&
              entry !== null &&
              typeof (entry as { code?: unknown }).code === 'string' &&
              typeof (entry as { message?: unknown }).message === 'string',
          )
          .map((diagnostic) => projectCompilerDiagnostic(diagnostic, { file })),
      );
      return {
        code: null,
        factory: null,
        descriptorProperties: null,
        diagnostics,
        warnings: [],
        error: diagnostics[0] === undefined ? null : `compile failed (${diagnostics[0].code})`,
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    return {
      code: null,
      factory: null,
      descriptorProperties: null,
      diagnostics: [],
      warnings: [],
      error: message,
    };
  }
  if (compiled === null) {
    return {
      code: null,
      factory: null,
      descriptorProperties: null,
      diagnostics: [],
      warnings: [],
      error:
        'the compiler declined standalone generated-element admission (transitive composition requires host site metadata)',
    };
  }
  const warnings: CliDiagnostic[] = [];
  const addCompilerWarnings = (value: unknown): void => {
    if (!Array.isArray(value)) return;
    for (const entry of value) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as { code?: unknown }).code === 'string' &&
        typeof (entry as { message?: unknown }).message === 'string'
      ) {
        warnings.push(
          projectCompilerDiagnostic(entry as Parameters<typeof projectCompilerDiagnostic>[0], {
            file,
          }),
        );
      }
    }
  };
  addCompilerWarnings(compiled.warnings);
  addCompilerWarnings(compiled.deprecationWarnings);
  const descriptorProperties =
    compiled.descriptorProperties === undefined
      ? null
      : compiled.descriptorProperties.map((row) => ({
          name: row.name,
          attribute: row.attribute === undefined ? null : row.attribute,
          reflect: row.reflect === true,
          type: row.type ?? 'unknown',
          ...(row.defaultText === undefined ? {} : { defaultText: row.defaultText }),
        }));
  return {
    code: compiled.code,
    factory: compiled.driverFactory ?? null,
    descriptorProperties,
    diagnostics: [],
    warnings: dedupeCliDiagnostics(warnings),
    error: null,
  };
}

function driverFor(
  liveness: 'live' | 'static',
  factory: string | null,
  compileResult: ComponentCompileResult | null,
  formAssociated: boolean,
): DriverReport {
  if (liveness === 'static') {
    return {
      tier: 'none',
      kind: 'none',
      mode: 'none',
      factory: null,
      reason: 'static component is server-rendered with 0 B JS',
    };
  }
  if (factory !== null && factory.startsWith('createDirect')) {
    return { tier: 'direct', kind: 'direct', mode: 'direct', factory, reason: null };
  }
  let reason: string;
  if (compileResult?.error !== null && compileResult?.error !== undefined) {
    reason = `generic runtime shell: ${compileResult.error}`;
  } else if (formAssociated) {
    reason = 'formAssociated components use the generic runtime shell';
  } else if (factory !== null) {
    reason =
      'generic runtime shell: direct-driver admission was declined by the compiler (sliced runtime features such as props, lifecycle, context or styles)';
  } else {
    reason = 'generic runtime shell: the compiler declined standalone generated-element admission';
  }
  return { tier: 'generic', kind: 'generic', mode: 'generic', factory: factory ?? null, reason };
}

// ─── Component module analysis ──────────────────────────────────────

export interface ComponentModuleAnalysis {
  readonly file: string;
  readonly relativeFile: string;
  readonly source: string;
  readonly sourceFile: ts.SourceFile;
  readonly sidecar: StaticIslandConfig | null;
  readonly moduleDiagnostics: readonly CliDiagnostic[];
  readonly moduleWarnings: readonly CliDiagnostic[];
  readonly reports: readonly ComponentReport[];
  readonly primaryExportName: string | null;
  readonly compiled: ComponentCompileResult | null;
  readonly rootTag: string;
}

export interface ComponentAnalysisOptions {
  readonly resolver: ImportLivenessResolver;
  readonly ledger?: BuildLedgerContext;
  /** Route-derived tag override (for route modules analyzed as components). */
  readonly tagOverride?: string;
}

function scriptKindFor(file: string): ts.ScriptKind {
  return /\.(?:tsx|jsx)$/i.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
}

function tagForComponentFile(file: string, context: ProjectContext, override?: string): string {
  if (override !== undefined && override.length > 0) return override;
  if (isInsideDirectory(context.componentsDirAbs, file)) {
    const rel = normalizeSeparators(relative(context.componentsDirAbs, file));
    return pathToTagName(rel);
  }
  return pathToTagName(basename(file));
}

function tagForAdditionalComponent(
  file: string,
  rootTag: string,
  fact: ComponentLivenessFact,
  isPrimary: boolean,
): string {
  if (isPrimary) return rootTag;
  const stem = basename(file, extname(file));
  return pathToTagName(`${stem}-${fact.name}`);
}

function sidecarDiagnosticsAndConfig(
  source: string,
  sourceFile: ts.SourceFile,
  file: string,
): { config: StaticIslandConfig | null; diagnostic: CliDiagnostic | null } {
  if (!source.includes('openElement')) return { config: null, diagnostic: null };
  try {
    return { config: readIslandConfig(source, sourceFile), diagnostic: null };
  } catch (error) {
    return { config: null, diagnostic: errorToCliDiagnostic(error, file) };
  }
}

/** Analyze one component module with the canonical compiler/router analyzers. */
export function analyzeComponentModule(
  fileInput: string,
  context: ProjectContext,
  options: ComponentAnalysisOptions,
): ComponentModuleAnalysis | null {
  const file = resolve(fileInput);
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(file),
  );
  const liveness: ModuleLivenessAnalysis = analyzeSourceFileLiveness(sourceFile, {
    file,
    isImportedComponentLive: options.resolver.isImportedComponentLive,
  });
  const { config: sidecar, diagnostic: sidecarError } = sidecarDiagnosticsAndConfig(
    source,
    sourceFile,
    file,
  );
  const styles = [...(sidecar?.styles ?? [])];
  for (const specifier of collectSideEffectCssImports(sourceFile)) {
    if (!styles.includes(specifier)) styles.push(specifier);
  }
  const facts = liveness.components;
  const liveFacts = facts.filter((fact) => fact.liveness === 'live');
  const primaryFact =
    liveFacts.find((fact) => fact.exportName === 'default') ??
    liveFacts[0] ??
    facts.find((fact) => fact.exportName === 'default') ??
    facts[0] ??
    null;
  const rootTag = tagForComponentFile(file, context, options.tagOverride);
  const explicitTag = sidecar?.tag ?? null;
  const primaryTag = explicitTag ?? rootTag;

  const livenessDiagnostics = liveness.diagnostics.map((diagnostic) =>
    projectCompilerDiagnostic(diagnostic, { file }),
  );
  const livenessWarnings = liveness.warnings.map((diagnostic) =>
    projectCompilerDiagnostic(diagnostic, { file }),
  );
  let compileResult: ComponentCompileResult | null = null;
  const primaryIsLive =
    primaryFact !== null &&
    (primaryFact.liveness === 'live' || primaryFact.sidecar || sidecar !== null);
  if (primaryFact !== null && primaryIsLive) {
    compileResult = compileComponentElement(source, file, {
      tag: primaryTag,
      rootMode: primaryFact.rootMode,
      styles,
    });
  }
  const moduleDiagnostics = dedupeCliDiagnostics([
    ...(sidecarError === null ? [] : [sidecarError]),
    ...livenessDiagnostics,
    ...(compileResult?.diagnostics ?? []),
  ]);
  const moduleWarnings = dedupeCliDiagnostics([
    ...livenessWarnings,
    ...(compileResult?.warnings ?? []),
  ]);
  const reports: ComponentReport[] = [];
  for (const fact of facts) {
    const isPrimary = primaryFact === fact;
    const livenessValue: 'live' | 'static' =
      fact.liveness === 'live' || fact.sidecar || (isPrimary && sidecar !== null)
        ? 'live'
        : 'static';
    const reason =
      livenessValue === 'live' && fact.liveness === 'static'
        ? 'legacy openElement sidecar (deprecated in Beta 4)'
        : fact.reason;
    const tag = tagForAdditionalComponent(file, primaryTag, fact, isPrimary);
    let driver: DriverReport;
    let diagnostics: CliDiagnostic[];
    let warnings: CliDiagnostic[];
    if (isPrimary) {
      driver = driverFor(
        livenessValue,
        compileResult?.factory ?? null,
        compileResult,
        fact.formAssociated,
      );
      diagnostics = moduleDiagnostics;
      warnings = moduleWarnings;
    } else if (livenessValue === 'static') {
      driver = driverFor('static', null, null, fact.formAssociated);
      diagnostics = livenessDiagnostics;
      warnings = livenessWarnings;
    } else {
      driver = {
        tier: 'generic',
        kind: 'generic',
        mode: 'generic',
        factory: null,
        reason: 'only the module root component is compiled as a custom element',
      };
      diagnostics = livenessDiagnostics;
      warnings = livenessWarnings;
    }
    const bytes =
      options.ledger === undefined
        ? null
        : measureComponentBytes(options.ledger, tag, livenessValue);
    reports.push({
      kind: 'component',
      file,
      relativeFile: relativePosix(context.root, file),
      name: fact.name,
      exportName: fact.exportName,
      liveness: livenessValue,
      reason,
      triggerLoc: {
        file: fact.triggerLoc.file,
        line: fact.triggerLoc.line,
        column: fact.triggerLoc.column,
      },
      tag,
      rootMode: fact.rootMode,
      defaultHydrate: fact.defaultHydrate,
      formAssociated: fact.formAssociated,
      styles,
      driver,
      driverTier: driver.tier,
      driverFactory: driver.factory,
      driverReason: driver.reason,
      bytes,
      bytesHint:
        bytes === null && options.ledger !== undefined
          ? bytesHintFor(options.ledger, tag, livenessValue)
          : null,
      diagnostics,
      warnings,
      sidecar: fact.sidecar || sidecar !== null,
    });
  }
  return {
    file,
    relativeFile: relativePosix(context.root, file),
    source,
    sourceFile,
    sidecar,
    moduleDiagnostics,
    moduleWarnings,
    reports,
    primaryExportName: primaryFact?.exportName ?? null,
    compiled: compileResult,
    rootTag: primaryTag,
  };
}

export interface ProjectComponentsResult {
  readonly reports: readonly ComponentReport[];
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly analyses?: readonly ComponentModuleAnalysis[];
}

/** Discover and analyze every component in the project's components directory. */
export async function analyzeProjectComponents(
  context: ProjectContext,
  options: {
    readonly resolver: ImportLivenessResolver;
    readonly ledger?: BuildLedgerContext;
    readonly includeAnalyses?: boolean;
  },
): Promise<ProjectComponentsResult> {
  const reports: ComponentReport[] = [];
  const analyses: ComponentModuleAnalysis[] = [];
  const diagnostics: CliDiagnostic[] = [];
  const warnings: CliDiagnostic[] = [];
  if (!isDirectory(context.componentsDirAbs)) {
    return {
      reports,
      ...(options.includeAnalyses === true ? { analyses: [] } : {}),
      diagnostics,
      warnings,
    };
  }
  const files = await scanIslands(context.componentsDirAbs);
  for (const relativeFile of files) {
    const absolute = resolve(context.componentsDirAbs, relativeFile);
    const analyzed = analyzeComponentModule(absolute, context, options);
    if (analyzed === null) continue;
    if (options.includeAnalyses === true) analyses.push(analyzed);
    reports.push(...analyzed.reports);
    diagnostics.push(...analyzed.moduleDiagnostics);
    warnings.push(...analyzed.moduleWarnings);
  }
  return {
    reports,
    ...(options.includeAnalyses === true
      ? {
          analyses: analyses.toSorted((left, right) =>
            left.relativeFile.localeCompare(right.relativeFile),
          ),
        }
      : {}),
    diagnostics: dedupeCliDiagnostics(diagnostics),
    warnings: dedupeCliDiagnostics(warnings),
  };
}

// ─── Route scanning and route reports ───────────────────────────────

export interface RouteScanOutcome {
  readonly routes: readonly ScannedRouteEntry[];
  readonly diagnostics: readonly CliDiagnostic[];
  readonly error: CliDiagnostic | null;
}

function routeScanDiagnosticToCli(note: {
  readonly code: string;
  readonly severity: 'warning' | 'info';
  readonly file: string;
  readonly message: string;
}): CliDiagnostic {
  return cliDiagnostic({
    code: note.code,
    severity: note.severity,
    file: note.file,
    line: 1,
    column: 1,
    reason: note.message,
    fix: '',
  });
}

function routeErrorToCliDiagnostic(error: unknown, context: ProjectContext): CliDiagnostic {
  const record =
    typeof error === 'object' && error !== null
      ? (error as { code?: unknown; message?: unknown })
      : {};
  const code =
    typeof record.code === 'string' && record.code.length > 0 ? record.code : 'OE_ROUTE_SCAN_ERROR';
  const message =
    typeof record.message === 'string'
      ? record.message
      : error instanceof Error
        ? error.message
        : String(error);
  const pathMatch = /([^\s:]+\.(?:tsx?|jsx?|mjs|cjs))/m.exec(message);
  const file =
    pathMatch === null
      ? context.configFileRelative
      : isAbsolute(pathMatch[1]!)
        ? pathMatch[1]!
        : relativePosix(context.root, resolve(context.root, pathMatch[1]!));
  return cliDiagnostic({
    code,
    severity: 'error',
    file,
    line: 1,
    column: 1,
    reason: message,
    fix: '',
  });
}

/** Run the canonical route scanner for the project. */
export async function scanProjectRoutes(context: ProjectContext): Promise<RouteScanOutcome> {
  const diagnostics = new RouteScanDiagnostics();
  try {
    const routes = await scanRoutes(context.routesDir, '', {
      root: context.root,
      diagnostics,
    });
    const notes = diagnostics.take().map(routeScanDiagnosticToCli);
    return { routes, diagnostics: dedupeCliDiagnostics(notes), error: null };
  } catch (error) {
    const notes = diagnostics.take().map(routeScanDiagnosticToCli);
    const failure = routeErrorToCliDiagnostic(error, context);
    return {
      routes: [],
      diagnostics: dedupeCliDiagnostics([...notes, failure]),
      error: failure,
    };
  }
}

function emptyRouteComponentFacts(
  entry: ScannedRouteEntry,
  file: string,
  tag: string,
  ledger: BuildLedgerContext,
): {
  readonly liveness: 'live' | 'static';
  readonly reason: string;
  readonly triggerLoc: TriggerLocation;
  readonly rootMode: ExplainRootMode;
  readonly defaultHydrate: ExplainHydrateStrategy;
  readonly formAssociated: boolean;
  readonly styles: readonly string[];
  readonly driver: DriverReport;
  readonly bytes: BytesMeasurement | null;
  readonly bytesHint: string | null;
  readonly diagnostics: readonly CliDiagnostic[];
  readonly warnings: readonly CliDiagnostic[];
  readonly sidecar: boolean;
} {
  const reason =
    entry.type === 'api'
      ? 'API route module exports no UI component'
      : 'route module exports no analyzable component';
  const bytes = measureComponentBytes(ledger, tag, 'static');
  return {
    liveness: 'static',
    reason,
    triggerLoc: { file, line: 1, column: 1 },
    rootMode: 'light',
    defaultHydrate: 'load',
    formAssociated: false,
    styles: [],
    driver: driverFor('static', null, null, false),
    bytes,
    bytesHint: bytes === null ? bytesHintFor(ledger, tag, 'static') : null,
    diagnostics: [],
    warnings: [],
    sidecar: false,
  };
}

/** Build one route report from a scanned route entry and its module analysis. */
export function buildRouteReport(
  entry: ScannedRouteEntry,
  context: ProjectContext,
  options: { readonly resolver: ImportLivenessResolver; readonly ledger: BuildLedgerContext },
  routeNotes: readonly CliDiagnostic[] = [],
): RouteReport {
  const file = resolve(context.routesDirAbs, entry.filePath);
  const fallbackTag = entry.tagName ?? fileToTagName(entry.filePath);
  const analysis = analyzeComponentModule(file, context, {
    resolver: options.resolver,
    ledger: options.ledger,
    tagOverride: fallbackTag,
  });
  const componentReport =
    analysis?.reports.find((report) => report.exportName === 'default') ??
    analysis?.reports.find((report) => report.exportName === analysis.primaryExportName) ??
    analysis?.reports[0] ??
    null;
  const facts =
    componentReport === null
      ? emptyRouteComponentFacts(entry, file, fallbackTag, options.ledger)
      : {
          liveness: componentReport.liveness,
          reason: componentReport.reason,
          triggerLoc: componentReport.triggerLoc,
          rootMode: componentReport.rootMode,
          defaultHydrate: componentReport.defaultHydrate,
          formAssociated: componentReport.formAssociated,
          styles: componentReport.styles,
          driver: componentReport.driver,
          bytes:
            measureComponentBytes(options.ledger, fallbackTag, componentReport.liveness) ??
            componentReport.bytes,
          bytesHint: null as string | null,
          diagnostics: componentReport.diagnostics,
          warnings: componentReport.warnings,
          sidecar: componentReport.sidecar,
        };
  const diagnostics = dedupeCliDiagnostics([
    ...(analysis?.moduleDiagnostics ?? []),
    ...facts.diagnostics,
    ...routeNotes,
  ]);
  const warnings = dedupeCliDiagnostics([...(analysis?.moduleWarnings ?? []), ...facts.warnings]);
  const resolvedBytesHint =
    facts.bytes === null ? bytesHintFor(options.ledger, fallbackTag, facts.liveness) : null;
  return {
    kind: 'route',
    path: entry.path,
    file,
    relativeFile: relativePosix(context.root, file),
    filePath: normalizeSeparators(entry.filePath),
    type: entry.type,
    special: entry.special ?? null,
    varName: entry.varName,
    tagName: entry.tagName ?? null,
    tag: fallbackTag,
    liveness: facts.liveness,
    reason: facts.reason,
    triggerLoc: facts.triggerLoc,
    rootMode: facts.rootMode,
    defaultHydrate: facts.defaultHydrate,
    formAssociated: facts.formAssociated,
    styles: facts.styles,
    driver: facts.driver,
    driverTier: facts.driver.tier,
    driverFactory: facts.driver.factory,
    driverReason: facts.driver.reason,
    bytes: facts.bytes,
    bytesHint: resolvedBytesHint,
    diagnostics,
    warnings,
    sidecar: facts.sidecar,
  };
}

/** Find one route entry by absolute file path or route path. */
export function findRouteEntry(
  routes: readonly ScannedRouteEntry[],
  context: ProjectContext,
  target: { readonly file?: string; readonly routePath?: string },
): ScannedRouteEntry | undefined {
  if (target.file !== undefined) {
    const wanted = resolve(target.file);
    return routes.find((route) => resolve(context.routesDirAbs, route.filePath) === wanted);
  }
  if (target.routePath !== undefined) {
    return routes.find((route) => route.path === target.routePath);
  }
  return undefined;
}
