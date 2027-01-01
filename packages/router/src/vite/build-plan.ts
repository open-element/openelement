import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { join, relative } from 'pathe';
import type { BuildArtifacts, BuildPlan } from '@openelement/protocol/ssg';
import type { OpenElementBuildContext } from './build-context.ts';
import { fsPathToModuleSpecifier } from './internal/ssg/module-specifier.ts';
import { resolveIslandHydrate } from './internal/ssg/island-scanner.ts';
import { routeFromRelativePath } from './internal/ssg/island-manifest.ts';
import { SERVER_MANIFEST_VERSION } from './internal/ssg/ssg-render.ts';
import { formatJson, normalizeSeparators } from '@openelement/element/internal/build-utils';
import { formatError } from '@openelement/protocol/errors';
import { buildError } from '../internal/error-codes.ts';
import { DEFAULT_OUT_DIR, OPEN_ELEMENT_DIR } from './internal/paths.ts';
import { walkFileEntries } from './internal/html-files.ts';

export function createProductionBuildPlan(ctx: OpenElementBuildContext): BuildPlan {
  const root = ctx.phase3.root;
  return {
    options: ctx.options,
    routes: ctx.phase1.cachedRoutes
      .filter((route) => route.type === 'page' || route.type === 'api')
      .map((route) => ({
        kind: route.type as 'page' | 'api',
        path: route.path,
        filePath: route.filePath,
        importPath: route.filePath,
        tagName: route.tagName,
        paramNames: route.params,
      })),
    islands: [
      ...ctx.phase1.islandTagNames.map((tagName, index) => ({
        tagName,
        // Keep the same local import spelling as the generated entry.
        modulePath: fsPathToModuleSpecifier(
          join(root, ctx.phase3.islandsDir, ctx.phase1.islandFiles[index] ?? ''),
          root,
        ),
        hydrate: resolveIslandHydrate(
          ctx.phase1.islandMeta[tagName]?.hydrate,
          ctx.options.island?.upgradeStrategy,
        ),
        ssr: ctx.phase1.islandMeta[tagName]?.ssr,
        source: 'local' as const,
      })),
      ...ctx.phase1.packageIslandDecls.map((island) => ({
        tagName: island.tagName,
        modulePath: island.modulePath,
        hydrate: island.hydrate,
        ssr: island.ssr,
        source: 'package' as const,
      })),
      ...ctx.phase1.compilerBehaviorDecls.map((island) => ({
        tagName: island.tagName,
        modulePath: island.modulePath,
        hydrate: island.hydrate,
        ssr: island.ssr,
        source: 'nested' as const,
      })),
    ],
    output: {
      root,
      outDir: ctx.phase3.outDir,
      base: ctx.phase3.base,
    },
    i18n: ctx.plugins.i18nOptions
      ? {
          locales: ctx.plugins.i18nOptions.locales,
          defaultLocale: ctx.plugins.i18nOptions.defaultLocale,
        }
      : undefined,
    // The build-plan evidence carries the EXPLICIT package list; the
    // scan-derived set is recorded through the manifests themselves.
    packageIslands: {
      packages: Array.isArray(ctx.options.packageIslands) ? ctx.options.packageIslands : [],
    },
  };
}

// #710: single shared walker — deterministic order, dotfiles skipped.
function files(root: string): string[] {
  // Missing output dirs must surface as typed build-failure evidence (see
  // collectBuildArtifacts), not as an empty artifact set: the shared walker
  // tolerates missing dirs, so probe with a plain readdirSync first to throw
  // the native ENOENT.
  readdirSync(root);
  return walkFileEntries(root).map((entry) => entry.absolutePath);
}

/**
 * Stable codes for the build manifest's own evidence. Local to this module:
 * this is build-evidence plumbing, not part of the authoring/build-contract
 * catalogue in `src/internal/error-codes.ts`, so it lives with its raise site.
 */
export const BuildEvidenceErrorCode = {
  /**
   * `dist/server/server-manifest.json` exists but cannot be turned into the
   * request-time route evidence the build manifest carries (unreadable,
   * malformed JSON, a version this build does not write, or a
   * `requestTimeRoutes` field outside the documented array shape).
   */
  REQUEST_TIME_MANIFEST_UNREADABLE: 'OE_BUILD_EVIDENCE_REQUEST_TIME_MANIFEST_UNREADABLE',
} as const;

/**
 * Request-time route evidence for the build manifest, derived from the
 * emitted dist/server/server-manifest.json.
 * Returns {} for pure-static builds so their evidence shape is unchanged.
 *
 * The distinction is load-bearing: a MISSING manifest is the pure-static
 * shape (no request-time evidence to carry), while a manifest that exists and
 * cannot be read as THIS version's shape is a build failure. This used to be
 * one bare `catch {}` over both, which silently dropped the evidence and let
 * the build report success with a manifest indistinguishable from a
 * pure-static one. The version stamp is verified against the one the SSG
 * renderer writes (`SERVER_MANIFEST_VERSION`, the same constant the writer
 * stamps) so a foreign format fails closed instead of having its route list
 * read as if it were this build's.
 */
function readRequestTimeRouteEvidence(outputDir: string): { requestTimeRoutes?: string[] } {
  const manifestPath = join(outputDir, 'server', 'server-manifest.json');
  if (!existsSync(manifestPath)) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    throw buildError(
      BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE,
      `[${BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE}] request-time build ` +
        `evidence is unreadable: ${manifestPath} could not be parsed as JSON. The build ` +
        'manifest must not silently lose its request-time routes; fix or remove the emitted ' +
        'server manifest.',
      { cause: error instanceof Error ? error : new Error(String(error)) },
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    const shape = parsed === null ? 'null' : Array.isArray(parsed) ? 'an array' : typeof parsed;
    throw buildError(
      BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE,
      `[${BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE}] request-time build ` +
        `evidence is malformed: ${manifestPath} carries ${shape}, ` +
        'not the documented manifest object.',
    );
  }
  const manifest = parsed as { version?: unknown; requestTimeRoutes?: unknown };
  if (manifest.version !== SERVER_MANIFEST_VERSION) {
    throw buildError(
      BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE,
      `[${BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE}] request-time build ` +
        `evidence has an unsupported version: ${manifestPath} is ` +
        `${JSON.stringify(manifest.version)}, but this build reads version ` +
        `${SERVER_MANIFEST_VERSION}. Rebuild the project with the openElement version that ` +
        'wrote this output instead of carrying route evidence from a format this build does ' +
        'not understand.',
    );
  }
  if (manifest.requestTimeRoutes !== undefined && !Array.isArray(manifest.requestTimeRoutes)) {
    throw buildError(
      BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE,
      `[${BuildEvidenceErrorCode.REQUEST_TIME_MANIFEST_UNREADABLE}] request-time build ` +
        `evidence is malformed: ${manifestPath} carries requestTimeRoutes as ` +
        `${typeof manifest.requestTimeRoutes}, not the documented array.`,
    );
  }
  const paths = ((manifest.requestTimeRoutes ?? []) as Array<{ path?: unknown }>)
    .map((route) => route?.path)
    .filter((path): path is string => typeof path === 'string');
  return paths.length > 0 ? { requestTimeRoutes: paths } : {};
}

export function collectBuildArtifacts(
  plan: BuildPlan,
  publicFiles?: readonly string[],
): BuildArtifacts {
  const root = plan.output.root ?? process.cwd();
  const outputDir = join(root, plan.output.outDir ?? DEFAULT_OUT_DIR);
  try {
    // Production supplies the same current-build inventory used to seal its
    // publish output. A directory walk would also report retained or private files.
    const emitted = publicFiles
      ? Array.from(new Set(publicFiles))
          .toSorted()
          .map((file) => join(outputDir, file))
      : files(outputDir);
    const pages = emitted
      .filter((path) => path.endsWith('.html'))
      .map((path) => ({
        // One output-path → route derivation for the whole repo: the same
        // `routeFromRelativePath` the island manifests, the runtime preload
        // projection and the Site budget report use (audit S5-09 round 2 — this
        // module kept a private index.html-stripping regex that already drifted
        // on the root page: '/index' instead of '/').
        path: routeFromRelativePath(relative(outputDir, path)),
        html: readFileSync(path, 'utf8'),
        errors: [],
      }));
    const clientAssets = emitted
      .filter((path) => /\.(?:js|css)$/.test(path))
      .map((path) => ({
        fileName: normalizeSeparators(relative(outputDir, path)),
        source: readFileSync(path, 'utf8'),
        sizeBytes: statSync(path).size,
      }));
    return {
      pages,
      manifest: {
        routes: plan.routes.map((route) => ({
          kind: route.kind,
          path: route.path,
          tagName: route.tagName,
          isDynamic: (route.paramNames?.length ?? 0) > 0,
        })),
        islands: plan.islands,
        ...readRequestTimeRouteEvidence(outputDir),
      },
      clientAssets,
      warnings: [],
      errors: [],
      success: true,
    };
  } catch (error) {
    return {
      pages: [],
      manifest: { routes: [], islands: plan.islands },
      clientAssets: [],
      warnings: [],
      errors: [formatError(error)],
      success: false,
    };
  }
}

export function writeBuildEvidence(plan: BuildPlan, artifacts: BuildArtifacts): void {
  const root = plan.output.root ?? process.cwd();
  const evidence = {
    success: artifacts.success,
    pages: artifacts.pages.map(({ path, errors }) => ({ path, errors })),
    manifest: artifacts.manifest,
    clientAssets: artifacts.clientAssets.map(({ fileName, sizeBytes }) => ({
      fileName,
      sizeBytes,
    })),
    warnings: artifacts.warnings,
    errors: artifacts.errors,
  };
  // The evidence dir may not exist on a clean checkout (nothing else creates
  // it since the route-types generation step was removed in #741). Write
  // first; only on ENOENT create the dir and retry once. The lazy path keeps
  // writeFileSync the single fs call on the common path.
  const evidencePath = join(root, OPEN_ELEMENT_DIR, 'build-artifacts.json');
  try {
    writeFileSync(evidencePath, formatJson(evidence), 'utf8');
  } catch (error) {
    if ((error as { code?: unknown })?.code !== 'ENOENT') throw error;
    mkdirSync(join(root, OPEN_ELEMENT_DIR), { recursive: true });
    writeFileSync(evidencePath, formatJson(evidence), 'utf8');
  }
}
