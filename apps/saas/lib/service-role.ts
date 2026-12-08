/**
 * Shared service-role helpers for the starter: structured payment logs and the
 * service-role PostgREST RPC channel. Database-id validation is NOT here: the
 * ONE UUID owner is `./db-id.ts` (audit S2-04).
 */

// Minimal structured payment logs. The correlation key is always the provider
// event id; payloads, headers, object keys, customer data, and secrets are
// never logged.
export function logPayment(level: 'info' | 'error', fields: Record<string, unknown>): void {
  const line = JSON.stringify(fields);
  if (level === 'error') console.error(line);
  else console.log(line);
}

export interface ServiceRoleEnv {
  SUPABASE_URL?: unknown;
  SUPABASE_SERVICE_ROLE_KEY?: unknown;
}

export function serviceRoleConnection(env: ServiceRoleEnv) {
  const url = typeof env.SUPABASE_URL === 'string' ? env.SUPABASE_URL : '';
  const key =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === 'string' ? env.SUPABASE_SERVICE_ROLE_KEY : '';
  if (!url || !key) throw new Error('service-role Supabase configuration unavailable');
  return { url: url.replace(/\/$/, ''), headers: { apikey: key, authorization: `Bearer ${key}` } };
}

/** POST to a PostgREST RPC with the service-role key. */
export async function serviceRoleRpc<T>(
  env: ServiceRoleEnv,
  name: string,
  body: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<T> {
  const { url, headers } = serviceRoleConnection(env);
  const response = await fetchImpl(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${name} failed (${response.status})`);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
