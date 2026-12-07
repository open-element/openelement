/**
 * Entry codegen and descriptor rows: retired protocols, upgrade strategies,
 * island registration, SSR admission and renderer wiring.
 *
 * Split from `entry-renderer.test.ts` (Alpha18 wave 3b): the tests are moved
 * verbatim (their names are unchanged, so the registered ids are unchanged);
 * shared fixtures live in `entry-renderer-testlib.ts`.
 */

import { expect, test } from 'vitest';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import { basicRoutes, withSpecialRoutes } from './entry-renderer-testlib.ts';

test('renderEntry: does not emit the retired duplicate /_data loader protocol (#987)', () => {
  const code = renderEntry(buildEntryDescriptor(basicRoutes, {}));

  // No second generated loader endpoint (/_data, __dataRouteMap): it had no
  // consumer and lost params/headers/control flow (#987). Request-time
  // navigation uses the canonical page route; RouteConfig carries no loader —
  // client-side data fetching is not a second loader protocol.
  expect(code.includes('/_data')).toBeFalsy();
  expect(code.includes('__dataRouteMap')).toBeFalsy();
});

test('buildEntryDescriptor: catch-all param names come from the scanner, not the path pattern (#1022)', () => {
  const catchAllRoutes: RouteEntry[] = [
    {
      path: '/docs/:path{.+}',
      filePath: 'docs/[...path].tsx',
      type: 'page',
      varName: 'docsPath',
      params: ['path'],
    },
  ];
  const desc = buildEntryDescriptor(catchAllRoutes, {});
  const route = desc.pageRoutes[0];
  expect(route.paramNames).toEqual(['path']);

  // Hand-built descriptors without scanner params fall back to derivation
  // that strips the regex body instead of capturing it.
  const { params: _scannerParams, ...withoutParams } = catchAllRoutes[0];
  const fallback = buildEntryDescriptor([withoutParams], {});
  expect(fallback.pageRoutes[0].paramNames).toEqual(['path']);
});

test('buildEntryDescriptor: CSP config is serialized into descriptor', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: {
      csp: {
        policy: "default-src 'self'; script-src 'self'",
        nonce: true,
      },
    },
  });

  const cspMw = desc.middleware.find((m) => m.kind === 'csp');
  expect(cspMw).toEqual(expect.anything());
  expect(cspMw.config?.csp?.policy).toEqual("default-src 'self'; script-src 'self'");
  expect(cspMw.config?.csp?.nonce).toEqual(true);
});

test('renderEntry: _renderer.ts generates wrap call', () => {
  const desc = buildEntryDescriptor(withSpecialRoutes);
  const code = renderEntry(desc);

  // Renderers should appear in descriptor
  expect(desc.renderers.length >= 2).toEqual(true);
  // Generated code should reference renderer variable names
  expect(code).toContain('$specialRenderer');
  expect(code).toContain('$guideRenderer');
  // Renderer wrap call receives the rendered page HTML and c (Hono context)
  expect(code).toContain('.default.wrap(__content, c)');
});

test('renderEntry: _middleware.ts generates an app.use scope with the WinterCG adapter', () => {
  const desc = buildEntryDescriptor(withSpecialRoutes);
  const code = renderEntry(desc);

  // Middleware scopes should appear in descriptor
  expect(desc.middlewareScopes.length >= 1).toEqual(true);
  // Generated code should reference middleware variable name
  expect(code).toContain('$apiMiddleware');
  expect(code).toContain('app.use(');
  // The author-facing contract is the WinterCG shape (request, next); the
  // app speaks the same shape, so the default registers directly (#1560).
  expect(code).toContain('app.use("/api/*", $apiMiddleware.default)');
});

test('buildEntryDescriptor: special routes are separated from page/api', () => {
  const desc = buildEntryDescriptor(withSpecialRoutes);

  // Special routes should NOT be in apiRoutes or pageRoutes; they go to renderers/middlewareScopes
  expect(desc.apiRoutes.length > 0).toEqual(true);
  expect(desc.pageRoutes.length > 0).toEqual(true);

  // They should appear as renderers and middlewareScopes instead
  expect(desc.renderers.length + desc.middlewareScopes.length >= 3).toEqual(true); // _renderer x2 + _middleware x1
});

test('buildEntryDescriptor: upgradeStrategy is recorded (load)', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    islandTagNames: ['my-counter'],
    upgradeStrategy: 'load',
  });

  expect(desc.upgradeStrategy).toEqual('load');
});

test('buildEntryDescriptor: upgradeStrategy is recorded (visible)', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    islandTagNames: ['idle-image'],
    upgradeStrategy: 'visible',
  });

  expect(desc.upgradeStrategy).toEqual('visible');
});

test('buildEntryDescriptor: default upgradeStrategy is idle', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    islandTagNames: ['my-counter'],
  });

  // Default should be 'idle'
  expect(desc.upgradeStrategy).toEqual('idle');
});

test('renderEntry: package islands are included in island upgrade entry', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    packageManifests: [
      {
        schemaVersion: '1.0.0',
        packageName: '@acme/components',
        version: '0.17.0',
        declarations: [
          {
            tagName: 'open-layout',
            className: 'OpenLayout',
            openElement: { module: '@acme/components/open-layout', hydrate: 'load' },
          },
          {
            tagName: 'open-button',
            className: 'OpenButton',
            openElement: { module: '@acme/components/open-button', hydrate: 'idle' },
          },
        ],
      },
    ],
  });
  const code = renderEntry(desc);

  expect(code).toContain('open-layout');
  expect(code).toContain('open-button');
  expect(code).toContain('@acme/components');
});

test('renderEntry: package islands are not imported by SSR entry', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    packageManifests: [
      {
        schemaVersion: '1.0.0',
        packageName: '@acme/components',
        version: '0.17.0',
        declarations: [
          {
            tagName: 'open-layout',
            className: 'OpenLayout',
            openElement: { module: '@acme/components/open-layout', hydrate: 'load' },
          },
          {
            tagName: 'open-button',
            className: 'OpenButton',
            openElement: { module: '@acme/components/open-button', hydrate: 'idle' },
          },
        ],
      },
    ],
  });
  const code = renderEntry(desc);

  expect(code).toContain('"open-layout": "@acme/components/open-layout"');
  expect(
    code.includes("import * as __island_kiss_layout from '@acme/components/open-layout'"),
  ).toBeFalsy();
  expect(code.includes('__kiss_get_default_export')).toBeFalsy();
  expect(code.includes("customElements.define('open-layout'")).toBeFalsy();
  expect(code.includes('__island_kiss_layout.default')).toBeFalsy();
  expect(code.includes('__island_kiss_button.default')).toBeFalsy();
});

test('renderEntry: no bare process.env references', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    middleware: { corsOrigin: 'https://example.com' },
  });
  const code = renderEntry(desc);

  const codeLines = code
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('//') && !l.trimStart().startsWith('*'));
  expect(
    codeLines.some((l) => l.includes('process.env')),
    'Generated code must not contain process.env calls',
  ).toBeFalsy();
});

test('renderEntry: API routes support method-keyed WinterCG handlers and direct functions', () => {
  const desc = buildEntryDescriptor(basicRoutes);
  const code = renderEntry(desc);

  expect(code).toContain(
    '__apiRouteRecords.push({ id: "api/hello.ts", path: "/api/hello", handlers: async (request, { params }) => {',
  );
  expect(code).toContain(
    '__apiRouteRecords.push({ id: "api/hello.ts", path: "/api/hello", handlers: $apiHello.default })',
  );
  expect(code).toContain('request: c.req.raw');
  expect(code.includes('app.route("/api/hello"')).toEqual(false);
  expect(code.includes('app.get("/api/hello"')).toEqual(false);
});

test('renderEntry: exports default app', () => {
  const desc = buildEntryDescriptor(basicRoutes);
  const code = renderEntry(desc);

  expect(code).toContain('export default app');
});

test('renderEntry: imports DSD renderer; Hono assembly is the factory (#1470 block e)', () => {
  const desc = buildEntryDescriptor(basicRoutes);
  const code = renderEntry(desc);

  // ADR-0160 rule a: `new Hono()` moved into createGeneratedApp — the entry
  // no longer imports Hono or builds the app itself.
  expect(code.includes("from 'hono'")).toBeFalsy();
  expect(code).toContain('const __app = createGeneratedApp({');
  expect(code).toContain('export default app');
  // v0.44: the compiled sync renderToString is the only serializer — no
  // runtime JSX or tree renderer.
  expect(code).toContain(
    "import { createDocumentStyleResources, renderToString, trustedHtml, escapeHtml, wrapInDocument } from '@openelement/element'",
  );
  expect(code.includes('renderToStringTree')).toBeFalsy();
  expect(code.includes("import { jsx } from '@openelement/element'")).toBeFalsy();
  // Element owns document/head/body semantics; generated entries only call it.
  expect(code.includes('function wrapInDocument(html, options = {}) {')).toBeFalsy();
});

test('renderEntry: uses descriptor SSR admission plan without recomputing it', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    islandTagNames: ['planned-widget'],
    islandFiles: ['planned-widget.ts'],
  });
  desc.ssrAdmissionPlan.renderableTags = [];
  desc.ssrAdmissionPlan.clientOnlyTags = ['planned-widget'];
  desc.ssrAdmissionPlan.reasons['planned-widget'] = 'test override';

  const code = renderEntry(desc);

  expect(code.includes('import * as __island_planned_widget from')).toBeFalsy();
  expect(code.includes("customElements.define('planned-widget'")).toBeFalsy();
  expect(code).toContain('"clientOnlyTags": [\n    "planned-widget"\n  ]');
});

test('renderEntry: SSG mode includes no DOM shim (DSD renderer)', () => {
  const desc = buildEntryDescriptor(basicRoutes, { ssg: true });
  const code = renderEntry(desc);

  // v0.5.0: DSD renderer doesn't need DOM shim - pure string concatenation
  expect(code.includes('install-global-dom-shim')).toEqual(false);
});

test('renderEntry: SSG mode disabled by default', () => {
  const desc = buildEntryDescriptor(basicRoutes);
  const code = renderEntry(desc);

  expect(code.includes('install-global-dom-shim')).toEqual(false);
});

test('renderEntry: local island with ssr===true is registered in SSR', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    islandTagNames: ['my-counter'],
    islandFiles: ['my-counter.ts'],
  });
  // Mark island as ssr: true
  desc.islands[0].ssr = true;
  const code = renderEntry(desc);

  // SSR registration should happen (#952: via the ownership-tracked helper)
  expect(code).toContain('__registerSsrComponent("my-counter"');
});

test('renderEntry: local island with ssr===false is excluded from SSR registration', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    islandTagNames: ['client-only-widget'],
    islandFiles: ['client-only-widget.ts'],
    islandMeta: {
      'client-only-widget': { ssr: false },
    },
  });
  const code = renderEntry(desc);

  // SSR registration should NOT happen for ssr:false islands
  expect(code.includes('__registerSsrComponent("client-only-widget"')).toBeFalsy();
  expect(code.includes('import * as __island_client_only_widget from')).toBeFalsy();
  // But it should still be in the island map for client-side upgrade
  expect(code).toContain('client-only-widget');
});

test('renderEntry: package island with ssr===false excluded from SSR but in island map', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    ssg: true,
    packageManifests: [
      {
        schemaVersion: '1.0.0',
        packageName: '@acme/components',
        version: '0.17.0',
        declarations: [
          {
            tagName: 'open-layout',
            className: 'OpenLayout',
            openElement: { module: '@acme/components/open-layout', hydrate: 'load', ssr: true },
          },
          {
            tagName: 'open-widget',
            className: 'OpenWidget',
            openElement: { module: '@acme/components/open-widget', hydrate: 'idle', ssr: false },
          },
        ],
      },
    ],
  });
  const code = renderEntry(desc);

  // v0.17.4: Package islands with ssr:true are now SSR-registered
  // (#952: via the ownership-tracked helper)
  expect(code).toContain('__registerSsrComponent("open-layout"');
  // Package islands with ssr:false remain client-only
  expect(code.includes('__registerSsrComponent("open-widget"')).toBeFalsy();
  // But both should be in the island map
  expect(code).toContain('"open-layout": "@acme/components/open-layout"');
  expect(code).toContain('"open-widget": "@acme/components/open-widget"');
});

test('buildEntryDescriptor: ssr field is extracted from manifest declarations', () => {
  const desc = buildEntryDescriptor(basicRoutes, {
    packageManifests: [
      {
        schemaVersion: '1.0.0',
        packageName: '@acme/components',
        version: '0.17.0',
        declarations: [
          {
            tagName: 'ssr-component',
            className: 'SsrComponent',
            openElement: { module: '@acme/components/ssr-component', ssr: true },
          },
          {
            tagName: 'client-only-component',
            className: 'ClientOnlyComponent',
            openElement: { module: '@acme/components/client-only-component', ssr: false },
          },
          {
            tagName: 'default-component',
            className: 'DefaultComponent',
            openElement: { module: '@acme/components/default-component' },
          },
        ],
      },
    ],
  });

  const ssrComp = desc.islands.find((i) => i.tagName === 'ssr-component');
  const clientOnly = desc.islands.find((i) => i.tagName === 'client-only-component');
  const defaultComp = desc.islands.find((i) => i.tagName === 'default-component');

  expect(ssrComp?.ssr).toEqual(true);
  expect(clientOnly?.ssr).toEqual(false);
  expect(defaultComp?.ssr).toEqual(undefined); // no ssr field in manifest -> undefined
});
