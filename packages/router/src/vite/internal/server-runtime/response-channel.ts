/** Request-time response-header merge and CSP nonce helpers. */

/**
 * Headers the loader/action channel may never override once the response
 * already carries them: the framework protocol always wins on
 * conflict. Compared case-insensitively against the channel entry's name;
 * the channel may still introduce one of these when the response does not
 * set it itself.
 */
export const PROTOCOL_HEADERS: ReadonlySet<string> = new Set([
  'location',
  'content-type',
  'cache-control',
  'vary',
  'x-openelement-action',
]);

/**
 * Which side wins when the response and the channel carry the same header
 * name — the ONE policy switch of the merge implementation. The two boundaries
 * of the request pipeline genuinely need opposite policies, so the switch is
 * explicit data instead of a second hand-written merge:
 *
 * - `'protocol-response-wins'` — the generated page/action handler boundary:
 *   an ordinary channel entry is APPENDED after the framework-set headers
 *   (multi-value `Set-Cookie` accumulates), while a protocol header
 *   ({@linkcode PROTOCOL_HEADERS}) the response already carries is skipped:
 *   the channel cannot override the protocol.
 * - `'channel-wins'` — the `app.fetch` boundary: the per-request channel
 *   (built-in middleware headers, the request id, the security set) REPLACES
 *   the header the handler built, except `content-type`, which keeps the
 *   handler's media type, and `Set-Cookie`, which accumulates.
 */
export type ChannelConflictPolicy = 'protocol-response-wins' | 'channel-wins';

/**
 * Merges a response-header channel into a response under the given conflict
 * policy (see {@linkcode ChannelConflictPolicy}).
 *
 * Both policies keep the same envelope: an empty channel returns the original
 * `Response` object untouched, so responses that never touch the channel keep
 * their identity (and their streaming body is not rebuilt), and so does an
 * opaque/error answer (`status` 0) — status 0 is outside the `Response`
 * constructor's range, so a rebuild would throw and turn the answer into a 500,
 * and an opaque header list is not observable.
 */
export function mergeChannelHeaders(
  response: Response,
  channel: Headers,
  policy: ChannelConflictPolicy = 'protocol-response-wins',
): Response {
  let needsMerge = false;
  channel.forEach(() => {
    needsMerge = true;
  });
  if (!needsMerge) return response;
  if (response.status === 0) return response;
  const merged = new Headers(response.headers);
  channel.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (policy === 'channel-wins') {
      if (lower === 'content-type') return;
      if (lower === 'set-cookie') {
        merged.append('set-cookie', value);
        return;
      }
      if (lower === 'vary' && merged.has(key)) {
        // Outer middleware may have appended dimensions after the response copied the channel.
        const fields = new Map<string, string>();
        for (const field of [merged.get(key), value].join(',').split(',')) {
          const name = field.trim();
          if (name) fields.set(name.toLowerCase(), name);
        }
        value = fields.has('*') ? '*' : [...fields.values()].join(', ');
      }
      merged.set(key, value);
      return;
    }
    if (PROTOCOL_HEADERS.has(lower) && merged.has(lower)) return;
    merged.append(key, value);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: merged,
  });
}

/**
 * Creates one per-request CSP nonce: a UUID without its dashes (32 hex
 * characters). The CSP middleware embeds this value into the
 * `script-src 'nonce-…'` policy it sets on the response and exposes it to
 * the handlers as the `cspNonce` request-scope variable.
 */
export function createCspNonce(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

/**
 * Instantiates a generated CSP policy template for one request: replaces
 * the first `NONCE_PLACEHOLDER` marker with the request nonce. The template
 * is build-time data (route wiring produced it from the author's
 * `middleware.csp` policy); only this substitution is runtime semantics.
 */
export function applyCspNonce(policyTemplate: string, nonce: string): string {
  return policyTemplate.replace('NONCE_PLACEHOLDER', nonce);
}

/**
 * The env key the SSG prerender pass sets to `true` on every build-time
 * dispatch (ssg-render.ts passes `{ [SSG_PRERENDER_ENV_KEY]: true }` as the
 * request env). Since #1560 the prerender driver is our own static
 * generator, so the key is owned here — this module is the single source;
 * the build side imports the constant, and no second copy exists to drift.
 */
export const SSG_PRERENDER_ENV_KEY = 'OPEN_ELEMENT_SSG_CONTEXT';

/**
 * True when the dispatch is an SSG prerender pass. Static build output
 * cannot carry per-request state — the SSG nonce contract (nonce.ts: SSG
 * output carries none, static bytes cannot be per-request) — so the CSP
 * auto-nonce binds nothing on this pass: the handlers' `c.get('cspNonce')`
 * stays undefined and `wrapInDocument` serializes the client script tags
 * nonce-free while the SSG CSP injector writes the policy-only meta.
 */
export function isSsgPrerenderDispatch(env: unknown): boolean {
  return (
    typeof env === 'object' &&
    env !== null &&
    (env as Record<string, unknown>)[SSG_PRERENDER_ENV_KEY] === true
  );
}

/**
 * Applies `mutate` to a response's header list after `next()`, without
 * depending on the header guard the answer carries. A mutable answer is
 * edited in place — the same `Response` object is returned. `Response.redirect()`
 * and a proxied `fetch()` answer carry an **immutable** header list, where an
 * in-place write throws `TypeError: immutable`; left alone the app's dispatch
 * guard turns that throw into a 500 that replaces the real answer, so those
 * are rebuilt as a mutable copy with the same status, status text, headers
 * and body stream.
 *
 * An opaque answer (`status` 0 — `Response.error()`, an opaqueredirect) is the
 * one answer that cannot be rebuilt: status 0 is outside the `Response`
 * constructor's range, and its header list is not observable. It passes as
 * the same object, so a header writer can never turn a passthrough into a
 * contained 500.
 *
 * The generated entry's CSP middleware and the thin built-in middleware
 * wrappers (cors `Vary`, the security header set) write through this helper.
 */
export function withMutableHeaders(
  response: Response,
  mutate: (headers: Headers) => void,
): Response {
  try {
    mutate(response.headers);
    return response;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    if (response.status === 0) return response;
    const headers = new Headers(response.headers);
    mutate(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}
