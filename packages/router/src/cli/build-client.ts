// Module split (ADR-0189): the client island build is ONE build lifecycle — the prepared context (setup), the inline Vite configuration and chunk rules (config), the bundler adapters (plugins) and the post-build manifest joins (manifests) — so this entry keeps the pipeline order that makes those stages agree; the boundary is unchanged: a library module exporting buildClient() for closeBundle() in the open:build plugin, producing dist/client/islands/*.js plus the manifest consumed by SSG post-processing, with a required ctx and no globalThis fallback.
/**
 * @openelement/router - CLI: Client Island Build
 *
 * Client build for Island components.
 * Produces dist/client/islands/*.js + manifest for SSG post-processing, and
 * the client asset manifest (#1471) — compile-time island identity joined
 * with the build manifest and Rollup module metadata.
 *
 * Library module: exports buildClient(), invoked from closeBundle() in the
 * open:build plugin (the `oe build` task of a generated project runs the
 * unified multi-phase build). ctx parameter is required (no globalThis
 * fallback).
 */

import { build as viteBuild, type Plugin } from 'vite';
import { resolve as resolvePath } from 'pathe';
import { runtimeModulePath } from '../vite/internal/runtime-module-path.ts';
import { formatError } from '@openelement/element';
import { createLogger } from '@openelement/element';
import { ELEMENT_RUNTIME_MESSAGES_DEFINE } from '../vite/internal/element-error-messages.ts';
import { ELEMENT_RUNTIME_PROBE_DEFINE } from '../vite/internal/element-runtime-probe.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import type { CompilerProject } from '../vite/internal/compiler-project.ts';
import type { ModuleWalkResolver } from '../vite/internal/module-graph-walk.ts';
import type { ResolvedStyleSelection } from '../vite/internal/style-plan.ts';
import { scanSourcesForProject } from '../vite/internal/scan-module-sources.ts';
import { createScanPass } from '../vite/internal/scan-pass.ts';
import { type ClientBuildResult, prepareClientBuild } from './build-client-setup.ts';
import { createClientBuildConfig } from './build-client-config.ts';
import { createClientBuildPlugins } from './build-client-plugins.ts';
import { finalizeClientBuild } from './build-client-manifests.ts';
import { invalidateClientReports } from '../vite/internal/client-output.ts';
import { buildOutputPathResolver } from '../vite/internal/build-output-path.ts';
const log = createLogger('build-client');

async function buildClient(
  ctx: OpenElementBuildContext,
  resolve: ModuleWalkResolver,
  stylePlan: ResolvedStyleSelection | undefined,
  project?: CompilerProject,
  publicFiles?: readonly string[],
): Promise<ClientBuildResult | null> {
  // DUP-02: ONE pass-scoped source/parse memo for the whole client build
  // lifecycle. The reachability walk (before Vite starts) and the build's own
  // discovery walks (recipe graph, server-rendered style edges) read the same
  // authored modules; the pass makes that one read and one analysis per module
  // per build, and its lifetime ends when this function returns.
  const scanPass = createScanPass(scanSourcesForProject(project));
  const state = await prepareClientBuild(ctx, {
    resolve,
    stylePlan,
    publicFiles,
    sources: scanPass,
  });
  if (state === null) return null;

  // The runtime define seam: the production client build injects the element
  // runtime's probe and message-record defines. The spreads live here, in the
  // build entry, because they are this build's own production contract (pinned
  // by element-error-messages.test.ts / generated-observability-build.test.ts).
  const clientRuntimeDefines = {
    ...ELEMENT_RUNTIME_MESSAGES_DEFINE,
    ...ELEMENT_RUNTIME_PROBE_DEFINE,
  };

  // The client runtime modules the generated entry reaches through virtual
  // specifiers. They are resolved HERE, in the build entry: the
  // runtime-consumption guard (tools/lib/vp-pack.test.ts) names this file as
  // the runtimeModulePath consumer, and the adapter module receives the
  // resolved paths as data instead of re-resolving them.
  const clientRuntimeModules = {
    documentIslands: runtimeModulePath('./ssg/document-islands.ts'),
    scheduler: runtimeModulePath('./ssg/island-scheduler.ts'),
    enhance: runtimeModulePath('./ssg/form-enhancement-loader.ts'),
  };
  const outputDir = resolvePath(state.root, state.outDir);
  const retained = new Set(publicFiles);
  const clientPlugins = [
    ...createClientBuildPlugins(state, clientRuntimeModules),
    {
      name: 'open:client-output',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          const resolveFile = buildOutputPathResolver(outputDir);
          for (const name of Object.keys(bundle)) {
            const file = `client/${name}`;
            if (retained.has(file))
              throw new Error(`Client build conflicts with public output at ${file}`);
            resolveFile(file);
          }
        },
      },
    } satisfies Plugin,
  ];
  const clientConfig = createClientBuildConfig(state, clientPlugins, clientRuntimeDefines, project);

  try {
    invalidateClientReports(outputDir);
    const outputs = await viteBuild(clientConfig);
    return await finalizeClientBuild(state, outputs);
  } catch (error) {
    log.error(`Client build failed: ${formatError(error)}`);
    throw error;
  }
}

export {
  findReachableIslandTags,
  packageIslandIdentity,
  type ReachableSourceScan,
} from './build-client-graph.ts';
export { buildClient };
