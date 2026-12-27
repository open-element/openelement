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

export interface LoaderContext<Env = Record<string, unknown>> extends RouteRequestContext<Env> {
  readonly locale: string;
  readonly responseHeaders: Headers;
}

export interface ActionContext<Env = Record<string, unknown>> extends LoaderContext<Env> {
  readonly formData: FormData;
}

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

export type ActionData<A> = A extends (...args: never[]) => unknown
  ? SingleActionData<A>
  : A extends Record<string, (...args: never[]) => unknown>
    ? { [K in keyof A]: SingleActionData<A[K]> }[keyof A]
    : undefined;

export interface PageProps<L = unknown, A = unknown> {
  readonly data: LoaderData<L>;
  readonly actionData: ActionData<A> | undefined;
  readonly params: Record<string, string>;
  readonly locale: string;
}

/** Return a JSON response with standard ResponseInit options. */
export function json<T>(data: T, init?: ResponseInit): Response {
  return Response.json(data, init);
}
