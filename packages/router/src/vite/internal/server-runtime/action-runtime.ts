/**
 * @openelement/router/internal/server-runtime — the action POST protocol.
 *
 * The request-time action semantics of the generated entry: the
 * same-origin CSRF floor (#611, #921, #938, #1382), named-action dispatch
 * (#542), the canonical action classification (#541), the fetch-channel
 * ActionResult union, the RFC 9457 problem+json error channel (#863),
 * the POST/Redirect/GET flow (#548), the default body limit (#568) bound
 * to the policy constant, and the redirect coercion. The protocol lives in
 * this real module rather than inside codegen template
 * strings, so it is directly unit-testable.
 *
 * Behavior contract: a validation failure RETURNs
 * `fail(status, data)` and the no-JS channel re-renders the form at that
 * status (422); success redirects through PRG 303; CSRF rejections, unknown
 * actions, unparseable bodies, and unexpected errors answer problem+json on
 * the fetch channel and status pages / plain text on the native form channel.
 * The end-to-end behavior is pinned by the read-only request-time-parity
 * oracle (29 steps, both runtimes) and the action-runtime unit tests beside
 * this module.
 *
 * The protocol constants come from the import-free protocol leaves
 * (`@openelement/protocol/data`, `@openelement/protocol/policy`, and the
 * router's own authoring module), so the LIT entry's import graph stays clean
 * (#1339). The body-limit NUMBER arrives the same way since #1470 block e:
 * `MAX_ACTION_BODY_BYTES` lives in `@openelement/protocol/policy`, so the
 * generated-app factory binds {@linkcode createActionBodyLimit} to the
 * canonical value and the generated entry carries no serialized copy.
 *
 * Since #1560 the generated entry composes on the internal WinterCG layer
 * (wintercg.ts): the per-request context is the bound
 * {@linkcode OpenElementRequestScope}, not a framework context object.
 */

import { ACTION_FETCH_HEADER, PROBLEM_JSON_MEDIA_TYPE } from '@openelement/protocol/data';
import { isCsrfAllowed } from '../../../internal/router/csrf.ts';
import {
  classifyActionResult,
  readOpenElementRedirect,
  readOpenElementRedirectResponse,
} from '../../../authoring-signals.ts';
import type { ActionOutcome } from '../../../authoring.ts';
import { boundRequestScope } from './wintercg.ts';
import type { OpenElementRequestScope } from './wintercg.ts';

export { ACTION_FETCH_HEADER, PROBLEM_JSON_MEDIA_TYPE };

/** A route module namespace as far as the action protocol reads it. */
interface ActionRouteModule {
  actions?: unknown;
  action?: unknown;
}

/** Compile-time CSRF policy passed from `openElement({ csrf })` into the action runtime. */
export interface ActionProtocolOptions {
  readonly csrf?: false | { readonly allowedOrigins?: readonly string[] };
}

/** The load context the generated handler built; actions receive it plus `formData`. */
export type ActionLoadContext = { env?: unknown } & Record<string, unknown>;

/**
 * The per-request action channel state: mutated by
 * {@linkcode runActionProtocol} before any protocol exit so the generated
 * handler's catch block can branch on the fetch path.
 */
export interface ActionProtocolState {
  isFetch: boolean;
}

/** What one protocol run hands back to the generated handler. */
export interface ActionExecution {
  /** When set, the handler returns this response and renders nothing. */
  response?: Response;
  /** The classified action outcome for the 422 re-render (native failure path). */
  actionResult?: ActionOutcome;
}

/** Drop C0 controls and DEL from a Location component. */
function stripControlCharacters(value: string): string {
  let cleaned = '';
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) continue;
    cleaned += char;
  }
  return cleaned;
}

/**
 * The one canonical PRG `Location` target: an absolute path on THIS origin.
 *
 * The pathname is request-shaped input — any route with a catch-all segment
 * matches `POST //evil.example/x` — and once emitted as `Location` a pathname
 * beginning with `//` is a PROTOCOL-RELATIVE URL, so the browser navigates off
 * this origin. The canonical target therefore starts with exactly one `/`
 * (a raw backslash is a path separator to the WHATWG parser, so it
 * canonicalizes too), carries no CR/LF/TAB or other control characters, and
 * keeps the search verbatim (`URLSearchParams.toString()` is percent-encoded,
 * so it can never introduce a line break). Both PRG channels — the native 303
 * header and the fetch-channel `redirect` ActionResult — use this one value.
 */
export function safeRedirectLocation(pathname: string, search: string): string {
  let path = stripControlCharacters(pathname).replace(/\\/g, '/');
  path = path.replace(/^\/+/, '/');
  if (!path.startsWith('/')) path = '/' + path;
  const query = stripControlCharacters(search);
  return query ? `${path}?${query}` : path;
}

/**
 * Runs the action POST protocol for one request: resolve the action
 * (named `?/name` map, bare `action` export, or `actions.default` for a
 * bare POST on a named-actions page — a page exports `action` OR `actions`,
 * OE-ROUTE-002), enforce the same-origin CSRF
 * floor, parse the form body, classify the outcome, and answer per channel:
 *
 * - fetch callers (`ACTION_FETCH_HEADER: true`) always get JSON — the
 *   ActionResult union for outcomes, RFC 9457 problem+json for protocol
 *   errors (CSRF 403, unknown action 404, unparseable body 400);
 * - native form callers get PRG 303 on success, the status page on protocol
 *   errors, and `{ actionResult }` back for a `fail()` so the handler
 *   re-renders the form at the author's status (422).
 */
export async function runActionProtocol(
  context: OpenElementRequestScope,
  routeModule: unknown,
  loadContext: ActionLoadContext,
  renderStatusPage: (title: string, message: string, status: number) => Response,
  state: ActionProtocolState,
  options?: ActionProtocolOptions,
): Promise<ActionExecution> {
  const url = new URL(context.req.url);
  // `?/name` selects `actions[name]`: the FIRST search param whose KEY starts
  // with `/` names the action (`key.slice(1)`), regardless of its value or of
  // ordinary query params before it. `?/` yields `''`, an unknown action (404).
  const actionName = (() => {
    for (const key of url.searchParams.keys()) {
      if (key.startsWith('/')) return key.slice(1);
    }
    return undefined;
  })();
  const module = routeModule as ActionRouteModule | undefined | null;
  const namedActions =
    typeof module?.actions === 'object' && module?.actions !== null
      ? (module.actions as Record<string, unknown>)
      : {};
  const actionFn =
    actionName !== undefined
      ? Object.prototype.hasOwnProperty.call(namedActions, actionName)
        ? namedActions[actionName]
        : undefined
      : typeof module?.action === 'function'
        ? module.action
        : // A named-actions page names its bare-POST handler `default`
          // (`actions = { default, shout }`); without it a bare POST is the
          // same unknown-action 404 as before.
          namedActions.default;
  state.isFetch = context.req.header(ACTION_FETCH_HEADER) === 'true';

  const env = (loadContext.env ?? {}) as Record<string, unknown>;
  // Pass the environment list through unchanged: isCsrfAllowed validates every
  // entry and throws OE_CSRF_INVALID_ALLOWED_ORIGIN on a non-string or malformed
  // origin instead of silently dropping it.
  const envAllowedOrigins = Array.isArray(env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS)
    ? (env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS as readonly string[])
    : [];
  const optionAllowedOrigins =
    options?.csrf && typeof options.csrf === 'object' && options.csrf.allowedOrigins
      ? [...options.csrf.allowedOrigins]
      : [];
  const allowedOrigins = [...optionAllowedOrigins, ...envAllowedOrigins];
  if (
    options?.csrf !== false &&
    env.OPEN_ELEMENT_DISABLE_CSRF !== '1' &&
    !isCsrfAllowed(context.req.raw, { allowedOrigins })
  ) {
    const response = state.isFetch
      ? context.json(
          {
            type: 'about:blank',
            title: 'Forbidden',
            status: 403,
            detail: 'Cross-site form submission rejected',
          },
          403,
          { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
        )
      : context.text('Forbidden', 403);
    return { response };
  }

  if (typeof actionFn !== 'function') {
    const message =
      actionName !== undefined
        ? 'No action named "' + actionName + '" on this route.'
        : 'This route does not accept submissions.';
    const response = state.isFetch
      ? context.json(
          { type: 'about:blank', title: 'Not Found', status: 404, detail: message },
          404,
          { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
        )
      : renderStatusPage('404 Not Found', message, 404);
    return { response };
  }

  let formData: FormData;
  try {
    formData = await context.req.raw.formData();
  } catch {
    const message = 'Could not parse the form body.';
    const response = state.isFetch
      ? context.json(
          { type: 'about:blank', title: 'Bad Request', status: 400, detail: message },
          400,
          { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
        )
      : renderStatusPage('400 Bad Request', message, 400);
    return { response };
  }

  let actionOutcome: ActionOutcome;
  try {
    actionOutcome = classifyActionResult(
      await (actionFn as (actionContext: ActionLoadContext & { formData: FormData }) => unknown)({
        ...loadContext,
        formData,
      }),
    );
  } catch (error) {
    // One validated snapshot read: the location handed to the response is the
    // exact value that passed the safe-target check (no second read of a
    // getter/Proxy-backed error or Response subclass).
    const redirect = readOpenElementRedirect(error);
    if (redirect) {
      // `throw redirect(...)` inside an action: POST coerces every 3xx to 303 (PRG).
      return { response: actionRedirectResponse(context, redirect.location, state.isFetch) };
    }
    const redirectResponse = readOpenElementRedirectResponse(error);
    if (redirectResponse.kind === 'redirect') {
      return {
        response: actionRedirectResponse(
          context,
          redirectResponse.redirect.location,
          state.isFetch,
        ),
      };
    }
    throw error;
  }
  const prgParams = new URLSearchParams(url.search);
  for (const key of [...prgParams.keys()]) {
    if (key.startsWith('/')) prgParams.delete(key);
  }
  const search = prgParams.toString();
  // One canonical same-origin target for BOTH channels: a pathname beginning
  // with `//` would be protocol-relative in `Location` (open redirect).
  const prgTarget = safeRedirectLocation(url.pathname, search);

  if (actionOutcome.kind === 'redirect') {
    // `return redirect(...)` inside an action: POST coerces every 3xx to 303.
    return { response: actionRedirectResponse(context, actionOutcome.location, state.isFetch) };
  }

  if (state.isFetch) {
    if (actionOutcome.kind === 'failure') {
      let data = actionOutcome.data;
      try {
        if (JSON.stringify(data) === undefined) data = null;
      } catch {
        data = null;
      }
      return {
        response: context.json(
          { type: 'failure', status: actionOutcome.status, data },
          actionOutcome.status,
        ),
      };
    }
    return { response: context.json({ type: 'redirect', status: 303, location: prgTarget }) };
  }
  if (actionOutcome.kind === 'success') {
    return { response: context.redirect(prgTarget, 303) };
  }
  return { actionResult: actionOutcome };
}

/**
 * The default body-limit handler for action POST routes (#568), bound to
 * the serialized `MAX_ACTION_BODY_BYTES` policy constant (see the module
 * doc): an oversized body answers the fetch channel with problem+json 413
 * (same fork as the CSRF 403) and the native form channel with plain text.
 * The no-store/Vary negotiation headers ride every 413 like every other
 * action response. Larger uploads belong on API routes with explicit limits.
 *
 * Runs as the first element of the generated POST handler chain
 * (`(request, route, next)` — the {@link HttpHandler} shape of
 * @openelement/router/http). A declared content length short-circuits; a
 * stream body is fully buffered first (aborting past the limit) and the
 * buffered twin replaces the bound scope's request, so the downstream
 * `formData()` read sees exactly the admitted bytes. The replacement rides
 * the scope — the public route chain captures its request argument — which
 * is why the handler reads `scope.req.raw`, never its own parameter.
 */
export function createActionBodyLimit(
  maxSize: number,
): (request: Request, route: unknown, next: () => Promise<Response>) => Promise<Response> {
  const onLimit = (request: Request): Response => {
    const scope = boundRequestScope(request);
    if (!scope) {
      // Outside the generated app there is no negotiation channel; fail
      // closed with the plain native-form answer.
      return new Response('Payload Too Large', { status: 413 });
    }
    scope.header('Cache-Control', 'no-store');
    scope.header('Vary', ACTION_FETCH_HEADER);
    if (scope.req.header(ACTION_FETCH_HEADER) === 'true') {
      return scope.json(
        {
          type: 'about:blank',
          title: 'Payload Too Large',
          status: 413,
          detail: 'The request body exceeded the 10 MiB action limit.',
        },
        413,
        { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
      );
    }
    return scope.text('Payload Too Large', 413);
  };
  const onBadContentLength = (request: Request): Response => {
    const scope = boundRequestScope(request);
    if (!scope) return new Response('Bad Request', { status: 400 });
    scope.header('Cache-Control', 'no-store');
    scope.header('Vary', ACTION_FETCH_HEADER);
    if (scope.req.header(ACTION_FETCH_HEADER) === 'true') {
      return scope.json(
        {
          type: 'about:blank',
          title: 'Bad Request',
          status: 400,
          detail: 'Invalid Content-Length header.',
        },
        400,
        { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
      );
    }
    return scope.text('Bad Request', 400);
  };
  return async (request, _route, next) => {
    if (!request.body) return next();
    const hasTransferEncoding = request.headers.has('transfer-encoding');
    const rawContentLength = request.headers.get('content-length');
    let declaredLength: number | null = null;
    if (rawContentLength !== null && !hasTransferEncoding) {
      const trimmed = rawContentLength.trim();
      if (!/^\d+$/.test(trimmed)) return onBadContentLength(request);
      declaredLength = Number(trimmed);
      if (declaredLength > maxSize) return onLimit(request);
    }
    const scope = boundRequestScope(request);
    // When no request scope is bound (standalone middleware unit test), avoid
    // draining the body if a valid Content-Length already proves it fits.
    if (!scope && declaredLength !== null) return next();
    let size = 0;
    const chunks: Uint8Array[] = [];
    const rawReader = request.body.getReader();
    for (;;) {
      const { done, value } = await rawReader.read();
      if (done) break;
      size += value.length;
      if (size > maxSize) {
        void rawReader.cancel().catch(() => {});
        return onLimit(request);
      }
      chunks.push(value);
    }
    if (scope) {
      // Built from the request's own parts rather than copy-constructed: a
      // host may hand over a `Request` created without its constructor
      // (`@hono/node-server` on the dev door), which the copy-constructor
      // rejects.
      scope.req.raw = new Request(request.url, {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
        body: new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
          },
        }),
        duplex: 'half',
      } as RequestInit);
    }
    return next();
  };
}

/**
 * The redirect exit for a POST action: every 3xx an author throws
 * out of an action is coerced to 303 — PRG must be method-safe and
 * non-cacheable. The native form channel answers a real 303; the fetch
 * channel answers HTTP 200 with the redirect carried as the ActionResult
 * body (`{ type: 'redirect', status: 303, location }`) — the serialized
 * client executor matches on the body, not the HTTP status. GET handlers
 * keep the author's status (the generated catch emits that branch itself).
 */
export function actionRedirectResponse(
  context: OpenElementRequestScope,
  location: string,
  isFetch: boolean,
): Response {
  const status = 303;
  if (isFetch) {
    return context.json({ type: 'redirect', status, location });
  }
  return context.redirect(location, status);
}

/**
 * The fetch-channel 500 (#863, #558): an unexpected action rejection answers
 * RFC 9457 problem+json with internals scrubbed in production (the detail
 * degrades to the reason phrase; development keeps the message for
 * debugging). The native channel stays on the generated handler's HTML error
 * boundary. `production` is the entry's `import.meta.env.PROD`, injected so
 * this module stays free of build-tool globals.
 */
export function actionErrorResponse(
  context: OpenElementRequestScope,
  routePath: string,
  error: unknown,
  production: boolean,
): Response {
  console.error('[openElement] Action POST failed for ' + routePath + ':', error);
  return context.json(
    {
      type: 'about:blank',
      title: 'Internal Server Error',
      status: 500,
      detail: production
        ? 'Internal Server Error'
        : // Scrub contract: a truthy
          // `message` property wins verbatim, anything else degrades to the
          // thrown value itself.
          String(
            error && (error as { message?: unknown }).message
              ? (error as { message: unknown }).message
              : error,
          ),
    },
    500,
    { 'Content-Type': PROBLEM_JSON_MEDIA_TYPE },
  );
}
