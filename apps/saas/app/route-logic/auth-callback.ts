/**
 * /auth/callback route logic (v0.44): plain module so vitest tests never
 * evaluate the compiled page class. The route module
 * (app/routes/auth/callback.tsx) is the thin wrapper.
 */
import { type PagePropsContext, redirect } from '@openelement/router';
import { publicAuthError, safeInternalNext } from '../../lib/auth-security.ts';
import { createServerSupabase, type ServerSupabaseFactory } from '../../lib/supabase-server.ts';

export interface CallbackData {
  error?: string;
}
export interface CallbackAuthClient {
  auth: {
    exchangeCodeForSession(code: string): PromiseLike<{ error: { message: string } | null }>;
  };
}
export function createCallbackLoader(
  createClient: ServerSupabaseFactory<CallbackAuthClient> = createServerSupabase,
) {
  return async function loader(ctx: {
    env: Record<string, unknown>;
    request: Request;
    responseHeaders: Headers;
  }): Promise<CallbackData> {
    const url = new URL(ctx.request.url);
    const code = url.searchParams.get('code');
    if (!code) return { error: publicAuthError('missing code') };
    const { error } = await createClient(
      ctx.env,
      ctx.request,
      ctx.responseHeaders,
    ).auth.exchangeCodeForSession(code);
    if (error) return { error: publicAuthError(error) };
    throw redirect(safeInternalNext(url.searchParams.get('next')));
  };
}

/**
 * The /auth/callback page props schema (audit S2-06): the ONE declaration; the
 * projector is typed by it and the route module's page component takes its
 * props parameter from it.
 */
export type AuthCallbackPageProps = {
  errorText: string;
};

/** Request scope → compiled page properties (app/components/page-auth-callback.tsx). */
export function callbackPageProps(context: PagePropsContext<CallbackData>): AuthCallbackPageProps {
  return { errorText: context.data?.error ?? 'Completing sign-in…' };
}
