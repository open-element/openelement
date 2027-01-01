/**
 * @openelement/router - static-serve.ts tests (#732)
 *
 * Pins the shared MIME table, static candidate rules, traversal guard, and the
 * private `dist/server` boundary (S-01) so cli/start.ts and the request-time
 * fixture server cannot drift apart again.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { join } from 'node:path';
import { publicFileDigest } from '../src/vite/internal/publish-manifest.ts';
import {
  contentTypeFor,
  dispatchRequest,
  isMalformedUrlError,
  isPrivateArtifactRequest,
  staticFileCandidates,
  tryErrorDocument,
  tryStatic,
} from '../src/vite/internal/static-serve.ts';

test('dispatchRequest shares mutating and styled-fallback production semantics (#1100)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  const seen: string[] = [];
  try {
    await writeFile(join(root, 'index.html'), '<h1>static home</h1>');
    const serverMod = {
      isRequestTimePath: (pathname: string) => pathname === '/live',
      default: (request: Request) => {
        seen.push(`${request.method} ${new URL(request.url).pathname}`);
        if (new URL(request.url).pathname === '/missing') {
          return Promise.resolve(
            new Response('<h1>styled not found</h1>', {
              status: 404,
              statusText: 'Styled Not Found',
              headers: { 'content-type': 'text/html; charset=utf-8' },
            }),
          );
        }
        return Promise.resolve(
          new Response('request-time', { status: request.method === 'PUT' ? 405 : 200 }),
        );
      },
    };

    const home = await dispatchRequest(new Request('http://example.test/'), {
      distDir: root,
      serverMod,
    });
    expect(await home.text()).toEqual('<h1>static home</h1>');

    const mutation = await dispatchRequest(
      new Request('http://example.test/form', { method: 'PUT', body: 'x=1' }),
      { distDir: root, serverMod },
    );
    expect(mutation.status).toEqual(405);

    const missing = await dispatchRequest(new Request('http://example.test/missing'), {
      distDir: root,
      serverMod,
    });
    expect(missing.status).toEqual(404);
    expect(missing.statusText).toEqual('Styled Not Found');
    expect(await missing.text()).toContain('styled not found');
    expect(seen).toEqual(['PUT /form', 'GET /missing']);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest under a non-root httpApp base forwards a POST body', async () => {
  const seen: string[] = [];
  const serverMod = {
    openElementHttpBase: '/sub/',
    default: async (request: Request) => {
      seen.push(`${request.method} ${new URL(request.url).pathname} ${await request.text()}`);
      return new Response('ok');
    },
  };
  const response = await dispatchRequest(
    new Request('http://example.test/sub/action?keep=1', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'name=value',
    }),
    { distDir: '/nonexistent-dist', serverMod },
  );
  expect(response.status).toEqual(200);
  expect(await response.text()).toEqual('ok');
  expect(seen).toEqual(['POST /action name=value']);
});

test('dispatchRequest answers malformed percent-encoding with 400 on every path (M-R7)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  let serverCalls = 0;
  try {
    await writeFile(join(root, 'index.html'), '<h1>static home</h1>');
    const serverMod = {
      // '/item/%zz' is admitted: without the edge check it would reach the
      // server with raw params. Parity demands the same 400 the static
      // layer answers for non-admitted paths.
      isRequestTimePath: (pathname: string) => pathname === '/item/%zz',
      default: () => {
        serverCalls++;
        return Promise.resolve(new Response('request-time'));
      },
    };
    const admitted = await dispatchRequest(new Request('http://example.test/item/%zz'), {
      distDir: root,
      serverMod,
    });
    expect(admitted.status).toEqual(400);
    expect(await admitted.text()).toEqual('Bad Request');
    const staticSide = await dispatchRequest(new Request('http://example.test/%zz'), {
      distDir: root,
      serverMod,
    });
    expect(staticSide.status).toEqual(400);
    expect(serverCalls).toEqual(0);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('static responses carry the documented headers and pure-static 405 carries only Allow', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>static home</h1>');
    const home = await dispatchRequest(new Request('http://example.test/'), { distDir: root });
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toContain('text/html');
    expect(home.headers.get('cache-control')).toBeTruthy();
    expect(home.headers.get('x-content-type-options')).toBe('nosniff');
    expect(home.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

    const mutation = await dispatchRequest(
      new Request('http://example.test/', { method: 'POST', body: 'x=1' }),
      { distDir: root },
    );
    expect(mutation.status).toBe(405);
    expect(mutation.headers.get('allow')).toBe('GET, HEAD');
    expect(mutation.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
    expect(mutation.headers.get('x-content-type-options')).toBeNull();
    expect(mutation.headers.get('referrer-policy')).toBeNull();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('contentTypeFor uses the maintained mime database (#732)', () => {
  expect(contentTypeFor('/d/index.html')).toEqual('text/html; charset=UTF-8');
  expect(contentTypeFor('/d/app.js')).toEqual('text/javascript; charset=UTF-8');
  // Added to close the drift: start.ts lacked these three.
  expect(contentTypeFor('/d/app.mjs')).toEqual('text/javascript; charset=UTF-8');
  expect(contentTypeFor('/d/favicon.ico')).toEqual('image/vnd.microsoft.icon');
  expect(contentTypeFor('/d/sitemap.xml')).toEqual('application/xml');
  expect(contentTypeFor('/d/unknown.bin')).toEqual('application/octet-stream');
});

test('staticFileCandidates: exact, /index.html, then .html', () => {
  expect(staticFileCandidates('/')).toEqual(['index.html', 'index.html/index.html']);
  expect(staticFileCandidates('/about')).toEqual(['about', 'about/index.html', 'about.html']);
  expect(staticFileCandidates('/about/')).toEqual(['about/', 'about/index.html']);
  expect(staticFileCandidates('/a.html')).toEqual(['a.html', 'a.html/index.html']);
  expect(staticFileCandidates('/x y')).toEqual(['x y', 'x y/index.html', 'x y.html']);
});

test('staticFileCandidates: a long slash run stays linear (CodeQL js/polynomial-redos)', () => {
  // `/\/+$/` retried at every slash in this run and took seconds; the linear
  // trailing-slash scan keeps the same candidates without quadratic work.
  const run = '/'.repeat(80_000);
  const rel = `a${run}/leaf`;
  const started = performance.now();
  expect(staticFileCandidates(`/${rel}`)).toEqual([rel, `${rel}/index.html`, `${rel}.html`]);
  expect(performance.now() - started).toBeLessThan(1_500);
  expect(staticFileCandidates(`/a${run}`)).toEqual([`a${run}`, 'a/index.html']);
});

test('tryStatic serves files and refuses path escape', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await mkdir(join(root, 'about'));
    await writeFile(join(root, 'about', 'index.html'), '<h1>about</h1>');
    await writeFile(join(root, 'contact.html'), '<h1>contact</h1>');
    await writeFile(join(root, 'feed.xml'), '<rss/>');

    const home = tryStatic(root, '/');
    expect(home).toBeTruthy();
    expect(await home.text()).toEqual('<h1>home</h1>');

    const about = tryStatic(root, '/about');
    expect(about).toBeTruthy();
    expect(await about.text()).toEqual('<h1>about</h1>');

    const contact = tryStatic(root, '/contact');
    expect(contact).toBeTruthy();
    expect(await contact.text()).toEqual('<h1>contact</h1>');

    const feed = tryStatic(root, '/feed.xml');
    expect(feed).toBeTruthy();
    expect(feed.headers.get('content-type')).toEqual('application/xml');

    expect(tryStatic(root, '/missing')).toEqual(null);
    // Path escape outside the static root must never be served.
    expect(tryStatic(root, '/../secret.txt')).toEqual(null);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic serves the error document with the 404 status it denotes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'zh'));
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await writeFile(join(root, '404.html'), '<h1>not found</h1>');
    await writeFile(join(root, 'zh', '404.html'), '<h1>未找到</h1>');

    // The document is the not-found answer by definition, whichever URL form
    // reaches it: the exact file, or the clean-URL twin the candidate rules
    // resolve to the same bytes. It must never answer 200, or a cache or
    // crawler records the error document as real content.
    for (const pathname of ['/404.html', '/404', '/zh/404.html', '/zh/404']) {
      const response = tryStatic(root, pathname);
      expect(response, `${pathname} resolves to the error document`).toBeTruthy();
      expect(response!.status, `${pathname} status`).toEqual(404);
      expect(response!.headers.get('content-type')).toEqual('text/html; charset=UTF-8');
    }
    expect(await tryStatic(root, '/404.html')!.text()).toEqual('<h1>not found</h1>');
    expect(await tryStatic(root, '/zh/404')!.text()).toEqual('<h1>未找到</h1>');

    // Ordinary pages keep the 200 contract.
    expect(tryStatic(root, '/')!.status).toEqual(200);
  } finally {
    await rm(root, { recursive: true });
  }
});

test("tryErrorDocument: the request's first-segment document wins, else the root one", async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, '404.html'), '<h1>root error</h1>');
    await mkdir(join(root, 'zh'));
    await writeFile(join(root, 'zh', '404.html'), '<h1>zh error</h1>');
    await mkdir(join(root, 'guide'));
    await writeFile(join(root, 'guide', '404.html'), '<h1>guide error</h1>');
    // A document two levels down exists but is NOT a site error document.
    await mkdir(join(root, 'deep'));
    await mkdir(join(root, 'deep', 'nested'));
    await writeFile(join(root, 'deep', 'nested', '404.html'), '<h1>deeper decoy</h1>');

    const root404 = tryErrorDocument(root, '/no-such-page');
    expect(root404!.status).toEqual(404);
    expect(await root404!.text()).toEqual('<h1>root error</h1>');

    // The locale convention the SSG emits: dist/<locale>/404.html. It covers
    // misses under the locale AND the locale directory itself.
    const zh404 = tryErrorDocument(root, '/zh/no-such-page');
    expect(zh404!.status).toEqual(404);
    expect(await zh404!.text()).toEqual('<h1>zh error</h1>');
    expect(await tryErrorDocument(root, '/zh/')!.text()).toEqual('<h1>zh error</h1>');

    // The first segment's own document.
    expect(await tryErrorDocument(root, '/guide/no-such-page')!.text()).toEqual(
      '<h1>guide error</h1>',
    );
    // A miss deeper under the same first segment still resolves through that
    // first segment, never through a document nested below it.
    expect(await tryErrorDocument(root, '/guide/deep/no-such-page')!.text()).toEqual(
      '<h1>guide error</h1>',
    );
    // `deep/nested/404.html` is two levels deep: not consulted (the answer
    // comes from the root document, since `deep/404.html` does not exist).
    expect(await tryErrorDocument(root, '/deep/nested/no-such-page')!.text()).toEqual(
      '<h1>root error</h1>',
    );
    // A single-segment miss whose segment carries no document falls back.
    expect(await tryErrorDocument(root, '/deep/')!.text()).toEqual('<h1>root error</h1>');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryErrorDocument returns null when the build shipped no error document', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    expect(tryErrorDocument(root, '/no-such-page')).toEqual(null);
    // A locale-prefixed miss with only the root document falls back to it.
    await writeFile(join(root, '404.html'), '<h1>root error</h1>');
    expect(await tryErrorDocument(root, '/zh/no-such-page')!.text()).toEqual('<h1>root error</h1>');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryErrorDocument never forwards a non-document response', async () => {
  // tryStatic answers malformed percent-encoding with a 400. That is not an
  // error document: a malformed first segment must be skipped (the root
  // document still answers), and with no document on disk the miss stays null
  // rather than surfacing the inner 400 as the caller's answer.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  const bare = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, '404.html'), '<h1>root error</h1>');
    const malformed = tryErrorDocument(root, '/%zz/no-such-page');
    expect(malformed).toBeTruthy();
    expect(malformed!.status).toEqual(404);
    expect(await malformed!.text()).toEqual('<h1>root error</h1>');

    expect(tryErrorDocument(bare, '/%zz/no-such-page')).toEqual(null);
  } finally {
    await rm(root, { recursive: true });
    await rm(bare, { recursive: true });
  }
});

test('dispatchRequest: a pure-static miss answers the error document (#KR-7)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await writeFile(join(root, '404.html'), '<h1>styled not found</h1>');

    const missing = await dispatchRequest(new Request('http://example.test/no-such-page'), {
      distDir: root,
      serverMod: null,
    });
    expect(missing.status).toEqual(404);
    expect(await missing.text()).toEqual('<h1>styled not found</h1>');
    expect(missing.headers.get('content-type')).toEqual('text/html; charset=UTF-8');

    // Direct access to the document keeps the same 404 status.
    const direct = await dispatchRequest(new Request('http://example.test/404.html'), {
      distDir: root,
      serverMod: null,
    });
    expect(direct.status).toEqual(404);

    // A build with no error document keeps the bare response.
    const bare = await mkdtemp(join(tmpdir(), 'oe-'));
    try {
      await writeFile(join(bare, 'index.html'), '<h1>home</h1>');
      const bare404 = await dispatchRequest(new Request('http://example.test/no-such-page'), {
        distDir: bare,
        serverMod: null,
      });
      expect(bare404.status).toEqual(404);
      expect(await bare404.text()).toEqual('Not Found');
    } finally {
      await rm(bare, { recursive: true });
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest: a dynamic server owns its own miss, the static document never shadows it', async () => {
  // A build with dist/server answers unmatched GETs from the server (the
  // starter's dynamic 404). The static error document is a pure-static
  // fallback only: it must not pre-empt the server's answer.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await writeFile(join(root, '404.html'), '<h1>static error</h1>');
    const serverMod = {
      isRequestTimePath: () => false,
      default: () =>
        Promise.resolve(
          new Response('<h1>dynamic not found</h1>', {
            status: 404,
            statusText: 'Dynamic Not Found',
          }),
        ),
    };

    const missing = await dispatchRequest(new Request('http://example.test/no-such-page'), {
      distDir: root,
      serverMod,
    });
    expect(missing.status).toEqual(404);
    expect(missing.statusText).toEqual('Dynamic Not Found');
    expect(await missing.text()).toEqual('<h1>dynamic not found</h1>');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest: HEAD carries the error document status without a body', async () => {
  // The node:http adapter (node-http.ts sendResponse) writes the status and
  // drops the body for HEAD; this pins the handler side of the same contract
  // so the error document's status is the one HEAD reports.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await writeFile(join(root, '404.html'), '<h1>styled not found</h1>');

    const head = await dispatchRequest(
      new Request('http://example.test/no-such-page', { method: 'HEAD' }),
      { distDir: root, serverMod: null },
    );
    expect(head.status).toEqual(404);
    expect(await head.text()).toEqual('<h1>styled not found</h1>');

    // Mutating methods keep their defined 405 shape, document or not.
    const post = await dispatchRequest(
      new Request('http://example.test/no-such-page', { method: 'POST', body: 'x=1' }),
      { distDir: root, serverMod: null },
    );
    expect(post.status).toEqual(405);
    expect(await post.text()).toEqual('Method Not Allowed');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic refuses symlink escape but allows in-root symlinks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  const outside = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await writeFile(join(outside, 'secret.txt'), 'TOP-SECRET');
    await writeFile(join(root, 'real.html'), '<h1>real</h1>');
    await symlink(join(outside, 'secret.txt'), join(root, 'leak.txt'));
    await symlink(join(root, 'real.html'), join(root, 'linked.html'));

    // A symlink resolving outside the static root must never be served.
    expect(tryStatic(root, '/leak.txt')).toEqual(null);
    // A symlink resolving back inside the root is ordinary static content.
    const linked = tryStatic(root, '/linked.html');
    expect(linked).toBeTruthy();
    expect(await linked.text()).toEqual('<h1>real</h1>');
  } finally {
    await rm(root, { recursive: true });
    await rm(outside, { recursive: true });
  }
});

test('tryStatic treats a directory at a candidate path as a miss (#1281, CodeQL file-system-race)', async () => {
  // The candidate check is read-and-fallback instead of existsSync/statSync
  // guard-then-read (check-then-act TOCTOU): a directory named like a file
  // candidate must fall through exactly like a missing file.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'dir.html'));
    await writeFile(join(root, 'real.html'), '<h1>real</h1>');
    expect(tryStatic(root, '/dir.html')).toEqual(null);
    const real = tryStatic(root, '/real.html');
    expect(real).toBeTruthy();
    expect(await real.text()).toEqual('<h1>real</h1>');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('malformed percent-encoding is a defined 400, never a crash (#823)', async () => {
  // decodeURIComponent throws URIError on input like /%zz; the serving layer
  // converts it to a 400 so `start` and the fixture server stay alive.
  const err = assertThrowsIncludes(() => staticFileCandidates('/%zz'), URIError);
  expect(isMalformedUrlError(err)).toBeTruthy();
  expect(!isMalformedUrlError(new Error('nope'))).toBeTruthy();

  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    const response = tryStatic(root, '/%zz');
    expect(response).toBeTruthy();
    expect(response.status).toEqual(400);
    expect(await response.text()).toEqual('Bad Request');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic cache-control: content-hashed assets immutable, HTML rechecked on deploy (#1039)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    // The content-addressed namespace is the CLIENT build's output, which is
    // where Vite's outDir puts it. A top-level `assets/` is the user's own
    // `public/assets/` copied verbatim, and is covered by the rows below.
    await mkdir(join(root, 'client', 'assets'), { recursive: true });
    await mkdir(join(root, 'client', 'islands'), { recursive: true });
    await writeFile(join(root, 'client', 'assets', 'index-Dq2gH8fM.js'), 'console.log(1)');
    await writeFile(join(root, 'client', 'islands', 'island-open-button-Byhs7ngY.js'), 'export {}');
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    await writeFile(join(root, 'favicon.ico'), 'ico');

    const asset = tryStatic(root, '/client/assets/index-Dq2gH8fM.js');
    expect(asset).toBeTruthy();
    expect(asset.headers.get('cache-control')).toEqual('public, max-age=31536000, immutable');

    // A hashed ISLAND chunk is content-addressed too. It used to revalidate
    // because the matcher only looked under a top-level `assets/`.
    const island = tryStatic(root, '/client/islands/island-open-button-Byhs7ngY.js');
    expect(island).toBeTruthy();
    expect(island.headers.get('cache-control')).toEqual('public, max-age=31536000, immutable');

    // The style-asset protocol's bare content address (alpha15 S lane,
    // S-C2/S-14): an emitted sheet is named `<12-hex>.css` in the same
    // namespace, and it is a content-addressed resource like any other — a
    // duplicate request (a client adapter's synchronous sheet creation can
    // coincide with the declared link's parse) must be a cache hit, not a
    // revalidation.
    await writeFile(join(root, 'client', 'assets', 'd94222edbb02.css'), ':host{display:block}');
    const sheet = tryStatic(root, '/client/assets/d94222edbb02.css');
    expect(sheet).toBeTruthy();
    expect(sheet.headers.get('cache-control')).toEqual('public, max-age=31536000, immutable');

    // A short, human-named asset is NOT a content address: it must revalidate.
    await writeFile(join(root, 'client', 'assets', 'admin.css'), 'body{}');
    const named = tryStatic(root, '/client/assets/admin.css');
    expect(named).toBeTruthy();
    expect(named.headers.get('cache-control')).toEqual('no-cache');

    const html = tryStatic(root, '/');
    expect(html).toBeTruthy();
    expect(html.headers.get('cache-control')).toEqual('no-cache');

    // Unhashed static files fall back to no-cache: the same URL can serve
    // different bytes after a redeploy, so caches must revalidate.
    const icon = tryStatic(root, '/favicon.ico');
    expect(icon).toBeTruthy();
    expect(icon.headers.get('cache-control')).toEqual('no-cache');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic cache-control: a public asset with a long hyphenated name revalidates', async () => {
  // `public/` is copied to the output verbatim, `public/assets/` included, so a
  // file name there is one a PERSON wrote. Keying the immutable decision on a
  // top-level `assets/` read `-inverted` — eight letters of the allowed
  // alphabet — as a content hash and shipped a public brand asset with a
  // one-year `immutable` directive. A deploy that replaced that file under the
  // same URL would then have left every client on the old bytes until the cache
  // expired.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'assets'));
    for (const name of [
      'open-favicon-inverted.svg',
      'brand-background.svg',
      'my-long-descriptive-name.svg',
      'og-image.jpg',
    ]) {
      await writeFile(join(root, 'assets', name), 'x');
      const served = tryStatic(root, `/assets/${name}`);
      expect(served, name).toBeTruthy();
      expect(served!.headers.get('cache-control'), name).toEqual('no-cache');
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic cache-control: a same-URL public asset update is revalidated', async () => {
  // The point of the row above, end to end: the bytes at the SAME URL change
  // across a "deploy", so the answer must not be an immutable cache hit.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'assets', 'brand-background.svg'), 'first');
    const before = tryStatic(root, '/assets/brand-background.svg')!;
    expect(await before.text()).toBe('first');
    expect(before.headers.get('cache-control')).toEqual('no-cache');

    await writeFile(join(root, 'assets', 'brand-background.svg'), 'second');
    const after = tryStatic(root, '/assets/brand-background.svg')!;
    expect(await after.text(), 'the redeploy is what the same URL now serves').toBe('second');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic cache-control: unhashed framework client runtime revalidates', async () => {
  // The framework-owned /client/islands/client.js is not content-hashed;
  // without an explicit header its cache semantics were undefined.
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'client', 'islands'), { recursive: true });
    await writeFile(join(root, 'client', 'islands', 'client.js'), 'export {}');

    const client = tryStatic(root, '/client/islands/client.js');
    expect(client).toBeTruthy();
    expect(client.headers.get('cache-control')).toEqual('no-cache');
    expect(client.headers.get('content-type')).toEqual('text/javascript; charset=UTF-8');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest: pure-static (serverMod=null) answers mutating methods 405', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    await mkdir(join(root, 'about'));
    await writeFile(join(root, 'about', 'index.html'), '<h1>about</h1>');

    for (const method of ['POST', 'PUT']) {
      const response = await dispatchRequest(
        new Request('http://example.test/about', { method, body: 'x=1' }),
        { distDir: root, serverMod: null },
      );
      expect(response.status, `${method} /about status`).toEqual(405);
      expect(response.headers.get('allow'), `${method} /about Allow`).toEqual('GET, HEAD');
      expect(await response.text()).toEqual('Method Not Allowed');
    }

    // GET/HEAD keep the pure-static page contract.
    const get = await dispatchRequest(new Request('http://example.test/about'), {
      distDir: root,
      serverMod: null,
    });
    expect(get.status).toEqual(200);
    expect(await get.text()).toEqual('<h1>about</h1>');
    const head = await dispatchRequest(
      new Request('http://example.test/about', { method: 'HEAD' }),
      { distDir: root, serverMod: null },
    );
    expect(head.status).toEqual(200);
  } finally {
    await rm(root, { recursive: true });
  }
});
/**
 * A generated-looking output tree: the public files a build ships plus the
 * real request-time artifacts the build emits into `dist/server/`, and two
 * in-root symlinks — one whose public-looking name canonicalizes into the
 * private tree, one ordinary alias that must keep serving.
 */
async function makePrivateArtifactDist(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-private-'));
  await mkdir(join(root, 'server'), { recursive: true });
  await mkdir(join(root, 'about'), { recursive: true });
  await mkdir(join(root, 'client', 'assets'), { recursive: true });
  await writeFile(join(root, 'index.html'), '<h1>home</h1>');
  await writeFile(join(root, 'about', 'index.html'), '<h1>about</h1>');
  await writeFile(join(root, '404.html'), '<h1>styled not found</h1>');
  await writeFile(join(root, 'client', 'assets', 'index-Dq2gH8fM.js'), 'console.log(1)');
  await writeFile(
    join(root, 'server', 'index.js'),
    '// Generated by openElement build — request-time server entry.\n' +
      'export default async function () { return new Response("PRIVATE_SERVER_INDEX"); }\n',
  );
  await writeFile(join(root, 'server', 'entry.js'), 'export const PRIVATE_SSR_BUNDLE = true;\n');
  await writeFile(join(root, 'server', 'server-manifest.json'), '{"routes":[]}');
  await symlink(join(root, 'server', 'index.js'), join(root, 'leaked.js'));
  await symlink(join(root, 'index.html'), join(root, 'alias.html'));
  return root;
}

/**
 * Every spelling that must reach the private namespace: the plain path, the
 * directory and its trailing slash, a query, case variants, percent-encoded
 * segments (letters and an encoded slash), doubled slashes, interior and
 * encoded `..`, and an in-root symlink whose canonical target is private.
 */
const PRIVATE_ARTIFACT_PATHS = [
  '/server',
  '/server/',
  '/server/index.js',
  '/server/entry.js',
  '/server/server-manifest.json',
  '/server/index.js?cache=1',
  '/Server/index.js',
  '/SERVER',
  '/%73erver/index.js',
  '/%53erver/index.js',
  '/server%2Findex.js',
  '//server/index.js',
  '/foo/../server/index.js',
  '/foo/./../server/entry.js',
  '/%2e%2e/server/index.js',
  '/server/../server/index.js',
  '/leaked.js',
] as const;

/** Public paths the same tree must keep serving, private rule or not. */
const PUBLIC_ARTIFACT_PATHS = [
  '/',
  '/about',
  '/about/',
  '/index.html',
  '/404.html',
  '/alias.html',
  '/client/assets/index-Dq2gH8fM.js',
  '/missing',
  '/serverish/page',
  '/foo/../index.html',
] as const;

test('isPrivateArtifactRequest: decode -> normalize -> realpath decides the namespace (S-01)', async () => {
  const root = await makePrivateArtifactDist();
  try {
    for (const pathname of PRIVATE_ARTIFACT_PATHS) {
      expect(isPrivateArtifactRequest(root, pathname), pathname).toBe(true);
    }
    for (const pathname of PUBLIC_ARTIFACT_PATHS) {
      expect(isPrivateArtifactRequest(root, pathname), pathname).toBe(false);
    }
    // Malformed percent-encoding is the candidate rules' 400, not a namespace
    // answer: an undecodable path cannot be shown to name the namespace.
    expect(isPrivateArtifactRequest(root, '/%zz')).toBe(false);
    // A tree with no dist/server has nothing to canonicalize into; the name
    // rule still refuses the reserved segment.
    const bare = await mkdtemp(join(tmpdir(), 'oe-bare-'));
    try {
      await writeFile(join(bare, 'index.html'), '<h1>bare</h1>');
      expect(isPrivateArtifactRequest(bare, '/server/index.js')).toBe(true);
      expect(isPrivateArtifactRequest(bare, '/index.html')).toBe(false);
    } finally {
      await rm(bare, { recursive: true });
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('tryStatic refuses the private namespace and keeps serving public output (S-01)', async () => {
  const root = await makePrivateArtifactDist();
  try {
    // Refusal is a miss: no candidate is read, so no artifact byte can surface.
    for (const pathname of PRIVATE_ARTIFACT_PATHS) {
      expect(tryStatic(root, pathname), pathname).toEqual(null);
    }
    // Normal static output is untouched: pages, directory/index candidates,
    // content-hashed assets, the error document, and an in-root symlink whose
    // target is public.
    expect(await tryStatic(root, '/')!.text()).toEqual('<h1>home</h1>');
    expect(await tryStatic(root, '/about')!.text()).toEqual('<h1>about</h1>');
    expect(await tryStatic(root, '/about/')!.text()).toEqual('<h1>about</h1>');
    expect(await tryStatic(root, '/alias.html')!.text()).toEqual('<h1>home</h1>');
    const asset = tryStatic(root, '/client/assets/index-Dq2gH8fM.js')!;
    expect(asset.status).toEqual(200);
    expect(asset.headers.get('cache-control')).toEqual('public, max-age=31536000, immutable');
    const errorDocument = tryStatic(root, '/404.html')!;
    expect(errorDocument.status).toEqual(404);
    expect(await errorDocument.text()).toEqual('<h1>styled not found</h1>');
    // An ordinary miss stays a miss (the error-document answer belongs to the
    // dispatch, not to this function).
    expect(tryStatic(root, '/no-such-page')).toEqual(null);
    expect(tryErrorDocument(root, '/no-such-page')!.status).toEqual(404);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest answers 404 for the private namespace on GET and HEAD (S-01)', async () => {
  const root = await makePrivateArtifactDist();
  try {
    for (const pathname of PRIVATE_ARTIFACT_PATHS) {
      const get = await dispatchRequest(new Request(`http://example.test${pathname}`), {
        distDir: root,
        serverMod: null,
      });
      expect(get.status, `GET ${pathname}`).toEqual(404);
      const body = await get.text();
      expect(body, `GET ${pathname} never leaks the artifact`).not.toContain(
        'PRIVATE_SERVER_INDEX',
      );
      expect(body, `GET ${pathname} never leaks the SSR bundle`).not.toContain(
        'PRIVATE_SSR_BUNDLE',
      );
      const head = await dispatchRequest(
        new Request(`http://example.test${pathname}`, { method: 'HEAD' }),
        { distDir: root, serverMod: null },
      );
      expect(head.status, `HEAD ${pathname}`).toEqual(404);
    }
    // The public contracts this row must not disturb.
    const home = await dispatchRequest(new Request('http://example.test/'), {
      distDir: root,
      serverMod: null,
    });
    expect(home.status).toEqual(200);
    expect(await home.text()).toEqual('<h1>home</h1>');
    const missing = await dispatchRequest(new Request('http://example.test/no-such-page'), {
      distDir: root,
      serverMod: null,
    });
    expect(missing.status).toEqual(404);
    expect(await missing.text()).toEqual('<h1>styled not found</h1>');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('dispatchRequest: a request-time server can never resurrect the private namespace (S-01)', async () => {
  const root = await makePrivateArtifactDist();
  const seen: string[] = [];
  try {
    // This fake server answers 200 to everything it is handed; a private path
    // reaching it would therefore answer 200, so the assertions below prove
    // the decision is the shared static boundary's, not the handler's.
    const serverMod = {
      isRequestTimePath: (pathname: string) => pathname === '/panel-dynamic',
      default: (request: Request) => {
        const { pathname } = new URL(request.url);
        seen.push(pathname);
        return Promise.resolve(new Response(`request-time:${pathname}`));
      },
    };

    // A declared request-time route keeps its precedence and still reaches the
    // server (dynamic routes are not collateral of the private rule).
    const dynamic = await dispatchRequest(new Request('http://example.test/panel-dynamic'), {
      distDir: root,
      serverMod,
    });
    expect(dynamic.status).toEqual(200);
    expect(await dynamic.text()).toEqual('request-time:/panel-dynamic');

    for (const pathname of PRIVATE_ARTIFACT_PATHS) {
      const get = await dispatchRequest(new Request(`http://example.test${pathname}`), {
        distDir: root,
        serverMod,
      });
      expect(get.status, `GET ${pathname}`).toEqual(404);
      const head = await dispatchRequest(
        new Request(`http://example.test${pathname}`, { method: 'HEAD' }),
        { distDir: root, serverMod },
      );
      expect(head.status, `HEAD ${pathname}`).toEqual(404);
    }

    // The handler saw exactly its own admitted route: no private request was
    // forwarded to user code at all.
    expect(seen).toEqual(['/panel-dynamic']);
  } finally {
    await rm(root, { recursive: true });
  }
});

test.each([false, true])(
  'dynamic misses see file changes and private aliases immediately (manifest %s)',
  async (sealed) => {
    const root = await makePrivateArtifactDist();
    try {
      const publicFiles = new Map(
        Object.entries({ edit: 'exact', 'edit.html': 'static' }).map(([path, text]) => {
          const sha256 = publicFileDigest(Buffer.from(text));
          return [path, { path, size: text.length, sha256, cacheControl: 'no-cache' }] as const;
        }),
      );
      let calls = 0;
      const get = (path: string, method = 'GET') =>
        dispatchRequest(new Request('http://example.test' + path, { method }), {
          distDir: root,
          ...(sealed ? { publicFiles } : {}),
          serverMod: {
            default: () => {
              calls++;
              return Promise.resolve(new Response('dynamic'));
            },
          },
        });
      expect(await (await get('/edit')).text()).toBe('dynamic');
      await writeFile(join(root, 'edit.html'), 'static');
      expect(await (await get('/edit')).text()).toBe('static');
      await writeFile(join(root, 'edit'), 'exact');
      expect(await (await get('/edit')).text()).toBe('exact');
      await rm(join(root, 'edit.html'));
      await symlink(join(root, 'server', 'index.js'), join(root, 'edit.html'));
      expect((await get('/edit')).status).toBe(404);
      expect((await get('/%65dit', 'HEAD')).status).toBe(404);
      expect((await get('/%73erver/missing')).status).toBe(404);
      expect((await get('/%zz')).status).toBe(400);
      expect(calls).toBe(1);
      await rm(join(root, 'edit.html'));
      await rm(join(root, 'edit'));
      expect(await (await get('/edit')).text()).toBe('dynamic');
      expect(calls).toBe(2);
      await writeFile(join(root, 'edit.html'), 'mutate');
      expect(await (await get('/edit')).text()).toBe(sealed ? 'dynamic' : 'mutate');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

test('root cache still refuses a private namespace that appears after the root was resolved', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-late-private-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    // Prime the per-root cache while dist/server does not exist yet.
    expect(await tryStatic(root, '/')!.text()).toEqual('<h1>home</h1>');
    expect(tryStatic(root, '/leaked.js')).toEqual(null);

    await mkdir(join(root, 'server'));
    await writeFile(join(root, 'server', 'index.js'), 'PRIVATE_SERVER_INDEX');
    await symlink(join(root, 'server', 'index.js'), join(root, 'leaked.js'));

    expect(tryStatic(root, '/leaked.js')).toEqual(null);
    expect(isPrivateArtifactRequest(root, '/leaked.js')).toBe(true);
    expect(await tryStatic(root, '/')!.text()).toEqual('<h1>home</h1>');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('dispatchRequest HEAD without publicFiles keeps headers and pulls the file body on demand', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-head-lazy-'));
  try {
    await writeFile(join(root, 'index.html'), '<h1>home</h1>');
    const head = await dispatchRequest(new Request('http://example.test/', { method: 'HEAD' }), {
      distDir: root,
      serverMod: null,
    });
    expect(head.status).toEqual(200);
    expect(head.headers.get('content-type')).toEqual('text/html; charset=UTF-8');
    expect(head.headers.get('cache-control')).toEqual('no-cache');
    expect(await head.text()).toEqual('<h1>home</h1>');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('dispatchRequest HEAD still verifies publicFiles digests before serving', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-head-digest-'));
  try {
    const good = '<h1>verified</h1>';
    const publicFiles = new Map([
      [
        'index.html',
        {
          path: 'index.html',
          size: good.length,
          sha256: publicFileDigest(Buffer.from(good)),
          cacheControl: 'no-cache',
        },
      ],
    ]);
    await writeFile(join(root, 'index.html'), 'tampered');
    const rejected = await dispatchRequest(
      new Request('http://example.test/', { method: 'HEAD' }),
      { distDir: root, publicFiles, serverMod: null },
    );
    expect(rejected.status).toEqual(404);
    expect(await rejected.text()).toEqual('Not Found');

    await writeFile(join(root, 'index.html'), good);
    const head = await dispatchRequest(new Request('http://example.test/', { method: 'HEAD' }), {
      distDir: root,
      publicFiles,
      serverMod: null,
    });
    expect(head.status).toEqual(200);
    expect(head.headers.get('content-type')).toEqual('text/html; charset=UTF-8');
    expect(await head.text()).toEqual(good);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
