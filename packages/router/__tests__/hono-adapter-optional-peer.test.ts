/**
 * The Hono adapter dependency-failure path. Hono is a regular Router
 * dependency since Beta 1; a broken install where it cannot be resolved is
 * still classifiable by code and keeps the original resolution failure as
 * `cause`.
 */
import { expect, test, vi } from 'vitest';
import { AdapterErrorCode } from '../src/internal/error-codes.ts';
import { OpenElementError } from '@openelement/protocol/errors';

const missingDependency = vi.hoisted(() =>
  Object.assign(new Error("Cannot find package 'hono' imported from /app/src/server.ts"), {
    code: 'ERR_MODULE_NOT_FOUND',
  }),
);

vi.mock('hono', () => {
  throw missingDependency;
});

const { createHonoAdapter } = await import('../src/hono-adapter.ts');

test('an unresolved hono dependency fails closed with its code, reinstall hint and cause', async () => {
  let thrown: unknown;
  try {
    await createHonoAdapter(() => Promise.resolve(new Response('unused')));
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(OpenElementError);
  const error = thrown as OpenElementError;
  expect(error.code).toEqual(AdapterErrorCode.HONO_MISSING);
  expect(error.phase).toEqual('ssr');
  expect(error.message).toContain('hono');
  expect(error.message).toContain('regular dependency');
  expect(error.message).toContain('"hono": ">=5.0.0"');
  expect(error.cause, 'the resolution failure is preserved').toBeInstanceOf(Error);
  // Vitest wraps a throwing mock factory once; the original failure remains
  // reachable at the end of the cause chain. The classifier walked that chain
  // to produce the MISSING code rather than the installed-but-broken one.
  let current: unknown = error.cause;
  let deepest = '';
  while (current instanceof Error) {
    deepest = current.message;
    current = current.cause;
  }
  expect(deepest).toContain("'hono'");
});
