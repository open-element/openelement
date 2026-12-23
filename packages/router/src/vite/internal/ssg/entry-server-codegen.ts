/** Middleware and API route server-entry emission. */
import type { ApiRouteDecl, CorsOriginConfig, MiddlewareDecl } from '@openelement/protocol/ssg';
// audit DES-02: the default-CORS advisory dedupes through the shared
// process-wide warn-once helper (the same one the element runtime uses), so
// tests have ONE reset boundary (`resetWarnOnceForTests`) for this family.
import { createLogger, warnOnce } from '@openelement/element/logger';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

const log = createLogger('openElement');

function renderCorsOrigin(origin: CorsOriginConfig): string {
  if (Array.isArray(origin)) {
    return `[${origin.map((o) => quoteGeneratedJavaScriptValue(o)).join(', ')}]`;
  }
  return quoteGeneratedJavaScriptValue(origin);
}

const CORS_ALLOW =
  "allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'], allowHeaders: ['Content-Type', 'Authorization'], credentials: true, maxAge: 86400";

// The entry is generated twice per process (configResolved placeholder pass
// with empty routes, then buildStart with real routes). Warn once (#925): the
// shared warn-once helper's process-lifetime key set owns the dedupe.

export function renderMiddleware(lines: string[], mw: MiddlewareDecl): void {
  if (mw.comment) {
    lines.push(`// ${mw.comment}`);
  }

  switch (mw.kind) {
    case 'requestId':
      lines.push("app.useHono('*', __requestId())");
      break;

    case 'logger':
      lines.push("app.useHono('*', __logger())");
      break;

    case 'cors': {
      const corsOrigin = mw.config?.corsOrigin;
      const corsOriginModule = mw.config?.corsOriginModule;
      if (corsOrigin === '*' || (Array.isArray(corsOrigin) && corsOrigin.includes('*'))) {
        throw new Error(
          'CORS misconfiguration: origin "*" with credentials: true is invalid. ' +
            'Specify explicit origin(s) or set credentials: false.',
        );
      }
      if (corsOriginModule !== undefined) {
        // Module form: the entry imports the user's origin callback module and
        // passes its default export to the CORS middleware — referenced, never serialized.
        lines.push(
          `import * as __cors_origin_module from ${quoteGeneratedJavaScriptValue(
            corsOriginModule,
          )};`,
        );
        lines.push(
          `app.useHono('*', __cors({ origin: __cors_origin_module.default, ${CORS_ALLOW} }))`,
        );
      } else if (corsOrigin !== undefined) {
        const originStr = renderCorsOrigin(corsOrigin);
        lines.push(`app.useHono('*', __cors({ origin: ${originStr}, ${CORS_ALLOW} }))`);
      } else {
        // #1411: the advisory is a production concern, so the dev server
        // (warnOnDefaultCors: false) generates the same handler silently.
        if (mw.config?.warnOnDefaultCors !== false) {
          warnOnce(
            'router-vite:entry-server:default-cors',
            log,
            'middleware.corsOrigin is not configured. The generated server only ' +
              'reflects localhost origins; configure middleware.corsOrigin in ' +
              'openelement.config.ts before production deployment to avoid unintended ' +
              'cross-origin access.',
          );
        }
        lines.push("app.useHono('*', __cors({ origin: (origin) => {");
        lines.push(
          '  if (origin && /^https?:\\/\\/(localhost|127\\.0\\.0\\.1)(:\\d+)?$/.test(origin)) return origin',
        );
        lines.push('  // In production, set middleware.corsOrigin explicitly');
        lines.push('  return undefined');
        lines.push(`}, ${CORS_ALLOW} }))`);
      }
      break;
    }

    case 'securityHeaders':
      lines.push("app.useHono('*', __secureHeaders())");
      break;

    case 'csp': {
      const cspConfig = mw.config?.csp;
      if (cspConfig) {
        const headerName = cspConfig.reportOnly
          ? 'Content-Security-Policy-Report-Only'
          : 'Content-Security-Policy';
        if (cspConfig.nonce) {
          const basePolicy: string = cspConfig.policy || '';
          const hasScriptSrc = /script-src/i.test(basePolicy);
          const policyTemplate = hasScriptSrc
            ? basePolicy.replace(/script-src\s+([^;]*)/i, "script-src 'nonce-NONCE_PLACEHOLDER' $1")
            : basePolicy + "; script-src 'nonce-NONCE_PLACEHOLDER'";
          lines.push(`// CSP with auto-nonce: nonce creation and policy instantiation come from`);
          lines.push(`// @openelement/router/server-runtime; the template below`);
          lines.push(`// is generated data derived from middleware.csp.`);
          lines.push(`// The prerender passes bind no nonce: static bytes cannot be`);
          lines.push(`// per-request, so the prerendered output serializes nonce-free and`);
          lines.push(`// the SSG CSP injector's policy-only meta remains the static shape.`);
          lines.push(`app.use('*', async (request, next) => {`);
          lines.push(`  const c = __requestScope(request)`);
          lines.push(`  const nonce = __ssgPrerenderPass(c.env) ? undefined : __cspCreateNonce()`);
          lines.push(
            `  const policy = nonce ? __cspApplyNonce(${quoteGeneratedJavaScriptValue(
              policyTemplate,
            )}, nonce) : undefined`,
          );
          lines.push(`  if (nonce) c.set('cspNonce', nonce)`);
          lines.push(`  const response = await next()`);
          lines.push(
            `  return policy ? __withMutableHeaders(response, (headers) => headers.set('${headerName}', policy)) : response`,
          );
          lines.push(`})`);
        } else {
          lines.push(`app.use('*', async (request, next) => {`);
          lines.push(`  const response = await next()`);
          lines.push(
            `  return __withMutableHeaders(response, (headers) => headers.set('${headerName}', ${quoteGeneratedJavaScriptValue(
              cspConfig.policy ?? '',
            )}))`,
          );
          lines.push(`})`);
        }
      }
      break;
    }
  }

  lines.push('');
}

/**
 * Render an API route. Two authoring forms (api.md):
 * - a function `(ctx) => Response` receiving `{ request, params, env, platform }`
 *   (every method reaches the function after the path wins), or
 * - method-keyed WinterCG handlers (`{ GET: (request, context) => Response, ... }`,
 *   the HttpRouteRecord shape from @openelement/router/http), joined into the
 *   shared route middleware with 405/Allow semantics.
 */
export function renderApiRoute(lines: string[], route: ApiRouteDecl): void {
  const pathLiteral = quoteGeneratedJavaScriptValue(route.path);
  const record = `id: ${quoteGeneratedJavaScriptValue(route.filePath)}, path: ${pathLiteral}`;
  lines.push(`// API: ${route.path} (${route.filePath})`);
  lines.push(`if (typeof ${route.varName}.default === 'function') {`);
  lines.push(`  __apiRouteRecords.push({ ${record}, handlers: async (request, { params }) => {`);
  lines.push(`    const c = __requestScope(request);`);
  lines.push(`    return await ${route.varName}.default({`);
  lines.push(`      request,`);
  lines.push(`      params,`);
  lines.push(`      env: c.env || {},`);
  lines.push(
    `      platform: (() => { try { return c.executionCtx } catch { return undefined } })(),`,
  );
  lines.push(`    })`);
  lines.push(`  } });`);
  lines.push(
    `} else if (${route.varName}.default && typeof ${route.varName}.default.fetch === 'function') {`,
  );
  lines.push(
    `  throw new Error('API route ' + ${pathLiteral} + ' must not default-export a framework app (dialect form removed); default-export method-keyed WinterCG handlers or a function (ctx) => Response')`,
  );
  lines.push(
    `} else if (${route.varName}.default && typeof ${route.varName}.default === 'object') {`,
  );
  lines.push(`  __apiRouteRecords.push({ ${record}, handlers: ${route.varName}.default })`);
  lines.push(`} else {`);
  lines.push(
    `  throw new Error('API route ' + ${pathLiteral} + ' must default-export method-keyed WinterCG handlers or a function (ctx) => Response')`,
  );
  lines.push(`}`);
  lines.push('');
}
