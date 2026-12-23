import { mkdtemp, realpath, mkdir, writeFile, rm, readFile, symlink } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build, createServer } from 'vite';
import { it, expect, vi } from 'vitest';
import { httpApp } from '../src/vite/http.ts';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import { importRequestTimeServer, dispatchRequest } from '../src/vite/internal/static-serve.ts';

const source = (client: boolean) => `import {quote} from './price.ts'
${client ? "import entry from './client.ts?url'" : "const entry = ''"}
export default async (request:Request)=>{
 const path=new URL(request.url).pathname
 if(path==='/error')throw Object.assign(new Error('private-value'),{
   loc:{file:'private.js',line:1,column:1}
 })
 if(path!=='/quotes/42')return new Response('missing',{status:404})
 const headers=new Headers({'x-quote':'42','x-entry':entry})
 headers.append('Set-Cookie','a=1; Path=/')
 headers.append('Set-Cookie','b=2; Path=/')
 return new Response(request.method==='POST'?await request.text():quote,{status:201,headers})
}`;

it.each([true, false])(
  'serves the same explicit TS entry through dev and production (client %s)',
  async (client) => {
    const root = await mkdtemp(join(tmpdir(), 'oe-http-'));
    try {
      await mkdir(join(root, 'app'));
      await mkdir(join(root, 'public'));
      await writeFile(join(root, 'public', 'proof.txt'), 'public');
      await writeFile(join(root, 'app', 'server.ts'), source(client));
      await writeFile(join(root, 'app', 'price.ts'), "export const quote='private-price'");
      await writeFile(join(root, 'app', 'client.ts'), "document.title='browser-only'");
      const options = () => ({
        root,
        configFile: false as const,
        logLevel: 'silent' as const,
        plugins: [
          httpApp({ server: 'app/server.ts', ...(client ? { client: 'app/client.ts' } : {}) }),
        ],
      });
      const verify = async (send: (path: string, init?: RequestInit) => Promise<Response>) => {
        const get = await send('/quotes/42');
        expect(get.status).toBe(201);
        expect(get.headers.get('x-entry')).toBe(client ? '/client.js' : '');
        expect(get.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
        expect(await get.text()).toBe('private-price');
        expect(await (await send('/quotes/42', { method: 'POST', body: '7' })).text()).toBe('7');
        expect(await (await send('/proof.txt')).text()).toBe('public');
        expect((await send('/missing')).status).toBe(404);
        expect((await send('/server/index.js')).status).toBe(404);
        if (client) expect(await (await send('/client.js')).text()).toContain('browser-only');
      };
      const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
      try {
        await dev.listen();
        const base = dev.resolvedUrls!.local[0]!;
        await verify((path, init) => fetch(new URL(path, base), init));
        if (client) {
          const failed = await fetch(new URL('/error', base), { headers: { Accept: 'text/html' } });
          expect(failed.status).toBe(500);
          expect(await failed.text()).not.toMatch(/private-value|private\.js/);
        }
      } finally {
        await dev.close();
      }
      await build(options());
      const distDir = join(root, 'dist');
      const { root: published } = checkPublishOutput(distDir);
      expect(await readFile(join(published, 'proof.txt'), 'utf8')).toBe('public');
      await expect(readFile(join(published, 'server/index.js'))).rejects.toThrow();
      if (client)
        expect(await readFile(join(published, 'client.js'), 'utf8')).not.toContain('private-price');
      const serverMod = await importRequestTimeServer(join(distDir, 'server/index.js'));
      await verify((path, init) =>
        dispatchRequest(new Request('http://localhost' + path, init), { distDir, serverMod }),
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it('serves a thin WinterCG wrapper around a Hono app through dev, prerender and production with env and platform', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-hono-'));
  const previous = process.env.OPEN_ELEMENT_HTTP_DEPLOY;
  process.env.OPEN_ELEMENT_HTTP_DEPLOY = 'dev-env';
  try {
    await mkdir(join(root, 'app'));
    // The temp app resolves the Router's Hono dependency like an installed app.
    await mkdir(join(root, 'node_modules'));
    await symlink(
      await realpath(join(import.meta.dirname, '../node_modules/hono')),
      join(root, 'node_modules/hono'),
      'dir',
    );
    await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
    await symlink(
      await realpath(join(import.meta.dirname, '..')),
      join(root, 'node_modules/@openelement/router'),
      'dir',
    );
    await writeFile(
      join(root, 'app/server.ts'),
      `
      import { Hono } from 'hono';
      import { toFetchHandler } from '@openelement/router/hono';
      import entry from './client.ts?url';
      const app = new Hono();
      const cache = (control) => async (c, next) => {
        await next();
        c.header('Cache-Control', control);
      };
      app.use('/quotes/*', async (c, next) => {
        await next();
        c.header('x-hono-middleware', 'yes');
      });
      app.get('/quotes/:id', (c) => {
        let platform: unknown = null;
        try { platform = c.executionCtx; } catch {}
        const headers = new Headers({ 'x-entry': entry });
        headers.append('Set-Cookie', 'a=1; Path=/');
        headers.append('Set-Cookie', 'b=2; Path=/');
        return new Response(JSON.stringify({
          id: c.req.param('id'),
          query: new URL(c.req.url).searchParams.get('view'),
          deploy: c.env?.OPEN_ELEMENT_HTTP_DEPLOY ?? null,
          platform,
        }), { status: 201, headers });
      });
      app.post('/quotes/:id', async (c) => c.text(await c.req.text()));
      app.get('/new', (c) => c.redirect('/1', 303));
      app.get('/built', cache('public'), (c) => new Response(
        c.env?.OPEN_ELEMENT_SSG_CONTEXT ? 'prerendered' : 'live',
        { headers: { 'content-type': 'text/html; charset=utf-8' } },
      ));
      app.notFound((c) => c.text('No such Hono route', 404));
      export default toFetchHandler(app);
    `,
    );
    await writeFile(join(root, 'app/client.ts'), "document.title='hono-browser'");
    const options = () => ({
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [
        httpApp({ server: 'app/server.ts', client: 'app/client.ts', prerender: ['/built'] }),
      ],
    });
    const payload = { id: '42', query: 'full' };
    const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
    try {
      await dev.listen();
      const base = dev.resolvedUrls!.local[0]!;
      const got = await fetch(new URL('/quotes/42?view=full', base));
      expect(got.status).toBe(201);
      expect(got.headers.get('x-hono-middleware')).toBe('yes');
      expect(got.headers.get('x-entry')).toBe('/client.js');
      expect(got.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
      expect(await got.json()).toEqual({ ...payload, deploy: 'dev-env', platform: null });
      expect(
        await (await fetch(new URL('/quotes/42', base), { method: 'POST', body: '7' })).text(),
      ).toBe('7');
      const redirect = await fetch(new URL('/new', base), { redirect: 'manual' });
      expect(redirect.status).toBe(303);
      expect(redirect.headers.get('location')).toBe('/1');
      const missing = await fetch(new URL('/missing', base));
      expect(missing.status).toBe(404);
      expect(await missing.text()).toBe('No such Hono route');
      expect(await (await fetch(new URL('/client.js', base))).text()).toContain('hono-browser');
    } finally {
      await dev.close();
    }
    await build(options());
    const out = join(root, 'dist');
    const published = checkPublishOutput(out);
    expect(await readFile(join(published.root, 'built/index.html'), 'utf8')).toBe('prerendered');
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const platform = { region: 'east' };
    const send = (path: string, init?: RequestInit) =>
      dispatchRequest(new Request('http://localhost' + path, init), {
        distDir: out,
        publicFiles: published.files,
        serverMod,
        env: { OPEN_ELEMENT_HTTP_DEPLOY: 'production-env' },
        platform,
      });
    const prod = await send('/quotes/42?view=full');
    expect(prod.status).toBe(201);
    expect(prod.headers.get('x-hono-middleware')).toBe('yes');
    expect(prod.headers.get('x-entry')).toBe('/client.js');
    expect(prod.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
    expect(await prod.json()).toEqual({ ...payload, deploy: 'production-env', platform });
    expect(await (await send('/quotes/42', { method: 'POST', body: '7' })).text()).toBe('7');
    const redirect = await send('/new');
    expect(redirect.status).toBe(303);
    expect(redirect.headers.get('location')).toBe('/1');
    expect((await send('/missing')).status).toBe(404);
    expect(await (await send('/missing')).text()).toBe('No such Hono route');
  } finally {
    if (previous === undefined) delete process.env.OPEN_ELEMENT_HTTP_DEPLOY;
    else process.env.OPEN_ELEMENT_HTTP_DEPLOY = previous;
    await rm(root, { recursive: true, force: true });
  }
});

it('accepts a framework app with .fetch directly as the escape hatch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-http-hono-direct-'));
  try {
    await mkdir(join(root, 'node_modules'));
    await symlink(
      await realpath(join(import.meta.dirname, '../node_modules/hono')),
      join(root, 'node_modules/hono'),
      'dir',
    );
    await writeFile(
      join(root, 'server.js'),
      `
      import { Hono } from 'hono';
      const app = new Hono();
      app.get('/', (c) => c.json({ direct: true, deploy: c.env?.OPEN_ELEMENT_HTTP_DEPLOY ?? null }));
      export default app;
    `,
    );
    const options = () => ({
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [httpApp({ server: 'server.js' })],
    });
    const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
    try {
      await dev.listen();
      const base = dev.resolvedUrls!.local[0]!;
      expect(await (await fetch(base)).json()).toEqual({ direct: true, deploy: null });
    } finally {
      await dev.close();
    }
    await build(options());
    const out = join(root, 'dist');
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const response = await dispatchRequest(new Request('http://localhost/'), {
      distDir: out,
      serverMod,
      env: { OPEN_ELEMENT_HTTP_DEPLOY: 'prod' },
    });
    expect(await response.json()).toEqual({ direct: true, deploy: 'prod' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('defaults to a plain WinterCG fetch handler and forwards env and platform', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-http-thin-'));
  try {
    await writeFile(
      join(root, 'server.js'),
      `export default (request, env, platform) => Response.json({
        method: request.method,
        url: request.url,
        deploy: env?.OPEN_ELEMENT_HTTP_DEPLOY ?? null,
        platform,
      })`,
    );
    await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [httpApp({ server: 'server.js' })],
    });
    const out = join(root, 'dist');
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const response = await dispatchRequest(new Request('http://localhost/'), {
      distDir: out,
      serverMod,
      env: { OPEN_ELEMENT_HTTP_DEPLOY: 'prod' },
      platform: { region: 'east' },
    });
    expect(await response.json()).toEqual({
      method: 'GET',
      url: 'http://localhost/',
      deploy: 'prod',
      platform: { region: 'east' },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['js', 'ts'])(
  'locates a broken .%s import on a fresh dev navigation without disclosing source',
  async (extension) => {
    const root = await mkdtemp(join(tmpdir(), 'oe-http-error-'));
    try {
      const file = 'price.' + extension;
      await writeFile(
        join(root, 'server.js'),
        `import './${file}'; export default () => new Response('ok')`,
      );
      await writeFile(join(root, file), "const secret = 'private-value';\nexport const price = ;");
      await writeFile(join(root, 'client.js'), '');
      const dev = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [httpApp({ server: 'server.js', client: 'client.js' })],
        server: { host: '127.0.0.1', port: 0 },
      });
      try {
        await dev.listen();
        const visit = () =>
          fetch(dev.resolvedUrls!.local[0]!, { headers: { Accept: 'text/html' } });
        const response = await visit();
        expect(response.status).toBe(500);
        expect(response.headers.get('cache-control')).toBe('no-store');
        const html = await response.text();
        expect(html).toContain(file);
        if (extension === 'js') expect(html).toContain(file + ':2:22');
        expect(html).toContain('/@vite/client');
        expect(html).not.toMatch(/private-value|oe-http-error-|<style|<script(?![^>]*\bsrc=)/i);
        expect(await (await visit()).text()).toContain(file);
        await writeFile(join(root, file), 'export const price = 25;');
        await expect.poll(async () => (await visit()).text(), { timeout: 5000 }).toBe('ok');
      } finally {
        await dev.close();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it('keeps SSR bundling rules without replaying Vite dev optimizer defaults', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'oe-http-ssr-')));
  const warn = vi.spyOn(console, 'warn');
  try {
    const dependency = join(root, 'node_modules', 'quote-price');
    await mkdir(dependency, { recursive: true });
    await writeFile(
      join(dependency, 'package.json'),
      '{"name":"quote-price","type":"module","exports":"./index.js"}',
    );
    await writeFile(join(dependency, 'index.js'), 'export const price = "embedded-price";');
    await writeFile(
      join(root, 'server.js'),
      "import {price} from 'quote-price'; export default () => new Response(price)",
    );
    await build({
      root,
      configFile: false,
      logLevel: 'warn',
      ssr: { noExternal: ['quote-price'] },
      plugins: [httpApp({ server: 'server.js' })],
    });
    expect(await readFile(join(root, 'dist/server/index.js'), 'utf8')).toContain('embedded-price');
    expect(warn.mock.calls.flat().join(' ')).not.toContain('optimizeDeps.esbuildOptions');
  } finally {
    warn.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
});

it('refuses a server module in the client graph and revokes stale publication on failed rebuilds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-http-boundary-'));
  const out = join(root, 'dist');
  const compile = () =>
    build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [httpApp({ server: 'server.js', client: 'browser.js' })],
    });
  try {
    await writeFile(join(root, 'server.js'), "export default ()=>new Response('private')");
    await writeFile(join(root, 'browser.js'), "console.log('public')");
    await compile();
    expect(checkPublishOutput(out).files).toBeDefined();
    await writeFile(
      join(root, 'browser.js'),
      "import handler from './server.js';console.log(handler())",
    );
    await expect(compile()).rejects.toThrow(/server entry/);
    expect(() => checkPublishOutput(out)).toThrow();
    await writeFile(
      join(root, 'browser.js'),
      "import source from './server.js?raw'; console.log(source)",
    );
    await expect(compile()).rejects.toThrow(/server entry/);
    await writeFile(join(root, 'browser.js'), "console.log('public')");
    await writeFile(join(root, 'server.js'), 'export const other=1');
    await expect(compile()).rejects.toThrow(/default/);
    expect(() => checkPublishOutput(out)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it.each([
  { client: true, assetsDir: 'static/media', conflict: 'icon' },
  { client: false, assetsDir: 'assets', conflict: 'badge' },
  { client: false, assetsDir: '', conflict: 'badge' },
])(
  'serves an explicit stylesheet and relative asset before JS (client $client, assets "$assetsDir")',
  async ({ client, assetsDir, conflict }) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-style-'));
    try {
      await mkdir(join(root, 'app'));
      await writeFile(
        join(root, 'app/icon.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/></svg>',
      );
      await writeFile(
        join(root, 'app/quote.css'),
        "main { background-image: url('./icon.svg'); color: red }",
      );
      await writeFile(join(root, 'app/badge.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      await writeFile(
        join(root, 'app/quote.ts'),
        "import badge from './badge.svg?url'; import icon from './icon.svg?url'; export default ()=>Response.json({badge,icon})",
      );
      await writeFile(join(root, 'app/browser.ts'), "document.title='quote'");
      const options = () => ({
        root,
        configFile: false as const,
        logLevel: 'silent' as const,
        build: { assetsDir },
        plugins: [
          httpApp({
            server: 'app/quote.ts',
            stylesheet: 'app/quote.css',
            ...(client ? { client: 'app/browser.ts' } : {}),
          }),
        ],
      });
      const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
      try {
        await dev.listen();
        const base = dev.resolvedUrls!.local[0]!;
        const css = await fetch(new URL('/style.css', base), { headers: { Accept: 'text/css' } });
        expect(css.headers.get('content-type')).toMatch(/text\/css/);
        const source = await css.text();
        const icon = /url\(['"]?([^'")]+)/.exec(source)?.[1];
        expect(icon).toBeDefined();
        expect(await (await fetch(new URL(icon!, css.url))).text()).toContain('<circle');
        if (client)
          expect(await (await fetch(new URL('/client.js', base))).text()).toContain(
            '/@vite/client',
          );
      } finally {
        await dev.close();
      }
      await build(options());
      const { root: published } = checkPublishOutput(join(root, 'dist'));
      const css = await readFile(join(published, 'style.css'), 'utf8');
      const mod = await importRequestTimeServer(join(root, 'dist/server/index.js'));
      const urls = await (
        await (mod.default as (request: Request) => Promise<Response>)(
          new Request('http://localhost/'),
        )
      ).json();
      for (const name of ['icon', 'badge']) {
        expect(urls[name]).toMatch(
          new RegExp('^/' + (assetsDir ? assetsDir + '/' : '') + name + '-[\\w-]+\\.svg$'),
        );
        expect(await readFile(join(published, urls[name]), 'utf8')).toContain(
          name === 'icon' ? '<circle' : '<svg',
        );
      }
      expect(css).toContain(urls.icon);
      if (client)
        expect(await readFile(join(published, 'client.js'), 'utf8')).not.toContain('/@vite/client');
      else await expect(readFile(join(published, 'client.js'))).rejects.toThrow();
      await mkdir(join(root, 'public', assetsDir), { recursive: true });
      await writeFile(join(root, 'public', urls[conflict]), 'conflict');
      await expect(build(options())).rejects.toThrow(/Conflicting HTTP asset/);
      expect(() => checkPublishOutput(join(root, 'dist'))).toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

it('rejects conflicting public assets and invalidates the previous publication', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-http-public-'));
  try {
    await mkdir(join(root, 'public'));
    await writeFile(join(root, 'server.js'), 'export default ()=>new Response()');
    await writeFile(join(root, 'quote.css'), 'body { color: red }');
    const compile = (stylesheet: string) =>
      build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [httpApp({ server: 'server.js', stylesheet })],
      });
    await expect(compile('server.js?raw.css')).rejects.toThrow(/CSS file/);
    await compile('quote.css');
    const out = join(root, 'dist');
    expect(checkPublishOutput(out).root).toBeTruthy();
    await writeFile(join(root, 'public/style.css'), 'body { color: blue }');
    await expect(compile('quote.css')).rejects.toThrow(/conflicts with publicDir/);
    expect(() => checkPublishOutput(out)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('publishes only opted-in public HTML and keeps POST and private pages on the server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-http-list-'));
  try {
    const entry = join(root, 'quotes.js');
    const out = join(root, 'dist');
    const compile = (...prerender: string[]) =>
      build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [httpApp({ server: 'quotes.js', prerender })],
      });
    await writeFile(
      entry,
      `
      export const isRequestTimePath = path => path === '/account';
      export default (request,env)=>{
        const path=new URL(request.url).pathname;
        const headers = new Headers({'content-type':'text/html; charset=utf-8','cache-control':'public'});
        if(path==='/cookie')headers.set('set-cookie','user=1');
        if(path==='/vary')headers.set('vary','Cookie');
        if(path==='/private')headers.set('cache-control','private, no-store');
        if(path==='/unknown')headers.delete('cache-control');
        if(path==='/api')headers.set('content-type','application/json');
        if(path==='/login')return Response.redirect('https://example.test/');
        return new Response(env?.OPEN_ELEMENT_SSG_CONTEXT?'built '+path:request.method+' live',{headers});
      }
    `,
    );
    await compile('/', '/quotes', '/quotes/books');
    const { root: published } = checkPublishOutput(out);
    expect(await readFile(join(published, 'index.html'), 'utf8')).toBe('built /');
    expect(await readFile(join(published, 'quotes/books/index.html'), 'utf8')).toBe(
      'built /quotes/books',
    );
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const send = (path: string, method = 'GET') =>
      dispatchRequest(new Request('http://localhost' + path, { method }), {
        distDir: out,
        serverMod,
      });
    expect(await (await send('/quotes')).text()).toBe('built /quotes');
    expect(await (await send('/quotes', 'POST')).text()).toBe('POST live');
    expect(await (await send('/account')).text()).toBe('GET live');
    for (const path of [
      '/account',
      '/account/',
      '/cookie',
      '/vary',
      '/private',
      '/unknown',
      '/api',
      '/login',
      '/server',
      '/foo/../bar',
      '//host',
      '/quotes?user=1',
      '/%2e%2e',
      '/quotes#part',
    ]) {
      await expect(compile(path), path).rejects.toThrow(/prerender/i);
      expect(() => checkPublishOutput(out)).toThrow();
    }
    await expect(compile('/quotes', '/quotes/')).rejects.toThrow(/prerender/i);
    await mkdir(join(root, 'public'));
    await writeFile(join(root, 'public/quotes.html'), 'existing');
    await expect(compile('/quotes')).rejects.toThrow(/prerender/i);
    await rm(join(root, 'public'), { recursive: true });
    await writeFile(
      entry,
      "export default ()=>new Response('new list',{headers:{'content-type':'text/html','cache-control':'public'}})",
    );
    await compile('/quotes');
    expect(await readFile(join(checkPublishOutput(out).root, 'quotes/index.html'), 'utf8')).toBe(
      'new list',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('resolves declared client URLs per page without evaluating browser code on the server', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-entries-'));
  try {
    await mkdir(join(root, 'app'));
    await writeFile(
      join(root, 'app/server.ts'),
      `
      import editor from './editor.ts?url';
      import history from './history.ts?url';
      export default ()=>new Response(JSON.stringify({editor,history,secret:'server-private'}));
    `,
    );
    for (const name of ['editor', 'history'])
      await writeFile(join(root, 'app/' + name + '.ts'), "document.title = '" + name + "-only'");
    const config = (client = ['app/editor.ts', 'app/history.ts']) => ({
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [httpApp({ server: 'app/server.ts', client })],
    });
    const dev = await createServer({ ...config(), server: { host: '127.0.0.1', port: 0 } });
    try {
      await dev.listen();
      const base = dev.resolvedUrls!.local[0]!;
      const page = await (await fetch(base)).json();
      for (const name of ['editor', 'history']) {
        expect(page[name]).toBe('/app/' + name + '.ts');
        const script = await (await fetch(new URL(page[name], base))).text();
        expect(script).toContain('/@vite/client');
        expect(script).toContain(name + '-only');
      }
    } finally {
      await dev.close();
    }
    await build(config());
    const out = join(root, 'dist');
    const published = checkPublishOutput(out);
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const page = await (
      await (serverMod.default as (request: Request) => Promise<Response>)(
        new Request('http://example.test/'),
      )
    ).json();
    expect(page.editor).not.toBe(page.history);
    for (const name of ['editor', 'history']) {
      const url = page[name];
      expect(url).toMatch(/^\/client\/assets\/[\w-]+-[\w-]{8,}\.js$/);
      expect(published.files.get(url.slice(1))?.cacheControl).toContain('immutable');
      const code = await readFile(join(published.root, url.slice(1)), 'utf8');
      expect(code).toContain(name + '-only');
      expect(code).not.toMatch(/server-private|@vite\/client/);
      expect(code).not.toContain(name === 'editor' ? 'history-only' : 'editor-only');
    }
    await expect(build(config(['app/editor.ts']))).rejects.toThrow(/undeclared/i);
    await expect(build(config(['app/editor.ts', 'app/./editor.ts']))).rejects.toThrow(/duplicate/);
    await expect(build(config(['app/server.ts']))).rejects.toThrow(/invalid/i);
    await mkdir(join(root, 'public/app'), { recursive: true });
    await writeFile(join(root, 'public/app/editor.ts'), 'document.title="shadowed"');
    await expect(build(config())).rejects.toThrow(/conflicts with publicDir/);
    expect(() => checkPublishOutput(out)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps Vite application transforms, config and mount paths through production dispatch', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-mount-'));
  try {
    await mkdir(join(root, 'env'));
    await mkdir(join(root, 'public/client/assets'), { recursive: true });
    await writeFile(join(root, 'public/client/assets/user-settings.js'), 'stable');
    await writeFile(join(root, 'env/.env.quote'), 'APP_REGION=north');
    await writeFile(join(root, 'entry.js'), 'console.log("browser")');
    await writeFile(join(root, 'quote.css'), 'body{color:red}');
    await writeFile(
      join(root, 'server.js'),
      `import url from './entry.js?url'
 import token from 'virtual:quote'
 export default async (request)=>request.method==='POST'?new Response(await request.text()):Response.json([new URL(request.url).pathname, url, import.meta.env.BASE_URL, __BRAND__, import.meta.env.APP_REGION, token, 'REPLACE_ME'])`,
    );
    const options = () => ({
      root,
      configFile: false as const,
      mode: 'quote',
      envDir: 'env',
      envPrefix: 'APP_',
      base: '/sub/a/',
      define: { __BRAND__: '"abc"' },
      logLevel: 'silent' as const,
      plugins: [
        httpApp({ server: 'server.js', client: ['entry.js'], stylesheet: 'quote.css' }),
        {
          name: 'quote',
          resolveId(id: string) {
            if (id === 'virtual:quote') return '\0quote';
          },
          load(id: string) {
            if (id === '\0quote') return 'export default 42';
          },
          transform(code: string, id: string) {
            if (id.endsWith('/server.js')) return code.replace('REPLACE_ME', 'done');
          },
        },
      ],
    });
    const verify = async (get: (path: string) => Promise<Response>) => {
      const [path, url, ...values] = await (await get('/sub/a/edit')).json();
      expect([path, ...values]).toEqual(['/edit', '/sub/a/', 'abc', 'north', 42, 'done']);
      expect(url).toMatch(/^\/sub\/a\//);
      expect(await (await get(url)).text()).toContain('browser');
      expect(await (await get('/sub/a/style.css')).text()).toContain('color');
    };
    const dev = await createServer(options());
    try {
      await dev.listen();
      await verify((path) =>
        fetch(new URL(path, dev.resolvedUrls!.local[0]), {
          headers: { accept: path.endsWith('.css') ? 'text/css' : '*/*' },
        }),
      );
    } finally {
      await dev.close();
    }
    await build(options());
    const out = join(root, 'dist');
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const { root: distDir, files: publicFiles } = checkPublishOutput(out);
    const get = (path: string) =>
      dispatchRequest(new Request('http://localhost' + path), { distDir, publicFiles, serverMod });
    await verify(get);
    expect((await get('/edit')).status).toBe(404);
    const post = await dispatchRequest(
      new Request('http://localhost/sub/a/edit', { method: 'POST', body: 'draft' }),
      { distDir, publicFiles, serverMod },
    );
    expect(await post.text()).toBe('draft');
    expect(
      [...publicFiles.values()].find((file) => file.path.startsWith('client/assets/page0-'))
        ?.cacheControl,
    ).toContain('immutable');
    expect((await get('/sub/a/client/assets/user-settings.js')).headers.get('cache-control')).toBe(
      'no-cache',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps server/ source modules reachable in dev while blocking the entry and private output', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-server-dir-'));
  try {
    await mkdir(join(root, 'server'));
    await writeFile(
      join(root, 'server/app.ts'),
      `import client from './client.ts?url'
export default ()=>Response.json({client,secret:'server-private'})`,
    );
    await writeFile(
      join(root, 'server/client.ts'),
      `import {label} from './helper.ts'
document.title=label`,
    );
    await writeFile(join(root, 'server/helper.ts'), "export const label='server-source-ok'");
    const options = () => ({
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [httpApp({ server: 'server/app.ts', client: ['server/client.ts'] })],
    });
    // Start from a build: the private output must stay unreachable in dev.
    await build(options());
    const out = join(root, 'dist');
    const privateFile = join(out, 'server/index.js');
    await readFile(privateFile, 'utf8');
    const serverEntryFile = join(root, 'server/app.ts');
    // Vite resolves the raw `@fs` remainder against the filesystem root; a
    // leading `../..` keeps pointing at the same absolute file after the
    // URL parser has folded it away for the middleware.
    const traversal = (file: string) => '/@fs/../../' + file.replace(/^\/+/, '');
    const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
    try {
      await dev.listen();
      const base = dev.resolvedUrls!.local[0]!;
      const page = await fetch(base);
      expect(page.status).toBe(200);
      expect(await page.json()).toEqual({ client: '/server/client.ts', secret: 'server-private' });
      const client = await fetch(new URL('/server/client.ts', base));
      expect(client.status).toBe(200);
      const clientCode = await client.text();
      expect(clientCode).toContain('/@vite/client');
      expect(clientCode).toContain('/server/helper.ts');
      const helper = await fetch(new URL('/server/helper.ts', base));
      expect(helper.status).toBe(200);
      expect(await helper.text()).toContain('server-source-ok');
      for (const path of [`/server/app.ts`, `/@fs${serverEntryFile}`]) {
        const response = await fetch(new URL(path, base));
        expect(response.status, path).toBe(404);
        expect(await response.text(), path).not.toContain('server-private');
      }
      for (const path of [
        '/dist/server/index.js',
        '/dist/server/index.js?import',
        `/@fs${privateFile}`,
        `/@fs${privateFile}?import`,
        `/@fs/${privateFile}`,
        '/%64ist/server/index.js',
        '/dist/%73erver/index.js',
      ]) {
        const response = await fetch(new URL(path, base));
        expect(response.status, path).toBe(404);
        expect(await response.text(), path).not.toContain('server-private');
      }
      // `fetch(new URL(...))` normalizes dot segments before sending. Send the
      // raw origin-form path instead, as a browser or proxy could.
      const rawGet = (path: string) =>
        new Promise<{ status: number; body: string }>((resolve, reject) => {
          const target = new URL(base);
          const req = httpRequest(
            { hostname: target.hostname, port: target.port, path, method: 'GET' },
            (res) => {
              let body = '';
              res.on('data', (chunk) => (body += chunk));
              res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
            },
          );
          req.on('error', reject);
          req.end();
        });
      for (const path of [traversal(privateFile), traversal(serverEntryFile)]) {
        const response = await rawGet(path);
        expect(response.status, path).toBe(404);
        expect(response.body, path).not.toContain('server-private');
      }
    } finally {
      await dev.close();
    }
    const published = checkPublishOutput(out);
    const serverMod = await importRequestTimeServer(privateFile);
    const production = await dispatchRequest(new Request('http://example.test/'), {
      distDir: out,
      publicFiles: published.files,
      serverMod,
    });
    expect(production.status).toBe(200);
    const payload = await production.json();
    expect(payload.secret).toBe('server-private');
    expect(payload.client).toMatch(/^\/client\/assets\/[\w-]+-[\w-]{8,}\.js$/);
    expect(published.files.get(payload.client.slice(1))).toBeDefined();
    expect(await readFile(join(published.root, payload.client.slice(1)), 'utf8')).toContain(
      'server-source-ok',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('serves a single client module and its helper under server/ in dev', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-http-single-server-'));
  try {
    await mkdir(join(root, 'server'));
    await writeFile(
      join(root, 'server/app.ts'),
      `import client from './client.ts?url'
export default ()=>Response.json({client})`,
    );
    await writeFile(
      join(root, 'server/client.ts'),
      `import {label} from './helper.ts'
document.title=label`,
    );
    await writeFile(join(root, 'server/helper.ts'), "export const label='single-client-helper'");
    const options = () => ({
      root,
      configFile: false as const,
      logLevel: 'silent' as const,
      plugins: [httpApp({ server: 'server/app.ts', client: 'server/client.ts' })],
    });
    const dev = await createServer({ ...options(), server: { host: '127.0.0.1', port: 0 } });
    try {
      await dev.listen();
      const base = dev.resolvedUrls!.local[0]!;
      expect(await (await fetch(base)).json()).toEqual({ client: '/client.js' });
      const client = await fetch(new URL('/client.js', base));
      expect(client.status).toBe(200);
      const clientCode = await client.text();
      expect(clientCode).toContain('/@vite/client');
      expect(clientCode).toContain('/server/helper.ts');
      const helper = await fetch(new URL('/server/helper.ts', base));
      expect(helper.status).toBe(200);
      expect(await helper.text()).toContain('single-client-helper');
      expect((await fetch(new URL('/server/app.ts', base))).status).toBe(404);
    } finally {
      await dev.close();
    }
    await build(options());
    const out = join(root, 'dist');
    const serverMod = await importRequestTimeServer(join(out, 'server/index.js'));
    const production = await dispatchRequest(new Request('http://example.test/'), {
      distDir: out,
      serverMod,
    });
    expect(await production.json()).toEqual({ client: '/client.js' });
    expect(await readFile(join(checkPublishOutput(out).root, 'client.js'), 'utf8')).toContain(
      'single-client-helper',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
