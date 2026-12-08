/**
 * dev-style-resource-index.ts — the dev channel's resource-digest → style-edge
 * registry-key index (audit DES-03).
 *
 * The dev authored-CSS resource URL carries only an opaque digest of the edge's
 * registry key ({@linkcode devStyleDigest} in `style-assets-dev.ts`); the
 * endpoint needs the mapping back to the compiler style-edge registry. The
 * index cannot live on the plugin instance: the server half and the generated
 * entry's virtual module are different plugin instances of the same dev server,
 * and a declared shadow sheet's URL is rendered before any client adapter
 * loads. It is process-level for that reason — and because the values it
 * stores are compiler style-edge registry keys, its LIFETIME belongs to the
 * same session owner as those registries
 * (`style-registry-lifecycle.ts`): a claim/release that drops the session's
 * style edges must drop this index in the same disposal, or an endpoint
 * request could resolve a key no live session owns and serve another session's
 * bytes.
 *
 * The client-side `globalThis.__openElementDevStyleSheets` holder is NOT this
 * index: it lives in the browser realm for the page's lifetime (a sheet object
 * every root adopted must survive module re-evaluation), and a dev-server
 * close cannot reach it. That contract is documented in the seams registry.
 */

const devStyleResourceEdges = new Map<string, string>();

/** Record one dev resource digest's edge key (written by both the server and client halves). */
export function setDevStyleResourceEdge(digest: string, registryKey: string): void {
  devStyleResourceEdges.set(digest, registryKey);
}

/**
 * The style-edge registry key a dev resource digest names, or `undefined` for
 * a digest this live session never registered — the endpoint answers such a
 * request with its "unknown dev style resource" 404 instead of guessing.
 */
export function devStyleResourceEdgeKey(digest: string): string | undefined {
  return devStyleResourceEdges.get(digest);
}

/**
 * Drop every index entry. Called by the style-registry session owner on
 * claim/release, together with the compiler style-edge registry the entries
 * point into.
 */
export function clearDevStyleResourceEdges(): void {
  devStyleResourceEdges.clear();
}
