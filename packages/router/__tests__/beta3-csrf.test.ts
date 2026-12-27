import { describe, expect, test } from 'vitest';
import { createRouteMiddleware } from '../src/http.ts';
import { isCsrfAllowed } from '../src/internal/router/csrf.ts';

function request(headers: Record<string, string>, method = 'POST') {
  return new Request('https://example.test/api', { method, headers });
}

describe('Beta 3 CSRF policy', () => {
  test.each([
    [{ origin: 'https://example.test' }, true],
    [{ origin: 'https://example.test:443' }, true],
    [{ origin: 'null' }, false],
    [{ origin: 'https://evil.test' }, false],
    [{ origin: 'https://example.test/path' }, false],
    [{ 'sec-fetch-site': 'same-origin' }, true],
    [{ 'sec-fetch-site': 'same-site' }, false],
    [{ referer: 'https://example.test/form' }, true],
    [{ referer: 'https://evil.test/form' }, false],
    [{ 'x-forwarded-host': 'example.test' }, false],
    [{}, false],
  ])('checks browser evidence %j', (headers, allowed) => {
    expect(isCsrfAllowed(request(headers))).toBe(allowed);
  });

  test('explicit trusted origins and safe methods', () => {
    expect(
      isCsrfAllowed(request({ origin: 'https://partner.test' }), {
        allowedOrigins: ['https://partner.test'],
      }),
    ).toBe(true);
    expect(isCsrfAllowed(request({}, 'GET'))).toBe(true);
    expect(() => isCsrfAllowed(request({}), { allowedOrigins: ['*'] })).toThrow();
  });

  test('HTTP writes use the same policy and permit explicit endpoint exemptions', async () => {
    const records = [{ path: '/api', handlers: { POST: () => new Response('ok') } }];
    const next = () => Promise.resolve(new Response(null, { status: 404 }));
    const dispatch = createRouteMiddleware(records);
    expect((await dispatch(request({}), next)).status).toBe(403);
    expect((await dispatch(request({ origin: 'https://example.test' }), next)).status).toBe(200);
    expect((await createRouteMiddleware(records, { csrf: false })(request({}), next)).status).toBe(
      200,
    );
  });
});
