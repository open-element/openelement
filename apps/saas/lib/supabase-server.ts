/**
 * Server-side Supabase client factory (composition boundary, #981): the
 * official client is created from server env only — the anon key never ships
 * to the client bundle (secret-boundary gate #984), and no service-role key
 * ever enters this process path.
 *
 * Session transport: @supabase/ssr's cookie adapter reads from the incoming
 * Request's Cookie header and writes through the ADR-0129 response-header
 * channel (context.responseHeaders). Every Set-Cookie carries the security
 * floor (HttpOnly; SameSite=Lax; Path=/; Secure on https).
 */
import { createServerClient } from '@supabase/ssr';
import { parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';

export function createServerSupabase(
  env: Record<string, unknown>,
  request: Request,
  responseHeaders: Headers,
) {
  const url = typeof env.SUPABASE_URL === 'string' ? env.SUPABASE_URL : '';
  const anonKey = typeof env.SUPABASE_ANON_KEY === 'string' ? env.SUPABASE_ANON_KEY : '';
  if (!url || !anonKey) {
    throw new Error(
      '[reference starter] SUPABASE_URL and SUPABASE_ANON_KEY must be set in the worker env',
    );
  }
  // Secure follows the APPLICATION's origin, not the Supabase URL: the
  // cookie belongs to the app; over plain http (local/LAN) a Secure cookie
  // would be dropped by the browser and the session would vanish.
  const secure = new URL(request.url).protocol === 'https:';
  return createServerClient(url, anonKey, {
    cookies: {
      // parseCookieHeader marks value optional; GetAllCookies wants a
      // string — coerce missing values to ''.
      getAll: () =>
        parseCookieHeader(request.headers.get('cookie') ?? '').map((cookie) => ({
          name: cookie.name,
          value: cookie.value ?? '',
        })),
      setAll: (cookies) => {
        for (const { name, value, options } of cookies) {
          responseHeaders.append(
            'set-cookie',
            serializeCookieHeader(name, value, {
              ...options,
              httpOnly: true,
              path: '/',
              sameSite: 'lax',
              secure,
            }),
          );
        }
      },
    },
  });
}

/**
 * The request-scoped client the factory returns (audit S2-05).
 *
 * This is the ONE client type: route modules that need a narrowed view declare
 * their own structural view of it (so a test fake never has to build a whole
 * Supabase client), but they never restate the factory's shape. The default
 * `= createServerSupabase` on every route factory is checked against this type
 * by tsc, so a route view the real client cannot satisfy fails typecheck instead
 * of hiding behind an `as never` cast.
 */
export type ServerSupabaseClient = ReturnType<typeof createServerSupabase>;

/**
 * The request-scope factory shape shared by every route module (audit S2-05):
 * environment bindings + the incoming Request + the ADR-0129 response-header
 * channel. One declaration here replaces the twelve hand-written copies; a
 * route narrows only the CLIENT it returns (`ServerSupabaseFactory<MyView>`).
 */
export type ServerSupabaseFactory<TClient = ServerSupabaseClient> = (
  env: Record<string, unknown>,
  request: Request,
  responseHeaders: Headers,
) => TClient;
