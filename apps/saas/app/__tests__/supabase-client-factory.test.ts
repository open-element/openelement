/**
 * S2-05 — ONE request-scoped Supabase client type/factory for the SaaS app.
 *
 * Twelve route modules each hand-wrote the same request-scope factory shape
 * (`(env, request, responseHeaders) => <narrow client view>`) and two of them
 * could not make the concrete `createServerSupabase` factory fit that shape, so
 * they defaulted it through `as never` (admin) / `as unknown as`
 * (workspace-records). `apps/saas/lib/supabase-server.ts` now owns the two
 * types — `ServerSupabaseClient` (`ReturnType<typeof createServerSupabase>`) and
 * `ServerSupabaseFactory<TClient>` — and every route declares only the narrowed
 * CLIENT view it consumes.
 *
 * This guard pins:
 * - the canonical owner exports the one client type and the one factory shape;
 * - no route module re-declares the factory shape, aliases `typeof
 *   createServerSupabase`, or casts the default factory;
 * - every injected `createClient` parameter is typed `ServerSupabaseFactory`;
 * - the default really is the concrete factory (consumer form: a route action
 *   with no injected factory reaches `createServerSupabase`'s config guard).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { createRecoverAction } from '../route-logic/recover.ts';

const SAAS_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const APP_ROOT = join(SAAS_ROOT, 'app');
const CANONICAL = 'lib/supabase-server.ts';

function appSources(): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(APP_ROOT, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(?:ts|tsx)$/u.test(entry.name)) continue;
    if (entry.parentPath.split(/[\\/]/u).includes('__tests__')) continue;
    files.push(join(entry.parentPath, entry.name));
  }
  return files;
}

test('the canonical module owns the client type and the factory shape', () => {
  const source = readFileSync(join(SAAS_ROOT, CANONICAL), 'utf8');
  expect(source).toContain('export function createServerSupabase(');
  expect(source).toContain(
    'export type ServerSupabaseClient = ReturnType<typeof createServerSupabase>;',
  );
  expect(source).toContain('export type ServerSupabaseFactory<TClient = ServerSupabaseClient> = (');
  expect(source).toContain('responseHeaders: Headers,');
});

test('no route module re-declares the factory shape or escapes the default', () => {
  const violations: string[] = [];
  for (const file of appSources()) {
    const relative = file.slice(SAAS_ROOT.length);
    const source = readFileSync(file, 'utf8');
    // The old per-route factory aliases (`type XClientFactory = (...)`).
    if (/\btype \w*ClientFactory\b/u.test(source)) violations.push(`${relative}: factory alias`);
    // The old aliases of the concrete factory's signature.
    if (source.includes('Parameters<typeof createServerSupabase>')) {
      violations.push(`${relative}: Parameters<typeof createServerSupabase>`);
    }
    if (/\btype \w*ClientFactory\s*=\s*typeof createServerSupabase/u.test(source)) {
      violations.push(`${relative}: typeof createServerSupabase alias`);
    }
    // The two escape hatches the finding named: a cast on the default factory.
    if (/createServerSupabase\s+as\s/u.test(source)) {
      violations.push(`${relative}: cast default factory`);
    }
    // An inline hand-written factory shape (`(env, request, headers) => Client`).
    if (/\)\s*=>\s*\w+Client;/u.test(source)) {
      violations.push(`${relative}: inline factory shape`);
    }
    // Every injected client factory must be the canonical type.
    for (const line of source.split('\n')) {
      if (line.includes('createClient:') && !line.includes('ServerSupabaseFactory')) {
        violations.push(`${relative}: createClient not typed by the canonical factory`);
      }
    }
  }
  expect(violations).toEqual([]);
});

test('every route module with an injected client imports the canonical factory', () => {
  const modules = appSources().filter((file) =>
    readFileSync(file, 'utf8').includes('createClient:'),
  );
  expect(modules.length).toBeGreaterThanOrEqual(11);
  for (const file of modules) {
    const source = readFileSync(file, 'utf8');
    // The import may be single-line or wrapped; both name the canonical pair.
    expect(source.slice(SAAS_ROOT.length)).toMatch(
      /import\s*\{[^}]*createServerSupabase[^}]*ServerSupabaseFactory[^}]*\}/su,
    );
  }
});

test('the default factory is the concrete request-scoped factory (consumer form)', async () => {
  // No injected factory: the action must reach `createServerSupabase`, whose
  // first statement fails closed when the worker env carries no Supabase
  // configuration. A missing/cast default would fail differently (undefined call
  // or a different message), so this pins the default wiring.
  const action = createRecoverAction();
  const data = new FormData();
  data.set('email', 'user@example.com');
  await expect(
    action({
      formData: data,
      env: {},
      request: new Request('https://app.test/recover', {
        headers: { 'cf-connecting-ip': '192.0.2.1' },
      }),
      responseHeaders: new Headers(),
    }),
  ).rejects.toThrow(/SUPABASE_URL and SUPABASE_ANON_KEY/);
});
