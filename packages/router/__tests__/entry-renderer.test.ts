/**
 * @openelement/router - Entry renderer snapshot tests
 *
 * Snapshot tests for renderEntry output covering:
 * - CSP middleware (with/without nonce)
 * - _renderer.ts / _layout.tsx special routes
 * - Island upgrade strategies (load/idle/visible/only)
// Package islands
// Code structure validation
 */

import { expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { resetWarnOnceForTests } from '../../element/src/internal/core/logger.ts';
import { basicRoutes } from './entry-renderer-testlib.ts';

test('renderEntry: CSP without nonce generates header middleware', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'; script-src 'self'",
      },
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('Content-Security-Policy');
  expect(code).toContain("default-src 'self'; script-src 'self'");
  // The header write after next() goes through the mutable-header helper: a
  // header-guard-immutable answer (Response.redirect(), a proxied fetch()) is
  // rebuilt instead of throwing into the dispatch guard's contained 500.
  expect(code).toContain('__withMutableHeaders');
  // No nonce middleware when not configured - c.get('cspNonce') returns undefined
  expect(code.includes('crypto.randomUUID()')).toEqual(false);
  // cspNonce is always passed to wrapInDocument but will be undefined
  // when no CSP nonce middleware is configured
  expect(code).toContain("cspNonce: c.get('cspNonce')");
});

test('renderEntry: CSP with nonce generates per-request nonce', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'",
        nonce: true,
      },
    },
  });
  const code = renderEntry(desc);

  // ADR-0160 rule a: nonce creation and policy instantiation are calls into
  // the imported @openelement/router/internal/server-runtime module; the template is
  // generated data (the nonce semantics themselves are pinned by
  // server-runtime-response-channel.test.ts). The prerender pass
  // binds no nonce — static bytes cannot be per-request — so binding is
  // gated on __ssgPrerenderPass(c.env) and both the scope variable and
  // the CSP header only materialize for request-time dispatches (#1560:
  // the middleware is WinterCG-shaped — scope variable before next(), the
  // header set on the response after it).
  expect(code).toContain(
    'const nonce = __ssgPrerenderPass(c.env) ? undefined : __cspCreateNonce()',
  );
  expect(code).toContain("if (nonce) c.set('cspNonce', nonce)");
  expect(code).toContain(
    "__withMutableHeaders(response, (headers) => headers.set('Content-Security-Policy', policy))",
  );
  expect(code).toContain(
    "import { withMutableHeaders as __withMutableHeaders } from '@openelement/router/internal/server-runtime'",
  );
  // v0.3.1: NONCE_PLACEHOLDER template approach (fixes missing closing quote bug)
  expect(code).toContain('NONCE_PLACEHOLDER');
  expect(code).toContain(
    `const policy = nonce ? __cspApplyNonce("default-src 'self'; script-src 'nonce-NONCE_PLACEHOLDER'", nonce) : undefined`,
  );
});

test('renderEntry: CSP report-only mode', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'",
        reportOnly: true,
      },
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('Content-Security-Policy-Report-Only');
  expect(code.includes('Content-Security-Policy"')).toEqual(false);
});

test('renderEntry: CSP flows through full pipeline', () => {
  const code = renderEntry(
    buildEntryDescriptor(basicRoutes, {
      middleware: {
        csp: {
          policy: "default-src 'self'; script-src 'self' 'unsafe-inline'",
          nonce: false,
        },
      },
    }),
  );

  expect(code).toContain('Content-Security-Policy');
  expect(code).toContain("default-src 'self'");
  expect(code).toContain('export default app');
});

test('renderEntry: CSP nonce with existing script-src in policy', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'; script-src 'self' 'unsafe-inline'",
        nonce: true,
      },
    },
  });
  const code = renderEntry(desc);

  // When script-src already exists, nonce is injected into existing directive
  expect(code).toContain('NONCE_PLACEHOLDER');
  expect(code).toContain("script-src 'nonce-NONCE_PLACEHOLDER' 'self' 'unsafe-inline'");
});

test('renderEntry: CSP nonce without existing script-src', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'",
        nonce: true,
      },
    },
  });
  const code = renderEntry(desc);

  // When no script-src, one is appended
  expect(code).toContain('NONCE_PLACEHOLDER');
  expect(code).toContain("script-src 'nonce-NONCE_PLACEHOLDER'");
});

test('renderEntry: CSP nonce inserts script-src when only script-src-elem is configured', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'; script-src-elem 'self'",
        nonce: true,
      },
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain(
    "default-src 'self'; script-src-elem 'self'; script-src 'nonce-NONCE_PLACEHOLDER'",
  );
});

test('renderEntry: CORS with array origins', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      corsOrigin: ['http://localhost:3000', 'http://localhost:3001'],
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('cors');
  expect(code).toContain('localhost:3000');
});

test('renderEntry: CORS default (no corsOrigin) generates localhost regex', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      cors: true,
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('cors');
  expect(code).toContain('localhost');
});

test('renderEntry: default CORS warns with config entry and security impact', () => {
  resetWarnOnceForTests();
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...values: unknown[]) => warnings.push(values.map(String).join(' '));
  try {
    const desc = buildEntryDescriptor(basicRoutes, { middleware: { cors: true } });
    renderEntry(desc);
  } finally {
    console.warn = originalWarn;
  }
  expect(warnings.join('\n')).toContain('middleware.corsOrigin');
  expect(warnings.join('\n')).toContain('production');
});

test('renderEntry: explicit CORS config is silent', () => {
  resetWarnOnceForTests();
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...values: unknown[]) => warnings.push(values.map(String).join(' '));
  try {
    const desc = buildEntryDescriptor(basicRoutes, {
      middleware: { cors: true, corsOrigin: 'https://example.com' },
    });
    renderEntry(desc);
  } finally {
    console.warn = originalWarn;
  }
  expect(warnings).toEqual([]);
});

test('renderEntry: securityHeaders middleware', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      securityHeaders: true,
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('secureHeaders');
});

test('renderEntry: requestId middleware', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      requestId: true,
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('requestId');
});

test('renderEntry: logger middleware', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      logger: true,
    },
  });
  const code = renderEntry(desc);

  expect(code).toContain('__logger()');
});

test('renderEntry: no middleware generates clean app', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      requestId: false,
      logger: false,
      cors: false,
      securityHeaders: false,
    },
  });
  const code = renderEntry(desc);

  expect(code.includes('cors')).toEqual(false);
  expect(code.includes('secureHeaders')).toEqual(false);
  expect(code.includes('requestId')).toEqual(false);
  expect(code.includes('__logger(')).toEqual(false);
});
