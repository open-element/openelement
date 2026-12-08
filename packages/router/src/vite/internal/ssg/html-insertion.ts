/**
 * html-insertion.ts — the ONE head-insertion grammar the SSG post-processing
 * writers share, plus the Element-runtime modulepreload link projection.
 *
 * The SSG pipeline rewrites emitted documents in more than one pass (the
 * document finalizer and the island-delivery/pagination projection). Both
 * passes put their content in the same place — immediately after the opening
 * `<head>` — so the insertion rule is one implementation here instead of one
 * copy per writer. A document that already carries the marker is left
 * untouched (insertion is idempotent).
 */

import { escapeAttr } from '@openelement/element/html';
import type { PageIslandManifest } from './island-manifest.ts';

/** Insert content immediately after the `<head>` opening tag (attributes allowed). */
export function insertAfterHead(html: string, content: string): string {
  // [^>]* instead of [\s\S]*?: the bounded match prevents backtracking
  const headMatch = html.match(/<head(\s[^>]*)?>/i);
  if (!headMatch) {
    return html.startsWith('<!') || html.startsWith('<html')
      ? html.replace(/(<(?:!DOCTYPE|html)[^>]*>)/i, `$1\n<head>\n  ${content}\n</head>`)
      : `<head>\n  ${content}\n</head>\n${html}`;
  }
  if (headMatch.index === undefined) {
    throw new Error('insertAfterHead: matched <head> but index is undefined');
  }
  const headEnd = headMatch.index + headMatch[0].length;
  return html.slice(0, headEnd) + `\n  ${content}` + html.slice(headEnd);
}

/** Identifies runtime preload links so repeated projection is idempotent. */
export const ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE = 'data-open-element-runtime-preload';

/** One `<link rel="modulepreload">` projection line for a client chunk URL. */
export function buildElementRuntimePreloadLink(runtimeUrl: string): string {
  return `<link rel="modulepreload" href="${escapeAttr(
    runtimeUrl,
  )}" ${ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE}>`;
}

/**
 * Route → projected modulepreload link block for the islands due at page load
 * or the first idle turn. The scheduler owns media and viewport activation: a
 * preload would download their runtime before those predicates have matched,
 * so those strategies are skipped here.
 */
export function runtimePreloadLinksByRoute(
  pageManifests: readonly PageIslandManifest[],
  runtimePreloads: ReadonlyMap<string, readonly string[]>,
): Map<string, string> {
  const linksByRoute = new Map<string, string>();
  for (const manifest of pageManifests) {
    const urls = new Set<string>();
    for (const island of manifest.islands) {
      if (
        island.strategy === 'none' ||
        island.strategy === 'visible' ||
        island.strategy === 'media'
      ) {
        continue;
      }
      for (const url of runtimePreloads.get(island.chunkUrl) ?? []) urls.add(url);
    }
    if (urls.size > 0) {
      linksByRoute.set(manifest.route, [...urls].map(buildElementRuntimePreloadLink).join('\n'));
    }
  }
  return linksByRoute;
}
