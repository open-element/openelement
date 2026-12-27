import type { ActionFailure } from './authoring-signals.ts';

/** Request data shared by loaders and actions. */
export interface RouteRequestContext<Env = Record<string, unknown>> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Record<string, string>;
  readonly searchParams: URLSearchParams;
  readonly env: Env;
  readonly platform?: unknown;
}

/** Loader context: request data plus locale and mutable response headers. */
export interface LoaderContext<Env = Record<string, unknown>> extends RouteRequestContext<Env> {
  readonly locale: string;
  readonly responseHeaders: Headers;
}

/** Action context: loader context plus the submitted form data. */
export interface ActionContext<Env = Record<string, unknown>> extends LoaderContext<Env> {
  readonly formData: FormData;
}

/** Data type a loader returns to its page, excluding `Response` short-circuits. */
export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response>
  : undefined;

type SingleActionData<A> = A extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response> extends infer V
    ? V extends ActionFailure<infer D>
      ? D
      : V
    : never
  : never;

/** Data type an action (or named actions) returns to its page. */
export type ActionData<A> = A extends (...args: never[]) => unknown
  ? SingleActionData<A>
  : A extends Record<string, (...args: never[]) => unknown>
    ? { [K in keyof A]: SingleActionData<A[K]> }[keyof A]
    : undefined;

/** Props a page component receives: loader data, action data, params, and locale. */
export interface PageProps<L = unknown, A = unknown> {
  readonly data: LoaderData<L>;
  readonly actionData: ActionData<A> | undefined;
  readonly params: Record<string, string>;
  readonly locale: string;
}

/**
 * Props an `_error.tsx` error boundary receives: the failure status (500 for an
 * uncaught loader/action/render failure) and the caught failure value.
 */
export interface ErrorBoundaryProps {
  readonly status: number;
  readonly error: unknown;
}

/** Return a JSON response with standard ResponseInit options. */
export function json<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, init);
}
