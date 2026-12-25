/**
 * The dev server's ONE style session.
 *
 * Dev has two style plugins (`dev-style.ts` and `dev-style-components.ts`)
 * that share one resolved Tailwind integration per Vite server lifecycle.
 * Demand can arrive from an admitted package requirement, which only the
 * manifest scan makes visible, so the plan is read on first `resolve()` rather
 * than in `configResolved`.
 */

import { createStyleBuildIntegration, type StyleBuildIntegration } from './style-provider.ts';
import { stylePlanForApp } from './style-plan.ts';
import type { OpenPluginState } from '../plugin-config.ts';

export interface DevStyleSession {
  /** Release the previous Vite configuration before resolving the new one. */
  reset(): void;
  /** The project root; both channels learn it in `configResolved`. */
  setRoot(root: string): void;
  /** The current integration, built on first demand. */
  resolve(): Promise<StyleBuildIntegration | undefined>;
  /** The current integration once built, for synchronous hooks. */
  current(): StyleBuildIntegration | undefined;
}

export function createDevStyleSession(state: OpenPluginState): DevStyleSession {
  let root: string | undefined;
  let integration: StyleBuildIntegration | undefined;
  let building: Promise<StyleBuildIntegration | undefined> | undefined;
  let configGeneration = 0;

  const build = async (): Promise<StyleBuildIntegration | undefined> => {
    const projectRoot = root;
    if (projectRoot === undefined) return undefined;
    const plan = stylePlanForApp(state.ctx, projectRoot, state.resolvedOptions.tailwind);
    if (plan === undefined) return undefined;
    return await createStyleBuildIntegration({
      root: projectRoot,
      plan,
      componentSheetCandidates: () => state.classCandidates.allShadow(),
    });
  };

  const resolve = async (): Promise<StyleBuildIntegration | undefined> => {
    const generation = configGeneration;
    building ??= build().then(
      (resolved) => {
        if (generation === configGeneration) integration = resolved;
        return resolved;
      },
      (error: unknown) => {
        // A failed build is not cached: the next demand retries.
        if (generation === configGeneration) building = undefined;
        throw error;
      },
    );
    return await building;
  };

  return {
    reset() {
      configGeneration += 1;
      integration = undefined;
      building = undefined;
    },
    setRoot(value: string) {
      root = value;
    },
    resolve,
    current() {
      return integration;
    },
  };
}
