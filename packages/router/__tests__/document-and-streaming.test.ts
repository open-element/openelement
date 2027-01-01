import { expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  buildSpeculationRules,
  renderDocument,
  renderDocumentStream,
  VIEW_TRANSITION_CSS,
  VIEW_TRANSITION_FILE,
} from '../src/document.ts';
import type { HeadScript } from '../src/types.ts';

function expectHeadError(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(OpenElementError);
  expect((caught as OpenElementError).code).toBe('UNSAFE_HEAD_INJECTION');
}

test('renderDocument merges site, app/head, and route head fields deterministically', () => {
  const html = renderDocument({
    title: 'Site title',
    description: 'Site description',
    ogImage: 'https://example.com/og.png',
    lang: 'en',
    appHead: [
      { meta: { name: 'color-scheme', content: 'light dark' } },
      { link: { rel: 'preload', as: 'font', href: '/font.woff2', crossorigin: 'anonymous' } },
      { script: { src: '/head.js', defer: true } },
    ],
    routeHead: {
      title: 'Page title',
      description: 'Page description',
      canonical: 'https://example.com/page',
      og: { type: 'article' },
      meta: [
        { name: 'robots', content: 'noindex' },
        { property: 'og:site_name', content: 'Example' },
      ],
      links: [{ rel: 'alternate', href: '/zh/page', hreflang: 'zh' }],
      stylesheets: ['/page.css'],
      scripts: [{ src: '/page.js', defer: true }],
    },
    stylesheets: ['/site.css'],
    body: '<main>Hello</main>',
  });
  expect(html).toContain('<html lang="en">');
  expect(html).toContain('<title>Page title</title>');
  expect(html).toContain('<meta name="description" content="Page description">');
  expect(html).toContain('<meta property="og:title" content="Page title">');
  expect(html).toContain('<meta property="og:description" content="Page description">');
  expect(html).toContain('<meta property="og:image" content="https://example.com/og.png">');
  expect(html).toContain('<meta property="og:url" content="https://example.com/page">');
  expect(html).toContain('<meta property="og:type" content="article">');
  expect(html).toContain('<meta name="color-scheme" content="light dark">');
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).toContain('<meta property="og:site_name" content="Example">');
  expect(html).toContain('<link rel="canonical" href="https://example.com/page">');
  expect(html).toContain('<link rel="alternate" href="/zh/page" hreflang="zh">');
  expect(html).toContain(
    '<link rel="preload" href="/font.woff2" as="font" crossorigin="anonymous">',
  );
  expect(html).toContain('<link rel="stylesheet" href="/site.css">');
  expect(html).toContain('<link rel="stylesheet" href="/page.css">');
  expect(html).toContain('<script src="/page.js" type="module" defer></script>');
  expect(html).toContain('<script src="/head.js" type="module" defer></script>');
  expect(html).toContain('<body><main>Hello</main></body></html>');
});

test('BLOCKED_HTTP_EQUIV meta values are rejected with UNSAFE_HEAD_INJECTION', () => {
  for (const value of ['refresh', 'Refresh', 'set-cookie', 'content-security-policy']) {
    expectHeadError(() =>
      renderDocument({
        appHead: [{ meta: { httpEquiv: value, content: '0;url=https://evil.example' } }],
        body: '<main />',
      }),
    );
  }
  expectHeadError(() =>
    renderDocument({
      routeHead: { meta: [{ httpEquiv: 'REFRESH', content: '0' }] },
      body: '<main />',
    }),
  );
  expectHeadError(() =>
    renderDocument({
      routeHead: { canonical: 'javascript:alert(1)' },
      body: '<main />',
    }),
  );
  expectHeadError(() =>
    renderDocument({
      appHead: [{ script: { src: 'javascript:alert(1)' } }],
      body: '<main />',
    }),
  );
  expectHeadError(() =>
    renderDocument({
      stylesheets: ['data:text/css,body{}'],
      body: '<main />',
    }),
  );
});

test('Speculation Rules generate document rules with /api, /logout, and selector exclusions', () => {
  const html = renderDocument({ speculationRules: true, body: '<main />' });
  const match = /<script type="speculationrules">([\s\S]*?)<\/script>/.exec(html);
  expect(match).not.toBeNull();
  const rules = JSON.parse(match![1]!) as {
    prerender?: Array<{
      where: { and: Array<Record<string, unknown>> };
      eagerness: string;
    }>;
  };
  expect(rules.prerender).toHaveLength(1);
  expect(rules.prerender![0]!.eagerness).toBe('moderate');
  const and = rules.prerender![0]!.where.and;
  expect(and[0]).toEqual({ href_matches: '/*' });
  const exclusions = and
    .map((entry) => (entry as { not?: { href_matches?: string } }).not?.href_matches)
    .filter((value): value is string => typeof value === 'string');
  expect(exclusions).toEqual(['/api', '/api/*', '/logout', '/logout/*']);
  expect(JSON.stringify(and)).toContain('.no-speculate');
  expect(JSON.stringify(and)).toContain('[rel~=nofollow]');

  const prerender = buildSpeculationRules('prerender');
  expect(prerender).toHaveProperty('prerender');
  expect(prerender).not.toHaveProperty('prefetch');

  const custom = buildSpeculationRules({
    mode: 'prerender',
    eagerness: 'eager',
    exclude: ['/private/*'],
  });
  const customJson = JSON.stringify(custom);
  expect(customJson).toContain('/private/*');
  expect(customJson).toContain('"eagerness":"eager"');

  const off = renderDocument({ speculationRules: false, body: '<main />' });
  expect(off).not.toContain('speculationrules');
});

test('view transitions emit a stylesheet link and safe CSS asset text', () => {
  const html = renderDocument({ viewTransitions: true, body: '<main />' });
  expect(html).toContain(`<link rel="stylesheet" href="/${VIEW_TRANSITION_FILE}">`);
  expect(VIEW_TRANSITION_CSS).toContain('@view-transition { navigation: auto; }');
  expect(VIEW_TRANSITION_CSS).toContain('prefers-reduced-motion: reduce');

  const custom = renderDocument({
    viewTransitions: { href: '/assets/custom-vt.css' },
    body: '<main />',
  });
  expect(custom).toContain('<link rel="stylesheet" href="/assets/custom-vt.css">');

  expectHeadError(() =>
    renderDocument({ viewTransitions: { href: 'javascript:alert(1)' }, body: '<main />' }),
  );
});

test('renderDocumentStream streams head before async body resolves, then body and tail in order', async () => {
  let resolveBody: ((value: string) => void) | undefined;
  const bodyPromise = new Promise<string>((resolve) => {
    resolveBody = resolve;
  });
  const stream = renderDocumentStream({ title: 'Streaming', body: bodyPromise });
  const reader = stream.getReader();
  const decoder = new TextDecoder();

  const first = await reader.read();
  expect(first.done).toBe(false);
  const firstChunk = decoder.decode(first.value);
  expect(firstChunk).toContain('<!doctype html>');
  expect(firstChunk).toContain('<title>Streaming</title>');
  expect(firstChunk).toContain('</head><body>');
  expect(firstChunk).not.toContain('Async body');

  resolveBody!('<main>Async body</main>');
  let html = firstChunk;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    html += decoder.decode(part.value, { stream: true });
  }
  html += decoder.decode();
  const headIndex = html.indexOf('</head>');
  const bodyIndex = html.indexOf('<main>Async body</main>');
  const tailIndex = html.indexOf('</body></html>');
  expect(headIndex).toBeGreaterThan(-1);
  expect(bodyIndex).toBeGreaterThan(headIndex);
  expect(tailIndex).toBeGreaterThan(bodyIndex);
});

test('renderDocumentStream resolves async iterable bodies in order', async () => {
  async function* body(): AsyncGenerator<string> {
    yield '<main>';
    await new Promise((resolve) => setTimeout(resolve, 5));
    yield '<h1>Chunked</h1>';
    await new Promise((resolve) => setTimeout(resolve, 5));
    yield '</main>';
  }
  const stream = renderDocumentStream({ title: 'Iterable', body: body() });
  let html = '';
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    html += decoder.decode(chunk as Uint8Array, { stream: true });
  }
  html += decoder.decode();
  expect(html.indexOf('<main>')).toBeLessThan(html.indexOf('<h1>Chunked</h1>'));
  expect(html).toContain('<main><h1>Chunked</h1></main></body></html>');
});

test('structured script descriptors serialize safe data attributes and reject bad data keys', () => {
  const script: HeadScript = {
    src: '/islands.js',
    type: 'module',
    data: { 'data-oe-islands': '{"x":"/x.js"}' },
  };
  const html = renderDocument({ scripts: [script], body: '' });
  expect(html).toContain('data-oe-islands="{&quot;x&quot;:&quot;/x.js&quot;}"');
  expectHeadError(() =>
    renderDocument({
      scripts: [{ src: '/x.js', data: { onclick: 'x' } }],
      body: '',
    }),
  );
});
