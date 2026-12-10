import process from 'node:process';
import { resolve } from 'pathe';
import type { OpenPluginState } from '../plugin-config.ts';

/**
 * The ONE project-root resolver for hooks that run AFTER `configResolved`:
 * Vite resolves the root once (`cfg.root`, mirrored into `state.viteRoot`) and
 * every scan/watcher anchor must read THAT value. A dev server may legitimately
 * keep a cwd that is not the project (a child dev server, a tool that never
 * chdirs), so reading `process.cwd()` silently scanned the wrong tree — 0
 * routes, no reload, a foreign CEM dir. The cwd fallback only serves hosts that
 * invoke hooks without a Vite config.
 */
export function projectRoot(state: Pick<OpenPluginState, 'viteRoot'>): string {
  return state.viteRoot ?? process.cwd();
}

/**
 * The root Vite WILL resolve for this run, computed as Vite does
 * (`resolve(config.root)` else cwd). The `config` hook runs BEFORE
 * `configResolved`, so this is the only root available there;
 * `configResolved` stays the authoritative writer of `state.viteRoot`.
 */
export function resolveProjectRoot(userConfigRoot: string | undefined): string {
  return userConfigRoot === undefined || userConfigRoot === ''
    ? process.cwd()
    : resolve(userConfigRoot);
}
