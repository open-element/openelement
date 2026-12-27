/**
 * @openelement/router — authoring API tests for the compiled contract (v0.44,
 * ADR-0143).
 *
 * definePage() no longer creates page classes around a render function: it
 * attaches the page descriptor (head, route, renderIntent, props/error
 * projectors) to the compiled element class the route module default-exports.
 * The render coverage of the legacy suite (VNode rendering, render-scope data
 * hooks) is replaced by the compiled serializer path — the class below is built
 * by the REAL compiler (the generated lane's only authoring form since the
 * class lane's retirement) and renders through the public renderToString(), and
 * the request-time fixture (tests/fixtures/router-request-time) covers
 * loader/action data reaching rendered HTML end-to-end.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError, renderToString } from '@openelement/element';
import { compileGeneratedElementIfAdmitted } from '@openelement/compiler';
import { IslandErrorCode, PageErrorCode } from '../src/internal/error-codes.ts';
import {
  classifyActionResult,
  defineIslandConfig,
  definePage,
  fail,
  isOpenElementNotFound,
  isOpenElementRedirect,
  notFound,
  OpenElementRedirect,
  projectPageProps,
  redirect,
} from '../src/index.ts';
import * as appSurface from '../src/index.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');

/** Compiled page classes, keyed by tag: one real compile per distinct fixture. */
const compiledPages = new Map<string, Promise<CustomElementConstructor>>();

/**
 * A page class as the build produces one: the compiler lowers a generated-lane
 * module (a function component plus its sidecar) and the emitted module is
 * EXECUTED here, so `definePage()` receives the class a route module really
 * default-exports — not a hand-assembled statics bag, which after the class
 * lane's deletion is a shape no build emits.
 *
 * The emitted code is written inside the workspace's `node_modules` because its
 * bare `@openelement/element/internal/...` imports must resolve the way they do
 * from any generated artifact; a `data:` module would have no resolver.
 */
function makeCompiledPageClass(tag: string, text: string): Promise<CustomElementConstructor> {
  const cached = compiledPages.get(tag);
  if (cached !== undefined) return cached;
  const compiled = (async () => {
    const source = `
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: '${tag}', root: 'light' });

export default function FixturePage() {
  return <main>${text}</main>;
}
`;
    const emitted = compileGeneratedElementIfAdmitted(source, `app/components/${tag}.tsx`, {
      site: { tag },
    });
    if (emitted === null || emitted.ssrHostExport !== null) {
      throw new Error(`the compiler must emit a LIGHT page class for <${tag}>`);
    }
    // Inside the workspace `node_modules`, so the emitted module's bare
    // `@openelement/element/internal/...` imports resolve exactly as they do
    // from any real generated artifact.
    const dir = mkdtempSync(join(REPO_ROOT, 'node_modules', '.oe-authoring-page-'));
    try {
      const file = join(dir, 'page.mjs');
      writeFileSync(file, emitted.code, 'utf8');
      const module = (await import(pathToFileURL(file).href)) as {
        default: CustomElementConstructor;
      };
      return module.default;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  })();
  compiledPages.set(tag, compiled);
  return compiled;
}

test('definePage() attaches the descriptor to the compiled class and returns it', async () => {
  const Page = await makeCompiledPageClass('test-page', 'Hello OpenElement');
  const props = () => ({});
  const error = () => ({});
  const result = definePage(Page, {
    route: { id: 'home' },
    head: {
      title: 'Home',
      description: 'Application API',
      meta: [{ name: 'robots', content: 'index' }],
      dangerouslyHeadFragments: ['<link rel="canonical" href="https://example.test/">'],
    },
    renderIntent: { mode: 'static' },
    props,
    error,
  });

  expect(result).toEqual(Page);
  const descriptor = (Page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('page');
  expect(descriptor.route).toEqual({ id: 'home' });
  expect(descriptor.head).toEqual({
    title: 'Home',
    description: 'Application API',
    meta: [{ name: 'robots', content: 'index' }],
    dangerouslyHeadFragments: ['<link rel="canonical" href="https://example.test/">'],
  });
  expect(descriptor.renderIntent).toEqual({ mode: 'static' });
  expect(descriptor.props).toEqual(props);
  expect(descriptor.error).toEqual(error);
});

test('definePage(Class) without a descriptor defaults renderIntent to static', async () => {
  const Page = await makeCompiledPageClass('plain-page', 'plain');
  definePage(Page);
  const descriptor = (Page as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('page');
  expect(descriptor.renderIntent).toEqual({ mode: 'static' });
  expect(descriptor.props).toEqual(undefined);
  expect(descriptor.error).toEqual(undefined);
});

test('a compiled generated page rejects the retired dynamic stream.defer channel', async () => {
  // This is the actual generated page class a route import receives. A route
  // such as `definePage(ProfileCard, { renderIntent: { mode: 'dynamic', stream:
  // { defer: ['first'] } } })` reaches this authoring entry while SSG imports
  // the server bundle, even though route scanning no longer emits a manifest.
  const Page = await makeCompiledPageClass('profile-card', 'Profile');
  assertThrowsIncludes(
    () =>
      definePage(Page, {
        renderIntent: { mode: 'dynamic', stream: { defer: ['first', 'second'] } },
      }),
    OpenElementError,
    'renderIntent.stream is not supported on page routes',
  );
  const invalid = [
    { mode: 'static', stream: { defer: ['first'] } },
    { mode: 'dynamic', stream: { defer: [] } },
    { mode: 'dynamic', stream: { defer: ['first', 'first'] } },
    { mode: 'dynamic', stream: { defer: ['__proto__'] } },
    { mode: 'dynamic', stream: { defer: ['bad-key'] } },
    { mode: 'dynamic', stream: { defer: 'first' } },
    { mode: 'dynamic', stream: { defer: ['first'], unexpected: true } },
  ];
  for (const renderIntent of invalid) {
    assertThrowsIncludes(
      () => definePage(Page, { renderIntent } as never),
      OpenElementError,
      'renderIntent.stream requires mode',
    );
  }

  const streamIntent = { mode: 'dynamic' as const, stream: { defer: ['first'] } };
  const overwrittenIntent = { ...streamIntent, stream: undefined };
  definePage(Page, { renderIntent: overwrittenIntent });
  expect(
    (Page as unknown as { openElementPage: { renderIntent: unknown } }).openElementPage
      .renderIntent,
  ).toEqual({ mode: 'dynamic' });
});

test('definePage() descriptor renders through the compiled serializer', async () => {
  const Page = await makeCompiledPageClass('rendered-page', 'Hello from definePage');
  definePage(Page, { head: { title: 'Rendered' } });

  const out = renderToString('rendered-page', { componentClass: Page });

  expect(out.includes('Hello from definePage')).toEqual(true);
});

test('definePage() admits a plain function as a server function page (alpha15)', () => {
  // The contract change: an arrow/function first argument is now the server
  // function page form — the compiler lowers the exported component function
  // to HTML constructors and definePage records the function-page descriptor.
  const render = (props: { title: string }) => `<main>${props.title}</main>`;
  const page = definePage(render as never) as unknown as {
    openElementPage: { kind: string; render: unknown };
  };
  expect(page.openElementPage.kind).toEqual('function-page');
  expect(page.openElementPage.render).toEqual(render);
});

test('definePage() still requires a function — non-function arguments keep NOT_COMPILED_CLASS', () => {
  assertThrowsIncludes(
    () => {
      definePage({} as never);
    },
    Error,
    'requires the compiled page element class',
  );
  assertThrowsIncludes(
    () => {
      definePage(42 as never);
    },
    Error,
    'requires the compiled page element class',
  );
});

test('definePage() rejects legacy top-level descriptor fields', async () => {
  const Page = await makeCompiledPageClass('legacy-page', 'legacy');
  for (const field of ['render', 'title', 'layout', 'styles']) {
    assertThrowsIncludes(
      () => {
        definePage(Page, { [field]: () => null } as never);
      },
      Error,
      `top-level "${field}"`,
    );
  }
});

test('definePage() rejects non-function projectors', async () => {
  const Page = await makeCompiledPageClass('bad-projector-page', 'nope');
  assertThrowsIncludes(
    () => {
      definePage(Page, { props: {} } as never);
    },
    Error,
    'props must be a projector function',
  );
  assertThrowsIncludes(
    () => {
      definePage(Page, { error: true } as never);
    },
    Error,
    'error must be an error projector function',
  );
});

test("definePage() rejects the collapsed 'auto' mode and invalid modes (#609)", async () => {
  const Page = await makeCompiledPageClass('mode-page', 'nope');
  for (const mode of ['auto', 'dynmaic']) {
    assertThrowsIncludes(
      () => {
        definePage(Page, {
          renderIntent: { mode: mode as never },
        });
      },
      Error,
      "renderIntent.mode must be 'static' or 'dynamic'",
    );
  }
});

test('definePage() admits route.layout (string | false) and rejects other types', async () => {
  const Page = await makeCompiledPageClass('layout-page', 'ok');
  definePage(Page, { route: { layout: 'post' } });
  definePage(Page, { route: { layout: false } });
  for (const layout of [true, 0, {}, ['post']]) {
    assertThrowsIncludes(
      () => {
        definePage(Page, { route: { layout: layout as never } });
      },
      Error,
      'route.layout must be a layout name string or false',
    );
  }
});

test('projectPageProps() defaults to params + loader-data record entries', () => {
  expect(projectPageProps({ params: { id: '42' }, data: { title: 'Hello', n: 1 } })).toEqual({
    id: '42',
    title: 'Hello',
    n: 1,
  });
  // Non-record loader data contributes nothing (arrays are positional, not named).
  expect(projectPageProps({ params: { id: '7' }, data: ['a'] })).toEqual({ id: '7' });
  expect(projectPageProps({})).toEqual({});
});

test('classifyActionResult() is the shared success, validation, and invalid-Response authority', () => {
  expect(classifyActionResult({ saved: true })).toEqual({
    kind: 'success',
    data: { saved: true },
  });
  expect(classifyActionResult(fail(422, { field: 'required' }))).toEqual({
    kind: 'failure',
    status: 422,
    data: { field: 'required' },
  });
  assertThrowsIncludes(
    () => classifyActionResult(new Response('not allowed')),
    OpenElementError,
    'Actions must not return a Response object',
  );
});

test('redirect() and notFound() expose typed lifecycle control errors', () => {
  // Beta 3 (spec 05): redirect() returns a 3xx Response; both `return` and
  // `throw` are accepted by loaders and actions.
  const redirectResponse = redirect('/login', 307);
  expect(redirectResponse).toBeInstanceOf(Response);
  expect(redirectResponse.status).toEqual(307);
  expect(redirectResponse.headers.get('Location')).toEqual('/login');
  expect(redirect('/login').status).toEqual(302);

  // The exception-channel class remains exported for `throw new OpenElementRedirect()`.
  const redirectError = new OpenElementRedirect('/login', 307);
  expect(isOpenElementRedirect(redirectError)).toEqual(true);
  expect(redirectError.location).toEqual('/login');
  expect(redirectError).toBeInstanceOf(OpenElementError);

  let notFoundError: unknown;
  try {
    notFound('missing article');
  } catch (error) {
    notFoundError = error;
  }

  expect(isOpenElementNotFound(notFoundError)).toEqual(true);
  expect((notFoundError as { status: number }).status).toEqual(404);
  expect(notFoundError).toBeInstanceOf(OpenElementError);
});

test('framework error boundary catches redirect/notFound via OpenElementError (ADR-0053)', () => {
  // #898: one `catch (e: OpenElementError)` must be the single boundary for
  // the exception-channel error classes (`OpenElementRedirect`, thrown form).
  let caught: OpenElementError | null = null;
  try {
    throw new OpenElementRedirect('/teapot', 302);
  } catch (error) {
    if (error instanceof OpenElementError) caught = error;
  }
  expect(caught !== null).toEqual(true);
  expect(caught?.code).toEqual('REDIRECT');

  let caughtNotFound: OpenElementError | null = null;
  try {
    notFound('missing');
  } catch (error) {
    if (error instanceof OpenElementError) caughtNotFound = error;
  }
  expect(caughtNotFound !== null).toEqual(true);
  expect(caughtNotFound?.code).toEqual('NOT_FOUND');
});

test('redirect() validates the 3xx whitelist at construction (ADR-0121 §3)', () => {
  // Valid statuses construct a redirect Response with the matching status.
  for (const status of [301, 302, 303, 307, 308]) {
    const response = redirect('/target', status);
    expect(response.status, `status ${status} must be accepted`).toEqual(status);
    expect(response.headers.get('Location')).toEqual('/target');
  }
  // A non-3xx "redirect" is a response the browser never follows — reject it.
  for (const status of [200, 201, 204, 400, 404, 418, 500]) {
    assertThrowsIncludes(
      () => redirect('/target', status as never),
      Error,
      'redirect() status must be one of 301/302/303/307/308',
    );
  }
  // The duck-typed guard honors the same whitelist (#583): a shaped object
  // with an arbitrary status must not take the redirect channel.
  expect(
    isOpenElementRedirect({
      name: 'OpenElementRedirect',
      location: 'https://evil.example',
      status: 200,
    }),
  ).toEqual(false);
  expect(
    isOpenElementRedirect({ name: 'OpenElementRedirect', location: '/ok', status: 303 }),
  ).toEqual(true);
});

test('@openelement/router root exports the compiled authoring helpers', () => {
  expect(definePage).toEqual(expect.anything());
  expect(defineIslandConfig).toEqual(expect.anything());
  expect(projectPageProps).toEqual(expect.anything());
  // Removed legacy authoring surface (v0.44): defineElement/defineIsland and
  // the render-scope data hooks are gone.
  expect('defineElement' in appSurface).toEqual(false);
  expect('defineIsland' in appSurface).toEqual(false);
  expect('useLoaderData' in appSurface).toEqual(false);
  expect('useActionData' in appSurface).toEqual(false);
});

test('public App surface does not expose data-context mutation hooks', () => {
  expect('__enterDataContext' in appSurface).toEqual(false);
  expect('__exitDataContext' in appSurface).toEqual(false);
  expect('__activeDataContext' in appSurface).toEqual(false);
});

test('defineIslandConfig() returns canonical island metadata shape', () => {
  const config = defineIslandConfig({ hydrate: 'visible', dsd: false, ssr: false });

  expect(config.hydrate).toEqual('visible');
  expect(config.dsd).toEqual(false);
  expect(config.ssr).toEqual(false);
});

test('defineIslandConfig() bounds media delivery queries', () => {
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ hydrate: 'media', media: 'x'.repeat(513) });
    },
    Error,
    'unsafe or oversized query',
  );
});

test('defineIslandConfig() carries the declared root family', () => {
  expect(defineIslandConfig({ root: 'light' }).root).toEqual('light');
  expect(defineIslandConfig({ root: 'shadow', hydrate: 'load' }).root).toEqual('shadow');
  // `closed` is the third family (F16): the shell always resolved it, and the
  // authoring face gained the spelling so a generated component could be
  // encapsulated without falling back to the class lane for that one fact.
  expect(defineIslandConfig({ root: 'closed' }).root).toEqual('closed');
  // Declaring nothing stays valid: the compiled program's root is the source
  // of truth, and the field is a declaration next to the delivery policy.
  expect(defineIslandConfig({ hydrate: 'load' }).root).toBeUndefined();
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ root: 'sideways' } as never);
    },
    Error,
    // The message names every ADMITTED family — a refusal that omits one of
    // them would send the author looking for a spelling that exists.
    'root must be "light", "shadow" or "closed"',
  );
});

test('defineIslandConfig() carries the bounded formAssociated fact', () => {
  expect(defineIslandConfig({ formAssociated: true }).formAssociated).toBe(true);
  expect(defineIslandConfig({ formAssociated: false }).formAssociated).toBe(false);
  expect(defineIslandConfig({}).formAssociated).toBeUndefined();
  assertThrowsIncludes(
    () => defineIslandConfig({ formAssociated: 'yes' } as never),
    Error,
    'formAssociated must be a boolean',
  );
});

test('defineIslandConfig() carries the declared delegatesFocus fact', () => {
  // D-delegatesFocus (2026-11-14): the existing @element vocabulary on the
  // island sidecar, meaningful only with root: 'shadow'.
  expect(defineIslandConfig({ root: 'shadow', delegatesFocus: true }).delegatesFocus).toEqual(true);
  // false is the documented default and needs no shadow root.
  expect(defineIslandConfig({ delegatesFocus: false }).delegatesFocus).toEqual(false);
  expect(defineIslandConfig({ root: 'shadow' }).delegatesFocus).toBeUndefined();
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ root: 'shadow', delegatesFocus: 'yes' } as never);
    },
    Error,
    'delegatesFocus must be a boolean',
  );
  // A light root has no shadow boundary to delegate focus through.
  for (const config of [{ delegatesFocus: true }, { root: 'light', delegatesFocus: true }]) {
    assertThrowsIncludes(
      () => {
        defineIslandConfig(config as never);
      },
      Error,
      "delegatesFocus requires root: 'shadow'",
    );
  }
});

test('defineIslandConfig() carries the explicit tag and refuses an invalid one', () => {
  // The alpha16 tag-source slice: an explicit authored identity for a module no
  // naming convention owns (a page-local component under app/site-ui/). One
  // platform predicate for the runtime face, the static scan and the compiler
  // lane, so all three accept the same spelling.
  expect(defineIslandConfig({ tag: 'open-artifact-panel' }).tag).toEqual('open-artifact-panel');
  expect(defineIslandConfig({ hydrate: 'idle' }).tag).toBeUndefined();
  expect(defineIslandConfig({ tag: 'open-artifact-panel', root: 'light' }).tag).toEqual(
    'open-artifact-panel',
  );
  for (const tag of ['openartifactpanel', 'Open-Panel', 'open_panel', '']) {
    assertThrowsIncludes(
      () => {
        defineIslandConfig({ tag } as never);
      },
      Error,
      'is not a valid custom-element name',
    );
  }
});

test('defineIslandConfig() carries the declared primitive property table', () => {
  // D-props (2026-11-14): names/types come from the typed props parameter; the
  // table only carries the platform facts a type cannot express.
  const config = defineIslandConfig({
    properties: {
      count: { reflect: true, default: 0 },
      label: {},
      padding: { attribute: false },
      slug: { attribute: 'data-Slug' },
    },
  });
  expect(config.properties).toEqual({
    count: { reflect: true, default: 0 },
    label: {},
    padding: { attribute: false },
    slug: { attribute: 'data-Slug' },
  });

  // Property-only non-primitive literal defaults are part of the same table;
  // the build (not this evaluated-value guard) cross-checks the typed member.
  expect(
    defineIslandConfig({
      properties: {
        events: { attribute: false, default: [{ id: 'a', body: 'hi' }] },
        model: { attribute: false, default: { nested: { x: 1 } } },
      },
    }).properties,
  ).toEqual({
    events: { attribute: false, default: [{ id: 'a', body: 'hi' }] },
    model: { attribute: false, default: { nested: { x: 1 } } },
  });

  const cases: Array<[unknown, string]> = [
    [[], 'properties must be an object map'],
    [{ count: 1 }, 'properties.count must be an object'],
    [{ 'not-an-identifier': {} }, 'must be an identifier'],
    [{ count: { type: 'number' } }, 'does not accept "type"'],
    [{ count: { reflect: 'yes' } }, 'reflect must be a boolean'],
    [{ count: { attribute: 1 } }, 'attribute must be a string or false'],
    [{ count: { attribute: 'onclick' } }, 'not a safe HTML attribute name'],
    [
      { count: { default: () => 1 } },
      'default must be a static primitive, a recursively literal array/object graph',
    ],
    [{ count: { attribute: false, reflect: true } }, 'cannot reflect without an attribute'],
    [
      { count: { attribute: 'n' }, label: { attribute: 'n' } },
      'declare attribute "n" more than once',
    ],
  ];
  for (const [properties, message] of cases) {
    assertThrowsIncludes(
      () => {
        defineIslandConfig({ properties } as never);
      },
      Error,
      message,
    );
  }

  // Dangerous property names are refused through the canonical property-sink
  // predicate, including own keys created by JSON.parse (not object-literal
  // prototype assignment).
  const dangerous = JSON.parse('{"__proto__":{},"constructor":{},"prototype":{}}') as Record<
    string,
    unknown
  >;
  assertThrowsIncludes(
    () => defineIslandConfig({ properties: dangerous } as never),
    Error,
    'not an admissible property name',
  );
  // A default graph with an own dangerous key is refused without mutating any
  // prototype.
  const jsonDefault = JSON.parse('{"__proto__":{"polluted":true},"ok":1}') as Record<
    string,
    unknown
  >;
  assertThrowsIncludes(
    () => defineIslandConfig({ properties: { payload: { default: jsonDefault } } } as never),
    Error,
    'default must be a static primitive',
  );
  // The same canonical property-sink predicate rejects the other sink keys at
  // any depth of an evaluated default graph (three-face parity with the
  // compiler and static scanner), and accepts an unrelated ordinary key.
  for (const key of ['constructor', 'prototype']) {
    const own = JSON.parse(`{"${key}":1}`) as Record<string, unknown>;
    assertThrowsIncludes(
      () => defineIslandConfig({ properties: { payload: { default: own } } } as never),
      Error,
      'default must be a static primitive',
    );
    assertThrowsIncludes(
      () =>
        defineIslandConfig({
          properties: { payload: { default: { nested: own } } },
        } as never),
      Error,
      'default must be a static primitive',
    );
  }
  expect(() =>
    defineIslandConfig({
      properties: {
        payload: { default: JSON.parse('{"description":"ok","nested":{"x":1}}') as never },
      },
    } as never),
  ).not.toThrow();
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test('defineIslandConfig() rejects non-canonical island metadata', () => {
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ mode: 'legacy' } as never);
    },
    Error,
    'does not accept "mode"',
  );
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ hydrate: 'lazy' } as never);
    },
    Error,
    'Invalid island hydrate strategy "lazy". Use one of: load, idle, visible, only, none, media.',
  );
  assertThrowsIncludes(
    () => {
      defineIslandConfig({ ssr: 'yes' } as never);
    },
    Error,
    'ssr must be a boolean',
  );
});

/**
 * #1413 W3: every authoring failure is classified — a stable code plus the
 * `validation` phase and `error` severity — so a host can branch on the kind
 * of failure instead of matching message text, and `/errors` can enumerate
 * the code table. The remediation sentence (what to write instead) is part of
 * the contract too: it is what makes the message actionable.
 */
test('#1413 authoring errors: definePage() failure modes carry codes and remediation', async () => {
  const Page = await makeCompiledPageClass('classified-page', 'classified');
  const cases: Array<[() => unknown, string]> = [
    // The non-function shape keeps NOT_COMPILED_CLASS (the function shape is
    // the alpha15 server function page now — its own admission below).
    [() => definePage(42 as never), PageErrorCode.NOT_COMPILED_CLASS],
    [() => definePage(Page, [] as never), PageErrorCode.DESCRIPTOR_SHAPE],
    [() => definePage(Page, { render: () => null } as never), PageErrorCode.DESCRIPTOR_SHAPE],
    [() => definePage(Page, { route: { path: '/x' } } as never), PageErrorCode.ROUTE_INTENT],
    [() => definePage(Page, { route: { layout: true } } as never), PageErrorCode.ROUTE_INTENT],
    [() => definePage(Page, { props: {} } as never), PageErrorCode.PROJECTOR],
    [() => definePage(Page, { error: true } as never), PageErrorCode.PROJECTOR],
    [
      () => definePage(Page, { renderIntent: { mode: 'dynmaic' } } as never),
      PageErrorCode.RENDER_MODE,
    ],
  ];
  for (const [run, code] of cases) {
    let thrown: unknown;
    try {
      run();
    } catch (error) {
      thrown = error;
    }
    expect(thrown, `${code} must be an OpenElementError`).toBeInstanceOf(OpenElementError);
    expect(thrown.code).toEqual(code);
    expect(thrown.phase).toEqual('validation');
    expect(thrown.severity).toEqual('error');
    // Remediation: the message states what to write, not only what failed.
    expect(
      /write|use |remove|pass |drop |omit|either|never /i.test(thrown.message),
      `${code} must carry remediation guidance, got: ${thrown.message}`,
    ).toBeTruthy();
  }
});

test('#1413 authoring errors: defineIslandConfig() failure modes carry codes', () => {
  const cases: Array<[unknown, string]> = [
    [{ mode: 'legacy' }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ ssr: 'yes' }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ dsd: 'yes' }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ hydrate: 'lazy' }, IslandErrorCode.HYDRATE],
    [{ hydrate: 'media' }, IslandErrorCode.HYDRATE],
    [{ media: '(min-width: 1px)' }, IslandErrorCode.HYDRATE],
    [{ tags: [] }, IslandErrorCode.TAGS],
    [{ tags: ['Bad-Tag'] }, IslandErrorCode.TAGS],
    [{ tags: ['a-b'], tagNames: ['c-d'] }, IslandErrorCode.TAGS],
    [{ exportNames: [] }, IslandErrorCode.EXPORT_NAMES],
    [{ tags: ['a-b'], exportNames: { 'c-d': 'X' } }, IslandErrorCode.EXPORT_NAMES],
    [{ delegatesFocus: 'yes' }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ formAssociated: 'yes' }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ delegatesFocus: true }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [{ root: 'light', delegatesFocus: true }, IslandErrorCode.DESCRIPTOR_SHAPE],
    [
      { properties: { count: { reflect: true, attribute: false } } },
      IslandErrorCode.DESCRIPTOR_SHAPE,
    ],
    [{ properties: { 'not-an-identifier': {} } }, IslandErrorCode.DESCRIPTOR_SHAPE],
  ];
  for (const [config, code] of cases) {
    let thrown: unknown;
    try {
      defineIslandConfig(config as never);
    } catch (error) {
      thrown = error;
    }
    expect(thrown, `${JSON.stringify(config)} must classify`).toBeInstanceOf(OpenElementError);
    expect(thrown.code).toEqual(code);
    expect(thrown.phase).toEqual('validation');
    expect(thrown.severity).toEqual('error');
    // The remediation sentence: what to change, not only what failed.
    expect(
      /write |add |use one of|use only|remove |either |e\.g\.|make them identical|declare only one/i.test(
        thrown.message,
      ),
      `${code} must carry remediation guidance, got: ${thrown.message}`,
    ).toBeTruthy();
  }
});
