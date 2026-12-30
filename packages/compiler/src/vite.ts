/**
 * Standalone Element authoring plugin (`element(options?)`, spec 05). No Router,
 * SSG or deployment imports: `plugin.ts` and its transitive import closure stay
 * independent of `@openelement/router`.
 */
import type { Plugin } from 'vite';
import {
  compiledElementPlugin,
  type CompiledElementPluginOptions,
} from './internal/compiler/plugin.ts';

export type { CompiledElementPluginOptions };

/** Standalone component plugin; `element()` and `element(options)` are both supported. */
export function element(options?: CompiledElementPluginOptions): Plugin {
  return compiledElementPlugin(options);
}
