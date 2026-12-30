/**
 * @openelement/router - Build plugin (`open:build`).
 *
 * Uses Vite 8's native `buildApp` hook so Phase 1 finishes and closes its
 * Rolldown bundle BEFORE Phase 2 (client islands & styles) and Phase 3 (SSG)
 * execute sequentially via `runBuildPipeline()`. Setting `builder: {}` in
 * `config()` ensures plain `vite build` CLI and `oe build` (`buildApp()`)
 * both take this non-nested path.
 */

import { existsSync, realpathSync } from 'node:fs';
import process from 'node:process';
import { createIdResolver, type Plugin, type ResolvedConfig, type Rolldown } from 'vite';
import { basename, dirname, join, normalize, resolve } from 'pathe';
import { createLogger } from '@openelement/element/internal/logger';
import type { OpenElementBuildContext } from './build-context.ts';
import type { CompilerProject } from './internal/compiler-project.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import { DEFAULT_OUT_DIR } from './internal/paths.ts';
import { RESOLVED_BUILD_TRIGGER_ID, VIRTUAL_BUILD_TRIGGER_ID } from './plugin-virtual-modules.ts';
import { runBuildPipeline, type BuildPluginOptions } from './build-pipeline.ts';

const log = createLogger('build');

function canonicalizeBuildDir(dir: string): string {
  const abs = resolve(dir);
  if (existsSync(abs)) return normalize(realpathSync(abs));
  const parent = dirname(abs);
  return parent === abs ? abs : join(canonicalizeBuildDir(parent), basename(abs));
}

function extractInputSpecifiers(input: unknown): string[] {
  if (typeof input === 'string') return [input];
  if (Array.isArray(input)) return input.filter((item): item is string => typeof item === 'string');
  if (input && typeof input === 'object') {
    return Object.values(input).filter((item): item is string => typeof item === 'string');
  }
  return [];
}

function collectDeclaredInputPaths(config: ResolvedConfig, root: string): Set<string> {
  const raw = [
    ...extractInputSpecifiers(config.build.rollupOptions?.input),
    ...extractInputSpecifiers(config.build.rolldownOptions?.input),
  ];
  const declared = new Set<string>();
  for (const specifier of raw) {
    if (specifier === VIRTUAL_BUILD_TRIGGER_ID || specifier === RESOLVED_BUILD_TRIGGER_ID) {
      continue;
    }
    declared.add(canonicalizeBuildDir(resolve(root, specifier)));
  }
  return declared;
}

function collectDeclaredBundleClosure(
  declaredInputs: ReadonlySet<string>,
  root: string,
  bundle: Readonly<Rolldown.OutputBundle>,
): string[] {
  if (declaredInputs.size === 0) return [];
  const admitted = new Set<string>();
  const queue: string[] = [];
  const enqueue = (fileName: string | null | undefined): void => {
    if (!fileName || admitted.has(fileName) || !(fileName in bundle)) return;
    if (
      fileName.startsWith('.vite/') ||
      fileName.startsWith('client/') ||
      fileName.startsWith('island-manifests/')
    ) {
      return;
    }
    admitted.add(fileName);
    queue.push(fileName);
  };

  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type === 'chunk') {
      if (
        item.facadeModuleId &&
        declaredInputs.has(canonicalizeBuildDir(resolve(root, item.facadeModuleId)))
      ) {
        enqueue(fileName);
      }
    } else if (
      item.originalFileNames?.some((orig) =>
        declaredInputs.has(canonicalizeBuildDir(resolve(root, orig))),
      )
    ) {
      enqueue(fileName);
    }
  }

  while (queue.length > 0) {
    const current = queue.pop()!;
    const item = bundle[current];
    if (!item) continue;
    if (item.type === 'chunk') {
      for (const dep of item.imports ?? []) enqueue(dep);
      for (const dep of item.dynamicImports ?? []) enqueue(dep);
      enqueue(item.sourcemapFileName);
    }
    for (const css of item.viteMetadata?.importedCss ?? []) enqueue(css);
    for (const asset of item.viteMetadata?.importedAssets ?? []) enqueue(asset);
  }

  return [...admitted];
}

/** Vite plugin: runs Phase 1 scan/inputs, then orchestrates Phase 2 + Phase 3 via `buildApp`. */
export function buildPlugin(
  options: BuildPluginOptions = {},
  ctx?: OpenElementBuildContext,
  compilerProject?: CompilerProject,
): Plugin {
  let config: ResolvedConfig;
  let failed = false;
  let phase1Files = new Set<string>();
  let emittedPhase1Files = new Set<string>();
  let orchestratedByBuildApp = false;

  return {
    name: 'open:build',

    config(_userConfig, env) {
      // Opt `vite build` CLI into Vite 8's ViteBuilder with shared plugin
      // instances so `open:build`'s `buildApp` hook runs Phase 2 + Phase 3
      // sequentially once after Phase 1 closes.
      if (env.command === 'build') return { builder: { sharedPlugins: true } };
    },

    configResolved(resolvedConfig) {
      config = resolvedConfig;
      phase1Files = new Set();
      emittedPhase1Files = new Set();
    },

    async buildStart() {
      failed = false;
      if (!config || config.command !== 'build') return;
      const { invalidatePublishOutput } = await import('./internal/publish-manifest.ts');
      const root = config.root || process.cwd();
      const outDir = options.build?.outDir || DEFAULT_OUT_DIR;
      invalidatePublishOutput(join(root, outDir));
    },

    generateBundle: {
      order: 'post',
      handler(outputOptions, bundle) {
        const root = config.root || process.cwd();
        const targetDir = canonicalizeBuildDir(
          resolve(root, options.build?.outDir || config.build.outDir || DEFAULT_OUT_DIR),
        );
        if (
          outputOptions.dir &&
          canonicalizeBuildDir(resolve(root, outputOptions.dir)) !== targetDir
        ) {
          return;
        }
        const declaredInputs = collectDeclaredInputPaths(config, root);
        for (const name of collectDeclaredBundleClosure(declaredInputs, root, bundle)) {
          phase1Files.add(name);
        }
      },
    },

    buildEnd(error) {
      if (error) failed = true;
    },

    async buildApp(builder) {
      orchestratedByBuildApp = true;
      emittedPhase1Files = new Set();
      try {
        const clientEnv = builder.environments.client;
        await builder.build(clientEnv);
        if (failed) return;
        if (!ctx) {
          log.warn('open:build skipped Phase 2/3 because no OpenElementBuildContext was provided.');
          return;
        }
        const resolveId = createIdResolver(builder.config);
        const resolveModule: ModuleWalkResolver = {
          async resolve(specifier, importer) {
            const id = await resolveId(clientEnv, specifier, importer);
            return id === undefined ? null : { id };
          },
        };
        await runBuildPipeline({
          ctx,
          options,
          config: builder.config,
          emittedPhase1Files,
          resolveModule,
          compilerProject,
        });
      } finally {
        orchestratedByBuildApp = false;
        emittedPhase1Files = new Set();
      }
    },

    async closeBundle(error) {
      for (const file of phase1Files) emittedPhase1Files.add(file);
      phase1Files = new Set();
      if (error) failed = true;
      if (orchestratedByBuildApp || config.command !== 'build' || failed) return;

      // Fallback for callers that invoke legacy `vite.build()` directly or
      // unit-test `closeBundle` without ViteBuilder.
      const captured = emittedPhase1Files;
      emittedPhase1Files = new Set();
      if (!ctx) {
        log.warn('open:build skipped Phase 2/3 because no OpenElementBuildContext was provided.');
        return;
      }
      const resolveModule: ModuleWalkResolver = {
        resolve: (specifier, importer) => this.resolve(specifier, importer),
      };
      await runBuildPipeline({
        ctx,
        options,
        config,
        emittedPhase1Files: captured,
        resolveModule,
        compilerProject,
      });
    },
  };
}
