import { describe, expect, test } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import {
  URLPatternRouter,
  compileRouteMatcher,
  createRouter,
  matchRoute,
} from '../src/router-client.ts';

const PKG_DIR = resolve(import.meta.dirname, '..');
const SRC_DIR = resolve(PKG_DIR, 'src');

function fileUrl(...parts: string[]): string {
  return pathToFileURL(resolve(SRC_DIR, ...parts)).href;
}

/** Run a real Node subprocess with native type stripping and an optional initial globalThis.URLPattern. */
function runNodeEsm(source: string): string {
  return execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', source], {
    cwd: PKG_DIR,
    encoding: 'utf8',
    timeout: 30_000,
  });
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

interface GraphInfo {
  files: string[];
  bareSpecifiers: string[];
}

/** Walk relative static/dynamic import/export specifiers starting from an entry module. */
function walkModuleGraph(entryFile: string): GraphInfo {
  const seen = new Set<string>();
  const bare = new Set<string>();
  const queue = [resolve(entryFile)];
  const pattern =
    /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1] ?? match[2];
      if (!specifier) continue;
      if (specifier.startsWith('.')) {
        const resolved = resolve(dirname(file), specifier);
        const candidates = [resolved, `${resolved}.ts`, resolve(resolved, 'index.ts')];
        const target = candidates.find(
          (candidate) => existsSync(candidate) && candidate.endsWith('.ts'),
        );
        if (!target) throw new Error(`Unresolved relative TS import ${specifier} from ${file}`);
        queue.push(target);
      } else {
        bare.add(specifier);
      }
    }
  }
  return {
    files: [...seen].map((file) => file.slice(PKG_DIR.length + 1)),
    bareSpecifiers: [...bare],
  };
}

const POLYFILL_MARKERS = [
  'maybeAddPartFromPendingFixedValue',
  'appendToPendingFixedValue',
  'canonicalizeHostname',
  'treatAsIPv6Hostname',
  'canonicalizeProtocol',
] as const;

describe('./client (router-client.ts) exports and browser purity', () => {
  test('exports createRouter, matchRoute, compileRouteMatcher and URLPatternRouter', async () => {
    expect(typeof createRouter).toBe('function');
    expect(typeof matchRoute).toBe('function');
    expect(typeof compileRouteMatcher).toBe('function');
    expect(typeof URLPatternRouter).toBe('function');

    // `./client` intentionally installs no polyfill; bind URLPattern locally for
    // this matching check on Node 22 (which lacks native URLPattern) and restore.
    const originalURLPattern = globalThis.URLPattern;
    if (typeof originalURLPattern !== 'function') {
      const { URLPattern: Polyfill } = await import('urlpattern-polyfill/urlpattern');
      globalThis.URLPattern = Polyfill as unknown as typeof globalThis.URLPattern;
    }
    try {
      const table = new URLPatternRouter([{ id: 'home', path: '/' }]);
      expect(table.match(new URL('https://example.test/'))?.id).toBe('home');
      const routes = [{ path: '/users/:id', tagName: 'user-view' }];
      const compiled = compileRouteMatcher(routes);
      expect(compiled.match('/users/42')?.params).toEqual({ id: '42' });
      expect(matchRoute('/users/42', '', routes)?.params).toEqual({ id: '42' });
    } finally {
      if (typeof originalURLPattern === 'function') {
        globalThis.URLPattern = originalURLPattern;
      } else {
        delete (globalThis as { URLPattern?: unknown }).URLPattern;
      }
    }
  });

  test('client-router import tree has no Hono/Lit/Element/Node/vite/polyfill side-effect imports', () => {
    const graph = walkModuleGraph(resolve(SRC_DIR, 'router-client.ts'));
    expect(graph.files).toContain('src/router-client.ts');
    expect(graph.files).toContain('src/internal/router/client-router.ts');
    expect(graph.files).toContain('src/internal/router/url-pattern-router.ts');

    for (const file of graph.files) {
      expect(file, file).not.toContain('url-pattern-init.ts');
      expect(file, file).not.toContain('http-middleware.ts');
      expect(file, file).not.toContain('src/vite/');
      expect(file, file).not.toMatch(/hono|lit|element|nitro/i);
    }
    for (const specifier of graph.bareSpecifiers) {
      expect(specifier, specifier).not.toMatch(
        /urlpattern-polyfill|^node:|^hono|^lit|@openelement\/(element|compiler)|server-only/,
      );
    }
    // Exact allowlist of external packages reachable from the browser matching/navigation graph.
    expect(graph.bareSpecifiers).toEqual(['@openelement/url-pattern-list']);
  });

  test('Vite browser library build of router-client.ts contains zero URLPattern polyfill code (non-vacuous control)', async () => {
    const clientResult = await build({
      configFile: false,
      logLevel: 'silent',
      root: PKG_DIR,
      build: {
        write: false,
        target: 'es2022',
        lib: { entry: resolve(SRC_DIR, 'router-client.ts'), formats: ['es'], fileName: 'client' },
      },
    });
    const clientChunks = (Array.isArray(clientResult) ? clientResult : [clientResult])
      .flatMap((result) => result.output)
      .filter((item) => item.type === 'chunk');
    expect(clientChunks.length).toBeGreaterThan(0);
    const clientCode = clientChunks.map((chunk) => chunk.code).join('\n');
    const exportedNames = clientChunks.flatMap((chunk) => chunk.exports);
    for (const name of ['createRouter', 'matchRoute', 'compileRouteMatcher', 'URLPatternRouter']) {
      expect(exportedNames, name).toContain(name);
    }
    expect(clientCode).not.toContain('urlpattern-polyfill');
    for (const marker of POLYFILL_MARKERS) {
      expect(clientCode.includes(marker), `client chunk must not contain ${marker}`).toBe(false);
    }

    // Positive control: the exact same Vite pipeline DOES bundle url-pattern-init.ts's polyfill markers
    // when given the polyfill boundary module, proving the absence check above is non-vacuous.
    const controlResult = await build({
      configFile: false,
      logLevel: 'silent',
      root: PKG_DIR,
      build: {
        write: false,
        target: 'es2022',
        lib: {
          entry: resolve(SRC_DIR, 'internal/router/url-pattern-init.ts'),
          formats: ['es'],
          fileName: 'control',
        },
      },
    });
    const controlCode = (Array.isArray(controlResult) ? controlResult : [controlResult])
      .flatMap((result) => result.output)
      .filter((item) => item.type === 'chunk')
      .map((chunk) => chunk.code)
      .join('\n');
    for (const marker of POLYFILL_MARKERS) {
      expect(controlCode.includes(marker), `control chunk must contain ${marker}`).toBe(true);
    }
  });
});

describe('URLPattern polyfill isolation in simulated Node 22.12 (no native URLPattern)', () => {
  test('importing pure url-pattern-router.ts and router-client.ts leaves globalThis.URLPattern untouched', () => {
    const output = runNodeEsm(`
      globalThis.URLPattern = undefined;
      const pure = await import(${JSON.stringify(fileUrl('internal/router/url-pattern-router.ts'))});
      const afterPure = typeof globalThis.URLPattern;
      let threwTypeError = false;
      try {
        new pure.URLPatternRouter([{ path: '/' }]);
      } catch (error) {
        threwTypeError = error instanceof TypeError;
      }
      const client = await import(${JSON.stringify(fileUrl('router-client.ts'))});
      const afterClient = typeof globalThis.URLPattern;
      console.log(JSON.stringify({
        afterPure,
        threwTypeError,
        afterClient,
        clientExports: Object.keys(client).sort(),
      }));
    `);
    const result = JSON.parse(output.trim()) as Record<string, unknown>;
    expect(result.afterPure).toBe('undefined');
    expect(result.threwTypeError).toBe(true);
    expect(result.afterClient).toBe('undefined');
    expect(result.clientExports).toEqual([
      'URLPatternRouter',
      'compileRouteMatcher',
      'createRouter',
      'matchRoute',
    ]);
  });

  test('importing ./http installs URLPattern polyfill only when missing, and routes match through it', () => {
    const output = runNodeEsm(`
      globalThis.URLPattern = undefined;
      const http = await import(${JSON.stringify(fileUrl('http.ts'))});
      const installedType = typeof globalThis.URLPattern;
      const table = new http.URLPatternRouter([
        { id: 'new', path: '/products/new' },
        { id: 'item', path: '/products/:id' },
      ]);
      const literalId = table.match(new URL('https://example.test/products/new'))?.id;
      const paramMatch = table.match(new URL('https://example.test/products/a%20b'));
      const mw = http.createRouteMiddleware([
        { path: '/api/items', handlers: { POST: (_req, ctx) => Response.json({ id: ctx.params.id ?? null, ok: true }) } },
      ]);
      const okRes = await mw(
        new Request('https://example.test/api/items', { method: 'POST', headers: { origin: 'https://example.test' } }),
        async () => new Response('next'),
      );
      const csrfRes = await mw(
        new Request('https://example.test/api/items', { method: 'POST', headers: { origin: 'https://evil.test' } }),
        async () => new Response('next'),
      );
      console.log(JSON.stringify({
        installedType,
        literalId,
        params: paramMatch?.params,
        httpExports: Object.keys(http).sort(),
        okStatus: okRes.status,
        okBody: await okRes.json(),
        csrfStatus: csrfRes.status,
        csrfType: csrfRes.headers.get('content-type'),
      }));
    `);
    const result = JSON.parse(output.trim()) as Record<string, unknown>;
    expect(result.installedType).toBe('function');
    expect(result.literalId).toBe('new');
    expect(result.params).toEqual({ id: 'a b' });
    expect(result.httpExports).toEqual([
      'URLPatternRouter',
      'createRouteMiddleware',
      'normalizeRoutePatternForURLPattern',
    ]);
    expect(result.okStatus).toBe(200);
    expect(result.okBody).toEqual({ id: null, ok: true });
    expect(result.csrfStatus).toBe(403);
    expect(result.csrfType).toBe('application/problem+json');
  });

  test('url-pattern-init.ts never overwrites an existing native globalThis.URLPattern', () => {
    const output = runNodeEsm(`
      const nativePattern = globalThis.URLPattern ?? class StubURLPattern {};
      globalThis.URLPattern = nativePattern;
      const http = await import(${JSON.stringify(fileUrl('http.ts'))});
      console.log(JSON.stringify({ same: globalThis.URLPattern === nativePattern, routerIsClass: typeof http.URLPatternRouter === 'function' }));
    `);
    expect(JSON.parse(output.trim())).toEqual({ same: true, routerIsClass: true });
  });
});
