import { adapterPageMatcher, directPagePlugin } from './internal/page-source.ts';
// Server-only URLPattern polyfill boundary: the dev server matches error
// pages with the global URLPattern, which Node 22 does not ship.
import '../internal/router/url-pattern-init.ts';
/**
 * This is the core build plugin implementation. It is NOT part of the
 * public API. Use `openElement()` from the main entry instead.
 *
 * Internal only: called by the @openelement/router umbrella.
 *
 * This file only COMPOSES: the shared plugin state comes from
 * plugin-config.ts, each hook family lives in its own single-duty module
 * (plugin-config.ts, plugin-scanners.ts, plugin-hmr.ts, plugin-watch.ts,
 * plugin-virtual-modules.ts), and the assembly below fixes the plugin names,
 * the hook set and the returned plugin order.
 */

import type { Plugin } from 'vite';
import { compiledElementPlugin } from '@openelement/compiler';
import type { FrameworkOptions } from './framework.ts';
import { browserEntryBoundaryPlugin } from './internal/browser-entry-boundary.ts';
import { deploymentBasePath, stripDeploymentBase } from '../internal/deployment-base.ts';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';
import { compilerProjectOf } from './internal/compiler-project.ts';
import { OpenElementBuildContext } from './build-context.ts';
import { buildPlugin } from './build.ts';
import { islandTransformPlugin, layoutAdmissionFromOptions } from './island-transform.ts';
import { devIslandClientPlugin } from './dev-island-client.ts';
import { DEV_PAGE_CLIENT } from './dev-page-hmr.ts';
import { nativeDevServer } from './dev-server.ts';
import { devStylePlugin } from './dev-style.ts';
import { devStyleComponentsPlugin } from './dev-style-components.ts';
import { createDevStyleSession } from './internal/dev-style-session.ts';
import { elementStyleLinksPlugin } from './internal/element-style-links.ts';
import { createConfigHooks, createOpenPluginState } from './plugin-config.ts';
import { createCompilerHooks } from './plugin-hmr.ts';
import { createBuildStartHook } from './plugin-scanners.ts';
import { createConfigureServerHook } from './plugin-watch.ts';
import {
  createBuildTriggerPlugin,
  createVirtualEntryPlugin,
  VIRTUAL_ENTRY_ID,
} from './plugin-virtual-modules.ts';
import { devStyleAssetPlugin } from './internal/style-assets-dev.ts';
import { createModuleScanSources } from './internal/scan-module-sources.ts';

/** Internal-only third argument of {@linkcode createOpenPlugin}. */
export interface CreateOpenPluginInternalOptions {
  /**
   * Whether the caller supplied framework options inline. `openElement()`
   * forwards the user object verbatim, so it can be derived; internal
   * callers that build a full options object must state it explicitly.
   */
  inlineOptionsPresent?: boolean;
}

/**
 * This is the core build plugin implementation. It is NOT part of the
 * public API. Use `openElement()` from @openelement/router/vite instead.
 *
 * Internal only: called by the @openelement/router umbrella.
 * Jamstack: M=SSG+DSD, A=API Routes, J=Islands.
 *
 * @param options - Framework options
 * @param externalCtx - Optional shared OpenElementBuildContext (used by openElement() umbrella)
 * @param internal - Internal wiring switches (never user-facing)
 * @internal
 */
export function createOpenPlugin(
  options: FrameworkOptions & { ssg?: SsgBehaviorOptions } = {},
  externalCtx?: OpenElementBuildContext,
  internal: CreateOpenPluginInternalOptions = {},
): Plugin[] {
  const state = createOpenPluginState(options, externalCtx, internal);
  // Keep the Compiler's project and dependency watcher. open:core still owns
  // the role ordering, re-exports, style registration and emitted shape in dev.
  const { transform: _transform, ...compilerProjectPlugin } = compiledElementPlugin({
    workspaceRoot: state.workspaceRoot,
  });
  const compilerProject = compilerProjectOf(compilerProjectPlugin);
  state.compilerProject = compilerProject;
  // DUP-01: discovery reads the SAME project the transform compiles in — one
  // lifecycle owner and one module-graph cache per plugin instance. The retired
  // module-level `compiledElementPlugin()` in scan-module-sources.ts was a
  // second project that no build lifecycle ever reset.
  state.moduleScanSources = createModuleScanSources(compilerProject);

  const corePlugin: Plugin = {
    name: 'open:core',
    // The transform hook compiles @element modules and must see the authored
    // TSX source: enforce 'pre' so it runs before Vite's builtin TS/JSX
    // lowering (see @openelement/compiler).
    enforce: 'pre',
    ...createConfigHooks(state, options),
    ...createCompilerHooks(state),
    ...createBuildStartHook(state),
    ...createConfigureServerHook(state),
  };

  /**
   * ONE style session for the dev server (alpha15 A05): the document sheet and
   * the component sheet are two views of the same engine, so they compile from
   * the same provider and the same loaded configuration, and a configuration
   * change rebuilds one generator that both channels hear about. Built lazily
   * by the first channel that needs it, since the plan may only become visible
   * after the manifest scan.
   */
  const styleSession = createDevStyleSession(state);

  const plugins: Plugin[] = [
    { ...browserEntryBoundaryPlugin(), apply: 'serve' },
    compilerProjectPlugin,
    directPagePlugin(
      () => state.viteRoot ?? process.cwd(),
      () => state.resolvedOptions.routesDir || 'app/routes',
      {
        // Adapter virtual page modules are scanned and lowered in memory by
        // phase 1; the Vite transform must lower the same modules (outside
        // routesDir / behind `virtual:` ids) for dev, SSG and inline builds.
        isAdapterPage: (id, cleanPath) =>
          adapterPageMatcher(state.ctx.phase1.adapterPageModuleIds)(id, cleanPath),
      },
    ),
    corePlugin,
    // the dev half of the island style asset protocol — the
    // compiled-element transform above activates the protocol, and this plugin
    // serves each authored edge as a real `text/css` dev resource plus the
    // URL-carrying adapters (S-C1.3; no CSS text ever rides a dev module).
    devStyleAssetPlugin(state.ctx),
    // the dev half of the Tailwind entry: the same generated entry the client
    // build compiles, served as a module through the lazily-mounted
    // `@tailwindcss/vite` peer with a head `<link>` to it. `apply: 'serve'`
    // keeps it out of `vite build` entirely, where the client build's own
    // mount owns the compile. Both channels link through the same head
    // channel, so they still never coexist in one artifact.
    devStylePlugin(state, styleSession),
    // alpha15 S lane (S5-A): the dev channel of the component stylesheet —
    // serves the officially compiled sheet at a stable dev URL, feeds the dev
    // DSD link, and hands the client its shared constructable sheet. Placed
    // before the empty-list fallback so its resolutions win in dev.
    devStyleComponentsPlugin(state, styleSession),
    // alpha15 S lane: the generated SSR/dev entry imports the component
    // stylesheet channel; the build that knows the emitted addresses provides
    // them (the SSG build), and every other channel resolves the empty list.
    elementStyleLinksPlugin([]),
    createVirtualEntryPlugin(state),
    createBuildTriggerPlugin(),
  ];

  plugins.push(
    nativeDevServer(VIRTUAL_ENTRY_ID, DEV_PAGE_CLIENT, (req) => {
      if (req.method !== 'GET') return undefined;
      const candidates = [
        ...(state.devPageError ? [state.devPageError] : []),
        ...(state.devPageSyntaxErrors?.values() ?? []),
      ];
      if (candidates.length === 0) return undefined;
      const base = deploymentBasePath(state.resolvedConfig?.base);
      const pathname = stripDeploymentBase(new URL(req.url).pathname, base);
      return candidates.find((failure) =>
        new URLPattern({ pathname: failure.path }).test({ pathname }),
      );
    }),
    // The layout convention module lives outside islandsDir
    // (`app/layout.tsx`): the gate admits exactly the resolved layout
    // module with its resolved tag (router-convention ↔ element-compile-gate
    // seam, docs/architecture/seams.md).
    islandTransformPlugin(
      state.resolvedOptions.islandsDir!,
      layoutAdmissionFromOptions(state.resolvedOptions.layout),
    ),
    buildPlugin(state.resolvedOptions, state.ctx, compilerProject),
    // Dev serves a stable URL while production uses the emitted entry hash.
    devIslandClientPlugin(state.resolvedOptions, state.ctx),
  );

  return plugins;
}
