/**
 * @openelement/router — authoring API tests.
 *
 * Route authoring is direct: a route module default-exports a function and
 * declares head/render/loader/action/actions/staticPaths/middleware as named
 * exports. The build's transform attaches the internal page descriptor from
 * `@openelement/router/internal/page`; there is no public `definePage` factory.
 */

import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import { PageErrorCode } from '../src/internal/error-codes.ts';
import { attachPageDescriptor } from '../src/internal/page.ts';
import {
  classifyActionResult,
  fail,
  isOpenElementNotFound,
  isOpenElementRedirect,
  notFound,
  OpenElementRedirect,
  redirect,
} from '../src/index.ts';
import * as appSurface from '../src/index.ts';

test('the internal page descriptor attaches to a server page function and returns it', () => {
  const render = (props: { title: string }) => `<main>${props.title}</main>`;
  const head = { title: 'About' };
  const result = attachPageDescriptor(render as never, {
    head,
    renderIntent: { mode: 'dynamic' },
  });

  expect(result).toBe(render);
  const descriptor = (render as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('function-page');
  expect(descriptor.head).toEqual(head);
  expect(descriptor.renderIntent).toEqual({ mode: 'dynamic' });
  expect(descriptor.render).toBe(render);
  expect(descriptor.props).toEqual(undefined);
});

test('the internal page descriptor defaults renderIntent to static', () => {
  const render = () => '<main>Plain</main>';
  attachPageDescriptor(render);
  const descriptor = (render as unknown as { openElementPage: Record<string, unknown> })
    .openElementPage;
  expect(descriptor.kind).toEqual('function-page');
  expect(descriptor.renderIntent).toEqual({ mode: 'static' });
});

test('the internal page descriptor rejects malformed inputs with coded errors', () => {
  const cases: Array<[() => unknown, string]> = [
    [() => attachPageDescriptor(42 as never), PageErrorCode.DESCRIPTOR_SHAPE],
    [
      () => attachPageDescriptor((() => '<main />') as never, [] as never),
      PageErrorCode.DESCRIPTOR_SHAPE,
    ],
    [
      () =>
        attachPageDescriptor((() => '<main />') as never, { route: { layout: 'post' } } as never),
      PageErrorCode.DESCRIPTOR_SHAPE,
    ],
    [
      () => attachPageDescriptor((() => '<main />') as never, { error: () => ({}) } as never),
      PageErrorCode.DESCRIPTOR_SHAPE,
    ],
    [
      () => attachPageDescriptor((() => '<main />') as never, { props: {} } as never),
      PageErrorCode.DESCRIPTOR_SHAPE,
    ],
    [
      () =>
        attachPageDescriptor((() => '<main />') as never, {
          renderIntent: { mode: 'dynmaic' } as never,
        }),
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
    expect((thrown as OpenElementError).code).toEqual(code);
    expect((thrown as OpenElementError).phase).toEqual('validation');
    expect((thrown as OpenElementError).severity).toEqual('error');
    expect(
      /write|use |remove|pass |drop |omit|either|never |declare|direct page/i.test(
        (thrown as OpenElementError).message,
      ),
      `${code} must carry remediation guidance, got: ${(thrown as OpenElementError).message}`,
    ).toBeTruthy();
  }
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
  for (const status of [301, 302, 303, 307, 308]) {
    const response = redirect('/target', status);
    expect(response.status, `status ${status} must be accepted`).toEqual(status);
    expect(response.headers.get('Location')).toEqual('/target');
  }
  for (const status of [200, 201, 204, 400, 404, 418, 500]) {
    assertThrowsIncludes(
      () => redirect('/target', status as never),
      Error,
      'redirect() status must be one of 301/302/303/307/308',
    );
  }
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
  for (const location of ['//evil.example/x', '/\\evil.example', 'javascript:alert(1)']) {
    expect(
      isOpenElementRedirect({ name: 'OpenElementRedirect', location, status: 302 }),
      `unsafe duck-typed Location ${location}`,
    ).toEqual(false);
  }
  const mutated = new OpenElementRedirect('/ok', 302);
  (mutated as unknown as { location: string }).location = '//evil.example/mutated';
  expect(isOpenElementRedirect(mutated)).toEqual(false);
  expect(
    isOpenElementRedirect({
      name: 'OpenElementRedirect',
      status: 302,
      get location() {
        return '/ok';
      },
    }),
  ).toEqual(false);
});

test('@openelement/router root exports no retired page-definition or descriptor surface', () => {
  // Removed legacy authoring surface: the public factory is gone (direct pages
  // are the only authoring form), along with the descriptor types/helpers,
  // defineElement/defineIsland/defineIslandConfig and render-scope data hooks.
  for (const removed of [
    'definePage',
    'projectPageProps',
    'defineElement',
    'defineIsland',
    'defineIslandConfig',
    'useLoaderData',
    'useActionData',
  ]) {
    expect(removed in appSurface, `${removed} must not be a public export`).toEqual(false);
  }
  expect('__enterDataContext' in appSurface).toEqual(false);
  expect('__exitDataContext' in appSurface).toEqual(false);
  expect('__activeDataContext' in appSurface).toEqual(false);
});
