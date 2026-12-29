/**
 * @openelement/router/vite - Unified openElement Vite plugin entry.
 *
 * Kept separate from the route authoring API so application routes can import
 * @openelement/router without loading Vite/build orchestration.
 */

import type { Plugin } from 'vite';
import { orderAdapters } from './adapter.ts';
import type { FrameworkOptions } from './framework.ts';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';
import { OpenElementBuildContext } from './build-context.ts';
import { type AppConfigOptions, assertNoRenamedInlineKeys } from './app-config.ts';
import { createOpenPlugin } from './plugin.ts';
import { assertValidOpenElementOptions } from '../internal/config-validation.ts';
import { resolveDirs } from '../config.ts';
import { DEFAULT_ISLANDS_DIR, DEFAULT_ROUTES_DIR } from './internal/paths.ts';

/**
 * Options for the `openElement()` unified Vite entry.
 *
 * This is the ONE home for framework configuration: every option that shapes
 * routes, islands, head, styling, middleware and build output is passed here
 * in `vite.config.ts`. File conventions (`app/styles/tokens.css`,
 * `app/layout.tsx`, `app/head.tsx`, and the package.json `name` title) fill in
 * defaults where an option is omitted.
 */
export interface OpenElementOptions extends Omit<AppConfigOptions, 'html'> {
  /** SSG build behavior switches (failure policies). */
  ssg?: SsgBehaviorOptions;
}

/** Create the full OpenElement Vite plugin set: route pipeline, SSG and islands. */
export function openElement(options: OpenElementOptions = {}): Plugin[] {
  // A renamed key fails closed before anything else reads the options: the old
  // inline spelling is not carried by this face, so it would otherwise be
  // silently ignored and the app would ship a default document head.
  assertNoRenamedInlineKeys(options as Record<string, unknown>);
  // Validate eagerly so an invalid option fails at the `openElement()` call,
  // naming the accepted surface instead of surfacing later in a build phase.
  assertValidOpenElementOptions(options);
  const dirs = resolveDirs(options.dirs, {
    routesDir: options.routesDir,
    islandsDir: options.islandsDir,
    componentsDir: options.componentsDir,
  });
  const ctx = new OpenElementBuildContext({
    ...(options as unknown as FrameworkOptions),
    routesDir: options.routesDir || dirs.routes || DEFAULT_ROUTES_DIR,
    islandsDir: options.islandsDir || dirs.islands || DEFAULT_ISLANDS_DIR,
  });

  const adapters = orderAdapters(options.adapters);
  return [
    ...adapters.flatMap((adapter) => adapter.vitePlugins?.() ?? []),
    ...createOpenPlugin(options as AppConfigOptions, ctx),
  ];
}

export default openElement;
