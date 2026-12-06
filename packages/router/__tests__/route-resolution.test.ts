import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { type RouteRecord, URLPatternRouter } from '../src/internal/router/url-pattern-router.ts';

test('duplicate route identities are rejected, explicit and positional alike', () => {
  assertThrowsIncludes(
    () =>
      new URLPatternRouter([
        { path: '/a', id: 'dup' },
        { path: '/b', id: 'dup' },
      ]),
    TypeError,
    'Duplicate route identity',
  );
  // Positional identity cannot collide: distinct records get distinct defaults.
  const table = new URLPatternRouter([{ path: '/a' }, { path: '/a' }]);
  expect(table.match('/a')?.id).toEqual('0');
});

test('indexed resolution agrees with a declaration-order URLPattern scan before method dispatch', () => {
  const shapes: RouteRecord[] = [
    { path: '/products/new' },
    { path: '/products/:id' },
    { path: '/products/:id', pattern: { hostname: 'store.example' } },
    { path: '//products' },
  ];
  const variants = [
    { methods: undefined, dispatch: { GET: 'GET', HEAD: 'GET' } },
    { methods: ['post', 'POST'], dispatch: { POST: 'POST' } },
    { methods: ['head', 'GET'], dispatch: { GET: 'GET', HEAD: 'HEAD' } },
  ];
  const rules = shapes.flatMap((shape) =>
    variants.map(({ methods, dispatch }) => ({
      route: { ...shape, methods },
      pattern: new URLPattern({ ...shape.pattern, pathname: shape.path }),
      dispatch,
    })),
  );
  const urls = [
    'https://store.example/products/new',
    'https://store.example/products/other',
    'https://other.example/products/new',
    'https://store.example//products',
    'https://store.example/absent',
  ];
  for (const first of rules) {
    for (const second of rules) {
      const ordered = [first, second];
      const table = new URLPatternRouter(ordered.map(({ route }) => route));
      for (const url of urls) {
        const winner = ordered.findIndex(({ pattern }) => pattern.test(url));
        for (const method of ['GET', 'HEAD', 'POST', 'DELETE'] as const) {
          const actual = table.resolve(url, '', method);
          const context = `${JSON.stringify(ordered.map(({ route }) => route))} ${method} ${url}`;
          if (winner < 0) {
            expect(actual, context).toEqual({ kind: 'not-found' });
          } else {
            const dispatch = ordered[winner].dispatch;
            const admitted = method === 'DELETE' ? undefined : dispatch[method];
            if (admitted === undefined) {
              expect(actual, context).toEqual({
                kind: 'method-not-allowed',
                allow: Object.keys(dispatch).sort(),
              });
            } else {
              expect(actual, context).toMatchObject({
                kind: 'match',
                id: String(winner),
                method: admitted,
              });
            }
          }
        }
      }
    }
  }
});

test('query never becomes a path capture', () => {
  const match = new URLPatternRouter([{ path: '/items/:id' }]).match(
    '/items/a%252Fb',
    '?id=query&view=&view=full',
  );
  expect(Object.entries(match?.params ?? {})).toEqual([['id', 'a%2Fb']]);
});

test('resolution snapshots and full URL component patterns preserve URLPattern semantics', () => {
  const routes = [
    {
      id: 'secure',
      path: '/items/:id',
      pattern: { hostname: 'shop.example', protocol: 'https' },
      methods: ['get'],
    },
  ];
  const table = new URLPatternRouter(routes);
  routes[0].path = '/changed';
  routes[0].methods.push('POST');
  const result = table.resolve(new URL('https://shop.example/items/a%2Fb?q=&q=2'));
  expect(result.kind).toEqual('match');
  if (result.kind === 'match') {
    expect(result.id).toEqual('secure');
    expect(result.params.id).toEqual('a/b');
    expect(result.searchParams.getAll('q')).toEqual(['', '2']);
  }
  expect(table.resolve(new URL('https://other.example/items/a')).kind).toEqual('not-found');
  expect(table.resolve('/items/a', '', 'POST').kind).toEqual('not-found');
  expect(
    new URLPatternRouter([{ path: '//a' }]).match(new URL('https://shop.example//a'))?.route.path,
  ).toEqual('//a');
});

test('path is the only pathname truth: pattern.pathname is rejected, not silently honored', () => {
  // Type level: checked against RouteRecord explicitly, RoutePatternComponents
  // omits pathname — the @ts-expect-error pins that this cannot compile.
  const typed: RouteRecord[] = [
    {
      path: '/users/:id',
      pattern: {
        // @ts-expect-error pathname is omitted from RoutePatternComponents
        pathname: '/posts/:slug',
        hostname: 'example.com',
      },
    },
  ];
  assertThrowsIncludes(() => new URLPatternRouter(typed), TypeError, 'only pathname truth');
  // A runtime-only caller (plain JS) is rejected the same way.
  assertThrowsIncludes(
    () =>
      new URLPatternRouter([
        {
          path: '/users/:id',
          pattern: { pathname: '/posts/:slug' } as never,
        },
      ]),
    TypeError,
    'only pathname truth',
  );
  // And the surviving components still match with path-owned pathname.
  const table = new URLPatternRouter([
    {
      path: '/users/:id',
      pattern: { hostname: 'example.com' },
    },
  ]);
  expect(table.match(new URL('https://example.com/users/7'))?.params.id).toEqual('7');
  expect(table.match(new URL('https://other.example/users/7'))).toEqual(null);
});
