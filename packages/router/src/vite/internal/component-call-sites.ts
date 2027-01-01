/**
 * ADR-0207 §4/§5 (B4-03) — Router scan of unified live-component JSX call sites.
 *
 * Runs once per Phase 1 pass (and on dev rescans after the island scan) over
 * route pages and live component modules. The scan resolves imported live
 * components through the bundler resolver, derives each call site's
 * deterministic tag / hydrate override / props contract facts for the build
 * ledger and island manifests, reports legacy hand-written tag deprecations,
 * and fails closed on reserved hydrate collisions, invalid hydrate values and
 * non-serializable server → island props.
 */
import { existsSync } from 'node:fs';
import { dirname, normalize, resolve } from 'pathe';
import ts from '@openelement/compiler/internal/typescript';
import {
  analyzeComponentJsxCallSites,
  analyzeSourceFileLiveness,
  CompiledElementError,
  deriveComponentTag,
  type ComponentCallSiteFact,
  type ComponentImportBindingResolver,
  type ComponentPropsContractFact,
  type LiveComponentTarget,
} from '@openelement/compiler';
import type { CompilerDiagnostic } from '@openelement/compiler';
import { pathToTagName } from '@openelement/element/internal/build-utils';
import type { RouteEntry } from '../framework.ts';
import type { OpenPluginState } from '../plugin-config.ts';
import { DEFAULT_ISLANDS_DIR } from './paths.ts';
import { projectRoot } from './project-root.ts';
import { readScannedSource } from './scan-pass.ts';
import { scanSourcesOf, type ModuleScanSources } from './scan-module-sources.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './build-diagnostics.ts';
import { createLogger } from '@openelement/element/internal/logger';

const log = createLogger('component-jsx-scan');

export interface ComponentCallSiteLedger {
  readonly callSites: readonly ComponentCallSiteFact[];
  readonly callSitesByRoute: Readonly<Record<string, readonly ComponentCallSiteFact[]>>;
  readonly warnings: readonly CompilerDiagnostic[];
  readonly propsContractByFile: Readonly<Record<string, ComponentPropsContractFact>>;
  readonly tagsByFile: Readonly<Record<string, string>>;
  readonly legacyTagAliases: Readonly<Record<string, string>>;
  readonly knownIslandTags: readonly string[];
}

const ledgers = new WeakMap<object, ComponentCallSiteLedger>();

export function setComponentCallSiteLedger(context: object, ledger: ComponentCallSiteLedger): void {
  ledgers.set(context, ledger);
}

export function componentCallSiteLedger(context: object): ComponentCallSiteLedger {
  return (
    ledgers.get(context) ?? {
      callSites: [],
      callSitesByRoute: {},
      warnings: [],
      propsContractByFile: {},
      tagsByFile: {},
      legacyTagAliases: {},
      knownIslandTags: [],
    }
  );
}

const SOURCE_EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '/index.tsx', '/index.ts'];

function probeRelative(base: string): string | undefined {
  for (const suffix of SOURCE_EXTENSIONS) {
    const candidate = `${base}${suffix}`;
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function resolveImportFile(
  state: OpenPluginState,
  specifier: string,
  importer: string,
): Promise<string | undefined> {
  const clean = specifier.split(/[?#]/, 1)[0]!;
  if (clean === '' || specifier.startsWith('node:') || specifier.startsWith('virtual:')) {
    return undefined;
  }
  if (state.resolveModule !== undefined) {
    try {
      const resolved = await state.resolveModule.resolve(specifier, importer);
      if (resolved === null || resolved.external) return undefined;
      const id = resolved.id.split(/[?#]/, 1)[0]!;
      if (id.startsWith('\0')) return undefined;
      return normalize(id);
    } catch {
      // fall through to the relative probe
    }
  }
  if (clean.startsWith('.')) {
    const target = probeRelative(normalize(resolve(dirname(importer), clean)));
    return target === undefined ? undefined : normalize(target);
  }
  return undefined;
}

function collectImportSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      specifiers.add(statement.moduleSpecifier.text);
    }
  }
  return [...specifiers];
}

interface ResolvedSpecifierModule {
  readonly fileName: string;
  readonly meta?: Record<string, unknown>;
  readonly liveness?: ReturnType<typeof analyzeSourceFileLiveness>;
}

export async function scanComponentCallSitesInto(
  state: OpenPluginState,
  routes: readonly RouteEntry[],
  sources: ModuleScanSources = scanSourcesOf(state),
): Promise<void> {
  const root = projectRoot(state);
  const islandsDir = state.resolvedOptions.islandsDir || DEFAULT_ISLANDS_DIR;
  const islandMeta = state.ctx.phase1.islandMeta as Record<string, Record<string, unknown>>;
  const knownIslandTags = new Set<string>();
  const legacyTagAliases: Record<string, string> = {};
  const tagsByFile: Record<string, string> = {};
  const metaByFile = new Map<string, { tag: string; meta: Record<string, unknown> }>();
  for (const [tag, meta] of Object.entries(islandMeta)) {
    const filePath = typeof meta.filePath === 'string' ? meta.filePath : undefined;
    if (filePath === undefined) continue;
    const absolute = normalize(resolve(root, islandsDir, filePath));
    metaByFile.set(absolute, { tag, meta });
    tagsByFile[filePath] = tag;
    knownIslandTags.add(tag);
    const legacy = pathToTagName(filePath);
    if (legacy !== '') {
      knownIslandTags.add(legacy);
      legacyTagAliases[legacy] = tag;
    }
  }

  const resolvedSpecifierCache = new Map<string, Promise<ResolvedSpecifierModule | undefined>>();
  const loadSpecifierModule = (
    specifier: string,
    importer: string,
  ): Promise<ResolvedSpecifierModule | undefined> => {
    const key = `${importer}\u0000${specifier}`;
    let pending = resolvedSpecifierCache.get(key);
    if (pending === undefined) {
      pending = (async () => {
        const fileName = await resolveImportFile(state, specifier, importer);
        if (fileName === undefined) return undefined;
        const source = await readScannedSource(sources, fileName);
        if (source === undefined) return undefined;
        const metaEntry = metaByFile.get(fileName);
        if (metaEntry !== undefined) {
          return {
            fileName,
            meta: metaEntry.meta,
          } satisfies ResolvedSpecifierModule;
        }
        const parsed = ts.createSourceFile(
          fileName,
          source,
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind.TSX,
        );
        return {
          fileName,
          liveness: analyzeSourceFileLiveness(parsed, { file: fileName }),
        } satisfies ResolvedSpecifierModule;
      })();
      resolvedSpecifierCache.set(key, pending);
    }
    return pending;
  };

  const prepareResolver = async (
    file: string,
    sourceFile: ts.SourceFile,
  ): Promise<ComponentImportBindingResolver> => {
    const modules = new Map<string, ResolvedSpecifierModule | undefined>();
    for (const specifier of collectImportSpecifiers(sourceFile)) {
      modules.set(specifier, await loadSpecifierModule(specifier, file));
    }
    return ({ specifier, imported }) => {
      const resolved = modules.get(specifier);
      if (resolved === undefined) return undefined;
      const meta = resolved.meta;
      if (meta !== undefined) {
        const metaTag = typeof meta.tagName === 'string' ? meta.tagName : undefined;
        if (metaTag === undefined) return undefined;
        const liveness = meta.liveness as
          | { name?: string; exportName?: string; liveness?: string }
          | undefined;
        if (
          liveness !== undefined &&
          imported !== 'default' &&
          liveness.exportName !== imported &&
          liveness.name !== imported
        ) {
          return undefined;
        }
        const target: LiveComponentTarget = {
          tag: metaTag,
          file: resolved.fileName,
          ...(typeof meta.hydrate === 'string' ? { defaultHydrate: meta.hydrate } : {}),
          ...(typeof meta.root === 'string' ? { rootMode: meta.root } : {}),
          ...(meta.ssr === false || meta.hydrate === 'only' ? { clientOnly: true } : {}),
          live: true,
        };
        return target;
      }
      if (resolved.liveness === undefined) return undefined;
      const fact = resolved.liveness.components.find((component) =>
        imported === 'default'
          ? component.exportName === 'default'
          : component.exportName === imported,
      );
      if (fact === undefined || (fact.liveness !== 'live' && fact.sidecar !== true)) {
        return undefined;
      }
      return {
        tag: fact.generatedTag ?? deriveComponentTag(resolved.fileName),
        file: resolved.fileName,
        defaultHydrate: fact.defaultHydrate,
        rootMode: fact.rootMode,
        ...(fact.defaultHydrate === 'only' ? { clientOnly: true } : {}),
        live: true,
      };
    };
  };

  const callSites: ComponentCallSiteFact[] = [];
  const callSitesByRoute: Record<string, ComponentCallSiteFact[]> = {};
  const warnings: CompilerDiagnostic[] = [];
  const propsContractByFile: Record<string, ComponentPropsContractFact> = {};
  const diagnostics: CompilerDiagnostic[] = [];

  const scanOneFile = async (
    file: string,
    routePath: string | undefined,
    boundary: 'server-to-island' | 'live-to-live',
    warnLegacyTags: boolean,
  ): Promise<void> => {
    const source = await readScannedSource(sources, file);
    if (source === undefined) return;
    const sourceFile = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const resolveComponent = await prepareResolver(file, sourceFile);
    const analysis = analyzeComponentJsxCallSites(source, file, {
      sourceFile,
      boundary,
      resolveComponent,
      knownIslandTags,
      legacyTagMap: legacyTagAliases,
      warnLegacyTags,
    });
    diagnostics.push(...analysis.diagnostics);
    warnings.push(...analysis.warnings);
    for (const site of analysis.callSites) {
      callSites.push(site);
      if (routePath !== undefined) {
        (callSitesByRoute[routePath] ??= []).push(site);
      }
    }
    if (boundary === 'live-to-live') {
      const liveness = analyzeSourceFileLiveness(sourceFile, { file });
      diagnostics.push(
        ...liveness.diagnostics.filter((diagnostic) => diagnostic.code === 'OEC9053'),
      );
      const live = liveness.components.find((component) => component.liveness === 'live');
      if (live?.propsContract !== undefined) {
        propsContractByFile[file] = live.propsContract;
      }
    }
  };

  for (const route of routes) {
    if (route.type !== 'page' || route.special) continue;
    const file = resolve(root, state.resolvedOptions.routesDir || 'app/routes', route.filePath);
    await scanOneFile(file, route.path, 'server-to-island', true);
  }
  for (const meta of Object.values(islandMeta)) {
    const filePath = typeof meta.filePath === 'string' ? meta.filePath : undefined;
    if (filePath === undefined) continue;
    const file = normalize(resolve(root, islandsDir, filePath));
    await scanOneFile(file, undefined, 'live-to-live', true);
    const liveness = meta.liveness as { propsContract?: ComponentPropsContractFact } | undefined;
    if (liveness?.propsContract !== undefined) {
      propsContractByFile[file] = liveness.propsContract;
    }
  }

  for (const warning of warnings) {
    recordBuildDiagnostic({
      code: warning.code,
      severity: 'warning',
      phase: 'build',
      message: warning.message,
      ...(warning.loc?.file === undefined && warning.file === undefined
        ? {}
        : { file: warning.loc?.file ?? warning.file }),
      line: warning.loc?.line ?? warning.line,
      column: warning.loc?.column ?? warning.character,
      ...(warning.fix === undefined ? {} : { hint: warning.fix }),
    });
    log.warn(
      formatDiagnosticLine({
        code: warning.code,
        severity: 'warning',
        phase: 'build',
        message: warning.message,
        file: warning.loc?.file ?? warning.file,
        line: warning.loc?.line ?? warning.line,
        column: warning.loc?.column ?? warning.character,
        ...(warning.fix === undefined ? {} : { hint: warning.fix }),
      }),
    );
  }

  setComponentCallSiteLedger(state.ctx, {
    callSites,
    callSitesByRoute,
    warnings,
    propsContractByFile,
    tagsByFile,
    legacyTagAliases,
    knownIslandTags: [...knownIslandTags].sort(),
  });

  if (diagnostics.length > 0) {
    throw new CompiledElementError(diagnostics as never);
  }
}
