import type { Context } from 'hono';

/** Minimal WinterCG fetch handler surface accepted by the Hono bridge. */
export type FetchHandler = (request: Request) => Response | Promise<Response>;

/** Structural shape of a Hono app (or any object exposing `.fetch`). */
export interface FetchApp {
  fetch(request: Request, env?: unknown, executionCtx?: unknown): Response | Promise<Response>;
}

/** Adapt a WinterCG `fetch(Request) -> Response` handler into a Hono handler. */
export function toHonoHandler(
  handler: FetchHandler | FetchApp,
): (context: Context) => Promise<Response> {
  return async (context: Context): Promise<Response> => {
    const request = context.req.raw;
    const response =
      typeof handler === 'function' ? await handler(request) : await handler.fetch(request);
    return response;
  };
}

/** Adapt a Hono app (anything exposing `.fetch`) into a WinterCG fetch handler. */
export function fromHonoApp(app: FetchApp): FetchHandler {
  return (request: Request): Response | Promise<Response> => app.fetch(request);
}
