/**
 * The dev-server peer's rejected load is retried, never cached forever
 * (audit AUDIT-02 residual; the same rule the open:mdx lowering slot's RK-07
 * fix established for its optional peer).
 *
 * `@hono/vite-dev-server` is an optional peer loaded lazily on the first dev
 * hook. A failed load used to be cached in the plugin instance's single-flight
 * promise forever: installing the missing peer (or recovering from a transient
 * loader failure) could never take effect in a process that reuses the plugin
 * instance — a Vite restart runs `configureServer` again on the SAME instance,
 * so the first failure poisoned every later attempt. A rejected promise is a
 * fact about one attempt, not about the instance.
 */
import { expect, test, vi } from 'vitest';
import { AdapterErrorCode } from '../src/internal/error-codes.ts';

type AnyHook = (this: unknown, ...args: unknown[]) => Promise<unknown>;

test('a rejected dev-server peer load is retried by the SAME plugin instance', async () => {
  vi.resetModules();
  // First attempt: the optional peer cannot be resolved (a missing install).
  vi.doMock('@hono/vite-dev-server', () => {
    throw Object.assign(
      new Error("Cannot find package '@hono/vite-dev-server' imported from /app/vite.config.ts"),
      { code: 'ERR_MODULE_NOT_FOUND' },
    );
  });
  const { lazyHonoDevServer } = await import('../src/vite/dev-server.ts');
  const plugin = lazyHonoDevServer(() => ({}));
  const config = plugin.config as unknown as AnyHook;

  const first = await config
    .call({}, {}, { command: 'serve', mode: 'development' })
    .catch((error: unknown) => error);
  // `vi.resetModules()` above gives this test its own copy of the protocol
  // classes, so assert the classifiable CONTRACT (code + phase) instead of
  // cross-instance identity.
  expect(first, 'the first attempt fails closed').toBeInstanceOf(Error);
  expect((first as { code?: string }).code).toBe(AdapterErrorCode.HONO_DEV_SERVER_MISSING);
  expect((first as { phase?: string }).phase).toBe('ssr');

  // The environment is fixed (the peer installs and a restart re-runs the
  // hooks on this same instance): the SAME plugin must recover. The cached
  // rejection is cleared, so a NEW import is attempted.
  vi.doMock('@hono/vite-dev-server', () => ({
    default: () => ({
      name: '@hono/vite-dev-server',
      config: () => ({ recovered: true }),
    }),
  }));
  const second = await config.call({}, {}, { command: 'serve', mode: 'development' });
  expect(second, 'the second attempt forwards the recovered peer hook').toEqual({
    recovered: true,
  });
  vi.doUnmock('@hono/vite-dev-server');
});
