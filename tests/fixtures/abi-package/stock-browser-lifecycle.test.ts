import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { failures, freePort, startStaticServer } from './stock-consumer-support.ts';
import { assertDsdLinks } from './stock-shadow-ssr.ts';

test('duplicate DSD links keep response data out of failure evidence', (t) => {
  const diagnostic = t.mock.method(console, 'error', () => undefined);
  const href = '/private.css?token=secret';
  const link = `<link rel="stylesheet" href="${href}" data-oe-static-styles />`;
  const html = `<template shadowrootmode="open">${link}${link}shadow-0</template>`;
  const start = failures.length;
  try {
    const message = 'the open page must deliver DSD stylesheet 1 exactly once';
    assert.throws(() => assertDsdLinks(html, 'open'), { message });
    assert.deepEqual(failures.slice(start), [message]);
    assert.equal(diagnostic.mock.callCount(), 0);
  } finally {
    failures.length = start;
  }
});

test('the browser server serves a snapshot of published fixture assets', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-static-test-'));
  let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
  try {
    mkdirSync(join(root, 'shadow'));
    writeFileSync(join(root, 'index.html'), 'index');
    writeFileSync(join(root, 'live.html'), 'live');
    writeFileSync(join(root, 'shadow', 'index.html'), 'shadow');
    writeFileSync(join(root, 'app bundle.js'), 'script');
    server = await startStaticServer(root, await freePort(), {
      transformHtml: (html, pathname) => (pathname === '/live' ? html.toUpperCase() : html),
    });
    writeFileSync(join(root, 'index.html'), 'updated index');
    writeFileSync(join(root, 'unpublished.html'), 'unpublished');

    const assets = [
      ['/', 'index', 'text/html; charset=utf-8'],
      ['/live?v=1', 'LIVE', 'text/html; charset=utf-8'],
      ['/shadow/', 'shadow', 'text/html; charset=utf-8'],
      ['/app%20bundle.js', 'script', 'text/javascript; charset=utf-8'],
    ] as const;
    for (const [pathname, body, contentType] of assets) {
      const response: Response = await fetch(server.url + pathname);
      assert.equal(response.status, 200, pathname);
      assert.equal(response.headers.get('content-type'), contentType, pathname);
      assert.equal(await response.text(), body, pathname);
    }

    const missing = await fetch(server.url + '/unpublished');
    assert.equal(missing.status, 404);
    const invalid = await fetch(server.url + '/%');
    assert.equal(invalid.status, 400);
  } finally {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
