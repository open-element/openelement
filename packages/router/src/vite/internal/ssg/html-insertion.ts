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

import { escapeAttr } from '@openelement/protocol/framework';
import { visitRenderedTags } from './rendered-html.ts';
import type { PageIslandManifest } from './island-manifest.ts';

/** Insert content immediately after the `<head>` opening tag (attributes allowed). */
export function insertAfterHead(html: string, content: string): string {
  let headEnd: number | undefined;
  let htmlEnd: number | undefined;
  visitRenderedTags(html, ({ name }, end) => {
    if (name === 'html') {
      htmlEnd = end;
      return;
    }
    if (name === 'head') headEnd = end;
    return false;
  });
  if (headEnd !== undefined) {
    return html.slice(0, headEnd) + `\n  ${content}` + html.slice(headEnd);
  }
  const offset = htmlEnd ?? /^\s*<!doctype\b[^>]*>/i.exec(html)?.[0].length ?? 0;
  return html.slice(0, offset) + `<head>\n  ${content}\n</head>\n` + html.slice(offset);
}

/** Identifies runtime preload links so repeated projection is idempotent. */
const ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE = 'data-open-element-runtime-preload';

/** Marker text in a comment or an article does not install a preload. */
export function hasRuntimePreload(html: string): boolean {
  if (!html.includes(ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE)) return false;
  let found = false;
  visitRenderedTags(html, ({ name, attributes }) => {
    if (name === 'body') return false;
    if (name === 'link' && attributes.has(ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE)) {
      found = true;
      return false;
    }
  });
  return found;
}

/** One `<link rel="modulepreload">` projection line for a client chunk URL. */
function buildElementRuntimePreloadLink(runtimeUrl: string): string {
  return `<link rel="modulepreload" href="${escapeAttr(
    runtimeUrl,
  )}" media="(scripting: enabled)" ${ELEMENT_RUNTIME_PRELOAD_ATTRIBUTE}>`;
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
