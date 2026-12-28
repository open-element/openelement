import { expect, test } from 'vitest';
import {
  buildRequestPath,
  deploymentBasePath,
  stripDeploymentBase,
} from '../src/internal/deployment-base.ts';
import {
  boundRequestScope,
  createWinterCgApp,
} from '../src/vite/internal/server-runtime/wintercg.ts';

test('deployment base normalization covers root, path, relative and absolute spellings', () => {
  expect(deploymentBasePath(undefined)).toBe('');
  expect(deploymentBasePath('/')).toBe('');
  expect(deploymentBasePath('/sub/')).toBe('/sub');
  expect(deploymentBasePath('/sub')).toBe('/sub');
  expect(deploymentBasePath('sub/')).toBe('/sub');
  expect(deploymentBasePath('https://cdn.example/book/')).toBe('/book');
  expect(deploymentBasePath('./')).toBe('');

  expect(stripDeploymentBase('/sub', '/sub')).toBe('/');
  expect(stripDeploymentBase('/sub/', '/sub')).toBe('/');
  expect(stripDeploymentBase('/sub/about', '/sub')).toBe('/about');
  expect(stripDeploymentBase('/about', '/sub')).toBe('/about');
  expect(stripDeploymentBase('/submarine', '/sub')).toBe('/submarine');
  expect(stripDeploymentBase('/about', '')).toBe('/about');

  expect(buildRequestPath('/sub/', '/')).toBe('/sub/');
  expect(buildRequestPath('/sub/', '/about')).toBe('/sub/about');
  expect(buildRequestPath('https://cdn.example/book/', '/about')).toBe('/book/about');
  expect(buildRequestPath('/', '/about')).toBe('/about');
});

test('a configured base matches route-relative records but preserves the public Request URL', async () => {
  const app = createWinterCgApp('/sub/');
  const middlewareUrls: string[] = [];
  app.use('/about', (request, next) => {
    middlewareUrls.push(request.url);
    return next();
  });
  const routeScopes: Array<{ path: string; url: string }> = [];
  app.route([
    {
      id: 'about.tsx',
      path: '/about',
      handlers: {
        GET: (request) => {
          const scope = boundRequestScope(request)!;
          routeScopes.push({ path: scope.req.path, url: scope.req.url });
          return new Response('about');
        },
      },
    },
  ]);
  let mountParams: Record<string, string> | undefined;
  app.all('/api/:id', (request, scope) => {
    mountParams = { id: 'reached' };
    return new Response(scope.req.path);
  });

  const publicResponse = await app.fetch(new Request('http://localhost/sub/about?q=1'));
  expect(publicResponse.status).toBe(200);
  expect(await publicResponse.text()).toBe('about');
  expect(middlewareUrls).toEqual(['http://localhost/sub/about?q=1']);
  expect(routeScopes).toEqual([{ path: '/about', url: 'http://localhost/sub/about?q=1' }]);

  // Base-less requests (the production dispatchRequest shape) keep matching.
  const baseLess = await app.fetch(new Request('http://localhost/about'));
  expect(await baseLess.text()).toBe('about');

  // A path-scoped mount matches the stripped route path.
  const mountResponse = await app.fetch(new Request('http://localhost/sub/api/42'));
  expect(await mountResponse.text()).toBe('/api/42');
  expect(mountParams).toEqual({ id: 'reached' });
});

test('a root-base app keeps the pre-existing route-relative matching', async () => {
  const app = createWinterCgApp();
  app.route([
    {
      id: 'about.tsx',
      path: '/about',
      handlers: { GET: () => new Response('about') },
    },
  ]);
  expect((await app.fetch(new Request('http://localhost/about'))).status).toBe(200);
  expect((await app.fetch(new Request('http://localhost/sub/about'))).status).toBe(404);
});
