/**
 * Built-in error documents (audit remediation #7/#8): the generated server
 * entry's 500 fallbacks and the dev server's recovery document must be valid
 * complete HTML documents with language, charset, viewport, title and a
 * <main> landmark heading.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { parseSync } from 'vite';
import type { ViteDevServer } from 'vite';
import { devListener } from '../src/vite/dev-server.ts';
import { renderPageRoute } from '../src/vite/internal/ssg/entry-codegen.ts';
import { buildEntryDescriptor } from '../src/vite/internal/ssg/entry-descriptor.ts';

function renderFallbackEntry(lang: string): string {
  const desc = buildEntryDescriptor([
    { path: '/boom', filePath: 'boom.tsx', type: 'page', varName: 'boom_route' },
  ]);
  const lines: string[] = [];
  renderPageRoute(
    lines,
    desc.pageRoutes[0]!,
    desc.renderers,
    {
      title: desc.document.title,
      lang,
      headExtras: desc.document.headExtras,
      allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
    },
    desc.isSSG,
  );
  return lines.join('\n');
}

test('generated 500 fallbacks are valid complete HTML documents in both branches', () => {
  const code = renderFallbackEntry('fr');
  const documentStart =
    '<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>500 Internal Server Error</title></head><body>';

  // Production branch: complete document, heading preserved, no internals.
  expect(code).toContain(documentStart);
  expect(code).toContain('<main><h1>500 Internal Server Error</h1></main></body></html>');
  const prodLine = code
    .split('\n')
    .find((line) => line.includes('return c.html(') && line.includes('500 Internal Server Error'));
  expect(prodLine).toContain(', 500)');
  expect(prodLine).not.toContain('safeErr');

  // Development branch: same document shell around the escaped stack frame.
  expect(code).toContain('<main><h1>500</h1><pre>');
  expect(code).toContain(' + safeErr + ');
  expect(code).toContain('</pre></main></body></html>');
  const devLine = code
    .split('\n')
    .find((line) => line.includes('return c.html(') && line.includes('safeErr'));
  expect(devLine).toContain(', 500)');

  const parsed = parseSync('entry.js', `const __pageHandlers = { "/boom": {} };\n${code}`, {
    lang: 'js',
  });
  expect(parsed.errors).toEqual([]);
});

test('generated 500 fallback escapes the configured lang in HTML attributes and JS', () => {
  const code = renderFallbackEntry('fr" onclick="alert(1)');
  expect(code).toContain('lang="fr&quot; onclick=&quot;alert(1)"');
  expect(code).not.toContain('lang="fr" onclick');

  const withNewline = renderFallbackEntry('en\\\n<script>');
  expect(withNewline).not.toContain('<script>');
  expect(withNewline).toContain('&lt;script&gt;');
  const parsed = parseSync('entry.js', `const __pageHandlers = { "/boom": {} };\n${withNewline}`, {
    lang: 'js',
  });
  expect(parsed.errors).toEqual([]);
});

function recoveryDevServer(): ViteDevServer {
  return {
    config: {
      base: '/',
      server: { hmr: true },
      logger: { error: () => {} },
    },
    ssrLoadModule(): Promise<never> {
      return Promise.reject(new Error('transient secret error'));
    },
    transformIndexHtml(_url: string, html: string): Promise<string> {
      return Promise.resolve(html);
    },
  } as unknown as ViteDevServer;
}

test('dev server recovery document is a valid, accessible, error-free HTML document', async () => {
  const listener = devListener(
    recoveryDevServer(),
    '/entry',
    true,
    () => Promise.resolve(new Response('ok')),
    () => 'error-client.js',
  );
  const server = createServer((req, res) => listener(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { accept: 'text/html' },
    });
    expect(response.status).toBe(500);
    expect(response.headers.get('content-type')).toContain('text/html');
    const body = await response.text();

    expect(body).toContain('<!DOCTYPE html>');
    expect(body).toContain('<html lang="en">');
    expect(body).toContain('<meta charset="utf-8">');
    expect(body).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(body).toContain('<title>Internal Server Error</title>');
    expect(body).toContain('<body data-open-error>');
    expect(body).toContain('<main><h1>500 Internal Server Error</h1>');
    expect(body).toContain('</main>');
    expect(body).not.toContain('transient secret error');
    expect(body).toMatch(/<script\b[^>]*\bsrc="[^"]*error-client\.js"[^>]*>/);
    expect(body).not.toMatch(/<script\b(?![^>]*\bsrc=)/i);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
