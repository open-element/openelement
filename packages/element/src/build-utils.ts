/**
 * Build-time utilities for OpenElement build adapters.
 *
 * These helpers exist for build orchestration (SSG, island transforms,
 * deployment adapters) and are consumed by @openelement/router tooling.
 * They are NOT part of the component-authoring runtime surface: application
 * code should import from `@openelement/element` instead.
 *
 * @module @openelement/element/internal/build-utils
 */

export { normalizeSeparators, pathToTagName } from './internal/core/path-utils.ts';
export { SsrRenderError } from './internal/core/errors.ts';
export { transformIslandSource } from './internal/core/island-transform.ts';
export type { OpenElementRequestHandler, RuntimeContext } from './internal/core/runtime.ts';
export { composeFetchMiddleware, createRuntimeAdapter } from './internal/core/runtime.ts';

/**
 * Serialize a value to pretty-printed JSON ending with a newline.
 */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}

/** Insert markup before a tolerant HTML body close (`</body >`, case-insensitive). */
export function insertBeforeBodyClose(html: string, content: string): string {
  const match = /<\/body\s*>/i.exec(html);
  if (!match || match.index === undefined) return `${html}\n${content}\n`;
  return `${html.slice(0, match.index)}${content}\n${html.slice(match.index)}`;
}
