import { mkdtemp, realpath, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build, createServer } from 'vite';
import { it, expect, vi } from 'vitest';
import { httpApp } from '../src/vite/http.ts';
import { checkPublishOutput } from '../src/vite/internal/publish-manifest.ts';
import { importRequestTimeServer, dispatchRequest } from '../src/vite/internal/static-serve.ts';

const source = (client: boolean) => `import {quote} from './price.ts'
${client ? "import entry from './client.ts?url'" : "const entry = ''"}
export default async ({req}:{req:Request})=>{
 const path=new URL(req.url).pathname
 if(path==='/error')throw Object.assign(new Error('private-value'),{
   loc:{file:'private.js',line:1,column:1}
 })
 if(path!=='/quotes/42')return new Response('missing',{status:404})
 const headers=new Headers({'x-quote':'42','x-entry':entry})
 headers.append('Set-Cookie','a=1; Path=/')
 headers.append('Set-Cookie','b=2; Path=/')
 return new Response(req.method==='POST'?await req.text():quote,{status:201,headers})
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
      const urls = await (await mod.default!({ req: new Request('http://localhost/') })).json();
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
      export default ({req,env})=>{
        const path=new URL(req.url).pathname;
        const headers = new Headers({'content-type':'text/html; charset=utf-8','cache-control':'public'});
        if(path==='/cookie')headers.set('set-cookie','user=1');
        if(path==='/vary')headers.set('vary','Cookie');
        if(path==='/private')headers.set('cache-control','private, no-store');
        if(path==='/unknown')headers.delete('cache-control');
        if(path==='/api')headers.set('content-type','application/json');
        if(path==='/login')return Response.redirect('https://example.test/');
        return new Response(env?.OPEN_ELEMENT_SSG_CONTEXT?'built '+path:req.method+' live',{headers});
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
      export default ({req})=>new Response(JSON.stringify({editor,history,secret:'server-private'}));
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
      await serverMod.default!({ req: new Request('http://example.test/') })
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
